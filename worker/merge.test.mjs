import assert from 'node:assert/strict';
import { looksLikeArbitraryWrite, mergeLoggedInWrite, filterLedgerForPlayer, emptyLedger, roomHasPlayer } from './merge.js';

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
  assert.equal(looksLikeArbitraryWrite({ token: 'x', ledger: { app: 'gdy-score', rooms: {} } }), false);
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', {
    name: '旧桌',
    players: [
      { id: 'p1', name: '小吴', avatar: 'penguin', profileId: 'mem_xiaowu' },
      { id: 'p2', name: '小丽', avatar: 'hedgehog', profileId: 'mem_xiaoli' }
    ]
  });
  const incoming = emptyLedger();
  incoming.rooms['111111'] = sampleRoom('111111');
  const denied = await mergeLoggedInWrite(remote, incoming, '');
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
  const ok = await mergeLoggedInWrite(remote, incoming, '定定');
  assert.equal(ok.ok, true);
  assert.equal(ok.ledger.rooms['398648'].rounds.length, 2);
  assert.equal(ok.ledger.rooms['398648'].name, '旧桌改名');
  assert.equal(ok.ledger.rooms['398648'].writePin, undefined);
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { name: '定定的桌', rounds: [{ rid: 'r1', idx: 1, at: 1, winnerId: 'p1', results: {}, entries: {} }] });
  remote.rooms['483399'] = sampleRoom('483399', {
    name: '小吴小丽的桌',
    players: [
      { id: 'a', name: '小吴', avatar: 'penguin', profileId: 'mem_xiaowu' },
      { id: 'b', name: '小丽', avatar: 'hedgehog', profileId: 'mem_xiaoli' }
    ]
  });
  const incoming = emptyLedger();
  incoming.rooms['398648'] = sampleRoom('398648', { name: '定定改名', updatedAt: 99 });
  incoming.rooms['483399'] = sampleRoom('483399', { name: '不该改别人的桌', updatedAt: 99 });
  incoming.rooms['222222'] = sampleRoom('222222', { name: '定定的新桌' });
  const mixed = await mergeLoggedInWrite(remote, incoming, '定定');
  assert.equal(mixed.ok, true);
  assert.equal(mixed.ledger.rooms['398648'].name, '定定改名');
  assert.equal(mixed.ledger.rooms['483399'].name, '小吴小丽的桌');
  assert.equal(mixed.ledger.rooms['222222'].name, '定定的新桌');
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648', { createdAt: 10 });
  remote.rooms['483399'] = sampleRoom('483399', { name: '留下' });
  const incoming = emptyLedger();
  incoming.deleted = { rids: {}, rooms: { '398648': 20, '483399': 20 } };
  const del = await mergeLoggedInWrite(remote, incoming, '定定');
  assert.equal(del.ok, true);
  assert.equal(del.ledger.rooms['398648'], undefined);
  assert.equal(del.ledger.rooms['483399'], undefined);
}

{
  const remote = emptyLedger();
  remote.rooms['398648'] = sampleRoom('398648');
  remote.rooms['483399'] = sampleRoom('483399', {
    name: '别人的桌',
    players: [
      { id: 'a', name: '小吴', avatar: 'penguin', profileId: 'mem_xiaowu' },
      { id: 'b', name: '小丽', avatar: 'hedgehog', profileId: 'mem_xiaoli' }
    ]
  });
  const filtered = filterLedgerForPlayer(remote, '定定');
  assert.equal(!!filtered.rooms['398648'], true);
  assert.equal(filtered.rooms['483399'], undefined);
  assert.equal(roomHasPlayer(remote.rooms['398648'], '丁大爷'), true);
}

{
  const remote = emptyLedger();
  const incoming = emptyLedger();
  incoming.rooms['555555'] = sampleRoom('555555', {
    name: '阿强的新桌',
    players: [
      { id: 'p1', name: '阿强', avatar: 'spade-ace' },
      { id: 'p2', name: '定定', avatar: 'lion', profileId: 'mem_dingding' }
    ]
  });
  const created = await mergeLoggedInWrite(remote, incoming, '阿强');
  assert.equal(created.ok, true);
  assert.equal(created.ledger.rooms['555555'].name, '阿强的新桌');
  const filtered = filterLedgerForPlayer(created.ledger, '阿强');
  assert.equal(!!filtered.rooms['555555'], true);
  const dingOnly = filterLedgerForPlayer(created.ledger, '夹子');
  assert.equal(dingOnly.rooms['555555'], undefined);
}

console.log('merge tests passed');
