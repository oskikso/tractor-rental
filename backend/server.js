import {createBot} from './telegram.js';
import { calendar, checkHours } from './calendar.js';
import express from 'express';
import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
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
app.set('trust proxy', !local && process.env.TRUST_PROXY === '1' ? 1 : false);
app.use((_req,res,next)=>{res.set('Cache-Control','no-store'); next();});
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '8kb' }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Слишком много попыток. Попробуйте позже.' } });
const verifyLimiter = rateLimit({windowMs: 900000,limit:30,message:{error:'Слишком много попыток.'}});
const registerLimiter = rateLimit({windowMs: 3600000,limit:30,message:{error:'Слишком много запросов.'}});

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
app.post('/api/auth/login', authLimiter, async (req,res,next)=>{
  try {
    const phone=normalizePhone(req.body?.phone), password=String(req.body?.password||'');
    if(!phone || !password) return res.status(400).json({error:'Введите номер телефона и пароль.'});
    const user=await pool.query('SELECT id,password_hash,display_name FROM users WHERE phone_lookup=$1',[phoneIndex(phone)]);
    const valid=user.rowCount ? await verifyPassword(password,user.rows[0].password_hash) : false;
    if(!valid) return res.status(401).json({error:'Неверный номер телефона или пароль.'});
    await createSession(user.rows[0].id,res);
    res.json({authenticated:true,name:user.rows[0].display_name});
  } catch(error) { next(error); }
});
const allowedServices = new Set(['Трактор','КамАЗ — доставка песка с карьера','КамАЗ — вывоз строительного мусора','Совместная работа — трактор и КамАЗ']);
async function requireSession(req,res,next){
  try{
    const token=getCookie(req,'auth_session');
    if(!token) return res.status(401).json({error:'Войдите в аккаунт, чтобы отправить заявку.'});
    const tokenHash=createHash('sha256').update(token).digest('hex');
    const result=await pool.query('SELECT u.id,u.phone_lookup,u.display_name,u.phone_ciphertext FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()',[tokenHash]);
    if(!result.rowCount) return res.status(401).json({error:'Сессия истекла. Войдите снова.'});
    req.auth=result.rows[0];next();
  }catch(error){next(error)}
}
app.get('/api/auth/me',requireSession,(req,res)=>{
  res.json({authenticated:true,name:req.auth.display_name});
});
app.get('/api/account',requireSession,async (req,res)=>{
  const {rows}=await pool.query(`SELECT id::text AS id,service,status,desired_date::text AS day,
    left(desired_time::text,5) AS time,duration,address,comment
    FROM service_requests WHERE user_id=$1 ORDER BY id DESC`,[req.auth.id]);
  res.json({name:req.auth.display_name,phone:decryptPhone(req.auth.phone_ciphertext),orders:rows});
});
app.post('/api/account/name',requireSession,async (req,res)=>{
  const name=req.body?.name;
  if (typeof name!=='string' || name.length>60 || /[\x00-\x1f]/.test(name))
    return res.status(400).json({error:'Укажите имя до 60 символов.'});
  const clean=name.trim().replace(/\s+/g,' ');
  await pool.query('UPDATE users SET display_name=$1 WHERE id=$2',[clean,req.auth.id]);
  res.json({name:clean});
});
const dailyLimit = Number(process.env.SMS_DAILY_LIMIT || 100);
if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new Error('Invalid SMS_DAILY_LIMIT');
const reject = (status, message) => { throw Object.assign(new Error(message), { publicStatus: status }); };

