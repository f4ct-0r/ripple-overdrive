// Ripple Overdrive：ゲームロジック（純粋関数のみ。DOM・通信・時計に依存しない）

export const MAX_WAVES = 1000;
export const MIN_SIZE = 4;
export const MAX_SIZE = 10;
export const MAX_PLAYERS = 6;
export const MAX_TEAMS = 3;
export const MAX_CHARGES = 2; // チャージ：溜められる上限（1手で最大 1+2=3粒）
export const CHARGE_FROM_TURN = 4; // チャージは自分の4回目の手番から

// ---------- 盤 ----------

export function neighbors(n, walls, i) {
  const r = Math.floor(i / n), c = i % n;
  const out = [];
  if (r > 0) out.push(i - n);
  if (r < n - 1) out.push(i + n);
  if (c > 0) out.push(i - 1);
  if (c < n - 1) out.push(i + 1);
  return walls ? out.filter((j) => !walls[j]) : out;
}

export function capacity(n, walls, i) {
  return neighbors(n, walls, i).length;
}

export function capacities(n, walls) {
  const caps = new Array(n * n);
  for (let i = 0; i < n * n; i++) caps[i] = walls && walls[i] ? 0 : capacity(n, walls, i);
  return caps;
}

// ---------- 乱数（壁の配置・ランダム割り当て用。テストで再現できるよう種付き） ----------

export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- 壁（障害物） ----------

export function maxWalls(n) {
  return Math.floor(n * n * 0.15);
}

export function wallsValid(n, walls) {
  const caps = capacities(n, walls);
  let start = -1, open = 0;
  for (let i = 0; i < n * n; i++) {
    if (walls[i]) continue;
    open++;
    if (caps[i] < 2) return false;
    if (start < 0) start = i;
  }
  if (open === 0) return false;
  const seen = new Uint8Array(n * n);
  const stack = [start];
  seen[start] = 1;
  let reached = 0;
  while (stack.length) {
    const i = stack.pop();
    reached++;
    for (const j of neighbors(n, walls, i)) {
      if (!seen[j]) { seen[j] = 1; stack.push(j); }
    }
  }
  return reached === open;
}

export function isPointSymmetric(n, walls) {
  for (let i = 0; i < n * n; i++) if (!!walls[i] !== !!walls[n * n - 1 - i]) return false;
  return true;
}

// 点対称にランダムで壁を置く。条件を満たすまで作り直し、だめなら数を減らす。
export function generateWalls(n, count, rng, tries = 300) {
  let target = Math.max(0, Math.min(Math.floor(count) || 0, maxWalls(n)));
  const total = n * n;
  const center = n % 2 === 1 ? (total - 1) / 2 : -1;
  const pairCells = [];
  for (let i = 0; i < total; i++) if (i < total - 1 - i) pairCells.push(i);
  while (target > 0) {
    if (n % 2 === 0 && target % 2 === 1) { target--; continue; }
    for (let t = 0; t < tries; t++) {
      const walls = new Array(total).fill(0);
      let left = target;
      if (left % 2 === 1) { walls[center] = 1; left--; }
      const picks = shuffle(pairCells, rng).slice(0, left / 2);
      for (const i of picks) { walls[i] = 1; walls[total - 1 - i] = 1; }
      if (wallsValid(n, walls)) return { walls, count: target };
    }
    target--;
  }
  return { walls: new Array(total).fill(0), count: 0 };
}

// ---------- チーム・手番 ----------

// players: [{team}]（参加順）。チーム戦はチームが交互になるように並べ、rotate だけ先手をずらす。
export function makeOrder(players, teamMode, rotate = 0) {
  const k = players.length;
  let order;
  if (!teamMode) {
    order = players.map((_, i) => i);
  } else {
    const groups = new Map();
    players.forEach((p, i) => {
      if (!groups.has(p.team)) groups.set(p.team, []);
      groups.get(p.team).push(i);
    });
    const teams = [...groups.keys()].sort((a, b) => a - b).map((t) => groups.get(t));
    order = [];
    for (let r = 0; order.length < k; r++) {
      for (const g of teams) if (r < g.length) order.push(g[r]);
    }
  }
  const s = k ? ((rotate % k) + k) % k : 0;
  return order.slice(s).concat(order.slice(0, s));
}

// できるだけ同じ人数になるようにランダムに分ける。戻り値は各人のチーム番号。
export function randomTeams(count, numTeams, rng) {
  const t = Math.max(2, Math.min(numTeams, MAX_TEAMS, count));
  const idx = shuffle([...Array(count).keys()], rng);
  const res = new Array(count);
  idx.forEach((p, k) => { res[p] = k % t; });
  return res;
}

