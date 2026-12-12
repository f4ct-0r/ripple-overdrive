import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium, devices } from 'playwright';

export async function startServer() {
  const root = join(process.cwd(), 'docs');
  const srv = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = join(root, p.endsWith('/') ? p + 'index.html' : p);
    if (!f.startsWith(root) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': extname(f) === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream', connection: 'close' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}/`, close: () => { srv.closeAllConnections?.(); srv.close(); } };
}

export async function launch() {
  const browser = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...iphone });
  return { browser, ctx };
}

export async function openPage(ctx, base, who, hash = '') {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.error(`[${who}] pageerror`, e.message); page.__errors = (page.__errors || 0) + 1; });
  await page.goto(`${base}?net=local&who=${who}${hash ? '#' + hash : ''}`);
  // テストは演出を「はやい」で動かす（設定ボタンのテストは別にある）
  await page.evaluate((w) => { if (!localStorage.getItem(`hajike.${w}.speed`)) localStorage.setItem(`hajike.${w}.speed`, '"fast"'); }, who);
  return page;
}

export async function createRoom(page, name) {
  await page.fill('#name', name);
  await page.click('#create');
  await page.waitForSelector('#room-code');
  return (await page.textContent('#room-code')).trim();
}

export async function joinRoom(page, name) {
  await page.fill('#name', name);
  await page.click('#join');
  await page.waitForSelector('#members');
}

export const view = (page) => page.evaluate(() => {
  const v = window.__hj.view;
  return v ? JSON.parse(JSON.stringify(v)) : null;
});

export async function waitFor(fn, timeout = 15000, step = 100) {
  const t0 = Date.now();
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (Date.now() - t0 > timeout) throw new Error('waitFor timeout');
    await new Promise((res) => setTimeout(res, step));
  }
}

export async function waitMembers(page, n) {
  await waitFor(async () => (await page.$$('#members li')).length >= n);
}

// 自分の番なら1手打つ（自分の粒が多いマス優先 → 早く決着する）。打ったら true。
export async function tryMove(page) {
  const i = await page.evaluate(() => {
    const v = window.__hj.view;
    if (!v || v.phase !== 'play' || !v.game || v.game.turn !== v.game.me) return -1;
    const cells = [...document.querySelectorAll('#board .cell.can')];
    if (!cells.length) return -1;
    const g = v.game;
    let best = -1, bestScore = -1;
    for (const c of cells) {
      const k = +c.dataset.i;
      const s = (g.owner[k] === g.me ? 10 + g.cnt[k] : 0) + Math.random();
      if (s > bestScore) { bestScore = s; best = k; }
    }
    return best;
  });
  if (i < 0) return false;
  await page.click(`#board .cell[data-i="${i}"]`, { force: true, timeout: 3000 }).catch((e) => { if (process.env.DBG) console.log("click failed", e.message.slice(0, 400)); });
  return true;
}

// 置く・溜める・移すをランダムに混ぜて1手打つ（チャージ・粒移しの通しテスト用）
export async function tryAct(page) {
  const mine = await page.evaluate(() => { const v = window.__hj.view; return !!(v && v.phase === 'play' && v.game.turn === v.game.me && !document.querySelector('#fx .fly')); });
  if (!mine) return false;
  const r = Math.random();
  if (r < 0.15 && await page.$('#act-charge:not([disabled])')) { await page.click('#act-charge').catch(() => {}); return true; }
  if (r < 0.35 && await page.$('#act-shift:not([disabled])')) {
    await page.click('#act-shift').catch(() => {});
    const from = await page.$('#board .cell.can');
    if (from) {
      await from.click({ force: true }).catch(() => {});
      const to = await page.$('#board .cell.can:not(.sel)');
      if (to) { await to.click({ force: true }).catch(() => {}); return true; }
    }
    await page.click('#act-place').catch(() => {});
  }
  if (r > 0.8 && await page.$('#amt-3')) await page.click('#amt-3').catch(() => {});
  return tryMove(page);
}

export async function playUntilOver(pages, maxSteps = 600, mover = tryMove) {
  for (let s = 0; s < maxSteps; s++) {
    const vs = await Promise.all(pages.map(view));
    if (vs.every((v) => v && v.phase === 'over')) return vs;
    let moved = false;
    for (const p of pages) if (await mover(p)) moved = true;
    await new Promise((r) => setTimeout(r, moved ? 120 : 60));
  }
  throw new Error('決着しませんでした');
}

export async function setupRoom(ctx, base, names = ['ホスト', 'アオイ', 'ベニ']) {
  const host = await openPage(ctx, base, 'h');
  const code = await createRoom(host, names[0]);
  const others = [];
  for (let k = 1; k < names.length; k++) {
    const p = await openPage(ctx, base, 'p' + k, code);
    await joinRoom(p, names[k]);
    others.push(p);
  }
  await waitMembers(host, names.length);
  return { host, others, code, all: [host, ...others] };
}
