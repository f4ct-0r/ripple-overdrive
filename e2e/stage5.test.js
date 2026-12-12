import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, setupRoom, view, waitFor, playUntilOver, tryAct } from './helpers.js';

let srv, br;
test.before(async () => { srv = await startServer(); br = await launch(); });
test.after(async () => { await br.browser.close(); srv.close(); });

const myTurn = (p) => waitFor(async () => { const v = await view(p); return v.game.turn === v.game.me && !(await p.$('#fx .fly')) && !!(await p.$('#board .cell.can')); });
const clickCell = (p, i) => p.click(`#board .cell[data-i="${i}"]`, { force: true });

test('チャージと粒移し：ボタンで溜める・まとめて置く・移す', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ']);
  const A = others[0];
  await host.selectOption('#set-size', '5');
  await host.selectOption('#set-walls', '0');
  await host.selectOption('#set-timer', '0');
  await host.check('#set-charge');
  await host.check('#set-shift');
  await waitFor(async () => { const st = (await view(A)).settings; return st.charge && st.shift; });
  await host.click('#start');
  await waitFor(async () => (await view(A)).phase === 'play');
  // 3巡は普通に置く（ホストは角0に寄せない。Aは右下の角）
  const plan = [[host, 12], [A, 24], [host, 6], [A, 23], [host, 18], [A, 19]];
  for (const [p, i] of plan) { await myTurn(p); await clickCell(p, i); await waitFor(async () => (await view(p)).game.turn !== (await view(p)).game.me); }
  // ホストの4回目：溜める
  await myTurn(host);
  assert.equal(await host.isDisabled('#act-charge'), false);
  await host.click('#act-charge');
  await waitFor(async () => (await view(A)).game.players[0].charges === 1);
  assert.match(await A.textContent('#players'), /●/);
  // Aは移す：自分のマスを選んで、隣へ
  await myTurn(A);
  await A.click('#act-shift');
  const from = await A.evaluate(() => +document.querySelector('#board .cell.can').dataset.i);
  await clickCell(A, from);
  assert.ok(await A.$(`#board .cell.sel[data-i="${from}"]`));
  const to = await A.evaluate(() => +document.querySelector('#board .cell.can:not(.sel)').dataset.i);
  const before = (await view(A)).game;
  await clickCell(A, to);
  await waitFor(async () => (await view(A)).game.moves === before.moves + 1);
  const after = (await view(A)).game;
  assert.equal(after.players[1].lastShift, true);
  // 次の番は「移す」が押せない
  await myTurn(host);
  await host.click('#amt-2');
  // 2粒まとめ置きは自分のマスだけが選べる
  const ok = await host.evaluate(() => { const v = window.__hj.view; return [...document.querySelectorAll('#board .cell.can')].every((c) => v.game.owner[+c.dataset.i] === v.game.me); });
  assert.ok(ok);
  const mine = await host.evaluate(() => +document.querySelector('#board .cell.can').dataset.i);
  const m0 = (await view(host)).game.moves;
  await clickCell(host, mine);
  await waitFor(async () => (await view(A)).game.moves === m0 + 1);
  assert.equal((await view(A)).game.players[0].charges, 0);
  await myTurn(A);
  assert.equal(await A.isDisabled('#act-shift'), true);
  await host.screenshot({ path: 'e2e/shots/overdrive.png' });
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});

test('全部の組み合わせ：チャージ＋粒移し＋ブラインド＋チーム戦＋障害物で決着まで', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ', 'ベニ', 'ミドリ']);
  await host.selectOption('#set-size', '6');
  await host.selectOption('#set-timer', '0');
  await host.check('#set-blind');
  await host.check('#set-team');
  await host.check('#set-charge');
  await host.check('#set-shift');
  await host.selectOption('#set-walls', '2');
  await host.waitForSelector('#random-teams');
  await host.click('#random-teams');
  await waitFor(async () => (await view(others[2])).members.map((m) => m.team).filter((t) => t === 0).length === 2);
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  const end = await playUntilOver(all, 1500, tryAct);
  assert.ok(Number.isInteger(end[0].game.winner.team));
  // ブラインド中に届いたデータに、移した場所が入っていない
  for (const p of others) {
    const log = await p.evaluate(() => window.__hj.log);
    for (const m of log) {
      const v = m && m.v;
      if (v && v.game && v.game.hidden && v.anim) { assert.equal(v.anim.from, undefined); assert.equal(v.anim.before, undefined); }
    }
  }
  const used = end[0].game.players.reduce((a, p) => a + p.turns, 0);
  assert.ok(used > 0);
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});

test('切断した人は、ロビーでは20秒で一覧から消える', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ', 'ベニ']);
  await others[1].close();
  await waitFor(async () => (await view(host)).members.some((m) => !m.conn), 8000);
  assert.equal((await view(host)).members.length, 3); // すぐには消えない
  await waitFor(async () => (await view(host)).members.length === 2, 30000, 500);
  assert.deepEqual((await view(others[0])).members.map((m) => m.name), ['ホスト', 'アオイ']);
  await Promise.all([host, others[0]].map((p) => p.close()));
});