async function transaction(work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Serialize quota reservations and request checks across API processes.
    await db.query('LOCK TABLE sms_log IN SHARE ROW EXCLUSIVE MODE');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

function details(body) {
  const { service, address, date, time, comment = '' } = body;
  if (!allowedServices.has(service)) reject(400,'Выберите услугу из списка.');
  if (typeof address !== 'string' || address.trim().length < 5 || address.length > 250 ||
      typeof comment !== 'string' || comment.length > 2000 || /\0/.test(address + comment))
    reject(400,'Проверьте адрес и комментарий.');
  const when = new Date(date + 'T' + time + ':00Z');
  if (typeof date !== 'string' || typeof time !== 'string' || !Number.isFinite(+when) ||
      when.toISOString().slice(0,16) !== date + 'T' + time || +when <= Date.now() + 5*3600000)
    reject(400,'Выберите будущую дату и время по Нягани.');
  if (!Number.isInteger(Number(body.duration)) || Number(body.duration)<1 || Number(body.duration)>24)
    reject(400,'Выберите продолжительность работы.');
  return [service, address.trim(), date, time, comment.trim(), Number(body.duration)];
}

async function checkPhone(db, index, order) {
  const blocked = await db.query('SELECT 1 FROM blocked_phones WHERE phone_lookup=$1',[index]);
  if (blocked.rowCount) reject(403,'Обратитесь к менеджеру.');
  if (!order) return;
  const active = await db.query(`SELECT service,desired_date::text AS day FROM service_requests
    WHERE phone_lookup=$1 AND status IN ('new','processing')`,[index]);
  if (active.rowCount >= 2) reject(429,'У вас уже две заявки на рассмотрении.');
  if (active.rows.some(row => row.service === order[0] && row.day === order[2]))
    reject(409,'Заявка на эту услугу и дату уже на рассмотрении.');
}

async function save(db, index, order, userId, encrypted) {
  await checkPhone(db,index,order);
  const result = await db.query(`INSERT INTO service_requests
    (phone_lookup,user_id,phone_ciphertext,service,address,desired_date,desired_time,comment,duration)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,[index,userId,encrypted,...order]);
  await checkHours(db,order,result.rows[0].id);
  return {saved:true, requestId:result.rows[0].id};
}

const bot = process.argv.includes('--telegram') ? createBot({
  token:process.env.TELEGRAM_BOT_TOKEN,chat:process.env.TELEGRAM_CHAT_ID,pool,transaction,decryptPhone
}) : null;
function notifyOrder(id) {
  if (!bot) return notify('Новая заявка №'+id);
  return bot.order(id).catch(()=>console.warn('Telegram notification failed'));
}
async function notify(message) {
  if (bot) return bot.send(message).catch(()=>console.warn('Telegram notification failed'));
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
  if (local || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    const response = await fetch('https://api.telegram.org/bot'+TELEGRAM_BOT_TOKEN+'/sendMessage',{
      method:'POST',body:new URLSearchParams({chat_id:TELEGRAM_CHAT_ID,text:message}),signal:AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error();
  } catch { console.warn('Telegram notification failed'); }
}

app.get('/api/captcha', (_req,res)=>res.json({demo:local,sitekey:local ? null : process.env.SMARTCAPTCHA_SITE_KEY}));
async function captcha(req) {
  if (local) return;
  const secret = process.env.SMARTCAPTCHA_SECRET;
  if (!secret || !process.env.SMARTCAPTCHA_SITE_KEY || !process.env.SMS_RU_API_ID)
    reject(503,'Проверка телефона ещё не настроена.');
  if (!req.body.captcha) reject(400,'Пройдите проверку от спама.');
  const response = await fetch('https://smartcaptcha.cloud.yandex.ru/validate',{
    method:'POST',body:new URLSearchParams({secret,token:req.body.captcha,ip:req.ip}),signal:AbortSignal.timeout(5000)
  });
  const result = await response.json();
  if (!response.ok || result.status !== 'ok' || !result.host || result.host !== process.env.SMARTCAPTCHA_HOST)
    reject(400,'Повторите проверку от спама.');
}

async function reserve(db,index,ip,order) {
  await checkPhone(db,index,order);
  if (order) await checkHours(db,order);
  await db.query("DELETE FROM sms_log WHERE sent_at <= NOW()-INTERVAL '24 hours'");
  await db.query('DELETE FROM phone_codes WHERE expires_at <= NOW()');
  const {rows:[counts]} = await db.query(`SELECT count(*) AS total,
    count(*) FILTER(WHERE phone_lookup=$1) AS daily,
    count(*) FILTER(WHERE phone_lookup=$1 AND sent_at>NOW()-INTERVAL '1 hour') AS hourly,
    count(*) FILTER(WHERE phone_lookup=$1 AND sent_at>NOW()-INTERVAL '60 seconds') AS recent,
    count(*) FILTER(WHERE ip_hash=$2 AND sent_at>NOW()-INTERVAL '1 hour') AS network FROM sms_log`,[index,ip]);
  if (+counts.recent) reject(429,'Запросить новый код можно через минуту.');
  if (+counts.daily>=5 || +counts.hourly>=3 || +counts.network>=5 || +counts.total>=dailyLimit)
    reject(429,'Лимит отправки кодов исчерпан. Попробуйте позже.');
  await db.query('INSERT INTO sms_log(phone_lookup,ip_hash) VALUES($1,$2)',[index,ip]);
  return +counts.total+1;
}

for (const purpose of ['register','guest']) {
  const guest = purpose === 'guest';
  const base = guest ? '/api/requests/guest' : '/api/auth/register';
  app.post(base+'/start', registerLimiter, async (req,res)=>{
    const body = req.body || {};
    const phone = normalizePhone(body.phone);
    if (!phone || body.website) reject(400,'Проверьте данные формы.');
    const order = guest ? details(body) : null;
    const index = phoneIndex(phone);
    if (!guest && (typeof body.password !== 'string' || body.password.length<10 || Buffer.byteLength(body.password)>128))
      reject(400,'Проверьте длину пароля.');
    await captcha(req);
    const code = String(randomInt(100000,1000000));
    const binding = guest ? hashCode(JSON.stringify(order)) : await hashPassword(body.password);
    const total = await transaction(async db=>{
      if (!guest && (await db.query('SELECT 1 FROM users WHERE phone_lookup=$1',[index])).rowCount)
        reject(409,'Номер уже зарегистрирован. Войдите в аккаунт.');
      const count = await reserve(db,index,phoneIndex(ipKeyGenerator(req.ip)),order);
      await db.query(`INSERT INTO phone_codes(phone_lookup,purpose,binding,code_hash,expires_at)
        VALUES($1,$2,$3,$4,NOW()+INTERVAL '5 minutes') ON CONFLICT(phone_lookup) DO UPDATE SET
        purpose=$2,binding=$3,code_hash=$4,expires_at=EXCLUDED.expires_at,attempts=0`,
        [index,purpose,binding,hashCode(index+purpose+code)]);
      return count;
    });
    if (total===dailyLimit) void notify('Достигнут суточный лимит SMS.');
    if (!local) await sendSms(phone,code);
    res.json(local ? {demoCode:code} : {sent:true});
  });

  app.post(base+'/verify', verifyLimiter, async (req,res)=>{
    const body = req.body || {};
    const phone = normalizePhone(body.phone);
    if (!phone || body.website || !/^\d{6}$/.test(body.code)) reject(400,'Проверьте номер и код.');
    const index = phoneIndex(phone);
    const order = guest ? details(body) : null;
    const result = await transaction(async db=>{
      const {rows:[row]} = await db.query(`SELECT * FROM phone_codes WHERE phone_lookup=$1 AND purpose=$2
        AND expires_at>NOW() AND attempts<5 FOR UPDATE`,[index,purpose]);
      if (!row) reject(400,'Запросите новый код.');
      if (!equalHex(row.code_hash,hashCode(index+purpose+body.code))) {
        await db.query('UPDATE phone_codes SET attempts=attempts+1 WHERE phone_lookup=$1',[index]);
        return null;
      }
      if (guest && row.binding!==hashCode(JSON.stringify(order))) reject(400,'Заявка изменилась. Получите новый код.');
      await db.query('DELETE FROM phone_codes WHERE phone_lookup=$1',[index]);
      if (guest) return save(db,index,order,null,encryptPhone(phone));
      await checkPhone(db,index);
      const user = await db.query('INSERT INTO users(phone_ciphertext,phone_lookup,password_hash) VALUES($1,$2,$3) RETURNING id',
        [encryptPhone(phone),index,row.binding]);
      await createSession(user.rows[0].id,res,db);
      return {authenticated:true};
    });
    if (!result) reject(400,'Неверный код подтверждения.');
    if (guest) void notifyOrder(result.requestId);
    res.status(guest ? 201 : 200).json(result);
  });
}

app.post('/api/requests', authLimiter, requireSession, async (req,res)=>{
  if (!req.body || req.body.website) reject(400,'Проверьте данные формы.');
  const order = details(req.body);
  const result = await transaction(db=>save(db,req.auth.phone_lookup,order,req.auth.id,null));
  void notifyOrder(result.requestId);
  res.status(201).json(result);
});
app.post('/api/auth/logout', async (req,res,next)=>{
  try {
    const token=getCookie(req,'auth_session');
    if(token) await pool.query('DELETE FROM auth_sessions WHERE token_hash=$1',[createHash('sha256').update(token).digest('hex')]);
    clearSessionCookie(res); res.status(204).end();
  } catch(error) { next(error); }
});
calendar(app,{pool,transaction,bot,adminPassword:local ? demo.adminPassword : process.env.ADMIN_PASSWORD,getCookie,decryptPhone});
app.use((error,_req,res,_next)=>{if(error.publicStatus) return res.status(error.publicStatus).json({error:error.message}); console.error('API error:',error.name);res.status(500).json({error:'Не удалось выполнить запрос. Попробуйте позже.'});});
if (process.argv.includes('--manage')) {
  const {manage} = await import('./manage.js');
  try {
    await manage(pool,decryptPhone,process.argv.slice(process.argv.indexOf('--manage')+1),transaction);
  } finally {
    if (local) await demo.close();
    else await pool.end();
  }
} else {
const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
if(local) await demo.init(schema); else await pool.query(schema);
app.listen(port,local ? '127.0.0.1' : '0.0.0.0',()=>{console.log(`Auth API listening on ${port}`); if (bot) void bot.poll();});
}
