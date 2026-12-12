import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openPage, setupRoom, view, waitFor, playUntilOver, tryMove } from './helpers.js';

let srv, br;
test.before(async () => { srv = await startServer(); br = await launch(); });
test.after(async () => { await br.browser.close(); srv.close(); });

// 本人に届いたデータに、他の人の色と粒の数が入っていないか
function checkHidden(v, label) {
  const g = v.game;
  if (!g || !g.hidden) return 0;
  const me = g.me;
  g.owner.forEach((o, i) => {
    assert.ok(o === -1 || o === -2 || o === me, `${label}: マス${i}に他人の色 ${o}`);
    if (o !== me) assert.equal(g.cnt[i], 0, `${label}: マス${i}に他人の粒の数`);
  });
  if (v.anim) {
    assert.equal(v.anim.before, undefined, `${label}: 演出に盤の全体`);
    assert.equal(v.anim.waves, undefined, `${label}: 演出に連鎖の場所`);
    assert.equal(v.anim.cell, undefined, `${label}: 演出に置いた場所`);
  }
  return 1;
}

test('ブラインド：各ブラウザに他の人の情報が届かない。試合後は全部公開', async () => {
  const { host, others, all, code } = await setupRoom(br.ctx, srv.base);
  await host.selectOption('#set-size', '5');
  await host.selectOption('#set-timer', '0');
  await host.check('#set-blind');
  await waitFor(async () => (await view(others[1])).settings.blind === true);
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  // 途中参加の観戦者
  const late = await openPage(br.ctx, srv.base, 'late2', code);
  await late.fill('#name', '観戦さん');
  await late.click('#join');
  await late.waitForSelector('#spectate');

  // 何手か進めてから、受け取った生データを検査
  for (let s = 0; s < 12; s++) {
    for (const p of all) await tryMove(p);
    await new Promise((r) => setTimeout(r, 150));
  }
  const vs = await Promise.all(all.map(view));
  assert.ok(vs[0].game.moves >= 3);
  for (const [k, p] of [others[0], others[1], late].entries()) {
    const log = await p.evaluate(() => window.__hj.log);
    let checked = 0;
    for (const m of log) if (m && m.t === 'view') checked += checkHidden(m.v, 'p' + k);
    assert.ok(checked > 0, '検査したデータがある');
  }
  // 観戦者は全部灰色
  const lv = await view(late);
  assert.ok(lv.game.owner.every((o) => o === -1 || o === -2));
  assert.ok(lv.game.owner.includes(-2));
  // ホスト本人の画面も本人用の盤
  checkHidden(vs[0], 'host');
  assert.ok(vs[0].game.hidden);
  // 画面上：他人のマスは灰色で、選べない
  const domOk = await others[0].evaluate(() => {
    const v = window.__hj.view;
    const cells = [...document.querySelectorAll('#board .cell')];
    return cells.every((c, i) => (v.game.owner[i] === -2) === c.classList.contains('hid') && !(c.classList.contains('hid') && c.classList.contains('can')));
  });
  assert.ok(domOk);
  // 持ちマス数は全員に見える
  assert.ok(vs[1].game.players.every((p) => Number.isInteger(p.cells)));
  assert.equal(vs[1].game.players.reduce((a, p) => a + p.cells, 0), vs[0].game.players.reduce((a, p) => a + p.cells, 0));
  await others[0].screenshot({ path: 'e2e/shots/blind-play.png' });

  // 決着 → 全部公開
  const end = await playUntilOver(all);
  for (const v of end) {
    assert.equal(v.game.hidden, false);
    assert.ok(!v.game.owner.includes(-2));
  }
  await waitFor(async () => !(await view(late)).game.hidden);
  await others[0].screenshot({ path: 'e2e/shots/blind-over.png' });
  for (const p of [...all, late]) assert.equal(p.__errors || 0, 0);
  await Promise.all([...all, late].map((p) => p.close()));
});
