import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, openPage, setupRoom, view, waitFor, playUntilOver, tryMove } from './helpers.js';

let srv, br;
test.before(async () => { srv = await startServer(); br = await launch(); });
test.after(async () => { await br.browser.close(); srv.close(); });

test('通常モード：部屋を作る → 参加 → 設定 → 開始 → 決着 → もう一度', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base);
  // 参加者側にも設定が届く
  await host.selectOption('#set-size', '4');
  await waitFor(async () => (await view(others[0])).settings.size === 4);
  assert.equal(await others[0].isDisabled('#set-size'), true); // 参加者は変えられない
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  const v0 = await view(host);
  assert.equal(v0.game.n, 4);
  assert.deepEqual(v0.game.order, [0, 1, 2]);
  const vs = await playUntilOver(all);
  const w = vs[0].game.winner;
  assert.ok(w && Number.isInteger(w.player));
  for (const p of all) {
    await p.waitForSelector('#result');
    assert.match(await p.textContent('#result'), /の勝ち/);
  }
  // 記録
  const recs = await others[0].evaluate(() => JSON.parse(localStorage.getItem('hajike.p1.records')));
  assert.equal(recs.length, 1);
  assert.ok(['win', 'lose'].includes(recs[0].result));
  // もう一度：先手が1人ずれる
  await host.click('#rematch');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play' && v.matchNo === 2));
  const v2 = await view(others[1]);
  assert.deepEqual(v2.game.order, [1, 2, 0]);
  assert.equal(v2.game.turn, 1);
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});

test('コンボの演出：連鎖が起きると全員の画面に段数が出る', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base);
  await host.selectOption('#set-size', '4');
  await host.click('#start');
  await waitFor(async () => (await view(others[1])).phase === 'play');
  let seen = false;
  for (let s = 0; s < 300 && !seen; s++) {
    for (const p of all) await tryMove(p);
    const v = await view(others[1]);
    if (v.anim && v.anim.combo >= 2) seen = true;
    if (v.phase === 'over') break;
    await new Promise((r) => setTimeout(r, 80));
  }
  if (seen) {
    await waitFor(async () => /連鎖/.test(await others[1].textContent('#last-combo')));
  }
  await Promise.all(all.map((p) => p.close()));
});

test('再接続：参加者を開き直すと元の席に戻る。ホストを開き直して再開できる', async () => {
  const { host, others, all, code } = await setupRoom(br.ctx, srv.base);
  await host.click('#start');
  await waitFor(async () => (await view(others[0])).phase === 'play');
  // ホスト→A→B と1手ずつ
  for (const p of all) {
    await waitFor(async () => { const v = await view(p); return v.game.turn === v.game.me; });
    await tryMove(p);
    await waitFor(async () => { const v = await view(p); return v.game.turn !== v.game.me; });
  }
  const before = await view(others[0]);
  assert.equal(before.game.me, 1);
  // 参加者Aを開き直す
  await others[0].reload();
  await waitFor(async () => { const v = await view(others[0]); return v && v.phase === 'play'; });
  const after = await view(others[0]);
  assert.equal(after.game.me, 1);
  assert.equal(after.game.players[1].cells, before.game.players[1].cells);
  // ホストを開き直す → 部屋を再開
  await host.reload();
  await host.waitForSelector('#resume');
  assert.match(await host.textContent('#resume'), new RegExp(code));
  await host.click('#resume');
  await waitFor(async () => { const v = await view(host); return v && v.phase === 'play'; });
  // 参加者は自動で再接続し、続けられる
  await waitFor(async () => (await view(host)).game.players.every((p) => p.conn), 15000);
  const mv = (await view(host)).game.moves;
  for (const p of all) await tryMove(p);
  await waitFor(async () => (await view(others[1])).game.moves > mv);
  await Promise.all(all.map((p) => p.close()));
});

test('制限時間切れで自動で置かれる', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ']);
  await host.selectOption('#set-timer', '10');
  await host.click('#start');
  await waitFor(async () => (await view(others[0])).phase === 'play');
  assert.match(await others[0].textContent('#timer'), /残り \d+秒/);
  await waitFor(async () => (await view(others[0])).game.moves === 1, 14000);
  const v = await view(others[0]);
  assert.equal(v.game.turn, 1);
  await Promise.all(all.map((p) => p.close()));
});

test('途中参加は観戦になる', async () => {
  const { host, others, all, code } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ']);
  await host.click('#start');
  await waitFor(async () => (await view(others[0])).phase === 'play');
  const late = await openPage(br.ctx, srv.base, 'late', code);
  await late.fill('#name', 'チコク');
  await late.click('#join');
  await late.waitForSelector('#spectate');
  assert.equal((await view(late)).game.me, -1);
  await Promise.all([...all, late].map((p) => p.close()));
});