export function teamsValid(players) {
  return new Set(players.map((p) => p.team)).size >= 2;
}

// ---------- 試合 ----------

export function createGame({ n, walls, players, teamMode = false, blind = false, rotate = 0, charge = false, shift = false }) {
  const total = n * n;
  const ps = players.map((p) => ({
    name: String(p.name || ''),
    team: teamMode ? (p.team | 0) : null,
    alive: true,
    hadTurn: false,
    maxCombo: 0,
    turns: 0, // 自分の番が来て行動した回数
    charges: 0, // 溜めている粒
    lastShift: false, // 直前の自分の行動が「移す」だったか
  }));
  return {
    n,
    walls: walls ? walls.map((w) => (w ? 1 : 0)) : new Array(total).fill(0),
    owner: new Array(total).fill(-1),
    cnt: new Array(total).fill(0),
    players: ps,
    order: makeOrder(ps, teamMode, rotate),
    turnPos: 0,
    teamMode: !!teamMode,
    blind: !!blind,
    charge: !!charge,
    shift: !!shift,
    moves: 0,
    winner: null,
  };
}

export function cloneGame(g) {
  return {
    ...g,
    walls: g.walls.slice(),
    owner: g.owner.slice(),
    cnt: g.cnt.slice(),
    players: g.players.map((p) => ({ ...p })),
    order: g.order.slice(),
    winner: g.winner ? { ...g.winner } : null,
  };
}

export function currentPlayer(g) {
  return g.order[g.turnPos];
}

export function cellCounts(g) {
  const c = new Array(g.players.length).fill(0);
  for (const o of g.owner) if (o >= 0) c[o]++;
  return c;
}

export function teamCounts(g) {
  const counts = cellCounts(g);
  const t = {};
  g.players.forEach((p, i) => { if (p.team !== null) t[p.team] = (t[p.team] || 0) + counts[i]; });
  return t;
}

export function canPlace(g, p, i) {
  return Number.isInteger(i) && i >= 0 && i < g.n * g.n && !g.walls[i] && (g.owner[i] === -1 || g.owner[i] === p);
}

export function legalMoves(g, p) {
  const out = [];
  for (let i = 0; i < g.n * g.n; i++) if (canPlace(g, p, i)) out.push(i);
  return out;
}

export function firstRoundDone(g) {
  return g.players.every((p) => p.hadTurn || !p.alive);
}

function sideOf(g, p) {
  return g.teamMode ? 't' + g.players[p].team : 'p' + p;
}

// 勝ちが決まっていれば {team} か {player} を返す。1巡目が終わるまでは決まらない。
export function checkWinner(g, counts = cellCounts(g)) {
  if (!firstRoundDone(g)) return null;
  const sides = new Map();
  g.players.forEach((p, i) => {
    if (p.alive && counts[i] > 0) sides.set(sideOf(g, i), i);
  });
  if (sides.size !== 1) return null;
  const [, i] = [...sides.entries()][0];
  return g.teamMode ? { team: g.players[i].team } : { player: i };
}

function eliminate(g) {
  const out = [];
  if (!firstRoundDone(g)) return out;
  const counts = cellCounts(g);
  g.players.forEach((p, i) => {
    if (p.alive && counts[i] === 0) { p.alive = false; out.push(i); }
  });
  return out;
}

function advance(g) {
  const k = g.order.length;
  for (let s = 1; s <= k; s++) {
    const pos = (g.turnPos + s) % k;
    if (g.players[g.order[pos]].alive) { g.turnPos = pos; return; }
  }
}

function finishTurn(g) {
  const eliminated = eliminate(g);
  const winner = checkWinner(g);
  if (winner) g.winner = winner;
  else advance(g);
  return { eliminated, winner };
}

// 1手を処理する。連鎖は波ごとに同時爆発させ、波の数をコンボとする。
// 連鎖を波ごとに処理する（盤 g を書き換える）。勝ちが決まったら止める。
function resolveChain(g, p) {
  const n = g.n;
  const caps = capacities(n, g.walls);
  const waves = [];
  let truncated = false;
  for (;;) {
    const over = [];
    for (let j = 0; j < n * n; j++) if (caps[j] > 0 && g.cnt[j] >= caps[j]) over.push(j);
    if (!over.length) break;
    if (waves.length >= MAX_WAVES) { truncated = true; break; }
    for (const j of over) {
      g.cnt[j] -= caps[j];
      if (g.cnt[j] <= 0) { g.cnt[j] = 0; g.owner[j] = -1; }
    }
    for (const j of over) {
      for (const k of neighbors(n, g.walls, j)) { g.cnt[k]++; g.owner[k] = p; }
    }
    waves.push(over);
    if (checkWinner(g)) break;
  }
  return { waves, truncated };
}

