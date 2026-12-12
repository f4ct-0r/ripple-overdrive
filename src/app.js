// Ripple Overdrive：画面。表示は textContent だけを使う（innerHTML は使わない）。
import * as L from './logic.js';
import { HostEngine, TIMER_OPTIONS } from './host.js';
import { createLocalNet, createTrysteroNet } from './net.js';
import { makeStore, randomId, randomCode, validCode, cleanRecords } from './store.js';
import { setSound, sfx } from './audio.js';

const TITLE = 'Ripple Overdrive';
const params = new URLSearchParams(location.search);
const NET = params.get('net') === 'local' ? 'local' : 'trystero';
const WHO = (params.get('who') || '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
const store = makeStore(WHO);
const T = { log: [], views: 0 }; // テスト用：受け取った生データ（ローカル通信のときだけ記録）
window.__hj = T;

// ---------- 色と記号 ----------
const PCOL = ['#ff5a5f', '#4c8dff', '#3ecf6e', '#ffc233', '#b77dff', '#2dd4cf'];
const SYMS = ['●', '▲', '■', '◆', '★', '✚'];
const TEAMS = [
  { name: 'A', shades: ['#ff4d4d', '#ff9b8f', '#c41f1f', '#ffc7c0', '#8f1010'] },
  { name: 'B', shades: ['#3d7dff', '#93b8ff', '#1a4fcc', '#c4d7ff', '#0e2f85'] },
  { name: 'C', shades: ['#2fc463', '#8fe3ab', '#17853e', '#c2f2d2', '#0b5527'] },
];
const teamName = (t) => 'チーム' + (TEAMS[t] ? TEAMS[t].name : '?');

function playerColor(g, i) {
  if (g.teamMode) {
    const t = g.players[i].team;
    const rank = g.players.slice(0, i).filter((p) => p.team === t).length;
    return TEAMS[t].shades[rank % 5];
  }
  return PCOL[i % PCOL.length];
}

// ---------- 小道具 ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
  }
  return el;
}
const $ = (sel) => document.querySelector(sel);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- 端末の情報 ----------
let pid = store.get('pid', null);
if (typeof pid !== 'string' || pid.length < 8) { pid = randomId(); store.set('pid', pid); }
let myName = L.sanitizeName(store.get('name', ''));
let soundOn = !!store.get('sound', false);
// 連鎖の演出の速さ（端末ごとの設定）：1段あたりの時間と、長い連鎖の合計の上限
const SPEEDS = {
  slow: { label: 'ゆっくり', wave: 480, budget: 18000 },
  normal: { label: 'ふつう', wave: 320, budget: 12000 },
  fast: { label: 'はやい', wave: 170, budget: 7000 },
};
const SPEED_ORDER = ['slow', 'normal', 'fast'];
const speedKey = () => { const k = store.get('speed', 'normal'); return SPEEDS[k] ? k : 'normal'; };

// ---------- 接続の状態 ----------
let role = null; // 'host' | 'client'
let engine = null;
let net = null;
let code = null;
let lastN = -1;
let hostPeer = null;
let view = null;
let queue = [];
let playing = false;
let lastAnimId = null;
let pendingMove = false;
// 自分の番の行動：'place'（置く）か 'shift'（移す）。amount はまとめて置く数、shiftFrom は移す元
let actMode = 'place';
let amount = 1;
let shiftFrom = -1;
let actKey = '';
let animBoard = null; // 演出中に描く盤
let showRecords = false;

function makeNet(c) {
  if (NET === 'local') return createLocalNet(c, WHO, role === 'client' ? (d) => T.log.push(JSON.parse(JSON.stringify(d))) : null);
  return createTrysteroNet(c);
}

function setHash(c) {
  try { history.replaceState(null, '', location.pathname + location.search + '#' + c); } catch (e) { location.hash = c; }
}

function startHost(saved) {
  role = 'host';
  code = saved ? saved.code : randomCode();
  net = makeNet(code);
  engine = new HostEngine(
    {
      code,
      hostPid: pid,
      hostName: myName,
      settings: store.get('lastSettings', null),
      send: (peer, msg) => net.send(msg, peer),
      save: (s) => { store.set('host', s); },
      onLocalView: (m) => receive(m),
    },
    saved,
  );
  net.onMessage((msg, peer) => {
    if (msg && msg.t === 'hello') engine.handleHello(peer, msg);
    else engine.handleMessage(peer, msg);
  });
  net.onPeerLeave((peer) => engine.handleLeave(peer));
  setInterval(() => engine.tick(), 250);
  store.del('lastJoin');
  setHash(code);
  engine.commit();
}

function startClient(c) {
  role = 'client';
  code = c;
  store.set('lastJoin', c);
  net = makeNet(code);
  const hello = (peer) => net.send({ t: 'hello', pid, name: myName }, peer);
  net.onPeerJoin(hello);
  net.onPeerLeave((peer) => {
    if (peer === hostPeer) { hostPeer = null; renderConn(); }
  });
  net.onMessage((msg, peer) => {
    if (!msg || msg.t !== 'view') return;
    if (hostPeer && peer !== hostPeer) return;
    if (!L.acceptView(msg, lastN)) return;
    hostPeer = peer;
    lastN = msg.n;
    renderConn();
    receive(msg);
  });
  setHash(code);
  renderWaiting();
}

