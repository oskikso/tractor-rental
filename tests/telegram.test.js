import test from 'node:test';
import assert from 'node:assert/strict';
import {createBot} from '../backend/telegram.js';

test('Private manager chat only, stale buttons cannot overwrite status',async()=>{
  const sent=[];
  const request={id:1,status:'new',service:'Трактор',day:'2099-01-02',time:'09:00',duration:2};
  let writes=0;
  const pool={async query(sql,args){
    if(sql.startsWith('UPDATE service_requests')) {writes++;request.status=args[1];}
    return {rows:[request]};
  }};
  const bot=createBot({token:'test',chat:'42',pool,transaction:f=>f(pool),
    transport:async (url,options)=>{
      sent.push(JSON.parse(options.body));
      return {ok:true,json:async()=>({ok:true,result:true})};
    }});
  const message={chat:{type:'private',id:42},message_id:7,from:{id:42},text:'/start'};
  const click=(id,data)=>bot.handle({callback_query:{id:'cb',message,from:{id},data}});
  await bot.handle({message:{...message,chat:{type:'group',id:42}}});
  await click(10,'1:new:confirmed');
  assert.equal(sent.length,0);
  assert.equal(writes,0);
  await bot.handle({message});
  await bot.order(1);
  assert.equal(sent[1].chat_id,'42');
  assert.match(sent[1].text,/Трактор/);
  await click(42,'1:new:confirmed');
  await click(42,'1:new:cancelled');
  assert.equal(writes,1);
  assert.equal(request.status,'confirmed');
});

test('Guest and account phones are marked for calling in new and edited cards',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFile}=await import('node:fs/promises');
  const pool=new PGlite();
  t.after(()=>pool.close());
  await pool.exec(await readFile(new URL('../backend/schema.sql',import.meta.url),'utf8'));
  await pool.exec(`INSERT INTO users(phone_lookup,phone_ciphertext,password_hash) VALUES('a','account','test');
    INSERT INTO service_requests(user_id,service,phone_lookup,phone_ciphertext)
    VALUES(1,'Трактор','a',NULL),(NULL,'Трактор','b','guest')`);
  const numbers={account:'+70000000001',guest:'+70000000002'};
  const bot=createBot({token:'test',chat:'42',pool,decryptPhone:key=>numbers[key],
    transport:async (_,options)=>({ok:true,json:async()=>({ok:true,result:JSON.parse(options.body)})})});
  for(const [id,phone] of [[1,numbers.account],[2,numbers.guest]]) {
    for(const messageId of [undefined,77]) {
      const card=await bot.order(id,messageId);
      const [entity]=card.entities;
      assert.equal(entity.type,'phone_number');
      assert.equal(card.text.slice(entity.offset,entity.offset+entity.length),phone);
      assert.equal(card.chat_id,'42');
    }
  }
});

test('Admin edits persist across restarts, refresh every copy and recover deleted cards',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFile}=await import('node:fs/promises');
  const {calendar}=await import('../backend/calendar.js');
  const pool=new PGlite();
  t.after(()=>pool.close());
  await pool.exec(await readFile(new URL('../backend/schema.sql',import.meta.url),'utf8'));
  await pool.exec("INSERT INTO service_requests(service,phone_lookup) VALUES('Трактор','a'),('КамАЗ','b')");
  const calls=[];
  let next=100, failure;
  const config={token:'123:test',chat:'42',pool,transport:async (url,options)=>{
    const payload=JSON.parse(options.body);
    calls.push({method:url.split('/').pop(),...payload});
    if (failure) return {ok:false,json:async()=>failure};
    return {ok:true,json:async()=>({ok:true,result:{message_id:payload.message_id||next++}})};
  }};
  const original=createBot(config);
  await original.order(1);
  await original.order(1);
  await original.order(2);
  calls.length=0;
  const bot=createBot(config);
  let request,delivery;
  const app={get(){},use(){},post(path,handler){if(path==='/api/admin/request')request=handler;}};
  calendar(app,{pool,transaction:f=>pool.transaction(f),bot:{sync:id=>(delivery=bot.sync(id))}});
  await request({body:{id:'1',status:'confirmed'}},{json(){}});
  await delivery;
  assert.deepEqual(calls.map(c=>c.message_id),[101,100]);
  for(const card of calls) {
    assert.equal(card.method,'editMessageText');
    assert.match(card.text,/Подтверждена/);
    assert.equal(card.reply_markup.inline_keyboard[0][0].callback_data,'1:confirmed:in_progress');
  }
  await pool.exec("UPDATE service_requests SET status='cancelled' WHERE id=2");
  failure={error_code:503};
  await assert.rejects(bot.sync(2));
  failure=null;
  await bot.retryStale();
  assert.equal(calls.at(-1).message_id,102);
  assert.equal(calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data,'2:cancelled:remove');
  await pool.exec("UPDATE service_requests SET status='spam' WHERE id=2");
  failure={error_code:400,description:'Bad Request: message to edit not found'};
  const replacement=createBot({...config,transport:(url,opts)=>{
    if(url.endsWith('/sendMessage')) failure=null;
    return config.transport(url,opts);
  }});
  await replacement.sync(2);
  assert.equal(calls.at(-1).method,'sendMessage');
  assert.match(calls.at(-1).text,/Спам/);
  const count=calls.length;
  await replacement.sync(2);
  assert.equal(calls.length,count);
});

