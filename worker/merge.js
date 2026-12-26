/* 账本合并与写入授权。只处理 gdy-score 的 data/history.json，不接受任意文件。 */

var NAME_ALIAS = { '丁大爷': '定定', '定定': '定定', '丽子': '小丽', '小丽': '小丽', '夹子': '夹子', '小吴': '小吴' };
var CANON_MEMBERS = {
  '定定': { id: 'mem_dingding', avatar: 'lion' },
  '夹子': { id: 'mem_jiazi', avatar: 'panda' },
  '小丽': { id: 'mem_xiaoli', avatar: 'hedgehog' },
  '小吴': { id: 'mem_xiaowu', avatar: 'penguin' }
};

function clone(v) { return JSON.parse(JSON.stringify(v)); }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function canonicalName(n) { n = (n || '').trim(); return NAME_ALIAS[n] || n; }
function personKey(p) {
  if (!p) return '';
  var cn = canonicalName(p.name);
  var cm = CANON_MEMBERS[cn];
  if (cm) return 'id:' + cm.id;
  if (p.profileId) return 'pid:' + p.profileId;
  return cn ? ('n:' + cn) : '';
}
function samePerson(a, b) {
  if (!a || !b) return false;
  var ka = personKey(a), kb = personKey(b);
  if (ka && kb && ka === kb) return true;
  var na = canonicalName(a.name), nb = canonicalName(b.name);
  return !!(na && nb && na === nb);
}

function repairRoom(r) {
  if (!r) return r;
  var groups = {}, order = [];
  (r.players || []).forEach(function (p) {
    var cn = canonicalName(p.name);
    if (cn) p.name = cn;
    var cm = CANON_MEMBERS[p.name];
    if (cm) {
      p.profileId = cm.id;
      if (!p.avatar) p.avatar = cm.avatar;
    }
    var k = personKey(p) || ('raw:' + (p.id || order.length));
    if (!groups[k]) { groups[k] = []; order.push(k); }
    groups[k].push(p);
  });
  var idMap = {}, players = [];
  order.forEach(function (k) {
    var list = groups[k];
    var keep = list[0];
    for (var i = 1; i < list.length; i++) {
      idMap[list[i].id] = keep.id;
      if (!keep.avatar && list[i].avatar) keep.avatar = list[i].avatar;
    }
    players.push(keep);
  });
  function mapId(id) { return idMap[id] || id; }
  function remapDict(obj) {
    var out = {};
    Object.keys(obj || {}).forEach(function (k) {
      var nk = mapId(k);
      if (out[nk] == null) out[nk] = obj[k];
      else if (typeof out[nk] === 'number' && typeof obj[k] === 'number') out[nk] = round2(out[nk] + obj[k]);
    });
    return out;
  }
  function remapRound(rd) {
    if (!rd) return rd;
    rd.winnerId = mapId(rd.winnerId);
    rd.results = remapDict(rd.results);
    rd.entries = remapDict(rd.entries);
    return rd;
  }
  (r.rounds || []).forEach(remapRound);
  (r.history || []).forEach(function (h) { (h.rounds || []).forEach(remapRound); });
  if (r.current) {
    r.current.winnerId = mapId(r.current.winnerId);
    r.current.entries = remapDict(r.current.entries);
  }
  r.players = players;
  return r;
}

function normalizeRoom(r) {
  if (!r) return null;
  repairRoom(r);
  r.players = (r.players || []).map(function (p, idx) {
    if (!p.avatar) p.avatar = ['spade-ace'][idx] || 'spade-ace';
    if (p.active === undefined) p.active = true;
    return p;
  });
  r.rounds = (r.rounds || []).map(function (rd) {
    if (!rd.rid) rd.rid = r.code + '-' + rd.idx + '-' + (rd.at || 0);
    return rd;
  });
  r.history = r.history || [];
  r.unit = r.unit || '分';
  r.bombMode = r.bombMode || 'max';
  r.maxMult = r.maxMult || 0;
  var maxIdx = r.rounds.reduce(function (m, x) { return Math.max(m, x.idx || 0); }, 0);
  if (!r.current) r.current = { idx: maxIdx + 1, entries: {}, winnerId: null, bomb: 'normal', bombCount: 0 };
  if (r.current.idx <= maxIdx) r.current.idx = maxIdx + 1;
  if (r.current.winnerId === undefined) r.current.winnerId = null;
  if (!r.current.bomb) r.current.bomb = 'normal';
  if (r.current.bombCount === undefined) r.current.bombCount = 0;
  delete r.writePin;
  return r;
}

