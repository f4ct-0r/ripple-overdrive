import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, setupRoom, view, waitFor, playUntilOver, tryMove } from './helpers.js';

let srv, br;
test.before(async () => { srv = await startServer(); br = await launch(); });
test.after(async () => { await br.browser.close(); srv.close(); });

function caps(n, walls) {
  const out = [];
  for (let i = 0; i < n * n; i++) {
    if (walls[i]) { out.push(0); continue; }
    const r = Math.floor(i / n), c = i % n;
    let k = 0;
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < n && cc >= 0 && cc < n && !walls[rr * n + cc]) k++;
    }
    out.push(k);
  }
  return out;
}

test('障害物：壁が点対称に置かれ、全員に表示され、壁には置けない', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base);
  await host.selectOption('#set-size', '7');
  await host.selectOption('#set-timer', '0');
  // 7×7 の上限は 49×15% = 7個
  const maxOpt = await host.$$eval('#set-walls option', (os) => Math.max(...os.map((o) => +o.value)));
  assert.equal(maxOpt, 7);
  await host.selectOption('#set-walls', '7');
  await waitFor(async () => (await view(others[0])).settings.walls === 7);
  // 盤を小さくすると、壁の数も上限に合わせて減る
  await host.selectOption('#set-size', '4');
  await waitFor(async () => (await view(others[0])).settings.walls === 2);
  await host.selectOption('#set-size', '7');
  await host.selectOption('#set-walls', '7');
  await waitFor(async () => (await view(others[0])).settings.walls === 7);
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  const vs = await Promise.all(all.map(view));
  const g = vs[0].game;
  const count = g.walls.filter(Boolean).length;
  assert.ok(count > 0 && count <= 7);
  assert.equal(count, g.wallsPlaced);
  for (let i = 0; i < 49; i++) assert.equal(g.walls[i], g.walls[48 - i]);
  caps(7, g.walls).forEach((c, i) => { if (!g.walls[i]) assert.ok(c >= 2); });
  for (const v of vs) assert.deepEqual(v.game.walls, g.walls);
  for (const p of all) {
    const ok = await p.evaluate(() => {
      const v = window.__hj.view;
      return [...document.querySelectorAll('#board .cell')].every((c, i) => (v.game.walls[i] === 1) === c.classList.contains('wall') && !(c.classList.contains('wall') && c.classList.contains('can')));
    });
    assert.ok(ok);
  }
  await host.screenshot({ path: 'e2e/shots/walls.png' });
  await playUntilOver(all);
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});

test('全部の組み合わせ：ブラインド＋チーム戦＋障害物＋制限時間で決着まで', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ', 'ベニ', 'ミドリ']);
  await host.selectOption('#set-size', '6');
  await host.selectOption('#set-timer', '30');
  await host.check('#set-blind');
  await host.check('#set-team');
  await host.selectOption('#set-walls', '4');
  await host.waitForSelector('#random-teams');
  await host.click('#random-teams');
  await waitFor(async () => {
    const t = (await view(others[2])).members.map((m) => m.team);
    return t.filter((x) => x === 0).length === 2;
  });
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  const g0 = (await view(others[0])).game;
  assert.ok(g0.hidden && g0.teamMode && g0.wallsPlaced > 0);
  await host.screenshot({ path: 'e2e/shots/all-modes.png' });
  const end = await playUntilOver(all, 900);
  assert.ok(Number.isInteger(end[0].game.winner.team));
  assert.ok(end.every((v) => !v.game.hidden));
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});
