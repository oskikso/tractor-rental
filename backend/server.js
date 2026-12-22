import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import pg from 'pg';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';

const scrypt = promisify(scryptCallback);
const { Pool } = pg;
const local = process.argv.includes('--local-demo');
if (local && process.env.NODE_ENV === 'production') throw new Error('Local demo disabled in production');
const demo = local ? await import('../scripts/demo-db.js') : null;
const required = local ? [] : ['DATABASE_URL', 'PHONE_ENCRYPTION_KEY', 'PHONE_LOOKUP_KEY', 'OTP_HASH_KEY'];
for (const name of required) if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
const encryptionKey = Buffer.from(process.env.PHONE_ENCRYPTION_KEY, 'base64');
if (encryptionKey.length !== 32) throw new Error('PHONE_ENCRYPTION_KEY must be 32 bytes encoded as base64');
const pool = local ? demo.pool : new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined, max: 10 });
const app = express();
const port = Number(process.env.PORT || 4000);
const sessionTtlSeconds = 60 * 60 * 24 * 7;
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req,res,next)=>{res.set('Cache-Control','no-store'); next();});
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '8kb' }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'СлиС€ком много попыток. ПопробуР№те позже.' } });
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'ПревыС€ен лимит отправки кодов. ПопробуР№те позже.' } });

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '8') return `+7${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith('7')) return `+${digits}`;
  if (digits.length === 10) return `+7${digits}`;
  return null;
}
function phoneIndex(phone) { return createHmac('sha256', process.env.PHONE_LOOKUP_KEY).update(phone).digest('hex'); }
function encryptPhone(phone) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(phone, 'utf8'), cipher.final()]);
  return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${ciphertext.toString('base64')}`;
}
function decryptPhone(value) {
  const [iv, tag, body] = value.split('.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
}
async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString('base64')}$${Buffer.from(derived).toString('base64')}`;
}
async function verifyPassword(password, encoded) {
  const [algorithm, n, r, p, salt64, hash64] = encoded.split('$');
  if (algorithm !== 'scrypt') return false;
  const expected = Buffer.from(hash64, 'base64');
  const derived = Buffer.from(await scrypt(password, Buffer.from(salt64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 }));
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}
function hashCode(code) { return createHmac('sha256', process.env.OTP_HASH_KEY).update(code).digest('hex'); }
function equalHex(a, b) { const aa=Buffer.from(a, 'hex'), bb=Buffer.from(b, 'hex'); return aa.length===bb.length && timingSafeEqual(aa,bb); }
function getCookie(req, name) {
  const pair=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length+1)) : null;
}
function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' || process.env.AUTH_COOKIE_SECURE === 'true' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `auth_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionTtlSeconds}${secure}`);
}
function clearSessionCookie(res) { res.setHeader('Set-Cookie', 'auth_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); }
async function createSession(userId, res, db=pool) {
  const token=randomBytes(32).toString('base64url');
  const tokenHash=createHash('sha256').update(token).digest('hex');
  await db.query('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL \'7 days\')',[tokenHash,userId]);
  setSessionCookie(res,token);
}
async function sendSms(phone, code) {
  if (!process.env.SMS_RU_API_ID) throw new Error('SMS provider is not configured');
  const params=new URLSearchParams({api_id:process.env.SMS_RU_API_ID,to:phone.replace('+',''),msg:`Код подтверждения: ${code}`,json:'1'});
  if (process.env.SMS_RU_FROM) params.set('from',process.env.SMS_RU_FROM);
  const response=await fetch('https://sms.ru/sms/send',{method:'POST',body:params,signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error('SMS provider request failed');
  const result=await response.json();
  if (result.status !== 'OK' || !Object.keys(result.sms||{}).length || Object.values(result.sms||{}).some(item=>item.status !== 'OK')) throw new Error('SMS provider rejected the message');
}
app.get('/api/health', (_req,res)=>res.json({ok:true,demo:local}));
app.post('/api/auth/register/start', registerLimiter, async (req,res,next)=>{
  try {
    const phone=normalizePhone(req.body?.phone), password=String(req.body?.password||'');
    if (!phone) return res.status(400).json({error:'Введите корректный номер телефона.'});
    if (password.length<10 || Buffer.byteLength(password)>128) return res.status(400).json({error:'Пароль должен содержать не менее 10 символов.'});
    const index=phoneIndex(phone);
    const exists=await pool.query('SELECT 1 FROM users WHERE phone_lookup=$1',[index]);
    if (exists.rowCount) return res.status(409).json({error:'Этот номер уже зарегистрирован. Войдите в аккаунт.'});
    const previous=await pool.query('SELECT last_sent_at FROM pending_registrations WHERE phone_lookup=$1',[index]);
    if (previous.rowCount && Date.now()-new Date(previous.rows[0].last_sent_at).getTime()<60_000) return res.status(429).json({error:'Запросить новый код можно через минуту.'});
    const code=String(randomInt(100000,1000000));
    const ciphertext=encryptPhone(phone), passwordHash=await hashPassword(password);
    if (!local) await sendSms(phone,code);
    await pool.query(`INSERT INTO pending_registrations(phone_lookup,phone_ciphertext,password_hash,code_hash,expires_at,last_sent_at,attempts) VALUES($1,$2,$3,$4,NOW()+INTERVAL '10 minutes',NOW(),0) ON CONFLICT(phone_lookup) DO UPDATE SET phone_ciphertext=EXCLUDED.phone_ciphertext,password_hash=EXCLUDED.password_hash,code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,last_sent_at=NOW(),attempts=0`,[index,ciphertext,passwordHash,hashCode(code)]);
    if (local) return res.json({demoCode:code});
    res.json({message:'Код отправлен. Введите его, чтобы подтвердить номер.'});
  } catch(error) { if (error.message==='SMS provider is not configured') return res.status(503).json({error:'Отправка SMS ещё не настроена.'}); next(error); }
});
app.post('/api/auth/register/verify', authLimiter, async (req,res,next)=>{
  const client=await pool.connect();
  try {
    const phone=normalizePhone(req.body?.phone), code=String(req.body?.code||'').replace(/\D/g,'');
    if(!phone || !/^\d{6}$/.test(code)) return res.status(400).json({error:'Проверьте номер телефона и код.'});
    const index=phoneIndex(phone);
    await client.query('BEGIN');
    const pending=await client.query('SELECT * FROM pending_registrations WHERE phone_lookup=$1 FOR UPDATE',[index]);
    if(!pending.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({error:'Код не найден. Запросите новый.'}); }
    const row=pending.rows[0];
    if(new Date(row.expires_at)<new Date() || row.attempts>=5) { await client.query('DELETE FROM pending_registrations WHERE phone_lookup=$1',[index]); await client.query('COMMIT'); return res.status(400).json({error:'Код истёк. Запросите новый.'}); }
    if(!equalHex(row.code_hash,hashCode(code))) { await client.query('UPDATE pending_registrations SET attempts=attempts+1 WHERE phone_lookup=$1',[index]); await client.query('COMMIT'); return res.status(400).json({error:'Неверный код подтверждения.'}); }
    const user=await client.query('INSERT INTO users(phone_ciphertext,phone_lookup,password_hash) VALUES($1,$2,$3) ON CONFLICT(phone_lookup) DO NOTHING RETURNING id',[row.phone_ciphertext,index,row.password_hash]);
    await client.query('DELETE FROM pending_registrations WHERE phone_lookup=$1',[index]);
    if(user.rowCount) await createSession(user.rows[0].id,res,client);
    await client.query('COMMIT');
    if(!user.rowCount) return res.status(409).json({error:'Этот номер уже зарегистрирован. Войдите в аккаунт.'});
    res.json({authenticated:true});
  } catch(error) { await client.query('ROLLBACK').catch(()=>{}); next(error); }
  finally { client.release(); }
});
app.post('/api/auth/login', authLimiter, async (req,res,next)=>{
  try {
    const phone=normalizePhone(req.body?.phone), password=String(req.body?.password||'');
    if(!phone || !password) return res.status(400).json({error:'Введите номер телефона и пароль.'});
    const user=await pool.query('SELECT id,password_hash FROM users WHERE phone_lookup=$1',[phoneIndex(phone)]);
    const valid=user.rowCount ? await verifyPassword(password,user.rows[0].password_hash) : false;
    if(!valid) return res.status(401).json({error:'Неверный номер телефона или пароль.'});
    await createSession(user.rows[0].id,res);
    res.json({authenticated:true});
  } catch(error) { next(error); }
});
app.get('/api/auth/me', async (req,res,next)=>{
  try {
    const token=getCookie(req,'auth_session');
    if(!token) return res.status(401).json({error:'Войдите в аккаунт, чтобы отправить заявку.'});
    const tokenHash=createHash('sha256').update(token).digest('hex');
    const session=await pool.query('SELECT user_id FROM auth_sessions WHERE token_hash=$1 AND expires_at>NOW()',[tokenHash]);
    if(!session.rowCount) return res.status(401).json({authenticated:false});
    res.json({authenticated:true});
  } catch(error) { next(error); }
});
const allowedServices = new Set(['Трактор','КамАЗ — доставка песка с карьера','КамАЗ — вывоз строительного мусора','Совместная работа — трактор и КамАЗ']);
async function requireSession(req,res,next){
  try{
    const token=getCookie(req,'auth_session');
    if(!token) return res.status(401).json({error:'Войдите в аккаунт, чтобы отправить заявку.'});
    const tokenHash=createHash('sha256').update(token).digest('hex');
    const result=await pool.query('SELECT u.id FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()',[tokenHash]);
    if(!result.rowCount) return res.status(401).json({error:'Сессия истекла. Войдите снова.'});
    req.auth={userId:result.rows[0].id};next();
  }catch(error){next(error)}
}
app.post('/api/requests', authLimiter, requireSession, async (req,res,next)=>{
  try{
    const service=String(req.body?.service||'');
    const desiredDate=req.body?.date ? String(req.body.date) : null;
    const comment=String(req.body?.comment||'').trim();
    if(!allowedServices.has(service)) return res.status(400).json({error:'Выберите услугу из списка.'});
    if(desiredDate && (!/^\d{4}-\d{2}-\d{2}$/.test(desiredDate) || Number.isNaN(Date.parse(`${desiredDate}T00:00:00Z`)))) return res.status(400).json({error:'Укажите корректную дату.'});
    if(comment.length>2000) return res.status(400).json({error:'Комментарий должен быть не длиннее 2000 символов.'});
    const saved=await pool.query('INSERT INTO service_requests(user_id,service,desired_date,comment) VALUES($1,$2,$3,$4) RETURNING id',[req.auth.userId,service,desiredDate,comment]);
    res.status(201).json({saved:true,requestId:saved.rows[0].id});
  }catch(error){next(error)}
});app.post('/api/auth/logout', async (req,res,next)=>{
  try {
    const token=getCookie(req,'auth_session');
    if(token) await pool.query('DELETE FROM auth_sessions WHERE token_hash=$1',[createHash('sha256').update(token).digest('hex')]);
    clearSessionCookie(res); res.status(204).end();
  } catch(error) { next(error); }
});
app.use((error,_req,res,_next)=>{console.error('API error:',error.message);res.status(500).json({error:'Не удалось выполнить запрос. Попробуйте позже.'});});
const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
if(local) await demo.init(schema); else await pool.query(schema);
app.listen(port,local ? '127.0.0.1' : '0.0.0.0',()=>console.log(`Auth API listening on ${port}`));