test('Confirmed Telegram deletion releases hours and retries cleanup of all copies',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFile}=await import('node:fs/promises');
  const pool=new PGlite();
  t.after(()=>pool.close());
  await pool.exec(await readFile(new URL('../backend/schema.sql',import.meta.url),'utf8'));
  await pool.exec(`INSERT INTO service_requests(service,phone_lookup) VALUES('Трактор','a');
    INSERT INTO work_hours VALUES('tractor','2099-01-01',12,1),('tractor','2099-01-01',13,1)`);
  const calls=[];
  let next=20,offline=true;
  const config={token:'123:test',chat:'42',pool,transaction:f=>pool.transaction(f),
    transport:async (url,options)=>{
      const payload=JSON.parse(options.body),method=url.split('/').pop();
      calls.push({method,...payload});
      if(method==='deleteMessage' && payload.message_id===20 && offline) throw new Error('offline');
      if(method==='deleteMessage' && payload.message_id===21)
        return {ok:false,json:async()=>({error_code:400,description:"Bad Request: message can't be deleted"})};
      return {ok:true,json:async()=>({ok:true,result:{message_id:payload.message_id||next++}})};
    }};
  const bot=createBot(config);
  await bot.order(1);
  await bot.order(1);
  const click=(data,reply_markup,from=42)=>bot.handle({callback_query:{
    id:'test',from:{id:from},data,message:{chat:{type:'private',id:42},message_id:20,reply_markup}
  }});
  await click('1:new:remove');
  const buttons=calls.at(-1).reply_markup;
  await click('1:new:keep',buttons);
  await click('1:new:erase',buttons,99);
  await click('1:new:erase');
  assert.equal((await pool.query('SELECT id FROM service_requests')).rows.length,1);
  await click('1:new:remove');
  await click('1:new:erase',calls.at(-1).reply_markup);
  assert.equal((await pool.query('SELECT id FROM service_requests')).rows.length,0);
  assert.equal((await pool.query('SELECT hour FROM work_hours WHERE request_id IS NULL')).rows.length,2);
  assert.equal((await pool.query('SELECT message_id FROM telegram_cleanup')).rows.length,1);
  assert.ok(calls.some(c=>c.method==='editMessageText' && c.message_id===21 && c.text==='Заявка удалена.'));
  offline=false;
  await createBot(config).retryStale();
  assert.equal((await pool.query('SELECT message_id FROM telegram_cleanup')).rows.length,0);
});

test('Early finish via manager or Telegram reopens only future whole hours in Nyagan',async t=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const {readFile}=await import('node:fs/promises');
  const {calendar,checkHours}=await import('../backend/calendar.js');
  const pool=new PGlite();
  t.after(()=>pool.close());
  await pool.exec(await readFile(new URL('../backend/schema.sql',import.meta.url),'utf8'));
  const day='2030-01-03';
  t.mock.method(Date,'now',()=>Date.parse(day+'T08:20:00Z')); // 13:20 local
  const transaction=f=>pool.transaction(f);
  const routes={};
  const app={get(path,f){routes[path]=f;},post(path,f){routes[path]=f;},use(){}};
  calendar(app,{pool,transaction,decryptPhone:()=>'+70000000000'});
  const sent=[];
  const bot=createBot({token:'123:test',chat:'42',pool,transaction,transport:async (_,options)=>{
    sent.push(JSON.parse(options.body));
    return {ok:true,json:async()=>({ok:true,result:true})};
  }});
  for(const viaBot of [false,true]){
    const machines=viaBot?['tractor','kamaz']:['tractor'];
    const service=viaBot?'Совместная работа — трактор и КамАЗ':'Трактор';
    await pool.exec('DELETE FROM work_hours; DELETE FROM service_requests');
    const {rows:[{id}]}=await pool.query(`INSERT INTO service_requests
      (service,desired_date,desired_time,duration,status,phone_lookup)
      VALUES($1,$2,'12:00',4,'in_progress','a') RETURNING id`,[service,day]);
    for(const machine of machines) await pool.query(`INSERT INTO work_hours(machine,day,hour,request_id)
      SELECT $1,$2,generate_series(12,15),$3`,[machine,day,id]);
    const res={json(value){this.body=value;}};
    async function get(path){await routes[path]({},res);return res.body;}
    if(viaBot){
      await bot.handle({callback_query:{id:'cb',from:{id:42},data:id+':in_progress:completed',
        message:{chat:{type:'private',id:42},message_id:7}}});
      assert.match(sent.at(-1).text,/13:20 · Освобождено 2 ч/);
    } else await routes['/api/admin/request']({body:{id,status:'completed'}},res);
    const data=await get('/api/admin/data');
    assert.equal(data.requests[0].released_hours,2);
    assert.equal(data.requests[0].duration,4);
    assert.equal(data.hours.filter(h=>h.booking).length,2*machines.length);
    const slots=await get('/api/availability');
    for(const m of machines) assert.deepEqual(slots.filter(s=>s.machine===m).map(s=>s.hour),[14,15]);
    const {rows:[next]}=await pool.query("INSERT INTO service_requests(service,phone_lookup) VALUES($1,'b') RETURNING id",[service]);
    await transaction(db=>checkHours(db,[service,null,day,'14:00',null,2],next.id));
    await routes['/api/admin/request']({body:{id,status:'completed'}},res);
    assert.deepEqual(await get('/api/availability'),[]);
  }
});
