import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';

import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

const root=await mkdtemp(join(tmpdir(),'rental-tests-'));
const port=randomInt(18000,30000);
const server=spawn(process.execPath,['backend/server.js','--local-demo'],{
  env:{...process.env,PORT:String(port),RENTAL_DEMO_DIR:root},stdio:['ignore','pipe','inherit']
});
const base='http://127.0.0.1:'+port+'/api/';
try {
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('API stopped');})]);
  const account = {phone: '7000' + randomInt(1000000,10000000), password: randomBytes(16).toString('hex')};
  let cookie = '';
  async function check(path, status, data) {
    const response = await fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: {'Content-Type':'application/json','X-Rental-Admin':'1', cookie},
      body: JSON.stringify(data)
    });
    const result = await response.json().catch(()=>({}));
    assert.equal(response.status,status,path + ' ' + response.status + ' ' + (result.error || ''));
    if (response.status === 200 && response.headers.has('set-cookie')) {
      cookie = response.headers.get('set-cookie').split(';')[0];
    }
    console.log(path,status);
    return result;
  }
  assert.equal((await check('health',200)).demo,true,'Requires local demo API');
  await check('admin/data',401);
  await check('admin/login',401,{password:'wrong'});
  await check('admin/login',200,{password:await readFile(join(root,'admin-password.txt'),'utf8')});
  const adminCookie=cookie;
  const date='2099-12-01';
  const schedule={machine:'tractor',day:date,hours:[12,13,14,15,16],previous:[]};
  await check('admin/hours',200,schedule);
  await check('admin/hours',409,schedule);
  await check('admin/hours',200,{...schedule,machine:'kamaz',hours:[12,16]});
  cookie='';
  await check('account',401);
  await check('account/name',401,{name:'Тест'});
  await check('requests',401,{});
  const {demoCode} = await check('auth/register/start',200,account);
  assert.match(demoCode,/^[0-9]{6}$/);
  const verify = {phone:account.phone, code:demoCode};
  await check('auth/register/verify',400,{...verify,code:'000000'});
  await check('auth/register/verify',200,verify);
  await check('auth/me',200);
  await check('account/name',400,{name:'x'.repeat(61)});
  await check('account/name',200,{name:'  Иван   Тестов '});
  assert.equal((await check('auth/me',200)).name,'Иван Тестов');
  const order = {service:'Трактор',address:'Тестовый адрес 1',date,time:'12:00',duration:2};
  await check('admin/data',401);
  await check('requests',400,{...order,duration:1});
  await check('requests',409,{...order,time:'11:00'});
  const combo={...order,service:'Совместная работа — трактор и КамАЗ'};
  await check('requests',409,combo);
  const booked=await check('requests',201,order);
  await check('requests',409,order);
  await check('requests/guest/start',429,{...order,service:'КамАЗ — доставка песка с карьера',duration:1,phone:account.phone});
  await check('auth/logout',204,{});
  await check('auth/me',401);
  await check('auth/login',401,{...account,password:'wrong'});
  await check('auth/login',200,account);
  await check('auth/me',200);
  await check('auth/logout',204,{});

  const guest = {...order,time:'14:00',phone:'7000'+randomInt(1000000,10000000)};
  const start = 'requests/guest/start', confirm = 'requests/guest/verify';
  await check(start,400,{...guest,website:'bot'});
  await check(start,400,{...guest,date:'2020-01-01'});
  const {demoCode:code} = await check(start,200,guest);
  assert.match(code,/^[0-9]{6}$/);
  await check('auth/register/verify',400,{phone:guest.phone,code});
  await check(confirm,400,{...guest,code:'000000'});
  await check(confirm,400,{...guest,code,address:'Другой адрес'});
  const guestBooking=await check(confirm,201,{...guest,code});
  const deletion={id:guestBooking.requestId,status:'new'};
  await check('admin/request/delete',401,deletion);
  await check(confirm,400,{...guest,code});
  await check('auth/me',401);
  await check(start,409,guest);
  await check('auth/register/start',429,{...account,phone:guest.phone});
  await check('auth/login',401,{...account,phone:guest.phone});
  cookie=adminCookie;
  await check('admin/hours',409,{...schedule,previous:schedule.hours,hours:[]});
  await check('admin/request',200,{id:booked.requestId,status:'cancelled'});
  const available=await check('availability',200);
  assert.deepEqual(available.filter(r=>r.machine==='tractor').map(r=>r.hour),[12,13,16]);
  const managerSession=cookie;
  await check('auth/login',200,account);
  const profile=await check('account',200);
  assert.equal(profile.phone,'+'+account.phone);
  assert.equal(profile.name,'Иван Тестов');
  assert.deepEqual(profile.orders.map(r=>String(r.id)),[String(booked.requestId)]);
  assert.equal(profile.orders[0].status,'cancelled');
  const oneHour={...combo,duration:1};
  const responses=await Promise.all([oneHour,{...oneHour,service:'КамАЗ — доставка песка с карьера'}].map(body=>
    fetch(base+'requests',{method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(body)})));
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  cookie=managerSession;
  if(responses[0].status===201) await check('admin/request',409,{id:booked.requestId,status:'confirmed'});
  await check('admin/request/delete',409,{...deletion,status:'confirmed'});
  await check('admin/request/delete',200,deletion);
  await check('admin/request/delete',404,deletion);
  const reopened=await check('availability',200);
  assert.deepEqual(reopened.filter(r=>r.machine==='tractor' && [14,15].includes(r.hour)).map(r=>r.hour),[14,15]);
  await check('admin/logout',200,{});
  await check('admin/data',401);
} finally {
  if(server.exitCode===null && server.signalCode===null) {
    const finished=once(server,'exit');
    server.kill();
    await finished;
  }
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
