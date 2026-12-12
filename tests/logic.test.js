import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';

const P = (k, teams) => [...Array(k)].map((_, i) => ({ name: 'p' + i, team: teams ? teams[i] : 0 }));

function setBoard(g, cells) {
  // cells: {index: [owner, cnt]}
  for (const [i, [o, c]] of Object.entries(cells)) { g.owner[+i] = o; g.cnt[+i] = c; }
  g.players.forEach((p) => { p.hadTurn = true; });
}

test('収容限界：角2・端3・中央4', () => {
  const n = 5;
  assert.equal(L.capacity(n, null, 0), 2);
  assert.equal(L.capacity(n, null, 4), 2);
  assert.equal(L.capacity(n, null, 24), 2);
  assert.equal(L.capacity(n, null, 2), 3);
  assert.equal(L.capacity(n, null, 10), 3);
  assert.equal(L.capacity(n, null, 12), 4);
});

test('収容限界：壁の隣はその分だけ減る', () => {
  const n = 5;
  const walls = new Array(25).fill(0);
  walls[12] = 1;
  assert.equal(L.capacity(n, walls, 7), 3); // 中央の上
  assert.equal(L.capacity(n, walls, 11), 3);
  walls[6] = 1;
  assert.equal(L.capacity(n, walls, 7), 2);
  assert.equal(L.capacities(n, walls)[12], 0);
});

test('置けるマス：空き・自分のマスだけ。他人と壁は不可', () => {
  const g = L.createGame({ n: 4, players: P(2) });
  g.owner[1] = 1; g.cnt[1] = 1;
  g.owner[2] = 0; g.cnt[2] = 1;
  g.walls[3] = 1;
  assert.ok(L.canPlace(g, 0, 0));
  assert.ok(L.canPlace(g, 0, 2));
  assert.ok(!L.canPlace(g, 0, 1));
  assert.ok(!L.canPlace(g, 0, 3));
  assert.ok(!L.canPlace(g, 0, 16));
  assert.ok(!L.canPlace(g, 0, 1.5));
});

test('1段の連鎖：角が爆発して隣が自分の色になる', () => {
  const g = L.createGame({ n: 4, players: P(2) });
  setBoard(g, { 0: [0, 1], 1: [1, 1], 15: [1, 1] });
  const r = L.applyMove(g, 0, 0);
  assert.equal(r.combo, 1);
  assert.deepEqual(r.waves, [[0]]);
  assert.equal(r.game.owner[0], -1);
  assert.equal(r.game.cnt[0], 0);
  assert.equal(r.game.owner[1], 0);
  assert.equal(r.game.cnt[1], 2);
  assert.equal(r.game.owner[4], 0);
  assert.equal(r.game.cnt[4], 1);
});

test('複数段の連鎖と、同時爆発を1段と数えること', () => {
  // 4x4：0 を置くと爆発 → 1 と 4 が同時に爆発（2段）→ 2,5,8 へ
  const g = L.createGame({ n: 4, players: P(2) });
  setBoard(g, { 0: [0, 1], 1: [0, 2], 4: [0, 2], 15: [1, 1] });
  const r = L.applyMove(g, 0, 0);
  assert.equal(r.waves.length, r.combo);
  assert.deepEqual(r.waves[0], [0]);
  assert.deepEqual(r.waves[1].sort((a, b) => a - b), [1, 4]);
  assert.ok(r.combo >= 2);
  // 再生した最後の盤と一致する
  const frames = L.replayFrames(4, g.walls, { owner: g.owner, cnt: g.cnt }, 0, 0, r.waves);
  assert.deepEqual(frames.at(-1).owner, r.game.owner);
  assert.deepEqual(frames.at(-1).cnt, r.game.cnt);
  // 1段目：角0が弾けて、右(1)と下(4)の2方向に飛ぶ。途中の盤では0が空き
  assert.deepEqual(frames[1].flights.map((f) => f.join()).sort(), ["0,1", "0,4"]);
  assert.equal(frames[1].mid.owner[0], -1);
  assert.equal(frames[1].mid.cnt[1], 2);
});