function mergeRoom(cur, src) {
  cur = normalizeRoom(cur);
  src = normalizeRoom(clone(src));
  var keyToCur = {};
  cur.players.forEach(function (p) { keyToCur[personKey(p)] = p; });
  var idMap = {};
  src.players.forEach(function (p) {
    var k = personKey(p);
    var exist = keyToCur[k];
    if (!exist) {
      cur.players.push(p);
      keyToCur[k] = p;
      idMap[p.id] = p.id;
    } else {
      idMap[p.id] = exist.id;
      if (!exist.avatar && p.avatar) exist.avatar = p.avatar;
    }
  });
  function mapId(id) { return idMap[id] || id; }
  function remapRound(rd) {
    var copy = clone(rd);
    copy.winnerId = mapId(copy.winnerId);
    var results = {}, entries = {};
    Object.keys(copy.results || {}).forEach(function (k) {
      var nk = mapId(k);
      if (results[nk] == null) results[nk] = copy.results[k];
      else if (typeof results[nk] === 'number' && typeof copy.results[k] === 'number') results[nk] = round2(results[nk] + copy.results[k]);
    });
    Object.keys(copy.entries || {}).forEach(function (k) {
      var nk = mapId(k);
      if (entries[nk] == null) entries[nk] = copy.entries[k];
    });
    copy.results = results;
    copy.entries = entries;
    return copy;
  }
  var have = {};
  cur.rounds.forEach(function (rd) { if (rd.rid) have[rd.rid] = 1; });
  src.rounds.forEach(function (rd) {
    var mapped = remapRound(rd);
    if (!mapped.rid) mapped.rid = (src.code || cur.code) + '-' + mapped.idx + '-' + (mapped.at || 0);
    if (!have[mapped.rid]) { cur.rounds.push(mapped); have[mapped.rid] = 1; }
  });
  cur.rounds.sort(function (a, b) { return (a.idx || 0) - (b.idx || 0); });
  var hHave = {};
  cur.history.forEach(function (h) { hHave[h.at] = 1; });
  src.history.forEach(function (h) {
    if (hHave[h.at]) return;
    var hc = clone(h);
    hc.rounds = (hc.rounds || []).map(remapRound);
    cur.history.push(hc);
    hHave[h.at] = 1;
  });
  var srcNewer = (src.updatedAt || 0) >= (cur.updatedAt || 0);
  if (srcNewer) {
    if (src.name) cur.name = src.name;
    if (src.base) cur.base = src.base;
    if (src.unit) cur.unit = src.unit;
    if (src.bombMode) cur.bombMode = src.bombMode;
    if (src.maxMult != null) cur.maxMult = src.maxMult;
    if (src.day) cur.day = src.day;
  } else if (src.day && !cur.day) cur.day = src.day;
  if (cur.writePinHash) { /* keep remote hash unless caller sets a new one */ }
  else if (src.writePinHash) cur.writePinHash = src.writePinHash;
  return normalizeRoom(cur);
}

function mergeRoster(cur, incoming) {
  cur = cur && Array.isArray(cur.groups) ? cur : { groups: [] };
  if (!incoming || !Array.isArray(incoming.groups)) return cur;
  incoming.groups.forEach(function (sg) {
    var exist = cur.groups.filter(function (g) { return g.id === sg.id || g.name === sg.name; })[0];
    if (!exist) { cur.groups.push(clone(sg)); return; }
    (sg.members || []).forEach(function (sm) {
      sm = clone(sm);
      sm.name = canonicalName(sm.name);
      var cm = CANON_MEMBERS[sm.name];
      if (cm) { sm.id = cm.id; if (!sm.avatar) sm.avatar = cm.avatar; }
      var found = null;
      (exist.members || []).forEach(function (m) { if (samePerson(m, sm)) found = m; });
      if (!found) exist.members.push(sm);
      else {
        if (sm.name) found.name = sm.name;
        if (sm.avatar) found.avatar = sm.avatar;
      }
    });
  });
  return cur;
}