function startAction(game, p) {
  const g = cloneGame(game);
  const pl = g.players[p];
  pl.hadTurn = true;
  pl.turns = (pl.turns || 0) + 1;
  g.moves++;
  return g;
}

function endAction(g, p, extra) {
  const { waves, truncated } = resolveChain(g, p);
  const combo = waves.length;
  if (combo > g.players[p].maxCombo) g.players[p].maxCombo = combo;
  const { eliminated, winner } = finishTurn(g);
  return { game: g, waves, combo, truncated, eliminated, winner, by: p, ...extra };
}

// 何粒まとめて置けるか（チャージなしなら1）
export function maxPlace(g, p) {
  return 1 + (g.charge ? Math.min(MAX_CHARGES, g.players[p].charges || 0) : 0);
}

export function canPlaceN(g, p, i, m) {
  if (!Number.isInteger(m) || m < 1 || m > maxPlace(g, p)) return false;
  if (!canPlace(g, p, i)) return false;
  return m === 1 || g.owner[i] === p; // まとめて置けるのは自分のマスだけ
}

// 置く。m>1 は溜めた粒も使ってまとめて置く（置き終えてから連鎖）
export function applyMove(game, p, i, m = 1) {
  if (game.winner || currentPlayer(game) !== p || !canPlaceN(game, p, i, m)) return null;
  const g = startAction(game, p);
  g.players[p].charges -= m - 1;
  g.players[p].lastShift = false;
  g.cnt[i] += m;
  g.owner[i] = p;
  return endAction(g, p, { kind: 'place', cell: i, m });
}

export function canCharge(g, p) {
  const pl = g.players[p];
  return !!g.charge && !g.winner && currentPlayer(g) === p && (pl.charges || 0) < MAX_CHARGES &&
    (pl.turns || 0) + 1 >= CHARGE_FROM_TURN && cellCounts(g)[p] > 0;
}

// 溜める：置かずに粒を1つ溜めて手番を終える
export function applyCharge(game, p) {
  if (!canCharge(game, p)) return null;
  const g = startAction(game, p);
  g.players[p].charges++;
  g.players[p].lastShift = false;
  const { eliminated, winner } = finishTurn(g);
  return { game: g, waves: [], combo: 0, truncated: false, eliminated, winner, by: p, kind: 'charge' };
}

export function canShift(g, p, from, to) {
  if (!g.shift || g.winner || currentPlayer(g) !== p || g.players[p].lastShift) return false;
  const total = g.n * g.n;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= total || to >= total) return false;
  if (g.owner[from] !== p || g.cnt[from] < 1) return false;
  if (!neighbors(g.n, g.walls, from).includes(to)) return false;
  return g.owner[to] === -1 || g.owner[to] === p;
}

export function shiftTargets(g, p, from) {
  return neighbors(g.n, g.walls, from).filter((to) => canShift(g, p, from, to));
}

// 移す：自分の粒を1つ、上下左右の自分のマスか空きマスへ動かす（2回続けては不可）
export function applyShift(game, p, from, to) {
  if (!canShift(game, p, from, to)) return null;
  const g = startAction(game, p);
  g.players[p].lastShift = true;
  g.cnt[from]--;
  if (g.cnt[from] === 0) g.owner[from] = -1;
  g.cnt[to]++;
  g.owner[to] = p;
  return endAction(g, p, { kind: 'shift', cell: to, from });
}

// 受け取った行動を処理する（ホスト用の入口）
export function applyAction(game, p, a) {
  if (!a) return null;
  if (a.kind === 'place') return applyMove(game, p, a.cell, a.m || 1);
  if (a.kind === 'charge') return applyCharge(game, p);
  if (a.kind === 'shift') return applyShift(game, p, a.from, a.cell);
  return null;
}

// 置けるマスがないときは手番を飛ばす（1巡目に盤が埋まった場合など）
export function passTurn(game) {
  const g = cloneGame(game);
  const pl = g.players[currentPlayer(g)];
  pl.hadTurn = true;
  pl.lastShift = false;
  const { eliminated, winner } = finishTurn(g);
  return { game: g, eliminated, winner };
}