// ---------- 受け取った状態の処理 ----------
function receive(msg) {
  const v = msg.v;
  v._recv = performance.now();
  T.views++;
  queue.push(v);
  pump();
}

async function pump() {
  if (playing) return;
  playing = true;
  try {
    while (queue.length) {
      const v = queue.shift();
      const a = v.anim;
      if (a && a.id !== lastAnimId && view && view.game && v.game && view.phase !== 'lobby' && queue.length < 3) {
        lastAnimId = a.id;
        await playAnim(v);
      }
      if (a) lastAnimId = a.id;
      applyView(v);
    }
  } finally {
    playing = false;
  }
}

function applyView(v) {
  const prev = view;
  view = v;
  pendingMove = false;
  animBoard = null;
  T.view = v;
  const key = v.game ? v.matchNo + ':' + v.game.moves : '';
  if (key !== actKey) { actKey = key; actMode = 'place'; amount = 1; shiftFrom = -1; }
  if (v.game && prev && prev.game && prev.matchNo === v.matchNo) {
    v.game.players.forEach((p, i) => {
      const q = prev.game.players[i];
      if (q && q.alive && !p.alive) toast(p.name + ' が脱落しました');
    });
  }
  if (v.phase === 'over' && (!prev || prev.phase !== 'over' || prev.matchNo !== v.matchNo)) {
    if (prev) sfx.win();
    saveRecord(v);
  }
  if (v.phase === 'play' && v.game && v.game.turn === v.game.me && prev && (prev.game?.turn !== v.game.turn || prev.phase !== 'play')) {
    sfx.place();
  }
  render();
}

// ---------- 連鎖の演出 ----------
function waveDelay(k, total, sp) {
  if (total * sp.wave <= sp.budget || k <= 10) return sp.wave;
  return Math.max(40, Math.floor((sp.budget - 10 * sp.wave) / (total - 10)));
}

// 弾けたマスから、隣のマスへ粒が飛ぶ
function spawnFlights(flights, burst, color, ms) {
  const layer = $('#fx');
  const board = $('#board');
  if (!layer || !board) return;
  const base = layer.getBoundingClientRect();
  const center = (i) => {
    const r = board.children[i].getBoundingClientRect();
    return [r.left - base.left + r.width / 2, r.top - base.top + r.height / 2, r.width];
  };
  const kids = [];
  for (const j of burst.slice(0, 60)) {
    const [x, y, w] = center(j);
    kids.push(h('span', { class: 'ring', style: { left: x + 'px', top: y + 'px', '--w': w + 'px', '--c': color, '--t': ms + 'ms' } }));
  }
  for (const [j, k] of flights.slice(0, 240)) {
    const [x, y, w] = center(j);
    const [x2, y2] = center(k);
    kids.push(h('span', { class: 'fly', style: { left: x + 'px', top: y + 'px', '--dx': (x2 - x) + 'px', '--dy': (y2 - y) + 'px', '--s': Math.max(6, w * 0.26) + 'px', '--c': color, '--t': ms + 'ms' } }));
  }
  layer.replaceChildren(...kids);
}

async function playAnim(v) {
  const g = v.game, a = v.anim;
  renderActions();
  const byName = g.players[a.by] ? g.players[a.by].name : '';
  const sp = SPEEDS[speedKey()];
  if (a.kind === 'charge') {
    toast(byName + ' が粒を溜めた（' + '●'.repeat(g.players[a.by].charges) + '）', 1600);
    sfx.place();
    await sleep(Math.round(sp.wave * 1.2));
    return;
  }
  if (a.before && a.waves) {
    const frames = L.replayFrames(g.n, g.walls, a.before, a.by, a.cell, a.waves, { m: a.m || 1, from: a.from ?? undefined });
    const color = playerColor(g, a.by);
    if (Number.isInteger(a.from)) {
      // 移す：元のマスから1粒すべっていく
      const cnt0 = a.before.cnt.slice(), own0 = a.before.owner.slice();
      cnt0[a.from]--; if (cnt0[a.from] <= 0) { cnt0[a.from] = 0; own0[a.from] = -1; }
      animBoard = { owner: own0, cnt: cnt0, burst: new Set(), hit: new Set(), last: a.cell };
      drawBoard(view, g);
      spawnFlights([[a.from, a.cell]], [], color, Math.round(sp.wave * 0.8));
      await sleep(Math.round(sp.wave * 0.8));
      $('#fx') && $('#fx').replaceChildren();
    } else if ((a.m || 1) > 1) {
      toast(byName + ' が' + a.m + '粒まとめて置いた！', 1400);
    }
    sfx.place();
    animBoard = { owner: frames[0].owner, cnt: frames[0].cnt, burst: new Set(), hit: new Set([a.cell]), last: a.cell };
    drawBoard(view, g);
    await sleep(Math.round(sp.wave * 0.8));
    for (let k = 1; k < frames.length; k++) {
      const f = frames[k];
      const d = waveDelay(k, frames.length, sp);
      const fly = Math.round(d * 0.6);
      // ① 弾ける：マスの粒が減り、四方へ粒が飛ぶ
      animBoard = { owner: f.mid.owner, cnt: f.mid.cnt, burst: new Set(f.burst), hit: new Set(), last: a.cell };
      drawBoard(view, g);
      spawnFlights(f.flights, f.burst, color, fly);
      sfx.burst(k);
      if (k >= 2) liveCombo(k);
      await sleep(fly);
      // ② 届く：隣のマスに粒が増え、色が変わる
      animBoard = { owner: f.owner, cnt: f.cnt, burst: new Set(), hit: new Set(f.flights.map((x) => x[1])), last: a.cell };
      drawBoard(view, g);
      await sleep(d - fly);
    }
    const layer = $('#fx');
    if (layer) layer.replaceChildren();
  } else if (a.diff) {
    animBoard = { owner: g.owner, cnt: g.cnt, burst: new Set(), hit: new Set(), diff: new Set(a.diff) };
    drawBoard(view, g);
    if (a.combo > 0) sfx.burst(Math.min(a.combo, 12));
    await sleep(Math.max(450, sp.wave * 1.5));
  }
  comboFx(a.combo, byName);
}