function mergeTombstones(cur, remoteDeleted) {
  cur = cur || { rids: {}, rooms: {} };
  cur.rids = cur.rids || {};
  cur.rooms = cur.rooms || {};
  if (!remoteDeleted || typeof remoteDeleted !== 'object') return cur;
  ['rids', 'rooms'].forEach(function (k) {
    var src = remoteDeleted[k] || {};
    Object.keys(src).forEach(function (id) {
      var ts = Number(src[id]) || 1;
      if (!cur[k][id] || ts > cur[k][id]) cur[k][id] = ts;
    });
  });
  return cur;
}

function pruneRooms(rooms, tomb) {
  rooms = rooms || {};
  tomb = tomb || { rids: {}, rooms: {} };
  Object.keys(rooms).forEach(function (code) {
    var rm = rooms[code];
    var delRoomAt = tomb.rooms && tomb.rooms[code];
    if (delRoomAt && (rm.createdAt || 0) <= delRoomAt) {
      delete rooms[code];
      return;
    }
    rm.rounds = (rm.rounds || []).filter(function (rd) {
      var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
      return !(tomb.rids && tomb.rids[rid]);
    });
    (rm.history || []).forEach(function (h) {
      h.rounds = (h.rounds || []).filter(function (rd) {
        var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
        return !(tomb.rids && tomb.rids[rid]);
      });
    });
    rm.history = (rm.history || []).filter(function (h) { return (h.rounds || []).length > 0; });
    rooms[code] = normalizeRoom(rm);
  });
  return rooms;
}

function collectRids(room, code) {
  var ids = [];
  if (!room) return ids;
  (room.rounds || []).forEach(function (rd) {
    ids.push(rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0)));
  });
  (room.history || []).forEach(function (h) {
    (h.rounds || []).forEach(function (rd) {
      ids.push(rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0)));
    });
  });
  return ids;
}

function emptyLedger() {
  return {
    app: 'gdy-score',
    version: 2,
    exportedAt: new Date().toISOString(),
    merge: {
      note: '手机记账写回。丁大爷算定定，丽子算小丽。',
      aliases: { '丁大爷': '定定', '丽子': '小丽' },
      unmappedNames: ['小刘', '小谷']
    },
    deleted: { rids: {}, rooms: {} },
    roster: { groups: [] },
    rooms: {}
  };
}

function roomHasPlayer(room, name) {
  name = canonicalName(name);
  if (!room || !name) return false;
  var member = CANON_MEMBERS[name];
  return (room.players || []).some(function (p) {
    if (canonicalName(p.name) === name) return true;
    return !!(member && p.profileId === member.id);
  });
}

function filterLedgerForPlayer(ledger, name) {
  ledger = ledger && isLedgerShape(ledger) ? clone(ledger) : emptyLedger();
  name = canonicalName(name);
  var rooms = {};
  var kept = {};
  Object.keys(ledger.rooms || {}).forEach(function (code) {
    var room = ledger.rooms[code];
    if (!roomHasPlayer(room, name)) return;
    rooms[code] = room;
    kept[code] = 1;
  });
  var deleted = { rids: {}, rooms: {} };
  var srcDel = ledger.deleted || {};
  Object.keys(srcDel.rooms || {}).forEach(function (code) {
    if (kept[code] || !(ledger.rooms || {})[code]) deleted.rooms[code] = srcDel.rooms[code];
  });
  Object.keys(srcDel.rids || {}).forEach(function (rid) {
    var keep = false;
    Object.keys(kept).forEach(function (code) {
      if (String(rid).indexOf(code + '-') === 0) keep = true;
    });
    if (keep) deleted.rids[rid] = srcDel.rids[rid];
  });
  ledger.rooms = rooms;
  ledger.deleted = deleted;
  return ledger;
}

function looksLikeArbitraryWrite(body) {
  if (!body || typeof body !== 'object') return true;
  var banned = ['path', 'file', 'files', 'filename', 'repo', 'repository', 'contents', 'content', 'sha', 'branch', 'tree', 'commit'];
  for (var i = 0; i < banned.length; i++) {
    if (Object.prototype.hasOwnProperty.call(body, banned[i])) return true;
  }
  if (body.ledger && typeof body.ledger === 'object') {
    for (var j = 0; j < banned.length; j++) {
      if (Object.prototype.hasOwnProperty.call(body.ledger, banned[j]) && banned[j] !== 'content') return true;
    }
  }
  return false;
}