// 波の一覧から、各段の途中の盤を作り直す（演出用）
export function replayFrames(n, walls, before, by, cell, waves, opt = {}) {
  const caps = capacities(n, walls);
  const owner = before.owner.slice(), cnt = before.cnt.slice();
  if (Number.isInteger(opt.from)) {
    cnt[opt.from]--;
    if (cnt[opt.from] <= 0) { cnt[opt.from] = 0; owner[opt.from] = -1; }
  }
  cnt[cell] += opt.m || 1;
  owner[cell] = by;
  const frames = [{ owner: owner.slice(), cnt: cnt.slice(), burst: [] }];
  for (const w of waves) {
    for (const j of w) { cnt[j] -= caps[j]; if (cnt[j] <= 0) { cnt[j] = 0; owner[j] = -1; } }
    // mid：弾けて粒が減った直後（隣に粒が届く前）の盤
    const mid = { owner: owner.slice(), cnt: cnt.slice() };
    const flights = [];
    for (const j of w) for (const k of neighbors(n, walls, j)) { cnt[k]++; owner[k] = by; flights.push([j, k]); }
    frames.push({ owner: owner.slice(), cnt: cnt.slice(), burst: w, mid, flights });
  }
  return frames;
}

// ---------- ブラインド：本人用の盤 ----------

// viewer：プレイヤー番号（観戦者は -1）。他の人のマスは -2（誰かのマス）、粒の数は 0。
export function boardFor(g, viewer, reveal = false) {
  if (!g.blind || reveal) return { owner: g.owner.slice(), cnt: g.cnt.slice() };
  const total = g.n * g.n;
  const owner = new Array(total), cnt = new Array(total);
  const myTeam = viewer >= 0 && g.teamMode ? g.players[viewer].team : null;
  for (let i = 0; i < total; i++) {
    const o = g.owner[i];
    const visible = o === -1 || (viewer >= 0 && (o === viewer || (myTeam !== null && g.players[o].team === myTeam)));
    if (o === -1) { owner[i] = -1; cnt[i] = 0; }
    else if (visible) { owner[i] = o; cnt[i] = g.cnt[i]; }
    else { owner[i] = -2; cnt[i] = 0; }
  }
  return { owner, cnt };
}

export function boardDiff(a, b) {
  const out = [];
  for (let i = 0; i < a.owner.length; i++) if (a.owner[i] !== b.owner[i] || a.cnt[i] !== b.cnt[i]) out.push(i);
  return out;
}

// ---------- 通信データの検査 ----------

export function sanitizeName(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20);
}

const isInt = Number.isInteger;
const isIntArr = (a, len, lo, hi) => Array.isArray(a) && a.length === len && a.every((x) => isInt(x) && x >= lo && x <= hi);

// 参加者側：ホストから届いた状態の検査。古い番号・形が変なデータは false。
export function acceptView(msg, lastN) {
  if (!msg || typeof msg !== 'object' || msg.t !== 'view') return false;
  if (!isInt(msg.n) || msg.n <= lastN) return false;
  const v = msg.v;
  if (!v || typeof v !== 'object') return false;
  if (!['lobby', 'play', 'over'].includes(v.phase)) return false;
  if (!Array.isArray(v.members) || v.members.length > 32) return false;
  if (v.phase === 'lobby') return true;
  const g = v.game;
  if (!g || typeof g !== 'object') return false;
  if (!isInt(g.n) || g.n < MIN_SIZE || g.n > MAX_SIZE) return false;
  const total = g.n * g.n;
  if (!Array.isArray(g.players) || g.players.length < 1 || g.players.length > MAX_PLAYERS) return false;
  const k = g.players.length;
  if (!isIntArr(g.walls, total, 0, 1)) return false;
  if (!isIntArr(g.owner, total, -2, k - 1)) return false;
  if (!isIntArr(g.cnt, total, 0, 999)) return false;
  if (!isIntArr(g.order, k, 0, k - 1)) return false;
  if (!isInt(g.turn) || g.turn < 0 || g.turn >= k) return false;
  return true;
}

// ホスト側：参加者から届いた手の検査。形が正しければマス番号、だめなら null。
export function parseMove(msg) {
  if (!msg || typeof msg !== 'object' || msg.t !== 'move') return null;
  return isInt(msg.cell) ? msg.cell : null;
}

// ホスト側：参加者から届いた行動の検査。形が正しければ {kind,...}、だめなら null。
export function parseAction(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.t === 'move') {
    if (!isInt(msg.cell)) return null;
    const m = msg.m === undefined ? 1 : msg.m;
    if (!isInt(m) || m < 1 || m > 1 + MAX_CHARGES) return null;
    return { kind: 'place', cell: msg.cell, m };
  }
  if (msg.t === 'charge') return { kind: 'charge' };
  if (msg.t === 'shift') return isInt(msg.from) && isInt(msg.to) ? { kind: 'shift', from: msg.from, cell: msg.to } : null;
  return null;
}
