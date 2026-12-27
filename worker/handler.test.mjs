import assert from 'node:assert/strict';
import worker from './index.js';

const TEST_PASS = 'test-pass';

function memLedger(initial) {
  const store = { history: initial == null ? null : initial };
  return {
    async get(key, opts) {
      const raw = store[key];
      if (raw == null) return null;
      if (opts && opts.type === 'json') return typeof raw === 'string' ? JSON.parse(raw) : raw;
      return typeof raw === 'string' ? raw : JSON.stringify(raw);
    },
    async put(key, value) {
      store[key] = value;
    },
    dump() {
      return store.history;
    }
  };
}

function sampleLedger() {
  return {
    app: 'gdy-score',
    version: 2,
    rooms: {
      '398648': {
        code: '398648',
        name: '别人桌',
        players: [
          { id: 'p1', name: '小吴', avatar: 'penguin', profileId: 'mem_xiaowu' },
          { id: 'p2', name: '小丽', avatar: 'hedgehog', profileId: 'mem_xiaoli' }
        ],
        rounds: [{ idx: 1, at: 1, rid: '398648-1-1' }],
        history: []
      },
      '738279': {
        code: '738279',
        name: '常玩四人',
        players: [
          { id: 'p1', name: '定定', avatar: 'lion', profileId: 'mem_dingding' },
          { id: 'p2', name: '夹子', avatar: 'panda', profileId: 'mem_jiazi' },
          { id: 'p3', name: '小丽', avatar: 'hedgehog', profileId: 'mem_xiaoli' },
          { id: 'p4', name: '小吴', avatar: 'penguin', profileId: 'mem_xiaowu' }
        ],
        rounds: [{ idx: 1, at: 2, rid: '738279-1-2' }],
        history: []
      }
    },
    deleted: { rids: {}, rooms: {} }
  };
}

function envWith(ledger) {
  return { PLAYER_PASSWORD: TEST_PASS, LEDGER: memLedger(ledger) };
}

const ENV = envWith(sampleLedger());

function req(method, path, body, headers) {
  return new Request('https://example.workers.dev' + path, {
    method: method,
    headers: Object.assign({ Origin: 'https://yvonnewll.github.io' }, headers || {}),
    body: body == null ? undefined : body
  });
}

async function login(name, password, env) {
  const res = await worker.fetch(req('POST', '/login', JSON.stringify({ name: name, password: password }), { 'Content-Type': 'application/json' }), env || ENV);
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
  const ok = await login('定定', TEST_PASS);
  const res = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + ok.data.token }), ENV);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(Object.keys(data.ledger.rooms).sort(), ['738279']);
  assert.equal(data.ledger.rooms['398648'], undefined);
}

{
  const ok = await login('小丽', TEST_PASS);
  const res = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + ok.data.token }), ENV);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(Object.keys(data.ledger.rooms).sort(), ['398648', '738279']);
}

{
  const store = memLedger(sampleLedger());
  const env = { PLAYER_PASSWORD: TEST_PASS, LEDGER: store };
  const ok = await login('定定', TEST_PASS, env);
  const incoming = sampleLedger();
  incoming.rooms['738279'].rounds.push({ idx: 2, at: 3, rid: '738279-2-3' });
  const res = await worker.fetch(req('POST', '/ledger', JSON.stringify({ ledger: incoming }), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + ok.data.token
  }), env);
  assert.equal(res.status, 200);
  const saved = typeof store.dump() === 'string' ? JSON.parse(store.dump()) : store.dump();
  const ledger = saved.ledger || saved;
  assert.equal(ledger.rooms['738279'].rounds.length, 2);
  assert.equal(ledger.rooms['398648'].rounds.length, 1);
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ pins: { '1': 'ABCD' }, ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), {});
  assert.equal(res.status, 503);
}

console.log('handler tests passed');
