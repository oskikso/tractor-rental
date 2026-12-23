import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';

const machines = ['tractor','kamaz'];
const statuses = ['new','processing','confirmed','in_progress','completed','cancelled','spam'];
const released = status => ['cancelled','spam','completed'].includes(status);
const now = () => new Date(Date.now()+5*3600000).toISOString();
const hourText = hour => String(hour).padStart(2,'0')+':00';
const fail = (publicStatus,message) => { throw Object.assign(new Error(message),{publicStatus}); };
const conflict = () => fail(409,'Это время уже недоступно. Выберите другое время.');
const digest = value => createHash('sha256').update(value).digest();

export async function checkHours(db,order,requestId=null) {
  const [service,,day,time,,duration] = order;
  const equipment = service==='Трактор' ? ['tractor'] : service.startsWith('КамАЗ') ? ['kamaz'] : machines;
  const start = Number(time.slice(0,2));
  if (!/^\d\d:00$/.test(time) || !Number.isInteger(duration) || duration<(service==='Трактор'?2:1) || start+duration>24)
    fail(400,'Проверьте время и продолжительность заказа.');
  if (day+'T'+time <= now()) conflict();
  const result = await db.query(`SELECT hour FROM work_hours WHERE day=$1 AND machine=ANY($2::text[])
    AND hour>=$3 AND hour<$4 AND request_id IS NULL FOR UPDATE`,[day,equipment,start,start+duration]);
  if (result.rowCount !== duration*equipment.length) conflict();
  if (requestId) await db.query(`UPDATE work_hours SET request_id=$5 WHERE day=$1 AND machine=ANY($2::text[])
    AND hour>=$3 AND hour<$4`,[day,equipment,start,start+duration,requestId]);
}

export async function changeStatus(db,id,status) {
  if (!statuses.includes(status)) fail(400,'Неизвестный статус.');
  const {rows:[r]} = await db.query(`SELECT service,desired_date::text AS day,desired_time::text AS time,
    duration,status FROM service_requests WHERE id=$1 FOR UPDATE`,[id]);
  if (!r) fail(404,'Заявка не найдена.');
  if (status===r.status) return false;
  if (status==='completed') {
    // Slots start on the hour in Nyagan. Keep the started portion attached to the order.
    const finished = new Date(Date.now());
    const localTime = new Date(+finished + 5*3600000).toISOString().slice(0,-1);
    const {rows}=await db.query(`UPDATE work_hours SET request_id=NULL
      WHERE request_id=$1 AND day + hour * INTERVAL '1 hour' > $2::timestamp
      RETURNING hour`,[id,localTime]);
    // A joint booking has two equipment rows for each hour.
    const count = new Set(rows.map(row=>row.hour)).size;
    await db.query(`UPDATE service_requests SET status='completed',finished_at=$2,released_hours=$3
      WHERE id=$1`,[id,finished.toISOString(),count]);
    return true;
  }
  if (released(status)) await db.query('UPDATE work_hours SET request_id=NULL WHERE request_id=$1',[id]);
  else if (r.duration && released(r.status))
    await checkHours(db,[r.service,null,r.day,r.time.slice(0,5),null,r.duration],id);
  await db.query('UPDATE service_requests SET status=$2,finished_at=NULL,released_hours=NULL WHERE id=$1',[id,status]);
  return true;
}

export async function deleteRequest(db,id,expectedStatus) {
  if (!/^\d{1,18}$/.test(id) || !statuses.includes(expectedStatus)) fail(400,'Проверьте заявку.');
  const {rows:[row]} = await db.query('SELECT status FROM service_requests WHERE id=$1 FOR UPDATE',[id]);
  if (!row) fail(404,'Заявка уже удалена.');
  if (row.status!==expectedStatus) fail(409,'Статус изменился. Проверьте заявку перед удалением.');
  await db.query(`INSERT INTO telegram_cleanup(bot_id,chat_id,message_id)
    SELECT bot_id,chat_id,message_id FROM telegram_cards WHERE request_id=$1 ON CONFLICT DO NOTHING`,[id]);
  // The foreign keys release all work hours and remove the message mappings.
  await db.query('DELETE FROM service_requests WHERE id=$1',[id]);
}

