import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';

const P = (k) => [...Array(k)].map((_, i) => ({ name: 'p' + i, team: 0 }));
// 2人で、決まった手を順に打つ
function playSeq(g, seq) {
  for (const [p, a] of seq) {
    const r = L.applyAction(g, p, a);
    assert.ok(r, `手 ${JSON.stringify(a)} が通らない`);
    g = r.game;
  }
  return g;
}
const place = (cell, m = 1) => ({ kind: 'place', cell, m });

test('チャージ：オフのときは溜められない・まとめて置けない', () => {
  const g = L.createGame({ n: 5, players: P(2) });
  assert.equal(L.canCharge(g, 0), false);
  assert.equal(L.maxPlace(g, 0), 1);
  assert.equal(L.applyAction(g, 0, place(0, 2)), null);
});

test('チャージ：自分の4回目の手番から。マスが0では溜められない', () => {
  let g = L.createGame({ n: 5, players: P(2), charge: true });
  assert.equal(L.canCharge(g, 0), false); // 1回目・マスなし
  g = playSeq(g, [[0, place(12)], [1, place(0)], [0, place(12)], [1, place(4)], [0, place(6)], [1, place(20)]]);
  assert.equal(L.currentPlayer(g), 0);
  assert.equal(L.canCharge(g, 0), true); // 4回目
  const r = L.applyCharge(g, 0);
  assert.equal(r.game.players[0].charges, 1);
  assert.equal(r.combo, 0);
  assert.equal(L.currentPlayer(r.game), 1); // 手番は進む
  assert.deepEqual(r.game.owner, g.owner); // 盤は変わらない
});

test('チャージ：上限は2つ。まとめ置きで使うと減る', () => {
  let g = L.createGame({ n: 5, players: P(2), charge: true });
  g = playSeq(g, [[0, place(12)], [1, place(0)], [0, place(6)], [1, place(4)], [0, place(18)], [1, place(20)]]);
  g = playSeq(g, [[0, { kind: 'charge' }], [1, place(24)], [0, { kind: 'charge' }], [1, place(2)]]);
  assert.equal(g.players[0].charges, 2);
  assert.equal(L.canCharge(g, 0), false);
  assert.equal(L.maxPlace(g, 0), 3);
  assert.equal(L.applyAction(g, 0, place(13, 2)), null); // まとめて置けるのは自分のマスだけ
  assert.equal(L.applyAction(g, 0, place(12, 4)), null); // 上限を超える
  const r = L.applyAction(g, 0, place(6, 2));
  assert.equal(r.game.players[0].charges, 1);
  assert.equal(r.game.cnt[6], 3);
});

test('まとめ置き：置き終えてから連鎖する（中央の1粒に3粒足して弾ける）', () => {
  let g = L.createGame({ n: 5, players: P(2), charge: true });
  g = playSeq(g, [[0, place(12)], [1, place(0)], [0, place(6)], [1, place(4)], [0, place(18)], [1, place(20)]]);
  g = playSeq(g, [[0, { kind: 'charge' }], [1, place(24)], [0, { kind: 'charge' }], [1, place(2)]]);
  // 12 には1粒。3粒まとめて足すと4（限界）→ 弾けて空きになり、上下左右へ
  assert.equal(g.cnt[12], 1);
  const r = L.applyAction(g, 0, place(12, 3));
  assert.equal(r.combo, 1);
  assert.equal(r.game.cnt[12], 0);
  assert.equal(r.game.owner[12], -1);
  assert.equal(r.game.owner[13], 0);
  const frames = L.replayFrames(5, g.walls, { owner: g.owner, cnt: g.cnt }, 0, 12, r.waves, { m: 3 });
  assert.deepEqual(frames.at(-1).cnt, r.game.cnt);
});

test('粒移し：上下左右の自分のマスか空きマスへ。2回続けては不可', () => {
  let g = L.createGame({ n: 5, players: P(2), shift: true });
  g = playSeq(g, [[0, place(12)], [1, place(0)], [0, place(12)], [1, place(4)]]);
  assert.equal(L.canShift(g, 0, 12, 13), true);
  assert.equal(L.canShift(g, 0, 12, 18), false); // 斜め
  assert.equal(L.canShift(g, 0, 12, 14), false); // 2つ先
  assert.equal(L.canShift(g, 0, 0, 1), false); // 他人のマスから
  assert.deepEqual(L.shiftTargets(g, 0, 12).sort((a, b) => a - b), [7, 11, 13, 17]);
  const r = L.applyShift(g, 0, 12, 13);
  assert.equal(r.game.cnt[12], 1);
  assert.equal(r.game.cnt[13], 1);
  assert.equal(r.game.owner[13], 0);
  g = playSeq(r.game, [[1, place(20)]]);
  assert.equal(L.canShift(g, 0, 12, 7), false); // 2回続けては移せない
  g = playSeq(g, [[0, place(24)], [1, place(4)]]);
  assert.equal(L.canShift(g, 0, 12, 7), true); // 置いた後なら移せる
});

test('粒移し：相手のマスと壁には移せない。1粒のマスから移すと空きになる', () => {
  const walls = new Array(25).fill(0); walls[7] = 1;
  let g = L.createGame({ n: 5, walls, players: P(2), shift: true });
  g = playSeq(g, [[0, place(12)], [1, place(13)]]);
  assert.equal(L.canShift(g, 0, 12, 13), false);
  assert.equal(L.canShift(g, 0, 12, 7), false);
  const r = L.applyShift(g, 0, 12, 11);
  assert.equal(r.game.owner[12], -1);
  assert.equal(r.game.cnt[12], 0);
  assert.equal(r.game.owner[11], 0);
});

test('粒移し：移した先が限界に達すると連鎖する', () => {
  let g = L.createGame({ n: 4, players: P(2), shift: true });
  // 0（角・限界2）に1粒、1（端・限界3）に1粒 → 1から0へ移すと0が弾ける
  g = playSeq(g, [[0, place(0)], [1, place(15)], [0, place(1)], [1, place(14)]]);
  const r = L.applyShift(g, 0, 1, 0);
  assert.equal(r.combo, 1);
  assert.equal(r.game.owner[4], 0);
  const frames = L.replayFrames(4, g.walls, { owner: g.owner, cnt: g.cnt }, 0, 0, r.waves, { from: 1 });
  assert.deepEqual(frames.at(-1).cnt, r.game.cnt);
  assert.deepEqual(frames.at(-1).owner, r.game.owner);
});

test('行動の検査：形が変なデータは捨てる', () => {
  assert.deepEqual(L.parseAction({ t: 'move', cell: 3 }), { kind: 'place', cell: 3, m: 1 });
  assert.deepEqual(L.parseAction({ t: 'move', cell: 3, m: 3 }), { kind: 'place', cell: 3, m: 3 });
  assert.equal(L.parseAction({ t: 'move', cell: 3, m: 4 }), null);
  assert.equal(L.parseAction({ t: 'move', cell: 3, m: 0 }), null);
  assert.deepEqual(L.parseAction({ t: 'charge' }), { kind: 'charge' });
  assert.deepEqual(L.parseAction({ t: 'shift', from: 1, to: 2 }), { kind: 'shift', from: 1, cell: 2 });
  assert.equal(L.parseAction({ t: 'shift', from: '1', to: 2 }), null);
  assert.equal(L.parseAction({ t: 'nuke' }), null);
});
