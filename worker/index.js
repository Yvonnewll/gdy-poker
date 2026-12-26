import { looksLikeArbitraryWrite, isLedgerShape, mergeLoggedInWrite, filterLedgerForPlayer, canonicalName, CANON_MEMBERS } from './merge.js';

var MAX_BODY = 900000;
var SESSION_MS = 180 * 24 * 60 * 60 * 1000;
var PLAYERS = ['定定', '夹子', '小丽', '小吴'];

function envOr(env, key, fallback) {
  var v = env && env[key];
  return (v == null || v === '') ? fallback : String(v);
}

function allowedOrigins(env) {
  var raw = envOr(env, 'ALLOWED_ORIGINS', 'https://yvonnewll.github.io,http://127.0.0.1:8765,http://localhost:8765,http://127.0.0.1:8080,http://localhost:8080');
  return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

function corsHeaders(request, env) {
  var origin = request.headers.get('Origin') || '';
  var allow = allowedOrigins(env);
  var headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (origin && allow.indexOf(origin) !== -1) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(data, status, extra) {
  var headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {});
  return new Response(JSON.stringify(data), { status: status || 200, headers: headers });
}

function ghHeaders(env) {
  return {
    Authorization: 'Bearer ' + env.GITHUB_TOKEN,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gdy-ledger-worker',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

function ledgerApiUrl(env) {
  var owner = envOr(env, 'GITHUB_OWNER', 'Yvonnewll');
  var repo = envOr(env, 'GITHUB_REPO', 'gdy-poker');
  var path = envOr(env, 'LEDGER_PATH', 'data/history.json');
  var branch = envOr(env, 'GITHUB_BRANCH', 'main');
  if (path !== 'data/history.json') throw new Error('ledger_path_locked');
  return {
    get: 'https://api.github.com/repos/' + owner + '/' + repo + '/contents/' + path + '?ref=' + encodeURIComponent(branch),
    put: 'https://api.github.com/repos/' + owner + '/' + repo + '/contents/' + path,
    branch: branch
  };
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

function playerPassword(env) {
  return envOr(env, 'PLAYER_PASSWORD', '');
}

function loginName(raw) {
  var name = canonicalName(raw);
  return CANON_MEMBERS[name] && PLAYERS.indexOf(name) !== -1 ? name : '';
}

async function makeToken(env, name) {
  var exp = Date.now() + SESSION_MS;
  var payload = name + '|' + exp;
  var sig = await hmacHex(playerPassword(env), payload);
  return utf8ToB64(payload) + '.' + sig;
}

async function readSession(request, env, body) {
  if (!playerPassword(env)) return { ok: false, status: 503, error: '登录服务未配置' };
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
  var name = loginName(payload.slice(0, cut));
  var exp = Number(payload.slice(cut + 1));
  if (!name || !exp || Date.now() > exp) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  var expect = await hmacHex(playerPassword(env), name + '|' + exp);
  if (!timingSafeEqual(expect, parts[1])) return { ok: false, status: 401, error: '登录已失效，请重新登录' };
  return { ok: true, name: name, token: token };
}

async function readRemote(env) {
  var api = ledgerApiUrl(env);
  var res = await fetch(api.get, { headers: ghHeaders(env) });
  if (!res.ok) {
    var err = new Error('github_get_' + res.status);
    err.status = res.status;
    throw err;
  }
  var meta = await res.json();
  var ledger = JSON.parse(b64ToUtf8(meta.content));
  return { sha: meta.sha, ledger: ledger };
}

async function writeRemote(env, ledger, sha) {
  var api = ledgerApiUrl(env);
  var body = JSON.stringify(ledger);
  if (body.length > MAX_BODY) {
    var tooBig = new Error('ledger_too_large');
    tooBig.status = 413;
    throw tooBig;
  }
  var res = await fetch(api.put, {
    method: 'PUT',
    headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(env)),
    body: JSON.stringify({
      message: '记分：更新牌局账本',
      content: utf8ToB64(body),
      sha: sha,
      branch: api.branch
    })
  });
  if (!res.ok) {
    var err = new Error('github_put_' + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function handleLogin(request, env) {
  var cors = corsHeaders(request, env);
  if (!playerPassword(env)) return json({ ok: false, error: '登录服务未配置' }, 503, cors);
  var ctype = request.headers.get('Content-Type') || '';
  if (ctype.indexOf('application/json') === -1) return json({ ok: false, error: '只接受 JSON 登录' }, 415, cors);
  var raw = await request.text();
  if (!raw || raw.length > 4000) return json({ ok: false, error: '请求过大或为空' }, 413, cors);
  var body;
  try { body = JSON.parse(raw); } catch (e) { return json({ ok: false, error: 'JSON 解析失败' }, 400, cors); }
  var name = loginName(body && body.name);
  var password = String((body && body.password) || '');
  if (!name) return json({ ok: false, error: '请选择牌友名字' }, 400, cors);
  var expectHash = await sha256Hex(playerPassword(env));
  var gotHash = await sha256Hex(password);
  if (!timingSafeEqual(expectHash, gotHash)) return json({ ok: false, error: '密码不对' }, 401, cors);
  var token = await makeToken(env, name);
  return json({ ok: true, name: name, token: token }, 200, cors);
}

async function handleRead(request, env) {
  var cors = corsHeaders(request, env);
  var session = await readSession(request, env);
  if (!session.ok) return json({ ok: false, error: session.error }, session.status || 401, cors);
  if (!env.GITHUB_TOKEN) return json({ ok: false, error: '账本服务未配置' }, 503, cors);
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
  if (!env.GITHUB_TOKEN) return json({ ok: false, error: '写入服务未配置' }, 503, cors);

  var attempt = 0;
  while (attempt < 3) {
    attempt++;
    try {
      var remote = await readRemote(env);
      var merged = await mergeLoggedInWrite(remote.ledger, body.ledger, session.name);
      if (!merged.ok) return json({ ok: false, error: merged.error }, merged.status || 403, cors);
      await writeRemote(env, merged.ledger, remote.sha);
      return json({ ok: true, ledger: filterLedgerForPlayer(merged.ledger, session.name) }, 200, cors);
    } catch (e) {
      if (e && (e.status === 409 || e.message === 'github_put_409') && attempt < 3) continue;
      var status = (e && e.status) || 502;
      if (status === 401 || status === 403) return json({ ok: false, error: '云端写入密钥无效或权限不足' }, 502, cors);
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