function liveCombo(k) {
  const el = $('#combo');
  el.textContent = k + '連鎖';
  el.className = 'show live' + (k >= 5 ? ' big' : '');
}

function comboFx(combo, name) {
  const el = $('#combo');
  if (combo < 2) { el.className = ''; return; }
  el.textContent = combo + '連鎖！';
  el.className = 'show end' + (combo >= 5 ? ' big' : '');
  clearTimeout(comboFx.t);
  comboFx.t = setTimeout(() => { el.className = ''; }, combo >= 5 ? 1600 : 900);
  if (combo >= 10) {
    const b = $('#board');
    if (b) { b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
    document.body.classList.remove('shaking'); void document.body.offsetWidth; document.body.classList.add('shaking');
    setTimeout(() => document.body.classList.remove('shaking'), 700);
  }
  if (combo >= 15) {
    const f = $('#flash');
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
    const bn = $('#banner');
    bn.textContent = name + ' が' + combo + '連鎖！';
    bn.classList.add('show');
    clearTimeout(comboFx.b);
    comboFx.b = setTimeout(() => bn.classList.remove('show'), 2600);
    sfx.bigCombo();
  }
}

T.comboFx = (c, n) => comboFx(c, n); // テスト用

// ---------- 記録 ----------
function modeLabel(st, g) {
  const m = [st.size + '×' + st.size];
  if (st.blind) m.push('ブラインド');
  if (st.team) m.push('チーム戦');
  if (g && g.wallsPlaced) m.push('障害物' + g.wallsPlaced);
  if (st.charge) m.push('チャージ');
  if (st.shift) m.push('粒移し');
  if (st.timer) m.push(st.timer + '秒');
  return m.join('・');
}

function saveRecord(v) {
  const g = v.game;
  if (!g) return;
  const key = v.room + '#' + v.matchNo;
  const recs = cleanRecords(store.get('records', []));
  if (recs.some((r) => r.key === key)) return;
  let result = 'watch';
  if (g.me >= 0 && g.winner) {
    const w = g.winner;
    result = (w.player === g.me || (w.team != null && g.players[g.me].team === w.team)) ? 'win' : 'lose';
  }
  recs.push({
    key,
    date: new Date().toISOString(),
    players: g.players.length,
    modes: modeLabel(v.settings, g),
    result,
    maxCombo: g.me >= 0 ? g.players[g.me].maxCombo : 0,
  });
  store.set('records', recs.slice(-500));
}

function exportRecords() {
  const data = { app: 'ripple-overdrive', version: 1, name: myName, records: cleanRecords(store.get('records', [])) };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: 'ripple-overdrive-records.json' });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function importRecords(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const data = JSON.parse(String(fr.result));
      const incoming = cleanRecords(Array.isArray(data) ? data : data.records);
      const cur = cleanRecords(store.get('records', []));
      const keys = new Set(cur.map((r) => r.key));
      const merged = cur.concat(incoming.filter((r) => !keys.has(r.key))).sort((a, b) => (a.date < b.date ? -1 : 1));
      store.set('records', merged.slice(-500));
      toast(incoming.length + '件を読み込みました');
      render();
    } catch (e) {
      toast('読み込めませんでした（形式が違います）');
    }
  };
  fr.readAsText(file);
}