test('3連鎖の例：置く→隣3マス同時→その先1マス', () => {
  const n = 5;
  const g = L.createGame({ n, players: P(2) });
  // 中央12に3、上下左右(7,11,13,17)のうち 7,11,13 が限界-1、さらに 2 が限界-1
  setBoard(g, { 12: [0, 3], 7: [0, 3], 11: [0, 3], 13: [0, 3], 2: [0, 2], 24: [1, 1] });
  const r = L.applyMove(g, 0, 12);
  assert.equal(r.combo, 3);
  assert.deepEqual(r.waves[0], [12]);
  assert.deepEqual(r.waves[1], [7, 11, 13]);
  assert.deepEqual(r.waves[2], [2]);
});

test('勝ちが決まったら連鎖が止まる', () => {
  const g = L.createGame({ n: 4, players: P(2) });
  // 相手の唯一のマスを1段目で奪う
  setBoard(g, { 0: [0, 1], 1: [1, 1], 5: [0, 3], 6: [0, 3], 9: [0, 3], 10: [0, 3] });
  const r = L.applyMove(g, 0, 0);
  assert.deepEqual(r.winner, { player: 0 });
  assert.equal(r.combo, 1);
  assert.deepEqual(r.game.winner, { player: 0 });
});

test('1000段で打ち切る安全装置', () => {
  // 1巡目が終わっていない（勝ち判定なし）状態で、全マスが限界ぎりぎり → 終わらない連鎖
  const n = 4;
  const g = L.createGame({ n, players: P(3) });
  const caps = L.capacities(n, g.walls);
  for (let i = 0; i < 16; i++) { g.owner[i] = 0; g.cnt[i] = caps[i] - 1; }
  g.cnt[5] = caps[5] - 1;
  const r = L.applyMove(g, 0, 0);
  assert.equal(r.combo, L.MAX_WAVES);
  assert.equal(r.truncated, true);
});

test('1巡目は脱落しない。全員が置いた後に0マスなら脱落', () => {
  const g = L.createGame({ n: 4, players: P(3) });
  let r = L.applyMove(g, 0, 0);
  assert.deepEqual(r.eliminated, []);
  assert.ok(r.game.players.every((p) => p.alive));
  r = L.applyMove(r.game, 1, 15);
  assert.deepEqual(r.eliminated, []);
  // 3人目が置く前に、2人目のマスを1人目が奪っても、まだ脱落しない（3人目が未手番）
  const g2 = r.game;
  g2.turnPos = 0;
  g2.owner[0] = 0; g2.cnt[0] = 1;
  g2.owner[1] = 1; g2.cnt[1] = 1;
  g2.owner[15] = -1; g2.cnt[15] = 0;
  const r2 = L.applyMove(g2, 0, 0);
  assert.equal(r2.game.owner[1], 0);
  assert.ok(r2.game.players[1].alive);
  assert.equal(r2.winner, null);
  r2.game.turnPos = r2.game.order.indexOf(2);
  // 3人目が置いて1巡目が終わると、0マスの2人目が脱落
  const r3 = L.applyMove(r2.game, 2, 10);
  assert.deepEqual(r3.eliminated, [1]);
  assert.equal(r3.game.players[1].alive, false);
  assert.equal(L.currentPlayer(r3.game), 0);
});

test('手番：脱落した人は飛ばす。手番でない人は置けない', () => {
  const g = L.createGame({ n: 4, players: P(3) });
  assert.equal(L.applyMove(g, 1, 0), null);
  const r = L.applyMove(g, 0, 0);
  assert.equal(L.currentPlayer(r.game), 1);
});

test('先手のずらし：rotate で先手が1人ずつ変わる', () => {
  assert.deepEqual(L.makeOrder(P(3), false, 0), [0, 1, 2]);
  assert.deepEqual(L.makeOrder(P(3), false, 1), [1, 2, 0]);
  assert.deepEqual(L.makeOrder(P(3), false, 4), [1, 2, 0]);
});

