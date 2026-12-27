import assert from 'node:assert/strict';
import worker from './index.js';

const TEST_PASS = '66668888';
const LEGACY_PASS = '666888';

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
  return { PLAYER_PASSWORD: 'session-secret', LEDGER: memLedger(ledger) };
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

async function register(name, password, env) {
  const res = await worker.fetch(req('POST', '/register', JSON.stringify({ name: name, password: password }), { 'Content-Type': 'application/json' }), env || ENV);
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
  const missing = await login('', TEST_PASS);
  assert.equal(missing.res.status, 400);
  assert.equal(missing.data.error, '请填写用户名');
}

{
  const unknown = await login('路人', TEST_PASS);
  assert.equal(unknown.res.status, 401);
  assert.equal(unknown.data.error, '用户名或密码不对');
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
  }), { PLAYER_PASSWORD: 'session-secret' });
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
  const env = { PLAYER_PASSWORD: 'session-secret', LEDGER: store };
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

{
  const env = envWith(sampleLedger());
  const badPass = await register('阿强', '123456', env);
  assert.equal(badPass.res.status, 400);
  assert.equal(badPass.data.error, '密码必须是 66668888 才能注册');
}

{
  const env = envWith(sampleLedger());
  const taken = await register('定定', TEST_PASS, env);
  assert.equal(taken.res.status, 409);
}

{
  const env = envWith(sampleLedger());
  const created = await register('阿强', TEST_PASS, env);
  assert.equal(created.res.status, 200);
  assert.equal(created.data.ok, true);
  assert.equal(created.data.name, '阿强');
  const empty = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + created.data.token }), env);
  assert.equal(empty.status, 200);
  const emptyData = await empty.json();
  assert.deepEqual(Object.keys(emptyData.ledger.rooms), []);

  const incoming = sampleLedger();
  incoming.rooms['555555'] = {
    code: '555555',
    name: '阿强的新桌',
    players: [
      { id: 'p1', name: '阿强', avatar: 'spade-ace' },
      { id: 'p2', name: '定定', avatar: 'lion', profileId: 'mem_dingding' }
    ],
    rounds: [{ idx: 1, at: 9, rid: '555555-1-9' }],
    history: []
  };
  const written = await worker.fetch(req('POST', '/ledger', JSON.stringify({ ledger: incoming }), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + created.data.token
  }), env);
  assert.equal(written.status, 200);
  const writtenData = await written.json();
  assert.equal(!!writtenData.ledger.rooms['555555'], true);
  assert.equal(writtenData.ledger.rooms['738279'], undefined);

  const ding = await login('定定', TEST_PASS, env);
  const dingRead = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + ding.data.token }), env);
  const dingData = await dingRead.json();
  assert.equal(!!dingData.ledger.rooms['555555'], true);
  assert.equal(!!dingData.ledger.rooms['738279'], true);
  assert.equal(dingData.ledger.rooms['398648'], undefined);
}

{
  const env = envWith(sampleLedger());
  const jia = await login('夹子', TEST_PASS, env);
  const res = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + jia.data.token }), env);
  const data = await res.json();
  assert.deepEqual(Object.keys(data.ledger.rooms).sort(), ['738279']);
}

{
  const env = envWith(sampleLedger());
  const seeded = await login('定定', TEST_PASS, env);
  assert.equal(seeded.res.status, 200);
  const store = env.LEDGER;
  const packed = JSON.parse(await store.get('users'));
  packed.users['定定'].passwordHash = await passwordHash('定定', LEGACY_PASS);
  packed.users['夹子'].passwordHash = await passwordHash('夹子', LEGACY_PASS);
  packed.users['小丽'].passwordHash = await passwordHash('小丽', LEGACY_PASS);
  packed.users['小吴'].passwordHash = await passwordHash('小吴', LEGACY_PASS);
  await store.put('users', JSON.stringify(packed));
  const historyBefore = store.dump();
  const migrated = await login('定定', TEST_PASS, env);
  assert.equal(migrated.res.status, 200);
  assert.equal(migrated.data.ok, true);
  const legacyRejected = await login('夹子', LEGACY_PASS, env);
  assert.equal(legacyRejected.res.status, 401);
  const xiaoli = await login('小丽', TEST_PASS, env);
  assert.equal(xiaoli.res.status, 200);
  const xiaowu = await login('小吴', TEST_PASS, env);
  assert.equal(xiaowu.res.status, 200);
  const historyAfter = store.dump();
  assert.equal(historyAfter, historyBefore);
  const read = await worker.fetch(req('GET', '/ledger', null, { Authorization: 'Bearer ' + migrated.data.token }), env);
  const data = await read.json();
  assert.equal(!!data.ledger.rooms['738279'], true);
}

async function passwordHash(name, password) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(name || '') + ':' + String(password || '')));
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

console.log('handler tests passed');