function recordsPanel() {
  const recs = cleanRecords(store.get('records', []));
  const wins = recs.filter((r) => r.result === 'win').length;
  const played = recs.filter((r) => r.result !== 'watch').length;
  const best = recs.reduce((m, r) => Math.max(m, r.maxCombo), 0);
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', id: 'import-file', class: 'hidden', onchange: (e) => e.target.files[0] && importRecords(e.target.files[0]) });
  return h('section', { class: 'card', id: 'records-panel' },
    h('h2', { text: '記録' }),
    h('p', { text: `試合 ${played}　勝ち ${wins}　最大コンボ ${best}` }),
    h('ul', { class: 'records' },
      recs.slice(-30).reverse().map((r) => h('li', null,
        h('span', { class: 'r-' + r.result, text: { win: '勝ち', lose: '負け', watch: '観戦' }[r.result] }),
        ` ${new Date(r.date).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}　${r.players}人　${r.modes}　最大${r.maxCombo}連鎖`)),
      recs.length ? null : h('li', { text: 'まだ記録はありません' })),
    h('div', { class: 'row' },
      h('button', { id: 'export', onclick: exportRecords, text: '書き出し' }),
      h('button', { id: 'import', onclick: () => fileIn.click(), text: '読み込み' }),
      fileIn),
    h('p', { class: 'note', text: '公開アドレスが変わると、記録は引き継がれません。必要なら書き出してください。' }));
}

// ---------- 画面 ----------
function renderHeader() {
  const sp = $('#btn-speed');
  sp.textContent = '速さ：' + SPEEDS[speedKey()].label;
  const sb = $('#btn-sound');
  sb.textContent = soundOn ? '🔊 音' : '🔇 音';
  sb.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
}

function render() {
  renderHeader();
  const app = $('#app');
  const kids = [];
  if (!role) kids.push(homeScreen());
  else if (!view) kids.push(waitingScreen());
  else if (view.phase === 'lobby') kids.push(lobbyScreen(view));
  else kids.push(gameScreen(view));
  if (showRecords) kids.push(recordsPanel());
  document.body.classList.toggle('in-game', !!(role && view && view.phase !== 'lobby'));
  app.replaceChildren(...kids);
  if (view && view.game && view.phase !== 'lobby') { drawBoard(view, view.game); renderActions(); }
}

function renderWaiting() { render(); }

function renderConn() {
  const el = $('#conn');
  const lost = role === 'client' && view && !hostPeer;
  el.textContent = lost ? 'ホストとの接続が切れています。再接続を待っています…' : '';
  el.classList.toggle('show', !!lost);
}

function nameInput() {
  return h('label', { class: 'field' }, '名前（20文字まで）',
    h('input', { id: 'name', maxlength: 20, value: myName, placeholder: 'なまえ', autocomplete: 'nickname',
      oninput: (e) => { myName = L.sanitizeName(e.target.value); store.set('name', myName); } }));
}

function needName() {
  if (myName) return true;
  toast('名前を入れてください');
  $('#name') && $('#name').focus();
  return false;
}

function homeScreen() {
  const hashCode = (location.hash || '').slice(1).toUpperCase();
  const saved = store.get('host', null);
  const canResume = saved && validCode(saved.code) && saved.members;
  const joinCode = validCode(hashCode) && !(canResume && saved.code === hashCode) ? hashCode : '';
  const codeIn = h('input', { id: 'code', maxlength: 6, value: joinCode, placeholder: 'ABC123', autocapitalize: 'characters', autocomplete: 'off' });
  const doJoin = () => {
    if (!needName()) return;
    const c = codeIn.value.trim().toUpperCase();
    if (!validCode(c)) { toast('部屋コードは6文字です'); return; }
    startClient(c);
  };
  return h('section', { class: 'card home' },
    h('p', { class: 'lead', text: '粒を溜めて弾けさせ、波紋のように広がる連鎖で相手の色を飲み込む陣取りゲーム（2〜6人）' }),
    nameInput(),
    joinCode ? h('div', { class: 'invite-box' },
      h('p', { text: `部屋 ${joinCode} に招待されています` }),
      h('button', { id: 'join', class: 'primary', onclick: doJoin, text: 'この部屋に参加する' })) : null,
    canResume ? h('button', { id: 'resume', class: joinCode ? '' : 'primary', onclick: () => { if (!myName && !saved.members) return; startHost(saved); }, text: `部屋を再開（${saved.code}）` }) : null,
    h('button', { id: 'create', class: joinCode || canResume ? '' : 'primary', onclick: () => { if (needName()) startHost(null); }, text: '部屋を作る' }),
    joinCode ? null : h('div', { class: 'join-row' },
      h('label', { class: 'field' }, '部屋コード', codeIn),
      h('button', { id: 'join', onclick: doJoin, text: '参加する' })),
    h('p', { class: 'note', text: '部屋を作ったら、招待リンクを友達に直接送ってください。' }));
}

function waitingScreen() {
  return h('section', { class: 'card' },
    h('h2', { text: `部屋 ${code}` }),
    h('p', { id: 'waiting', text: 'ホストを探しています…（ホストの画面が開いている必要があります）' }),
    h('p', { class: 'note', text: 'しばらくつながらないときは、同じWi-Fiか、モバイル回線で試してください。学校や会社のWi-Fiではつながらないことがあります。' }));
}

function inviteUrl() {
  return location.origin + location.pathname + '#' + code;
}