export function calendar(app,{pool,transaction,adminPassword,getCookie,decryptPhone,bot}) {
  app.get('/api/availability',async (_req,res)=>{
    const current = now();
    const {rows} = await pool.query(`SELECT machine,day::text AS day,hour FROM work_hours
      WHERE day>=$1 AND request_id IS NULL ORDER BY day,hour`,[current.slice(0,10)]);
    res.json(rows.filter(r=>r.day+'T'+hourText(r.hour)>current));
  });

  const sessions = new Map();
  const cookie = 'rental_admin';
  const options = {httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/api/admin'};
  app.use('/api/admin',(req,res,next)=>{
    if (req.method!=='GET' && (!req.is('application/json') || req.get('x-rental-admin')!=='1'))
      return res.sendStatus(403);
    next();
  });
  app.post('/api/admin/login',rateLimit({windowMs:900000,limit:8,skipSuccessfulRequests:true,
    message:{error:'Слишком много попыток. Повторите через 15 минут.'}}), (req,res)=>{
    if (!adminPassword || adminPassword.length<16) fail(503,'Доступ менеджера не настроен.');
    if (!timingSafeEqual(digest(String(req.body?.password||'')),digest(adminPassword))) fail(401,'Неверный пароль.');
    const token = randomBytes(32).toString('base64url');
    const maxAge = 8*3600000;
    for (const [key,expiry] of sessions) if (expiry<=Date.now()) sessions.delete(key);
    sessions.set(token,Date.now()+maxAge);
    res.cookie(cookie,token,{...options,maxAge}).json({ok:true});
  });
  app.use('/api/admin',(req,res,next)=>{
    const token = getCookie(req,cookie);
    if (!(sessions.get(token)>Date.now())) fail(401,'Войдите в панель.');
    next();
  });
  app.post('/api/admin/logout',(req,res)=>{
    sessions.delete(getCookie(req,cookie));
    res.clearCookie(cookie,options).json({ok:true});
  });
  app.get('/api/admin/data',async (_req,res)=>{
    const today = now().slice(0,10);
    const {rows:hours} = await pool.query(`SELECT machine,day::text AS day,hour,request_id::text AS booking
      FROM work_hours WHERE day>=$1 ORDER BY day,hour`,[today]);
    const {rows} = await pool.query(`SELECT r.id::text AS id,r.status,r.service,r.desired_date::text AS day,
      left(r.desired_time::text,5) AS time,r.duration,r.released_hours,to_char(r.finished_at AT TIME ZONE 'Asia/Yekaterinburg','DD.MM.YYYY HH24:MI') AS finished,r.address,r.comment,b.phone_lookup IS NOT NULL AS blocked,
      COALESCE(r.phone_ciphertext,u.phone_ciphertext) AS encrypted FROM service_requests r
      LEFT JOIN users u ON u.id=r.user_id LEFT JOIN blocked_phones b ON b.phone_lookup=r.phone_lookup
      ORDER BY r.id DESC`);
    res.json({today,hours,requests:rows.map(({encrypted,...r})=>({...r,phone:decryptPhone(encrypted)}))});
  });
  app.post('/api/admin/hours',async (req,res)=>{
    const {machine,day,hours,previous} = req.body;
    const date = new Date(day+'T00:00:00Z');
    if (!machines.includes(machine) || !Number.isFinite(+date) || date.toISOString().slice(0,10)!==day ||
        day<now().slice(0,10) || !Array.isArray(hours) || hours.length>24 ||
        hours.some(h=>!Number.isInteger(h)||h<0||h>23) || new Set(hours).size!==hours.length)
      fail(400,'Проверьте дату и часы.');
    await transaction(async db=>{
      const {rows} = await db.query('SELECT hour,request_id FROM work_hours WHERE machine=$1 AND day=$2 ORDER BY hour',[machine,day]);
      if (JSON.stringify(previous)!==JSON.stringify(rows.map(r=>r.hour)) ||
          rows.some(r=>r.request_id && !hours.includes(r.hour)))
        fail(409,'Расписание изменилось или час уже занят. Обновите данные.');
      await db.query('DELETE FROM work_hours WHERE machine=$1 AND day=$2 AND request_id IS NULL',[machine,day]);
      await db.query(`INSERT INTO work_hours(machine,day,hour) SELECT $1,$2,unnest($3::smallint[])
        ON CONFLICT DO NOTHING`,[machine,day,hours]);
    });
    res.json({ok:true});
  });
  app.post('/api/admin/request/delete',async (req,res)=>{
    const {id,status}=req.body;
    await transaction(db=>deleteRequest(db,id,status));
    if (bot) void bot.cleanup().catch(()=>console.warn('Telegram cleanup deferred'));
    res.json({ok:true});
  });
  app.post('/api/admin/request',async (req,res)=>{
    const {id,status,blocked} = req.body;
    if (!/^\d{1,18}$/.test(id)) fail(400,'Проверьте номер заявки.');
    const changed = await transaction(async db=>{
      if (typeof blocked!=='boolean') return changeStatus(db,id,status);
      await db.query(blocked
        ? 'INSERT INTO blocked_phones SELECT phone_lookup FROM service_requests WHERE id=$1 ON CONFLICT DO NOTHING'
        : 'DELETE FROM blocked_phones WHERE phone_lookup=(SELECT phone_lookup FROM service_requests WHERE id=$1)',[id]);
    });
    if (changed && bot) void bot.sync(id).catch(()=>console.warn('Telegram status update failed'));
    res.json({ok:true});
  });
}
