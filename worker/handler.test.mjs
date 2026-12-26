import assert from 'node:assert/strict';
import worker from './index.js';

const TEST_PASS = 'test-pass';
const ENV = { PLAYER_PASSWORD: TEST_PASS, GITHUB_TOKEN: 'x' };

function req(method, path, body, headers) {
  return new Request('https://example.workers.dev' + path, {
    method: method,
    headers: Object.assign({ Origin: 'https://yvonnewll.github.io' }, headers || {}),
    body: body == null ? undefined : body
  });
}

async function login(name, password) {
  const res = await worker.fetch(req('POST', '/login', JSON.stringify({ name: name, password: password }), { 'Content-Type': 'application/json' }), ENV);
  return { res: res, data: await res.json() };
}

{
  const res = await worker.fetch(req('GET', '/'), {});
  assert.equal(res.status, 401);
}

{
  const res = await worker.fetch(req('POST', '/secret', JSON.stringify({ ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), ENV);
  assert.equal(res.status, 404);
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ path: 'README.md', ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), ENV);
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.equal(data.error, '拒绝任意文件写入');
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), ENV);
  assert.equal(res.status, 401);
  const data = await res.json();
  assert.equal(data.error, '请先登录');
}

{
  const bad = await login('定定', 'wrong');
  assert.equal(bad.res.status, 401);
  assert.equal(bad.data.error, '密码不对');
}

{
  const names = ['定定', '夹子', '小丽', '小吴'];
  for (const name of names) {
    const ok = await login(name, TEST_PASS);
    assert.equal(ok.res.status, 200);
    assert.equal(ok.data.ok, true);
    assert.equal(ok.data.name, name);
    assert.equal(typeof ok.data.token, 'string');
  }
}

{
  const ok = await login('定定', TEST_PASS);
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ ledger: { app: 'gdy-score', rooms: {} } }), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + ok.data.token
  }), { PLAYER_PASSWORD: TEST_PASS });
  assert.equal(res.status, 503);
}

{
  const res = await worker.fetch(req('GET', '/ledger'), ENV);
  assert.equal(res.status, 401);
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ pins: { '1': 'ABCD' }, ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), {});
  assert.equal(res.status, 503);
}

console.log('handler tests passed');