async function copyInvite() {
  const url = inviteUrl();
  try {
    await navigator.clipboard.writeText(url);
    toast('招待リンクをコピーしました');
  } catch (e) {
    const i = $('#invite');
    if (i) { i.select(); try { document.execCommand('copy'); toast('招待リンクをコピーしました'); } catch (e2) { toast('長押しでコピーしてください'); } }
  }
}

function settingControl(label, id, control) {
  return h('label', { class: 'setting' }, h('span', { text: label }), control);
}

function select(id, opts, cur, onchange, disabled) {
  const s = h('select', { id, disabled, onchange: (e) => onchange(e.target.value) },
    opts.map(([v, t]) => h('option', { value: String(v), text: t })));
  s.value = String(cur);
  return s;
}

function checkbox(id, cur, onchange, disabled) {
  return h('input', { type: 'checkbox', id, checked: cur, disabled, onchange: (e) => onchange(e.target.checked) });
}

function hostSet(patch) {
  if (!engine) return;
  engine.updateSettings(patch);
  store.set('lastSettings', engine.s.settings);
}

function lobbyScreen(v) {
  const st = v.settings;
  const isHost = v.isHost;
  const ro = !isHost;
  const players = v.members.filter((m) => m.conn).slice(0, L.MAX_PLAYERS);
  const watchers = new Set(v.members.filter((m) => m.conn).slice(L.MAX_PLAYERS).map((m) => m.idx));
  const sizeOpts = []; for (let n = L.MIN_SIZE; n <= L.MAX_SIZE; n++) sizeOpts.push([n, n + '×' + n]);
  const wallOpts = []; for (let w = 0; w <= L.maxWalls(st.size); w++) wallOpts.push([w, w ? w + '個' : 'なし']);
  const teamSizes = {};
  if (st.team) players.forEach((m) => { teamSizes[m.team] = (teamSizes[m.team] || 0) + 1; });
  const uneven = st.team && new Set(Object.values(teamSizes)).size > 1;
  return h('section', { class: 'card lobby' },
    h('h2', null, '部屋 ', h('span', { id: 'room-code', class: 'code', text: v.room })),
    h('div', { class: 'invite' },
      h('input', { id: 'invite', readonly: true, value: inviteUrl(), onfocus: (e) => e.target.select() }),
      h('button', { id: 'copy', onclick: copyInvite, text: 'コピー' })),
    h('h3', { text: `参加者（${players.length}人）` }),
    h('ul', { id: 'members', class: 'members' },
      v.members.map((m) => h('li', { class: m.conn ? '' : 'off' },
        h('span', { class: 'm-name', text: m.name }),
        m.host ? h('span', { class: 'tag', text: 'ホスト' }) : null,
        m.me ? h('span', { class: 'tag me', text: 'あなた' }) : null,
        !m.conn ? h('span', { class: 'tag', text: '切断中' }) : null,
        watchers.has(m.idx) ? h('span', { class: 'tag', text: '観戦（7人目以降）' }) : null,
        st.team && m.conn && !watchers.has(m.idx)
          ? (isHost
            ? select('team-' + m.idx, TEAMS.map((t, i) => [i, teamName(i)]), m.team, (val) => engine.setTeam(m.idx, +val))
            : h('span', { class: 'tag team', style: { '--c': TEAMS[m.team].shades[0] }, text: teamName(m.team) }))
          : null))),
    h('h3', { text: '設定' + (isHost ? '' : '（ホストが決めます）') }),
    h('div', { class: 'settings' },
      settingControl('盤の大きさ', 'set-size', select('set-size', sizeOpts, st.size, (val) => hostSet({ size: +val }), ro)),
      settingControl('1手の制限時間', 'set-timer', select('set-timer', TIMER_OPTIONS.map((t) => [t, t ? t + '秒' : 'なし']), st.timer, (val) => hostSet({ timer: +val }), ro)),
      settingControl('ブラインド', 'set-blind', checkbox('set-blind', st.blind, (val) => hostSet({ blind: val }), ro)),
      settingControl('チーム戦', 'set-team', checkbox('set-team', st.team, (val) => hostSet({ team: val }), ro)),
      settingControl('障害物（壁）', 'set-walls', select('set-walls', wallOpts, st.walls, (val) => hostSet({ walls: +val }), ro)),
      settingControl('チャージ（溜める）', 'set-charge', checkbox('set-charge', st.charge, (val) => hostSet({ charge: val }), ro)),
      settingControl('粒移し（移す）', 'set-shift', checkbox('set-shift', st.shift, (val) => hostSet({ shift: val }), ro))),
    st.charge ? h('p', { class: 'note', text: 'チャージ：自分の4回目の番から、置く代わりに粒を溜められる（2つまで）。溜めた分は、自分のマス1つにまとめて置ける（1手で最大3粒）。' }) : null,
    st.shift ? h('p', { class: 'note', text: '粒移し：置く代わりに、自分の粒を1つ上下左右の自分のマスか空きマスへ動かせる（2回続けては不可）。' }) : null,
    st.walls ? h('p', { class: 'note', text: '壁は点対称にランダムで置きます。壁の隣のマスは、収容限界がその分だけ下がります。' }) : null,
    st.team && isHost ? h('div', { class: 'row' },
      select('set-teamcount', [[2, '2チーム'], [3, '3チーム']], st.teamCount, (val) => hostSet({ teamCount: +val })),
      h('button', { id: 'random-teams', onclick: () => engine.randomizeTeams(), text: 'ランダムに分ける' })) : null,
    st.team ? h('p', { class: 'note' + (uneven ? ' warn' : ''), text: (uneven ? 'チームの人数が違います。' : '') + '人数が違うチームの公平さは、ホストの判断で決めてください。' }) : null,
    st.blind ? h('p', { class: 'note', text: 'ブラインド：他の人のマスは灰色で、色も粒の数も見えません。試合後に全部公開されます。' }) : null,
    isHost
      ? h('div', null,
        h('button', { id: 'start', class: 'primary big', disabled: !(v.canStart && v.canStart.ok), onclick: () => engine.start(), text: '開始' }),
        v.canStart && !v.canStart.ok ? h('p', { class: 'note', id: 'start-reason', text: v.canStart.reason }) : null)
      : h('p', { class: 'note', id: 'wait-start', text: 'ホストが開始するのを待っています…' }));
}

