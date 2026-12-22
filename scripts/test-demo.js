import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';

const base = 'http://localhost:5173/api/';
const account = {phone: '7000' + randomInt(1000000,10000000), password: randomBytes(16).toString('hex')};
let cookie = '';
async function check(path, status, data) {
  const response = await fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: {'Content-Type':'application/json', cookie},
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
await check('requests',401,{});
const {demoCode} = await check('auth/register/start',200,account);
assert.match(demoCode,/^[0-9]{6}$/);
const verify = {phone:account.phone, code:demoCode};
await check('auth/register/verify',400,{...verify,code:'000000'});
await check('auth/register/verify',200,verify);
await check('auth/me',200);
await check('requests',201,{service:'Трактор',comment:'Тест'});
await check('auth/logout',204,{});
await check('auth/me',401);
await check('auth/login',401,{...account,password:'wrong'});
await check('auth/login',200,account);
await check('auth/me',200);
await check('auth/logout',204,{});
