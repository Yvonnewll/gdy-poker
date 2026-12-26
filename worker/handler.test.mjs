import assert from 'node:assert/strict';
import worker from './index.js';

function req(method, path, body, headers) {
  return new Request('https://example.workers.dev' + path, {
    method: method,
    headers: Object.assign({ Origin: 'https://yvonnewll.github.io' }, headers || {}),
    body: body == null ? undefined : body
  });
}

{
  const res = await worker.fetch(req('GET', '/'), {});
  assert.equal(res.status, 405);
}

{
  const res = await worker.fetch(req('POST', '/secret', JSON.stringify({ pins: {}, ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), { GITHUB_TOKEN: 'x' });
  assert.equal(res.status, 404);
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ path: 'README.md', pins: { '1': 'ABCD' }, ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), { GITHUB_TOKEN: 'x' });
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.equal(data.error, '拒绝任意文件写入');
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), { GITHUB_TOKEN: 'x' });
  assert.equal(res.status, 403);
}

{
  const res = await worker.fetch(req('POST', '/', JSON.stringify({ pins: { '1': 'ABCD' }, ledger: { app: 'gdy-score', rooms: {} } }), { 'Content-Type': 'application/json' }), {});
  assert.equal(res.status, 503);
}

console.log('handler tests passed');
