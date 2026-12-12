import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launch, setupRoom, view, waitFor, playUntilOver, tryMove } from './helpers.js';

let srv, br;
test.before(async () => { srv = await startServer(); br = await launch(); });
test.after(async () => { await br.browser.close(); srv.close(); });

const NAMES = ['ホスト', 'アオイ', 'ベニ', 'ミドリ'];

test('チーム戦：手動とランダムの割り当て、交互の手番、味方に置けない、チームの勝敗', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, NAMES);
  await host.selectOption('#set-size', '5');
  await host.selectOption('#set-timer', '0');
  await host.check('#set-team');
  await host.waitForSelector('#random-teams');
  // ランダム：2チームに2人ずつ
  await host.click('#random-teams');
  await waitFor(async () => {
    const v = await view(others[0]);
    const t = v.members.map((m) => m.team);
    return t.filter((x) => x === 0).length === 2 && t.filter((x) => x === 1).length === 2;
  });
  // 手動：A=ホスト・アオイ、B=ベニ・ミドリ
  await host.selectOption('#team-0', '0');
  await host.selectOption('#team-1', '0');
  await host.selectOption('#team-2', '1');
  await host.selectOption('#team-3', '1');
  await waitFor(async () => (await view(others[2])).members.map((m) => m.team).join() === '0,0,1,1');
  await host.screenshot({ path: 'e2e/shots/team-lobby.png' });
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  const v = await view(others[0]);
  assert.deepEqual(v.game.order, [0, 2, 1, 3]); // A1→B1→A2→B2
  assert.equal(v.game.teamMode, true);
  // 色：同じチームは同系色（チップの色が違う・記号も違う）
  const chips = await host.$$eval('#players .chip', (els) => els.map((e) => [e.textContent, getComputedStyle(e).backgroundColor]));
  assert.equal(new Set(chips.map((c) => c[1])).size, 4);
  assert.equal(new Set(chips.map((c) => c[0])).size, 4);
  // 数手進めて、味方のマスが「置けるマス」になっていないことを確認
  for (let s = 0; s < 6; s++) { for (const p of all) await tryMove(p); await new Promise((r) => setTimeout(r, 150)); }
  const okTeam = await waitFor(async () => {
    for (const p of all) {
      const r = await p.evaluate(() => {
        const v = window.__hj.view;
        const g = v.game;
        if (g.turn !== g.me || document.querySelector('#board .cell.burst')) return null;
        const me = g.me;
        const cells = [...document.querySelectorAll('#board .cell')];
        return cells.every((c, i) => {
          const o = g.owner[i];
          const mate = o >= 0 && o !== me && g.players[o].team === g.players[me].team;
          return !(mate && c.classList.contains('can'));
        });
      });
      if (r !== null) return { r };
    }
    return null;
  });
  assert.equal(okTeam.r, true);
  assert.ok(await host.$('#team-cells'));
  await host.screenshot({ path: 'e2e/shots/team-play.png' });
  const end = await playUntilOver(all);
  const w = end[0].game.winner;
  assert.ok(Number.isInteger(w.team));
  assert.match(await others[1].textContent('#result'), /チーム[AB]の勝ち/);
  // 勝ったチームの2人の記録が「勝ち」
  const res = await Promise.all(others.map((p, k) => p.evaluate((key) => JSON.parse(localStorage.getItem(key)).at(-1).result, `hajike.p${k + 1}.records`)));
  const teams = [0, 1, 1]; // アオイ=A, ベニ=B, ミドリ=B
  res.forEach((r, k) => assert.equal(r, teams[k] === w.team ? 'win' : 'lose'));
  for (const p of all) assert.equal(p.__errors || 0, 0);
  await Promise.all(all.map((p) => p.close()));
});

test('チーム戦＋ブラインド：味方のマスだけ色と粒が見え、相手チームは灰色', async () => {
  const { host, others, all } = await setupRoom(br.ctx, srv.base, NAMES);
  await host.selectOption('#set-size', '5');
  await host.check('#set-team');
  await host.check('#set-blind');
  await host.waitForSelector('#team-3');
  await host.selectOption('#team-1', '0');
  await host.selectOption('#team-2', '1');
  await host.selectOption('#team-3', '1');
  await waitFor(async () => (await view(others[2])).members.map((m) => m.team).join() === '0,0,1,1');
  await host.click('#start');
  await waitFor(async () => (await Promise.all(all.map(view))).every((v) => v.phase === 'play'));
  await waitFor(async () => {
    for (const p of all) await tryMove(p);
    const v = await view(host);
    return v.phase !== 'play' || v.game.moves >= 8;
  }, 40000, 150);
  for (const [k, p] of others.entries()) {
    const log = await p.evaluate(() => window.__hj.log);
    let sawMate = false;
    for (const m of log) {
      const g = m && m.v && m.v.game;
      if (!g || !g.hidden) continue;
      const myTeam = g.players[g.me].team;
      g.owner.forEach((o, i) => {
        if (o >= 0) {
          assert.equal(g.players[o].team, myTeam, `p${k + 1}: 相手チームの色が届いた`);
          if (o !== g.me) sawMate = true;
        } else if (o === -2) assert.equal(g.cnt[i], 0);
      });
    }
    assert.ok(sawMate, `p${k + 1}: 味方のマスが見えている`);
  }
  await Promise.all(all.map((p) => p.close()));
});