test('ブラインド：本人用の盤に他の人の色と粒の数が入らない', () => {
  const g = L.createGame({ n: 4, players: P(3), blind: true });
  setBoard(g, { 0: [0, 1], 1: [1, 2], 2: [2, 1], 3: [1, 1] });
  const b = L.boardFor(g, 0);
  assert.deepEqual(b.owner.slice(0, 4), [0, -2, -2, -2]);
  assert.deepEqual(b.cnt.slice(0, 4), [1, 0, 0, 0]);
  assert.ok(!b.owner.includes(1) && !b.owner.includes(2));
  // 観戦者は全部灰色
  const s = L.boardFor(g, -1);
  assert.deepEqual(s.owner.slice(0, 4), [-2, -2, -2, -2]);
  assert.ok(s.cnt.every((c) => c === 0));
  // 公開
  assert.deepEqual(L.boardFor(g, 0, true).owner.slice(0, 4), [0, 1, 2, 1]);
});

test('ブラインド：差分は本人の見え方が変わったマスだけ', () => {
  const g = L.createGame({ n: 4, players: P(2), blind: true });
  const a = L.boardFor({ ...g, owner: [0, 1, ...new Array(14).fill(-1)], cnt: [1, 1, ...new Array(14).fill(0)] }, 0);
  const b = L.boardFor({ ...g, owner: [1, 1, ...new Array(14).fill(-1)], cnt: [1, 2, ...new Array(14).fill(0)] }, 0);
  assert.deepEqual(L.boardDiff(a, b), [0]); // 1番は灰色のまま（粒の変化は見えない）
});

test('チーム戦：手番はチームが交互（A1→B1→A2→B2）', () => {
  // 参加順 A,A,B,B
  assert.deepEqual(L.makeOrder(P(4, [0, 0, 1, 1]), true, 0), [0, 2, 1, 3]);
  // 2対2対2
  assert.deepEqual(L.makeOrder(P(6, [0, 1, 2, 0, 1, 2]), true, 0), [0, 1, 2, 3, 4, 5]);
  // 2対2対1
  assert.deepEqual(L.makeOrder(P(5, [0, 0, 1, 1, 2]), true, 0), [0, 2, 4, 1, 3]);
});

test('チーム戦：味方のマスに置けない。爆発で味方のマスも自分の色にする', () => {
  const g = L.createGame({ n: 4, players: P(4, [0, 1, 0, 1]), teamMode: true });
  setBoard(g, { 0: [0, 1], 1: [2, 1], 15: [1, 1], 14: [3, 1] });
  assert.ok(!L.canPlace(g, 0, 1)); // 味方(2)のマス
  g.turnPos = g.order.indexOf(0);
  const r = L.applyMove(g, 0, 0);
  assert.equal(r.game.owner[1], 0); // 味方のマスも自分の色に
  assert.equal(r.game.cnt[1], 2);
});

test('チーム戦：チームの勝敗。片方のチームが全員脱落で終了', () => {
  const g = L.createGame({ n: 4, players: P(4, [0, 1, 0, 1]), teamMode: true });
  setBoard(g, { 0: [0, 1], 1: [1, 1], 4: [3, 1], 10: [2, 1] });
  g.turnPos = g.order.indexOf(0);
  const r = L.applyMove(g, 0, 0);
  assert.deepEqual(r.winner, { team: 0 });
  assert.deepEqual(L.teamCounts(r.game), { 0: 3, 1: 0 });
  // 1人だけ脱落してもチームは続く
  const g2 = L.createGame({ n: 4, players: P(4, [0, 1, 0, 1]), teamMode: true });
  setBoard(g2, { 0: [0, 1], 1: [1, 1], 15: [3, 1], 10: [2, 1] });
  g2.turnPos = g2.order.indexOf(0);
  const r2 = L.applyMove(g2, 0, 0);
  assert.equal(r2.winner, null);
  assert.deepEqual(r2.eliminated, [1]);
});

test('チーム戦＋ブラインド：味方のマスは色と粒の数が見える', () => {
  const g = L.createGame({ n: 4, players: P(4, [0, 1, 0, 1]), teamMode: true, blind: true });
  setBoard(g, { 0: [0, 1], 1: [1, 2], 2: [2, 2], 3: [3, 1] });
  const b = L.boardFor(g, 0);
  assert.deepEqual(b.owner.slice(0, 4), [0, -2, 2, -2]);
  assert.deepEqual(b.cnt.slice(0, 4), [1, 0, 2, 0]);
});