test('スマホの縦画面（iPhone相当）で崩れない：10×10でもタップしやすい', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ']);
  await host.selectOption('#set-size', '10');
  await host.click('#start');
  await waitFor(async () => (await view(others[0])).phase === 'play');
  for (const p of all) {
    const m = await p.evaluate(() => {
      const b = document.querySelector('#board').getBoundingClientRect();
      const c = document.querySelector('#board .cell').getBoundingClientRect();
      return { iw: innerWidth, sw: document.documentElement.scrollWidth, bw: b.width, left: b.left, cw: c.width };
    });
    assert.ok(m.sw <= m.iw, '横スクロールが出ない');
    assert.ok(m.left >= 0 && m.left + m.bw <= m.iw, '盤が画面の幅に収まる');
    assert.ok(m.cw >= 30, `マスが小さすぎない（${m.cw}px）`);
  }
  await host.screenshot({ path: 'e2e/shots/iphone-10x10.png' });
  await Promise.all(all.map((p) => p.close()));
});

test('コンボの演出：5段で大きな文字、10段で揺れ、15段でフラッシュと名前', async () => {
  const p = await openPage(br.ctx, srv.base, 'fx');
  const st = (c) => p.evaluate((c) => {
    window.__hj.comboFx(c, 'テスト');
    return {
      text: document.querySelector('#combo').textContent,
      big: document.querySelector('#combo').classList.contains('big'),
      shake: document.body.classList.contains('shaking'),
      flash: document.querySelector('#flash').classList.contains('on'),
      banner: document.querySelector('#banner').classList.contains('show') ? document.querySelector('#banner').textContent : '',
    };
  }, c);
  const s3 = await st(3);
  assert.equal(s3.text, '3連鎖！'); assert.equal(s3.big, false);
  const s5 = await st(5);
  assert.equal(s5.big, true); assert.equal(s5.shake, false);
  await p.evaluate(() => { document.querySelector('#flash').className = ''; document.querySelector('#banner').className = ''; });
  const s10 = await st(10);
  assert.equal(s10.shake, true); assert.equal(s10.flash, false);
  const s15 = await st(15);
  assert.equal(s15.flash, true); assert.equal(s15.banner, 'テスト が15連鎖！');
  await p.close();
});

test('演出の速さ：ボタンで3段階に切り替わり、保存される', async () => {
  const p = await openPage(br.ctx, srv.base, 'spd');
  await p.evaluate(() => localStorage.removeItem('hajike.spd.speed'));
  await p.reload();
  assert.equal(await p.textContent('#btn-speed'), '速さ：ふつう');
  await p.click('#btn-speed');
  assert.equal(await p.textContent('#btn-speed'), '速さ：はやい');
  await p.click('#btn-speed');
  assert.equal(await p.textContent('#btn-speed'), '速さ：ゆっくり');
  await p.reload();
  assert.equal(await p.textContent('#btn-speed'), '速さ：ゆっくり');
  await p.close();
});

test('マスの枠：収容限界の数だけ○があり、粒の数だけ塗られる', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, ['ホスト', 'アオイ']);
  await host.selectOption('#set-size', '5');
  await host.selectOption('#set-walls', '0');
  await host.click('#start');
  await waitFor(async () => (await view(host)).phase === 'play');
  const slots = await host.evaluate(() => [...document.querySelectorAll('#board .cell')].map((c) => c.querySelectorAll('.dots i').length));
  assert.equal(slots[0], 2); assert.equal(slots[2], 3); assert.equal(slots[12], 4);
  await tryMove(host);
  await waitFor(async () => (await view(others[0])).game.moves === 1);
  const v = await view(others[0]);
  const i = v.game.owner.findIndex((o) => o === 0);
  const on = await others[0].evaluate((i) => document.querySelectorAll(`#board .cell[data-i="${i}"] .dots i.on`).length, i);
  assert.equal(on, v.game.cnt[i]);
  await Promise.all(all.map((p) => p.close()));
});

test('PC（1366×768）：10×10でも持ちマス数がスクロールせずに見える', async () => {
  const ctx = await br.browser.newContext({ viewport: { width: 1366, height: 768 } });
  const { host, others, all } = await setupRoom(ctx, srv.base, ['ホスト', 'アオイ', 'ベニ', 'ミドリ', 'キイ', 'ムラサキ']);
  await host.selectOption('#set-size', '10');
  await host.click('#start');
  await waitFor(async () => (await view(others[0])).phase === 'play');
  const m = await host.evaluate(() => {
    const last = [...document.querySelectorAll('#players li')].at(-1).getBoundingClientRect();
    const b = document.querySelector('#board').getBoundingClientRect();
    return { lastBottom: last.bottom, boardBottom: b.bottom, ih: innerHeight, cw: document.querySelector('#board .cell').getBoundingClientRect().width };
  });
  assert.ok(m.lastBottom <= m.ih, `持ちマス数が画面内（${m.lastBottom} <= ${m.ih}）`);
  assert.ok(m.boardBottom <= m.ih, '盤が画面内');
  assert.ok(m.cw >= 40);
  await host.screenshot({ path: 'e2e/shots/pc-10x10.png' });
  await Promise.all(all.map((p) => p.close()));
  await ctx.close();
});