function isLedgerShape(ledger) {
  return !!(ledger && typeof ledger === 'object' && ledger.app === 'gdy-score' && ledger.rooms && typeof ledger.rooms === 'object' && !Array.isArray(ledger.rooms));
}

async function sha256Hex(text) {
  var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

async function pinHash(code, pin) {
  return sha256Hex(String(code) + ':' + String(pin));
}

function normalizePin(pin) {
  return String(pin || '').trim().toUpperCase();
}

async function authorizePins(remote, incoming, pins) {
  var allowed = {};
  var hashes = {};
  remote = remote || emptyLedger();
  incoming = incoming || emptyLedger();
  pins = pins && typeof pins === 'object' ? pins : {};
  var codes = {};
  Object.keys(remote.rooms || {}).forEach(function (c) { codes[c] = 1; });
  Object.keys(incoming.rooms || {}).forEach(function (c) { codes[c] = 1; });
  Object.keys((incoming.deleted && incoming.deleted.rooms) || {}).forEach(function (c) { codes[c] = 1; });
  Object.keys(pins).forEach(function (c) { codes[c] = 1; });
  var list = Object.keys(codes);
  for (var i = 0; i < list.length; i++) {
    var code = list[i];
    var pin = normalizePin(pins[code]);
    if (!pin || pin.length < 4 || pin.length > 16) continue;
    var hash = await pinHash(code, pin);
    var remoteRoom = (remote.rooms || {})[code];
    if (remoteRoom && remoteRoom.writePinHash) {
      if (remoteRoom.writePinHash === hash) {
        allowed[code] = 1;
        hashes[code] = hash;
      }
    } else {
      /* 新桌，或历史桌尚未登记口令：首次带口令写入即登记哈希 */
      allowed[code] = 1;
      hashes[code] = hash;
    }
  }
  return { allowed: allowed, hashes: hashes };
}

async function mergeAuthorizedWrite(remote, incoming, pins) {
  if (!isLedgerShape(incoming)) {
    return { ok: false, status: 400, error: '账本格式无效' };
  }
  remote = remote && isLedgerShape(remote) ? clone(remote) : emptyLedger();
  incoming = clone(incoming);
  var auth = await authorizePins(remote, incoming, pins);
  var allowedCodes = Object.keys(auth.allowed);
  if (!allowedCodes.length) {
    return { ok: false, status: 403, error: '缺少有效房间口令' };
  }

  var allowedRids = {};
  allowedCodes.forEach(function (code) {
    collectRids((remote.rooms || {})[code], code).forEach(function (rid) { allowedRids[rid] = 1; });
    collectRids((incoming.rooms || {})[code], code).forEach(function (rid) { allowedRids[rid] = 1; });
  });

  var filteredDeleted = { rids: {}, rooms: {} };
  var inDel = incoming.deleted || {};
  Object.keys(inDel.rooms || {}).forEach(function (code) {
    if (auth.allowed[code]) filteredDeleted.rooms[code] = inDel.rooms[code];
  });
  Object.keys(inDel.rids || {}).forEach(function (rid) {
    if (allowedRids[rid]) filteredDeleted.rids[rid] = inDel.rids[rid];
  });

  remote.deleted = mergeTombstones(remote.deleted || { rids: {}, rooms: {} }, filteredDeleted);
  remote.roster = mergeRoster(remote.roster, incoming.roster);
  remote.rooms = remote.rooms || {};

  allowedCodes.forEach(function (code) {
    var src = (incoming.rooms || {})[code];
    if (!src || !src.code) return;
    var delRoomAt = remote.deleted.rooms && remote.deleted.rooms[code];
    if (delRoomAt && (src.createdAt || 0) <= delRoomAt) return;
    src = clone(src);
    src.rounds = (src.rounds || []).filter(function (rd) {
      var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
      return !(remote.deleted.rids && remote.deleted.rids[rid]);
    });
    (src.history || []).forEach(function (h) {
      h.rounds = (h.rounds || []).filter(function (rd) {
        var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
        return !(remote.deleted.rids && remote.deleted.rids[rid]);
      });
    });
    var cur = remote.rooms[code];
    var next = !cur ? normalizeRoom(src) : mergeRoom(cur, src);
    next.writePinHash = auth.hashes[code];
    delete next.writePin;
    remote.rooms[code] = next;
  });

  pruneRooms(remote.rooms, remote.deleted);
  allowedCodes.forEach(function (code) {
    if (remote.rooms[code] && auth.hashes[code]) remote.rooms[code].writePinHash = auth.hashes[code];
  });

  if (remote.merge == null && incoming.merge) remote.merge = incoming.merge;
  remote.app = 'gdy-score';
  remote.version = 2;
  remote.exportedAt = new Date().toISOString();
  return { ok: true, ledger: remote, allowed: allowedCodes };
}

async function mergeLoggedInWrite(remote, incoming, playerName) {
  if (!isLedgerShape(incoming)) {
    return { ok: false, status: 400, error: '账本格式无效' };
  }
  playerName = canonicalName(playerName);
  if (!CANON_MEMBERS[playerName]) {
    return { ok: false, status: 403, error: '未登录或登录已失效' };
  }
  remote = remote && isLedgerShape(remote) ? clone(remote) : emptyLedger();
  incoming = clone(incoming);

  var allowed = {};
  Object.keys(incoming.rooms || {}).forEach(function (code) {
    var src = incoming.rooms[code];
    var cur = (remote.rooms || {})[code];
    if (cur) {
      if (roomHasPlayer(cur, playerName)) allowed[code] = 1;
    } else if (src && roomHasPlayer(src, playerName)) {
      allowed[code] = 1;
    }
  });
  Object.keys((incoming.deleted && incoming.deleted.rooms) || {}).forEach(function (code) {
    var cur = (remote.rooms || {})[code];
    if (cur && roomHasPlayer(cur, playerName)) allowed[code] = 1;
    else if (!cur) allowed[code] = 1;
  });

  var allowedCodes = Object.keys(allowed);
  var allowedRids = {};
  allowedCodes.forEach(function (code) {
    collectRids((remote.rooms || {})[code], code).forEach(function (rid) { allowedRids[rid] = 1; });
    collectRids((incoming.rooms || {})[code], code).forEach(function (rid) { allowedRids[rid] = 1; });
  });

  var filteredDeleted = { rids: {}, rooms: {} };
  var inDel = incoming.deleted || {};
  Object.keys(inDel.rooms || {}).forEach(function (code) {
    if (allowed[code]) filteredDeleted.rooms[code] = inDel.rooms[code];
  });
  Object.keys(inDel.rids || {}).forEach(function (rid) {
    if (allowedRids[rid]) filteredDeleted.rids[rid] = inDel.rids[rid];
  });

  remote.deleted = mergeTombstones(remote.deleted || { rids: {}, rooms: {} }, filteredDeleted);
  remote.roster = mergeRoster(remote.roster, incoming.roster);
  remote.rooms = remote.rooms || {};

  allowedCodes.forEach(function (code) {
    var src = (incoming.rooms || {})[code];
    if (!src || !src.code) return;
    var delRoomAt = remote.deleted.rooms && remote.deleted.rooms[code];
    if (delRoomAt && (src.createdAt || 0) <= delRoomAt) return;
    src = clone(src);
    src.rounds = (src.rounds || []).filter(function (rd) {
      var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
      return !(remote.deleted.rids && remote.deleted.rids[rid]);
    });
    (src.history || []).forEach(function (h) {
      h.rounds = (h.rounds || []).filter(function (rd) {
        var rid = rd.rid || (code + '-' + rd.idx + '-' + (rd.at || 0));
        return !(remote.deleted.rids && remote.deleted.rids[rid]);
      });
    });
    var cur = remote.rooms[code];
    var next = !cur ? normalizeRoom(src) : mergeRoom(cur, src);
    if (cur && cur.writePinHash) next.writePinHash = cur.writePinHash;
    else delete next.writePinHash;
    delete next.writePin;
    remote.rooms[code] = next;
  });

  pruneRooms(remote.rooms, remote.deleted);

  if (remote.merge == null && incoming.merge) remote.merge = incoming.merge;
  remote.app = 'gdy-score';
  remote.version = 2;
  remote.exportedAt = new Date().toISOString();
  return { ok: true, ledger: remote, allowed: allowedCodes, player: playerName };
}

export {
  looksLikeArbitraryWrite,
  isLedgerShape,
  mergeAuthorizedWrite,
  mergeLoggedInWrite,
  filterLedgerForPlayer,
  roomHasPlayer,
  pinHash,
  emptyLedger,
  normalizePin,
  canonicalName,
  CANON_MEMBERS
};