function playerChip(g, i) {
  const hiddenColor = false;
  return h('span', { class: 'chip', style: { '--c': hiddenColor ? '#777' : playerColor(g, i) }, text: SYMS[i % SYMS.length] });
}

function remainText(v) {
  const g = v.game;
  if (g.remainMs == null) return '';
  const left = Math.max(0, g.remainMs - (performance.now() - v._recv));
  return '残り ' + Math.ceil(left / 1000) + '秒';
}

function gameScreen(v) {
  const g = v.game;
  const me = g.me;
  const cur = g.turn;
  const over = v.phase === 'over';
  const myTurn = !over && cur === me;
  let status;
  if (over) {
    const w = g.winner || {};
    let txt = w.team != null ? teamName(w.team) + 'の勝ち！' : (g.players[w.player] ? g.players[w.player].name + 'の勝ち！' : '終了');
    if (me >= 0) {
      const won = w.player === me || (w.team != null && g.players[me].team === w.team);
      txt += won ? '（あなたの勝ち）' : '';
    }
    status = h('div', { id: 'result', class: 'status over', text: txt });
  } else {
    status = h('div', { id: 'turn', class: 'status' + (myTurn ? ' mine' : '') },
      playerChip(g, cur),
      myTurn ? 'あなたの番です' : g.players[cur].name + ' の番',
      h('span', { id: 'timer', class: 'timer', text: remainText(v) }));
  }
  const order = g.order.slice();
  const lastAnim = v.anim && v.anim.combo >= 2 ? `直前：${g.players[v.anim.by].name} ${v.anim.combo}連鎖` : '';
  return h('section', { class: 'game' },
    h('div', { class: 'g-main' },
      me < 0 ? h('p', { class: 'spectate', id: 'spectate', text: '観戦中（次の試合から参加できます）' }) : null,
      status,
      actionBar(v),
      h('div', { class: 'board-wrap' },
        h('div', { id: 'board', class: 'board' + (g.hidden ? ' hidden-mode' : ''), style: { '--n': String(g.n) }, onclick: onBoardClick }),
        h('div', { id: 'fx', 'aria-hidden': 'true' })),
      h('div', { class: 'last', id: 'last-combo', text: lastAnim })),
    h('div', { class: 'g-side' },
    h('ul', { id: 'players', class: 'players' },
      order.map((i) => {
        const p = g.players[i];
        return h('li', { class: (i === cur && !over ? 'cur ' : '') + (p.alive ? '' : 'dead') },
          i === cur && !over ? h('span', { class: 'arrow', text: '▶' }) : h('span', { class: 'arrow' }),
          playerChip(g, i),
          h('span', { class: 'p-name', text: p.name + (i === me ? '（あなた）' : '') }),
          g.teamMode ? h('span', { class: 'tag team', style: { '--c': TEAMS[p.team].shades[0] }, text: TEAMS[p.team].name }) : null,
          g.charge && p.charges > 0 ? h('span', { class: 'tag charge', title: '溜めた粒', text: '●'.repeat(p.charges) }) : null,
          !p.alive ? h('span', { class: 'tag', text: '脱落' }) : null,
          p.alive && !p.conn ? h('span', { class: 'tag', text: '切断中' }) : null,
          h('span', { class: 'cells', 'data-cells': String(p.cells), text: p.cells + 'マス' }));
      })),
    g.teamMode && g.teamCells ? h('p', { id: 'team-cells', class: 'team-cells' },
      Object.entries(g.teamCells).map(([t, c]) => h('span', { class: 'tag team', style: { '--c': TEAMS[+t].shades[0] }, text: `${teamName(+t)} ${c}マス` }))) : null,
    h('p', { class: 'note', id: 'mode-note', text: modeLabel(v.settings, g) + (g.blind && !g.hidden ? '（盤を公開しました）' : '') }),
    v.settings.walls > (g.wallsPlaced || 0) ? h('p', { class: 'note', id: 'walls-note', text: `壁は条件（すべてのマスがつながる・収容限界2以上・点対称）を満たすため ${g.wallsPlaced || 0}個 にしました。` }) : null,
    over && v.isHost ? h('div', { class: 'row' },
      h('button', { id: 'rematch', class: 'primary big', onclick: () => engine.rematch(), text: 'もう一度' }),
      h('button', { id: 'to-lobby', onclick: () => engine.toLobby(), text: 'ロビーに戻る（設定を変える）' })) : null,
    over && !v.isHost ? h('p', { class: 'note', text: 'ホストの「もう一度」を待っています…' }) : null,
    h('p', { class: 'note legend', text: 'マスの○の数＝収容限界。全部埋まると弾けます（空いている○が、あといくつ入るか）。' })));
}

