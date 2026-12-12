import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';
import { HostEngine, DISCONNECT_WAIT_MS } from '../src/host.js';

function setup(opts = {}) {
  let t = 1000;
  const sent = [];
  const local = [];
  let saved = null;
  const deps = {
    code: 'ABCDEF',
    hostPid: 'host-pid-0001',
    hostName: 'ホスト',
    now: () => t,
    random: L.makeRng(7),
    send: (peer, msg) => sent.push({ peer, msg }),
    save: (s) => { saved = s; },
    onLocalView: (m) => local.push(m),
    settings: opts.settings,
  };
  const e = new HostEngine(deps);
  return { e, sent, local, deps, adv: (ms) => { t += ms; }, getSaved: () => saved, setTime: (x) => { t = x; } };
}

const lastTo = (sent, peer) => [...sent].reverse().find((x) => x.peer === peer)?.msg;

test('参加 → 開始 → 手番の検査（手番でない人の手は捨てる）', () => {
  const { e, sent } = setup();
  e.handleHello('peerA', { t: 'hello', pid: 'pid-aaaaaaaa', name: 'A' });
  e.handleHello('peerB', { t: 'hello', pid: 'pid-bbbbbbbb', name: 'B' });
  assert.equal(e.s.members.length, 3);
  assert.ok(e.start());
  assert.equal(e.s.phase, 'play');
  // 先手はホスト
  assert.equal(L.currentPlayer(e.s.game), 0);
  assert.equal(e.handleMessage('peerA', { t: 'move', cell: 0 }), false);
  assert.equal(e.handleMessage('peerX', { t: 'move', cell: 0 }), false); // 知らない相手
  assert.equal(e.localMove(0), true);
  assert.equal(e.handleMessage('peerA', { t: 'move', cell: 0 }), false); // 他人のマス
  assert.equal(e.handleMessage('peerA', { t: 'move', cell: 'x' }), false); // 形が変
  assert.equal(e.handleMessage('peerA', { t: 'move', cell: 5 }), true);
  const v = lastTo(sent, 'peerA');
  assert.equal(v.t, 'view');
  assert.ok(L.acceptView(v, 0));
  // プレイヤーIDは送らない
  assert.ok(!JSON.stringify(v).includes('pid-aaaaaaaa'));
  assert.ok(!JSON.stringify(v).includes('host-pid-0001'));
});

test('状態の番号は増え続ける', () => {
  const { e, sent } = setup();
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  const n1 = lastTo(sent, 'peerA').n;
  e.updateSettings({ size: 8 });
  const n2 = lastTo(sent, 'peerA').n;
  assert.ok(n2 > n1);
});

test('ホストのIDを名乗る hello は受け付けない', () => {
  const { e } = setup();
  e.handleHello('peerA', { pid: 'host-pid-0001', name: 'なりすまし' });
  assert.equal(e.s.members.length, 1);
});

