import { looksLikeArbitraryWrite, isLedgerShape, mergeAuthorizedWrite } from './merge.js';

var MAX_BODY = 900000;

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
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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

async function handleWrite(request, env) {
  var cors = corsHeaders(request, env);
  if (!env.GITHUB_TOKEN) return json({ ok: false, error: '写入服务未配置' }, 503, cors);

  var ctype = request.headers.get('Content-Type') || '';
  if (ctype.indexOf('application/json') === -1) return json({ ok: false, error: '只接受 JSON 账本合并' }, 415, cors);

  var raw = await request.text();
  if (!raw || raw.length > MAX_BODY) return json({ ok: false, error: '请求过大或为空' }, 413, cors);

  var body;
  try { body = JSON.parse(raw); } catch (e) { return json({ ok: false, error: 'JSON 解析失败' }, 400, cors); }
  if (looksLikeArbitraryWrite(body)) return json({ ok: false, error: '拒绝任意文件写入' }, 400, cors);
  if (!body || typeof body !== 'object' || !isLedgerShape(body.ledger)) return json({ ok: false, error: '账本格式无效' }, 400, cors);
  if (!body.pins || typeof body.pins !== 'object' || Array.isArray(body.pins)) return json({ ok: false, error: '缺少房间口令' }, 403, cors);

  var attempt = 0;
  while (attempt < 3) {
    attempt++;
    try {
      var remote = await readRemote(env);
      var merged = await mergeAuthorizedWrite(remote.ledger, body.ledger, body.pins);
      if (!merged.ok) return json({ ok: false, error: merged.error }, merged.status || 403, cors);
      await writeRemote(env, merged.ledger, remote.sha);
      return json({ ok: true, ledger: merged.ledger }, 200, cors);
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
    if (request.method !== 'POST') return json({ ok: false, error: '只接受合并写入' }, 405, cors);
    var url = new URL(request.url);
    if (url.pathname !== '/' && url.pathname !== '/ledger') return json({ ok: false, error: '拒绝任意路径写入' }, 404, cors);
    return handleWrite(request, env);
  }
};