function drawBoard(v, g) {
  const el = $('#board');
  if (!el) return;
  const total = g.n * g.n;
  const caps = L.capacities(g.n, g.walls);
  const a = animBoard;
  const owner = a ? a.owner : g.owner;
  const cnt = a ? a.cnt : g.cnt;
  const myTurn = v.phase === 'play' && g.turn === g.me && !a && !pendingMove;
  if (el.childElementCount !== total) {
    el.replaceChildren(...Array.from({ length: total }, (_, i) => h('div', { class: 'cell', 'data-i': String(i) })));
  }
  for (let i = 0; i < total; i++) {
    const c = el.children[i];
    const o = owner[i];
    let cls = 'cell';
    if (g.walls[i]) cls += ' wall';
    else if (o === -2) cls += ' hid';
    else if (o >= 0) cls += ' own';
    if (!g.walls[i] && o >= 0 && cnt[i] === caps[i] - 1 && cnt[i] > 0) cls += ' ready';
    if (myTurn && targetOk(g, i)) cls += ' can';
    if (myTurn && actMode === 'shift' && shiftFrom === i) cls += ' sel';
    if (a && a.burst.has(i)) cls += ' burst';
    if (a && a.hit && a.hit.has(i)) cls += ' hit';
    if (a && a.diff && a.diff.has(i)) cls += ' diff';
    if (a && a.last === i) cls += ' last';
    if (c.className !== cls) c.className = cls;
    c.style.setProperty('--c', o >= 0 ? playerColor(g, o) : 'transparent');
    const key = g.walls[i] ? 'w' : o + ':' + cnt[i] + ':' + caps[i];
    if (c.dataset.k !== key) {
      c.dataset.k = key;
      if (g.walls[i]) { c.replaceChildren(); c.setAttribute('aria-label', '壁'); continue; }
      const kids = [];
      if (o >= 0) kids.push(h('span', { class: 'sym', text: SYMS[o % SYMS.length] }));
      if (o === -2) {
        kids.push(h('span', { class: 'q', text: '?' }));
      } else {
        // 枠の数＝収容限界。全部埋まると弾ける。空いている枠の数が「あといくつ入るか」
        const slots = Math.min(Math.max(caps[i], cnt[i]), 8);
        const filled = Math.min(cnt[i], 8);
        const left = caps[i] - cnt[i];
        kids.push(h('span', { class: 'dots s' + slots }, Array.from({ length: slots }, (_, k) => h('i', { class: k < filled ? 'on' : (k === filled && left === 1 && filled > 0 ? 'next' : '') }))));
      }
      c.replaceChildren(...kids);
      const left = caps[i] - cnt[i];
      c.setAttribute('aria-label', o === -2 ? '誰かのマス' : (o >= 0 ? `${g.players[o].name} ${cnt[i]}個` : '空き') + `（限界${caps[i]}、あと${left}個で弾ける）`);
    }
  }
}

// 画面が受け取った盤（turn で手番を持つ）を、ロジックの関数が読める形にする
function asGame(g) {
  if (g.__asGame) return g.__asGame;
  const gg = { ...g, turnPos: g.order.indexOf(g.turn) };
  Object.defineProperty(g, '__asGame', { value: gg, enumerable: false });
  return gg;
}

// 今の行動の選択で、そのマスを選べるか
function targetOk(v, i) {
  const g = asGame(v);
  if (g.walls[i]) return false;
  const me = g.me;
  if (actMode === 'shift') {
    if (shiftFrom < 0) return g.owner[i] === me && L.shiftTargets(g, me, i).length > 0;
    return i === shiftFrom || L.canShift(g, me, shiftFrom, i);
  }
  if (amount > 1) return g.owner[i] === me;
  return g.owner[i] === -1 || g.owner[i] === me;
}

function canChargeNow(g) {
  return g.me >= 0 && L.canCharge(asGame(g), g.me);
}

function sendAction(msg, local) {
  pendingMove = true;
  drawBoard(view, view.game);
  renderActions();
  if (role === 'host') {
    if (!engine.localMove(local)) { pendingMove = false; drawBoard(view, view.game); renderActions(); }
  } else {
    net.send(msg, hostPeer);
    setTimeout(() => { if (pendingMove) { pendingMove = false; if (view && view.game) { drawBoard(view, view.game); renderActions(); } } }, 4000);
  }
}