test('制限時間切れで自動で置かれる', () => {
  const { e, adv } = setup({ settings: { timer: 10 } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  assert.equal(e.tick(), false);
  adv(9000);
  assert.equal(e.tick(), false);
  adv(1500);
  assert.equal(e.tick(), true);
  assert.equal(e.s.game.moves, 1);
  assert.equal(L.currentPlayer(e.s.game), 1);
});

test('切断中の手番は15秒で自動（制限時間なしでも）', () => {
  const { e, adv } = setup();
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  e.localMove(0);
  e.handleLeave('peerA');
  assert.equal(e.s.members.length, 2); // 席は残る
  adv(DISCONNECT_WAIT_MS - 100);
  assert.equal(e.tick(), false);
  adv(200);
  assert.equal(e.tick(), true);
  assert.equal(e.s.game.moves, 2);
});

test('再接続：同じIDで戻れば元の席で、すぐ最新の状態が届く', () => {
  const { e, sent } = setup();
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  e.localMove(0);
  e.handleLeave('peerA');
  e.handleHello('peerA2', { pid: 'pid-aaaaaaaa', name: 'A' });
  const v = lastTo(sent, 'peerA2');
  assert.equal(v.v.game.me, 1);
  assert.equal(e.handleMessage('peerA2', { t: 'move', cell: 15 }), true);
});

test('途中参加は観戦。次の試合から参加', () => {
  const { e, sent } = setup();
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  e.handleHello('peerC', { pid: 'pid-cccccccc', name: 'C' });
  const v = lastTo(sent, 'peerC').v;
  assert.equal(v.game.me, -1);
  assert.equal(v.game.players.length, 2);
});

test('ブラインド：参加者に届くデータに他の人の色と粒の数が入らない', () => {
  const { e, sent } = setup({ settings: { blind: true, size: 5 } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.handleHello('peerB', { pid: 'pid-bbbbbbbb', name: 'B' });
  e.start();
  e.localMove(0); // host = 0
  e.handleMessage('peerA', { t: 'move', cell: 24 }); // A = 1
  e.handleMessage('peerB', { t: 'move', cell: 12 }); // B = 2
  e.localMove(0);
  const all = sent.filter((x) => x.peer === 'peerA').map((x) => x.msg.v);
  for (const v of all) {
    if (!v.game || !v.game.hidden) continue;
    assert.ok(!v.game.owner.includes(0) && !v.game.owner.includes(2));
    v.game.owner.forEach((o, i) => { if (o !== 1) assert.equal(v.game.cnt[i], 0); });
    if (v.anim) {
      assert.equal(v.anim.before, undefined);
      assert.equal(v.anim.waves, undefined);
      assert.equal(v.anim.cell, undefined);
    }
  }
  // 持ちマス数は全員に見せる
  const last = all.at(-1);
  assert.equal(last.game.players[0].cells, 2); // 角に2回目で爆発して2マス
  assert.equal(last.game.players[2].cells, 1);
});

test('ホストを開き直して再開できる', () => {
  const s = setup();
  s.e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  s.e.start();
  s.e.localMove(0);
  const saved = s.getSaved();
  const local = [];
  const e2 = new HostEngine({ ...s.deps, onLocalView: (m) => local.push(m) }, JSON.parse(JSON.stringify(saved)));
  assert.equal(e2.s.phase, 'play');
  assert.equal(e2.s.game.moves, 1);
  e2.handleHello('peerA9', { pid: 'pid-aaaaaaaa', name: 'A' });
  assert.equal(e2.handleMessage('peerA9', { t: 'move', cell: 15 }), true);
  assert.ok(e2.s.ver > saved.ver);
});

test('もう一度：先手が1人ずつずれる', () => {
  const { e } = setup({ settings: { size: 4 } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  assert.equal(L.currentPlayer(e.s.game), 0);
  e.s.phase = 'over';
  e.rematch();
  assert.equal(L.currentPlayer(e.s.game), 1);
});

test('チーム戦：2チーム以上でないと始められない', () => {
  const { e } = setup({ settings: { team: true } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.setTeam(0, 0); e.setTeam(1, 0);
  assert.equal(e.canStart().ok, false);
  e.setTeam(1, 1);
  assert.equal(e.canStart().ok, true);
});

test('障害物：設定した数の壁で始まり、全員に壁が見える', () => {
  const { e, sent } = setup({ settings: { size: 6, walls: 4 } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  const v = lastTo(sent, 'peerA').v;
  assert.equal(v.game.walls.filter(Boolean).length, e.s.wallsPlaced);
  assert.ok(e.s.wallsPlaced > 0 && e.s.wallsPlaced <= 4);
  assert.ok(L.isPointSymmetric(6, v.game.walls));
});

test('チャージ・粒移し：参加者からの行動を受け付け、不正な行動は捨てる', () => {
  const { e, sent } = setup({ settings: { size: 5, charge: true, shift: true } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  // ホスト=0, A=1
  e.localMove(12); e.handleMessage('peerA', { t: 'move', cell: 0 });
  assert.equal(e.handleMessage('peerA', { t: 'charge' }), false); // 手番でない
  assert.equal(e.localMove({ kind: 'charge' }), false); // まだ2回目
  assert.equal(e.localMove({ kind: 'shift', from: 12, cell: 13 }), true);
  assert.equal(e.handleMessage('peerA', { t: 'shift', from: 0, to: 13 }), false); // 2つ先＋相手のマス
  assert.equal(e.handleMessage('peerA', { t: 'shift', from: 0, to: 1 }), true);
  assert.equal(e.localMove({ kind: 'shift', from: 13, cell: 12 }), false); // 2回続けて移せない
  assert.equal(e.localMove(13), true);
  e.handleMessage('peerA', { t: 'move', cell: 24 });
  assert.equal(e.localMove({ kind: 'charge' }), true); // ホストの4回目
  const v = lastTo(sent, 'peerA').v;
  assert.equal(v.game.players[0].charges, 1); // 溜めた数は全員に見える
  assert.equal(v.anim.kind, 'charge');
  assert.equal(e.handleMessage('peerA', { t: 'move', cell: 24, m: 2 }), false); // Aは溜めていない
});

test('ブラインド：移した場所は他の人に送らない', () => {
  const { e, sent } = setup({ settings: { size: 5, blind: true, shift: true } });
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.start();
  e.localMove(12); e.handleMessage('peerA', { t: 'move', cell: 0 });
  e.localMove({ kind: 'shift', from: 12, cell: 13 });
  const v = lastTo(sent, 'peerA').v;
  assert.equal(v.anim.kind, 'shift');
  assert.equal(v.anim.from, undefined);
  assert.equal(v.anim.cell, undefined);
  assert.equal(v.anim.before, undefined);
});

test('切断した人：ロビーでは20秒で一覧から消え、試合中は席が残る', () => {
  const { e, adv } = setup();
  e.handleHello('peerA', { pid: 'pid-aaaaaaaa', name: 'A' });
  e.handleHello('peerB', { pid: 'pid-bbbbbbbb', name: 'B' });
  e.handleLeave('peerA');
  adv(10000); e.tick();
  assert.equal(e.s.members.length, 3); // 開き直しの間は残る
  e.handleHello('peerA2', { pid: 'pid-aaaaaaaa', name: 'A' }); // 戻ってきた
  e.handleLeave('peerB');
  adv(21000); e.tick();
  assert.deepEqual(e.s.members.map((m) => m.name), ['ホスト', 'A']);
  // 試合中は残る
  e.start();
  e.handleLeave('peerA2');
  adv(60000); e.tick();
  assert.equal(e.s.members.length, 2);
  // 試合が終わってロビーに戻ると消える
  e.s.phase = 'over';
  e.toLobby();
  assert.deepEqual(e.s.members.map((m) => m.name), ['ホスト']);
});