test('ランダムなチーム分けは人数がほぼ均等', () => {
  const t = L.randomTeams(5, 2, L.makeRng(3));
  const c0 = t.filter((x) => x === 0).length;
  assert.ok(c0 === 2 || c0 === 3);
  const t3 = L.randomTeams(6, 3, L.makeRng(9));
  assert.deepEqual([0, 1, 2].map((k) => t3.filter((x) => x === k).length), [2, 2, 2]);
});

test('壁の配置：点対称・つながっている・収容限界がすべて2以上', () => {
  for (let n = 4; n <= 10; n++) {
    for (let seed = 1; seed <= 15; seed++) {
      const want = L.maxWalls(n);
      const { walls, count } = L.generateWalls(n, want, L.makeRng(seed * 31 + n));
      assert.equal(walls.filter(Boolean).length, count);
      assert.ok(count <= want);
      assert.ok(L.isPointSymmetric(n, walls), `対称 n=${n}`);
      assert.ok(L.wallsValid(n, walls), `条件 n=${n}`);
      const caps = L.capacities(n, walls);
      walls.forEach((w, i) => { if (!w) assert.ok(caps[i] >= 2); });
    }
  }
});

test('壁の配置：0個なら壁なし、上限を超える指定は上限まで', () => {
  assert.equal(L.generateWalls(6, 0, L.makeRng(1)).count, 0);
  assert.ok(L.generateWalls(6, 999, L.makeRng(1)).count <= L.maxWalls(6));
});

test('壁がある盤：壁には粒が飛ばず、連鎖も壁を越えない', () => {
  const n = 4;
  const walls = new Array(16).fill(0);
  walls[1] = 1; walls[14] = 1;
  const g = L.createGame({ n, walls, players: P(2) });
  setBoard(g, { 0: [0, 0], 15: [1, 1] });
  // 角0の限界は1（右が壁）。置いた瞬間に爆発し、下(4)だけに飛ぶ
  assert.equal(L.capacity(n, walls, 0), 1);
  const r = L.applyMove(g, 0, 0);
  assert.equal(r.game.cnt[1], 0);
  assert.equal(r.game.owner[1], -1);
  assert.equal(r.game.owner[4], 0);
});

test('受信データの検査：古い番号・形が変なデータを捨てる', () => {
  const ok = { t: 'view', n: 5, v: { phase: 'lobby', members: [] } };
  assert.ok(L.acceptView(ok, 4));
  assert.ok(!L.acceptView(ok, 5));
  assert.ok(!L.acceptView(ok, 9));
  assert.ok(!L.acceptView(null, 0));
  assert.ok(!L.acceptView({ t: 'view', n: '6', v: ok.v }, 0));
  assert.ok(!L.acceptView({ t: 'view', n: 6, v: { phase: 'hack', members: [] } }, 0));
  const g = { n: 4, walls: new Array(16).fill(0), owner: new Array(16).fill(-1), cnt: new Array(16).fill(0), players: [{}, {}], order: [0, 1], turn: 0 };
  assert.ok(L.acceptView({ t: 'view', n: 6, v: { phase: 'play', members: [], game: g } }, 0));
  assert.ok(!L.acceptView({ t: 'view', n: 6, v: { phase: 'play', members: [], game: { ...g, owner: [1] } } }, 0));
  assert.ok(!L.acceptView({ t: 'view', n: 6, v: { phase: 'play', members: [], game: { ...g, n: 50 } } }, 0));
  assert.ok(!L.acceptView({ t: 'view', n: 6, v: { phase: 'play', members: [], game: { ...g, turn: 7 } } }, 0));
});

test('手のデータの検査', () => {
  assert.equal(L.parseMove({ t: 'move', cell: 3 }), 3);
  assert.equal(L.parseMove({ t: 'move', cell: '3' }), null);
  assert.equal(L.parseMove({ t: 'x', cell: 3 }), null);
  assert.equal(L.parseMove(null), null);
});

test('名前は20文字までに切り詰め、制御文字を取り除く', () => {
  assert.equal(L.sanitizeName('a'.repeat(30)).length, 20);
  assert.equal(L.sanitizeName('<b>x</b>\n'), '<b>x</b>');
});
