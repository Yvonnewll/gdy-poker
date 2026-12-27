import { looksLikeArbitraryWrite, isLedgerShape, mergeLoggedInWrite, filterLedgerForPlayer, canonicalName, CANON_MEMBERS, emptyLedger } from './merge.js';

var MAX_BODY = 900000;
var SESSION_MS = 180 * 24 * 60 * 60 * 1000;
var LEDGER_KEY = 'history';
var USERS_KEY = 'users';
var REGISTER_PASSWORD = '66668888';
var LEGACY_REGISTER_PASSWORD = '666888';
var DEFAULT_USERS = [
  { name: '定定', id: 'mem_dingding', avatar: 'lion' },
  { name: '夹子', id: 'mem_jiazi', avatar: 'panda' },
  { name: '小丽', id: 'mem_xiaoli', avatar: 'hedgehog' },
  { name: '小吴', id: 'mem_xiaowu', avatar: 'penguin' }
];

function envOr(env, key, fallback) {
  var v = env && env[key];
  return (v == null || v === '') ? fallback : String(v);
}

function allowedOrigins(env) {
  var raw = envOr(env, 'ALLOWED_ORIGINS', 'https://yvonnewll.github.io,http://127.0.0.1:8765,http://localhost:8765,http://127.0.0.1:8080,http://localhost:8080');
  return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

function originAllowed(origin, env) {
  if (!origin) return false;
  if (allowedOrigins(env).indexOf(origin) !== -1) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function corsHeaders(request, env) {
  var origin = request.headers.get('Origin') || '';
  var headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (originAllowed(origin, env)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(data, status, extra) {
  var headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {});
  return new Response(JSON.stringify(data), { status: status || 200, headers: headers });
}

function b64ToUtf8(b64) {
  var bin = atob(String(b64 || '').replace(/\s/g, ''));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function utf8ToB64(str) {
  var bytes = new TextEncoder().encode(str);
  var bin = '';
  for (var i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function timingSafeEqual(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length) return false;
  var out = 0;
  for (var i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

async function sha256Hex(text) {
  var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function hmacHex(secret, text) {
  var key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  var sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(text || '')));
  return Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function sessionSecret(env) {
  return envOr(env, 'PLAYER_PASSWORD', '');
}

function normalizeUserName(raw) {
  var name = canonicalName(raw);
  if (!name) return '';
  if (name.length > 16) return '';
  if (/[\s<>&"'\\/]/.test(name)) return '';
  return name;
}

async function passwordHash(name, password) {
  return sha256Hex(String(name || '') + ':' + String(password || ''));
}

function defaultMember(name) {
  var canon = CANON_MEMBERS[name];
  if (canon) return { id: canon.id, avatar: canon.avatar };
  return { id: 'mem_' + name, avatar: 'spade-ace' };
}

async function readUsers(env) {
  if (!env.LEDGER) {
    var missing = new Error('store_missing');
    missing.status = 503;
    throw missing;
  }
  var raw = await env.LEDGER.get(USERS_KEY, { type: 'json' });
  if (raw && raw.users && typeof raw.users === 'object') {
    if (await migrateLegacyPasswords(raw)) await writeUsers(env, raw);
    return raw;
  }
  var users = {};
  for (var i = 0; i < DEFAULT_USERS.length; i++) {
    var u = DEFAULT_USERS[i];
    users[u.name] = {
      name: u.name,
      id: u.id,
      avatar: u.avatar,
      passwordHash: await passwordHash(u.name, REGISTER_PASSWORD),
      seeded: true,
      createdAt: Date.now()
    };
  }
  var packed = { users: users };
  await env.LEDGER.put(USERS_KEY, JSON.stringify(packed));
  return packed;
}

async function writeUsers(env, packed) {
  await env.LEDGER.put(USERS_KEY, JSON.stringify(packed));
}

async function migrateLegacyPasswords(packed) {
  var changed = false;
  var names = Object.keys(packed.users || {});
  for (var i = 0; i < names.length; i++) {
    var user = packed.users[names[i]];
    if (!user || !user.name) continue;
    var legacyHash = await passwordHash(user.name, LEGACY_REGISTER_PASSWORD);
    if (user.passwordHash === legacyHash) {
      user.passwordHash = await passwordHash(user.name, REGISTER_PASSWORD);
      changed = true;
    }
  }
  return changed;
}

async function findUser(env, rawName) {
  var name = normalizeUserName(rawName);
  if (!name) return null;
  var packed = await readUsers(env);
  return packed.users[name] || null;
}

async function makeToken(env, name) {
  var exp = Date.now() + SESSION_MS;
  var payload = name + '|' + exp;
  var sig = await hmacHex(sessionSecret(env), payload);
  return utf8ToB64(payload) + '.' + sig;
}

async function readSession(request, env, body) {
  if (!sessionSecret(env)) return { ok: false, status: 503, error: '登录服务未配置' };
  var header = request.headers.get('Authorization') || '';
  var token = '';
  if (header.indexOf('Bearer ') === 0) token = header.slice(7).trim();
  else if (body && body.token) token = String(body.token);
  if (!token) return { ok: false, status: 401, error: '请先登录' };
  var parts = token.split('.');
  if (parts.length !== 2) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  var payload;
  try { payload = b64ToUtf8(parts[0]); } catch (e) { return { ok: false, status: 401, error: '登录已失效，请重新登录' }; }
  var cut = payload.lastIndexOf('|');
  if (cut < 1) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  var name = normalizeUserName(payload.slice(0, cut));
  var exp = Number(payload.slice(cut + 1));
  if (!name || !exp || Date.now() > exp) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  var expect = await hmacHex(sessionSecret(env), name + '|' + exp);
  if (!timingSafeEqual(expect, parts[1])) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  try {
    var user = await findUser(env, name);
    if (!user) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  } catch (e) {
    return { ok: false, status: 503, error: '登录服务未配置' };
  }
  return { ok: true, name: name, token: token };
}

function unpackStore(raw) {
  if (raw == null || raw === '') return { rev: 0, ledger: emptyLedger() };
  var packed = raw;
  if (typeof raw === 'string') {
    try { packed = JSON.parse(raw); } catch (e) {
      var bad = new Error('ledger_parse');
      bad.status = 502;
      throw bad;
    }
  }
  if (packed && packed.ledger && isLedgerShape(packed.ledger)) {
    return { rev: Number(packed.rev) || 0, ledger: packed.ledger };
  }
  if (isLedgerShape(packed)) return { rev: 0, ledger: packed };
  var shape = new Error('ledger_shape');
  shape.status = 502;
  throw shape;
}

async function readRemote(env) {
  if (!env.LEDGER) {
    var missing = new Error('store_missing');
    missing.status = 503;
    throw missing;
  }
  var raw = await env.LEDGER.get(LEDGER_KEY, { type: 'json' });
  return unpackStore(raw);
}

async function writeRemote(env, ledger, expectedRev) {
  if (!env.LEDGER) {
    var missing = new Error('store_missing');
    missing.status = 503;
    throw missing;
  }
  var body = JSON.stringify(ledger);
  if (body.length > MAX_BODY) {
    var tooBig = new Error('ledger_too_large');
    tooBig.status = 413;
    throw tooBig;
  }
  var current = await readRemote(env);
  if (expectedRev != null && current.rev !== expectedRev) {
    var conflict = new Error('ledger_conflict');
    conflict.status = 409;
    throw conflict;
  }
  await env.LEDGER.put(LEDGER_KEY, JSON.stringify({ rev: (current.rev || 0) + 1, ledger: ledger }));
}

async function parseJsonBody(request, limit) {
  var ctype = request.headers.get('Content-Type') || '';
  if (ctype.indexOf('application/json') === -1) return { ok: false, status: 415, error: '只接受 JSON' };
  var raw = await request.text();
  if (!raw || raw.length > (limit || 4000)) return { ok: false, status: 413, error: '请求过大或为空' };
  try { return { ok: true, body: JSON.parse(raw) }; } catch (e) { return { ok: false, status: 400, error: 'JSON 解析失败' }; }
}

async function handleLogin(request, env) {
  var cors = corsHeaders(request, env);
  if (!sessionSecret(env)) return json({ ok: false, error: '登录服务未配置' }, 503, cors);
  if (!env.LEDGER) return json({ ok: false, error: '登录服务未配置' }, 503, cors);
  var parsed = await parseJsonBody(request, 4000);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, cors);
  var name = normalizeUserName(parsed.body && parsed.body.name);
  var password = String((parsed.body && parsed.body.password) || '');
  if (!name) return json({ ok: false, error: '请填写用户名' }, 400, cors);
  if (!password) return json({ ok: false, error: '请填写密码' }, 400, cors);
  var user;
  try { user = await findUser(env, name); } catch (e) { return json({ ok: false, error: '登录服务未配置' }, 503, cors); }
  if (!user) return json({ ok: false, error: '用户名或密码不对' }, 401, cors);
  var gotHash = await passwordHash(user.name, password);
  if (!timingSafeEqual(user.passwordHash, gotHash)) return json({ ok: false, error: '密码不对' }, 401, cors);
  var token = await makeToken(env, user.name);
  return json({ ok: true, name: user.name, token: token }, 200, cors);
}

async function handleRegister(request, env) {
  var cors = corsHeaders(request, env);
  if (!sessionSecret(env)) return json({ ok: false, error: '登录服务未配置' }, 503, cors);
  if (!env.LEDGER) return json({ ok: false, error: '登录服务未配置' }, 503, cors);
  var parsed = await parseJsonBody(request, 4000);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, cors);
  var name = normalizeUserName(parsed.body && parsed.body.name);
  var password = String((parsed.body && parsed.body.password) || '');
  if (!name) return json({ ok: false, error: '请填写用户名' }, 400, cors);
  if (password !== REGISTER_PASSWORD) return json({ ok: false, error: '密码必须是 66668888 才能注册' }, 400, cors);
  var packed;
  try { packed = await readUsers(env); } catch (e) { return json({ ok: false, error: '登录服务未配置' }, 503, cors); }
  if (packed.users[name]) return json({ ok: false, error: '这个用户名已经注册过' }, 409, cors);
  var member = defaultMember(name);
  packed.users[name] = {
    name: name,
    id: member.id,
    avatar: member.avatar,
    passwordHash: await passwordHash(name, password),
    seeded: false,
    createdAt: Date.now()
  };
  await writeUsers(env, packed);
  var token = await makeToken(env, name);
  return json({ ok: true, name: name, token: token }, 200, cors);
}

async function handleRead(request, env) {
  var cors = corsHeaders(request, env);
  var session = await readSession(request, env);
  if (!session.ok) return json({ ok: false, error: session.error }, session.status || 401, cors);
  if (!env.LEDGER) return json({ ok: false, error: '账本服务未配置' }, 503, cors);
  try {
    var remote = await readRemote(env);
    return json({ ok: true, name: session.name, ledger: filterLedgerForPlayer(remote.ledger, session.name) }, 200, cors);
  } catch (e) {
    return json({ ok: false, error: '读账本失败' }, 502, cors);
  }
}

async function handleWrite(request, env) {
  var cors = corsHeaders(request, env);

  var ctype = request.headers.get('Content-Type') || '';
  if (ctype.indexOf('application/json') === -1) return json({ ok: false, error: '只接受 JSON 账本合并' }, 415, cors);

  var raw = await request.text();
  if (!raw || raw.length > MAX_BODY) return json({ ok: false, error: '请求过大或为空' }, 413, cors);

  var body;
  try { body = JSON.parse(raw); } catch (e) { return json({ ok: false, error: 'JSON 解析失败' }, 400, cors); }
  if (looksLikeArbitraryWrite(body)) return json({ ok: false, error: '拒绝任意文件写入' }, 400, cors);
  if (!body || typeof body !== 'object' || !isLedgerShape(body.ledger)) return json({ ok: false, error: '账本格式无效' }, 400, cors);

  var session = await readSession(request, env, body);
  if (!session.ok) return json({ ok: false, error: session.error }, session.status || 401, cors);
  if (!env.LEDGER) return json({ ok: false, error: '写入服务未配置' }, 503, cors);

  var attempt = 0;
  while (attempt < 3) {
    attempt++;
    try {
      var remote = await readRemote(env);
      var merged = await mergeLoggedInWrite(remote.ledger, body.ledger, session.name);
      if (!merged.ok) return json({ ok: false, error: merged.error }, merged.status || 403, cors);
      await writeRemote(env, merged.ledger, remote.rev);
      return json({ ok: true, ledger: filterLedgerForPlayer(merged.ledger, session.name) }, 200, cors);
    } catch (e) {
      if (e && (e.status === 409 || e.message === 'ledger_conflict') && attempt < 3) continue;
      var status = (e && e.status) || 502;
      if (status === 503) return json({ ok: false, error: '写入服务未配置' }, 503, cors);
      if (status === 413) return json({ ok: false, error: '账本过大' }, 413, cors);
      return json({ ok: false, error: '写回失败' }, 502, cors);
    }
  }
  return json({ ok: false, error: '写回冲突，请重试' }, 409, cors);
}

export default {
  async fetch(request, env) {
    var cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    var url = new URL(request.url);
    if (url.pathname === '/login') {
      if (request.method !== 'POST') return json({ ok: false, error: '只接受登录请求' }, 405, cors);
      return handleLogin(request, env);
    }
    if (url.pathname === '/register') {
      if (request.method !== 'POST') return json({ ok: false, error: '只接受注册请求' }, 405, cors);
      return handleRegister(request, env);
    }
    if (url.pathname === '/ledger') {
      if (request.method === 'GET') return handleRead(request, env);
      if (request.method === 'POST') return handleWrite(request, env);
      return json({ ok: false, error: '只接受账本读写' }, 405, cors);
    }
    if (request.method === 'GET') return json({ ok: false, error: '请先登录后读取账本' }, 401, cors);
    if (request.method !== 'POST') return json({ ok: false, error: '只接受合并写入' }, 405, cors);
    if (url.pathname !== '/') return json({ ok: false, error: '拒绝任意路径写入' }, 404, cors);
    return handleWrite(request, env);
  }
};
