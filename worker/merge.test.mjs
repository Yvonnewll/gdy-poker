import assert from 'node:assert/strict';
import { looksLikeArbitraryWrite, mergeAuthorizedWrite, pinHash, emptyLedger } from './merge.js';

function sampleRoom(code, extra) {
  return Object.assign({
    code: code,
    name: '测试桌',
    base: 1,
    unit: '分',
    day: '2026-12-26',
    createdAt: 1,
    updatedAt: 2,
    players: [
      { id: 'p1', name: '定定', avatar: 'lion', profileId: 'mem_dingding' },
      { id: 'p2', name: '夹子', avatar: 'panda', profileId: 'mem_jiazi' }
    ],
    rounds: [],
    history: [],
    current: { idx: 1, entries: {}, winnerId: null, bomb: 'normal', bombCount: 0 }
  }, extra || {});
}

{
  assert.equal(looksLikeArbitraryWrite({ path: 'README.md', ledger: {} }), true);
  assert.equal(looksLikeArbitraryWrite({ pins: { '1': 'ABCD' }, ledger: { app: 'gdy-score', rooms: {} } }), false);
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { name: '旧桌' });
  const incoming = emptyLedger();
  incoming.rooms['111111'] = sampleRoom('111111');
  const denied = await mergeAuthorizedWrite(remote, incoming, {});
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { name: '旧桌', rounds: [{ rid: 'r-old', idx: 1, at: 1, winnerId: 'p1', results: { p1: 1, p2: -1 }, entries: {} }] });
  const incoming = emptyLedger();
  incoming.rooms['398648'] = sampleRoom('398648', {
    name: '旧桌改名',
    updatedAt: 9,
    rounds: [
      { rid: 'r-old', idx: 1, at: 1, winnerId: 'p1', results: { p1: 1, p2: -1 }, entries: {} },
      { rid: 'r-new', idx: 2, at: 3, winnerId: 'p2', results: { p1: -2, p2: 2 }, entries: {} }
    ]
  });
  incoming.roster = { groups: [{ id: 'grp_default', name: '常玩牌友', members: [{ id: 'mem_dingding', name: '定定', avatar: 'lion' }] }] };
  const ok = await mergeAuthorizedWrite(remote, incoming, { '398648': 'ab12cd' });
  assert.equal(ok.ok, true);
  assert.equal(ok.ledger.rooms['398648'].rounds.length, 2);
  assert.equal(ok.ledger.rooms['398648'].name, '旧桌改名');
  assert.equal(ok.ledger.rooms['398648'].writePinHash, await pinHash('398648', 'AB12CD'));
  assert.equal(ok.ledger.rooms['398648'].writePin, undefined);
}

{
  const hash = await pinHash('398648', 'KEEPME');
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { writePinHash: hash, rounds: [{ rid: 'r1', idx: 1, at: 1, winnerId: 'p1', results: {}, entries: {} }] });
  const incoming = emptyLedger();
  incoming.rooms['398648'] = sampleRoom('398648', { name: '不该改', updatedAt: 99 });
  incoming.rooms['222222'] = sampleRoom('222222', { name: '别人的新桌' });
  const mixed = await mergeAuthorizedWrite(remote, incoming, { '398648': 'WRONG1', '222222': 'NEWPIN' });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.ledger.rooms['398648'].name, '测试桌');
  assert.equal(mixed.ledger.rooms['398648'].rounds.length, 1);
  assert.equal(mixed.ledger.rooms['222222'].name, '别人的新桌');
}

{
  const hash = await pinHash('398648', 'DELME1');
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { writePinHash: hash, createdAt: 10 });
  remote.rooms['483399'] = sampleRoom('483399', { name: '留下' });
  const incoming = emptyLedger();
  incoming.deleted = { rids: {}, rooms: { '398648': 20, '483399': 20 } };
  const del = await mergeAuthorizedWrite(remote, incoming, { '398648': 'DELME1' });
  assert.equal(del.ok, true);
  assert.equal(del.ledger.rooms['398648'], undefined);
  assert.equal(del.ledger.rooms['483399'].name, '留下');
}

console.log('merge tests passed');