function onBoardClick(e) {
  const c = e.target.closest('.cell');
  if (!c || !view || !view.game || view.phase !== 'play' || animBoard || pendingMove) return;
  const g = view.game;
  const i = +c.dataset.i;
  if (g.turn !== g.me || !targetOk(g, i)) return;
  if (actMode === 'shift') {
    if (shiftFrom < 0) { shiftFrom = i; drawBoard(view, g); renderActions(); return; }
    if (i === shiftFrom) { shiftFrom = -1; drawBoard(view, g); renderActions(); return; }
    sendAction({ t: 'shift', from: shiftFrom, to: i }, { kind: 'shift', from: shiftFrom, cell: i });
    return;
  }
  const m = amount;
  sendAction({ t: 'move', cell: i, m }, { kind: 'place', cell: i, m });
}

// 手番の下の「置く／移す／溜める」
function actionBar(v) {
  const g = v.game;
  if (!g || !(g.charge || g.shift)) return null;
  return h('div', { id: 'actions', class: 'actions' });
}

function renderActions() {
  const el = $('#actions');
  if (!el || !view || !view.game) return;
  const g = view.game;
  const mine = view.phase === 'play' && g.turn === g.me && g.me >= 0;
  if (!mine) {
    el.replaceChildren(h('span', { class: 'act-note', text: g.me >= 0 ? (g.charge ? '溜めた粒：' + ('●'.repeat(g.players[g.me].charges) || 'なし') : '') : '' }));
    return;
  }
  const busy = pendingMove || !!animBoard;
  const me = g.players[g.me];
  const maxM = L.maxPlace(asGame(g), g.me);
  if (amount > maxM) amount = 1;
  const btn = (id, label, on, disabled, onclick) => h('button', { id, type: 'button', class: 'act' + (on ? ' on' : ''), disabled: disabled || busy, onclick, text: label });
  const kids = [btn('act-place', '置く', actMode === 'place', false, () => { actMode = 'place'; shiftFrom = -1; drawBoard(view, g); renderActions(); })];
  if (g.shift) kids.push(btn('act-shift', me.lastShift ? '移す（次の番）' : '移す', actMode === 'shift', me.lastShift, () => { actMode = 'shift'; amount = 1; shiftFrom = -1; drawBoard(view, g); renderActions(); }));
  if (g.charge) {
    const why = me.charges >= L.MAX_CHARGES ? '（満杯）' : (me.turns + 1 < L.CHARGE_FROM_TURN ? `（${L.CHARGE_FROM_TURN}回目の番から）` : '');
    kids.push(btn('act-charge', '溜める' + why, false, !canChargeNow(g), () => sendAction({ t: 'charge' }, { kind: 'charge' })));
  }
  const row2 = [];
  if (actMode === 'place' && maxM > 1) {
    row2.push(h('span', { class: 'act-note', text: 'まとめて置く数：' }));
    for (let m = 1; m <= maxM; m++) row2.push(btn('amt-' + m, m + '粒', amount === m, false, () => { amount = m; drawBoard(view, g); renderActions(); }));
    if (amount > 1) row2.push(h('span', { class: 'act-note', text: '（自分のマスだけ）' }));
  }
  if (actMode === 'shift') row2.push(h('span', { class: 'act-note', id: 'shift-hint', text: shiftFrom < 0 ? '動かす粒のマスを選んでください' : '動かす先を選んでください（元のマスでやめる）' }));
  if (g.charge) row2.push(h('span', { class: 'act-note', text: '溜めた粒：' + ('●'.repeat(me.charges) || 'なし') }));
  el.replaceChildren(h('div', { class: 'act-row' }, kids), row2.length ? h('div', { class: 'act-row' }, row2) : null);
}

// ---------- 起動 ----------
function init() {
  document.title = TITLE;
  $('#btn-sound').addEventListener('click', () => {
    soundOn = !soundOn;
    setSound(soundOn);
    store.set('sound', soundOn);
    if (soundOn) sfx.place();
    renderHeader();
  });
  $('#btn-speed').addEventListener('click', () => {
    const k = SPEED_ORDER[(SPEED_ORDER.indexOf(speedKey()) + 1) % SPEED_ORDER.length];
    store.set('speed', k);
    renderHeader();
    toast('連鎖の演出：' + SPEEDS[k].label);
  });
  $('#btn-records').addEventListener('click', () => { showRecords = !showRecords; render(); if (showRecords) $('#records-panel').scrollIntoView({ behavior: 'smooth' }); });
  if (soundOn) {
    // ブラウザの決まりで、最初のタップまで音は鳴らせない
    addEventListener('pointerdown', () => setSound(true), { once: true });
  }
  setInterval(() => {
    const t = $('#timer');
    if (t && view && view.game) t.textContent = remainText(view);
  }, 200);
  // 開き直したとき：同じ部屋のリンクなら自動で入り直す
  const hashCode = (location.hash || '').slice(1).toUpperCase();
  const saved = store.get('host', null);
  if (validCode(hashCode) && myName && store.get('lastJoin', '') === hashCode && !(saved && saved.code === hashCode)) {
    startClient(hashCode);
    return;
  }
  render();
}

init();
