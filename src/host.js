// Ripple Overdrive：ホストの審判エンジン。正しい状態はここだけが持つ。
// 通信・時計・保存は外から渡す（テストでは偽物を渡す）。
import * as L from './logic.js';

export const TIMER_OPTIONS = [0, 30, 20, 10];
export const DISCONNECT_WAIT_MS = 15000;
export const MAX_ANIM_WAVES = 200; // 演出データとして送る段数の上限（それ以上は結果だけ）

export const DEFAULT_SETTINGS = { size: 6, timer: 0, blind: false, team: false, walls: 0, teamCount: 2, charge: false, shift: false };
export const LOBBY_DROP_MS = 20000; // ロビーでは、切断から20秒で一覧から消す

export function cleanSettings(s, base = DEFAULT_SETTINGS) {
  const o = { ...base };
  if (!s || typeof s !== 'object') return o;
  if (Number.isInteger(s.size)) o.size = Math.max(L.MIN_SIZE, Math.min(L.MAX_SIZE, s.size));
  if (TIMER_OPTIONS.includes(s.timer)) o.timer = s.timer;
  if (typeof s.blind === 'boolean') o.blind = s.blind;
  if (typeof s.team === 'boolean') o.team = s.team;
  if (typeof s.charge === 'boolean') o.charge = s.charge;
  if (typeof s.shift === 'boolean') o.shift = s.shift;
  if (Number.isInteger(s.teamCount)) o.teamCount = Math.max(2, Math.min(L.MAX_TEAMS, s.teamCount));
  if (Number.isInteger(s.walls)) o.walls = s.walls;
  o.walls = Math.max(0, Math.min(L.maxWalls(o.size), o.walls));
  return o;
}

export class HostEngine {
  constructor(deps, saved = null) {
    this.now = deps.now || (() => Date.now());
    this.random = deps.random || Math.random;
    this.send = deps.send || (() => {});
    this.save = deps.save || (() => {});
    this.onLocalView = deps.onLocalView || (() => {});
    this.peerPid = new Map(); // peerId -> pid
    this.pidPeer = new Map(); // pid -> peerId
    this.discAt = new Map(); // pid -> 切断した時刻
    if (saved) {
      this.s = saved;
      this.s.settings = cleanSettings(saved.settings);
      // 開き直した直後：参加者はまだ誰もつながっていない
      for (const m of this.s.members) if (!m.host) this.discAt.set(m.pid, this.now());
      if (this.s.phase === 'play') this.s.turnStart = this.now();
    } else {
      this.s = {
        code: deps.code,
        ver: 0,
        phase: 'lobby',
        settings: cleanSettings(deps.settings),
        members: [{ pid: deps.hostPid, name: L.sanitizeName(deps.hostName) || 'ホスト', team: 0, host: true, joinNo: 0 }],
        nextJoin: 1,
        matchNo: 0,
        game: null,
        gamePids: [],
        anim: null,
        animId: 0,
        turnStart: 0,
        wallsPlaced: 0,
      };
    }
    this.hostPid = this.s.members.find((m) => m.host).pid;
  }

  // ---------- 状態の問い合わせ ----------
  member(pid) { return this.s.members.find((m) => m.pid === pid); }
  isConnected(pid) { return pid === this.hostPid || this.pidPeer.has(pid); }
  playerIndex(pid) { return this.s.gamePids.indexOf(pid); }

  deadline() {
    const s = this.s;
    if (s.phase !== 'play' || !s.game) return null;
    const pid = s.gamePids[L.currentPlayer(s.game)];
    let d = s.settings.timer ? s.turnStart + s.settings.timer * 1000 : Infinity;
    if (!this.isConnected(pid)) {
      const since = Math.max(s.turnStart, this.discAt.get(pid) || s.turnStart);
      d = Math.min(d, since + DISCONNECT_WAIT_MS);
    }
    return d === Infinity ? null : d;
  }

  // ---------- 通信から ----------
  handleHello(peerId, msg) {
    if (!msg || typeof msg.pid !== 'string' || msg.pid.length < 8 || msg.pid.length > 64) return;
    const pid = msg.pid;
    if (pid === this.hostPid) return; // ホストのIDを名乗る相手は受け付けない
    const name = L.sanitizeName(msg.name) || '名無し';
    const old = this.pidPeer.get(pid);
    if (old && old !== peerId) this.peerPid.delete(old);
    this.peerPid.set(peerId, pid);
    this.pidPeer.set(pid, peerId);
    this.discAt.delete(pid);
    let m = this.member(pid);
    if (!m) {
      const teams = this.s.members.map((x) => x.team);
      const t0 = teams.filter((t) => t === 0).length, t1 = teams.filter((t) => t === 1).length;
      m = { pid, name, team: t0 <= t1 ? 0 : 1, host: false, joinNo: this.s.nextJoin++ };
      this.s.members.push(m);
    } else {
      m.name = name;
    }
    this.commit(false);
  }

  handleLeave(peerId) {
    const pid = this.peerPid.get(peerId);
    if (!pid) return;
    this.peerPid.delete(peerId);
    if (this.pidPeer.get(pid) === peerId) {
      this.pidPeer.delete(pid);
      this.discAt.set(pid, this.now());
    }
    this.commit(false);
  }

  handleMessage(peerId, msg) {
    const pid = this.peerPid.get(peerId);
    if (!pid) return false;
    const a = L.parseAction(msg);
    if (!a) return false;
    return this.tryAction(pid, a);
  }

  // ホスト本人の行動（画面から直接）。数字だけなら「1粒置く」
  localMove(a) {
    if (Number.isInteger(a)) a = { kind: 'place', cell: a, m: 1 };
    const msg = a && (a.kind === 'place' ? { t: 'move', cell: a.cell, m: a.m } : a.kind === 'charge' ? { t: 'charge' } : { t: 'shift', from: a.from, to: a.cell });
    const parsed = L.parseAction(msg);
    if (!parsed) return false;
    return this.tryAction(this.hostPid, parsed);
  }

  tryMove(pid, cell) {
    return this.tryAction(pid, { kind: 'place', cell, m: 1 });
  }

  tryAction(pid, a) {
    const s = this.s;
    if (s.phase !== 'play' || !s.game) return false;
    const p = this.playerIndex(pid);
    if (p < 0 || L.currentPlayer(s.game) !== p) return false;
    const res = L.applyAction(s.game, p, a);
    if (!res) return false;
    this.afterMove(s.game, res);
    return true;
  }

  afterMove(before, res) {
    const s = this.s;
    s.game = res.game;
    s.animId++;
    s.anim = {
      id: s.animId,
      by: res.by,
      cell: res.cell,
      combo: res.combo,
      truncated: res.truncated,
      before: { owner: before.owner.slice(), cnt: before.cnt.slice() },
      waves: res.waves.length > MAX_ANIM_WAVES ? null : res.waves,
      eliminated: res.eliminated,
      kind: res.kind || 'place',
      m: res.m || 1,
      from: Number.isInteger(res.from) ? res.from : null,
      auto: !!res.auto,
    };
    this.endOrNext();
  }

  endOrNext() {
    const s = this.s;
    let guard = 0;
    while (!s.game.winner && L.legalMoves(s.game, L.currentPlayer(s.game)).length === 0 && guard++ < 10) {
      s.game = L.passTurn(s.game).game;
    }
    if (s.game.winner) s.phase = 'over';
    s.turnStart = this.now();
    this.commit(true);
  }

  // 締め切りを過ぎていたら、置けるマスからランダムに置く
  tick() {
    if (this.s.phase === 'lobby') this.dropGone();
    const d = this.deadline();
    if (d === null || this.now() < d) return false;
    const g = this.s.game;
    const p = L.currentPlayer(g);
    const moves = L.legalMoves(g, p);
    if (!moves.length) { this.endOrNext(); return true; }
    const cell = moves[Math.floor(this.random() * moves.length)];
    const res = L.applyMove(g, p, cell);
    res.auto = true;
    this.afterMove(g, res);
    return true;
  }

  // ロビーで、切断して時間がたった人を一覧から消す（試合中は席を残す）
  dropGone(force = false) {
    const now = this.now();
    const before = this.s.members.length;
    this.s.members = this.s.members.filter((m) => {
      if (m.host || this.isConnected(m.pid)) return true;
      const t = this.discAt.get(m.pid);
      return t !== undefined && !force && now - t < LOBBY_DROP_MS;
    });
    if (this.s.members.length !== before) {
      for (const [pid] of this.discAt) if (!this.member(pid)) this.discAt.delete(pid);
      this.commit(false);
      return true;
    }
    return false;
  }

  // ---------- ホストの操作 ----------
  updateSettings(patch) {
    if (this.s.phase === 'play') return;
    this.s.settings = cleanSettings({ ...this.s.settings, ...patch });
    this.commit(false);
  }

  setTeam(memberIndex, team) {
    const m = this.s.members[memberIndex];
    if (!m || !Number.isInteger(team) || team < 0 || team >= L.MAX_TEAMS || this.s.phase === 'play') return;
    m.team = team;
    this.commit(false);
  }

  lineup() {
    return this.s.members
      .filter((m) => this.isConnected(m.pid))
      .sort((a, b) => a.joinNo - b.joinNo)
      .slice(0, L.MAX_PLAYERS);
  }

  randomizeTeams() {
    if (this.s.phase === 'play') return;
    const ms = this.lineup();
    const t = L.randomTeams(ms.length, this.s.settings.teamCount, this.random);
    ms.forEach((m, i) => { m.team = t[i]; });
    this.commit(false);
  }

  canStart() {
    const ms = this.lineup();
    if (ms.length < 2) return { ok: false, reason: '2人以上で始められます' };
    if (this.s.settings.team && !L.teamsValid(ms)) return { ok: false, reason: '2チーム以上に分けてください' };
    return { ok: true };
  }

  start() {
    if (this.s.phase === 'play' || !this.canStart().ok) return false;
    const s = this.s;
    const ms = this.lineup();
    const st = s.settings;
    const rng = L.makeRng(Math.floor(this.random() * 2 ** 31));
    const w = L.generateWalls(st.size, st.walls, rng);
    s.game = L.createGame({
      n: st.size,
      walls: w.walls,
      players: ms.map((m) => ({ name: m.name, team: m.team })),
      teamMode: st.team,
      blind: st.blind,
      charge: st.charge,
      shift: st.shift,
      rotate: s.matchNo,
    });
    s.wallsPlaced = w.count;
    s.gamePids = ms.map((m) => m.pid);
    s.matchNo++;
    s.anim = null;
    s.phase = 'play';
    s.turnStart = this.now();
    this.endOrNext();
    return true;
  }

  rematch() {
    if (this.s.phase !== 'over') return false;
    return this.start();
  }

  toLobby() {
    if (this.s.phase === 'play') return;
    this.s.phase = 'lobby';
    this.s.game = null;
    this.s.anim = null;
    if (!this.dropGone()) this.commit(false);
  }

  // ---------- 送信 ----------
  commit() {
    this.s.ver++;
    try { this.save(this.serialize()); } catch (e) { /* 保存の失敗は無視 */ }
    this.broadcast();
  }

  serialize() {
    return JSON.parse(JSON.stringify(this.s));
  }

  broadcast() {
    for (const [pid, peerId] of this.pidPeer) this.send(peerId, { t: 'view', n: this.s.ver, v: this.viewFor(pid) });
    this.onLocalView({ t: 'view', n: this.s.ver, v: this.viewFor(this.hostPid) });
  }

  resendTo(pid) {
    const peer = this.pidPeer.get(pid);
    if (peer) this.send(peer, { t: 'view', n: this.s.ver, v: this.viewFor(pid) });
  }

  // 本人に見せてよい情報だけで作る。プレイヤーIDは送らない（なりすまし防止）。
  viewFor(pid) {
    const s = this.s;
    const v = {
      room: s.code,
      phase: s.phase,
      isHost: pid === this.hostPid,
      settings: { ...s.settings },
      matchNo: s.matchNo,
      members: s.members
        .slice()
        .sort((a, b) => a.joinNo - b.joinNo)
        .map((m) => ({
          idx: s.members.indexOf(m),
          name: m.name,
          host: !!m.host,
          conn: this.isConnected(m.pid),
          team: m.team,
          me: m.pid === pid,
        })),
      game: null,
      anim: null,
    };
    if (pid === this.hostPid && s.phase === 'lobby') v.canStart = this.canStart();
    if (!s.game || s.phase === 'lobby') return v;
    const g = s.game;
    const me = this.playerIndex(pid);
    const reveal = s.phase === 'over';
    const hidden = g.blind && !reveal;
    const board = L.boardFor(g, me, reveal);
    const counts = L.cellCounts(g);
    const d = this.deadline();
    v.game = {
      n: g.n,
      walls: g.walls.slice(),
      owner: board.owner,
      cnt: board.cnt,
      hidden,
      blind: g.blind,
      teamMode: g.teamMode,
      charge: !!g.charge,
      shift: !!g.shift,
      wallsPlaced: s.wallsPlaced,
      me,
      players: g.players.map((p, i) => ({
        name: p.name,
        team: p.team,
        alive: p.alive,
        conn: this.isConnected(s.gamePids[i]),
        cells: counts[i],
        maxCombo: p.maxCombo,
        charges: p.charges || 0,
        turns: p.turns || 0,
        lastShift: !!p.lastShift,
      })),
      teamCells: g.teamMode ? L.teamCounts(g) : null,
      order: g.order.slice(),
      turn: L.currentPlayer(g),
      remainMs: d === null ? null : Math.max(0, d - this.now()),
      winner: g.winner,
      moves: g.moves,
    };
    const a = s.anim;
    if (a) {
      if (!hidden) {
        v.anim = { id: a.id, by: a.by, combo: a.combo, truncated: a.truncated, cell: a.cell, before: a.before, waves: a.waves, eliminated: a.eliminated, kind: a.kind || 'place', m: a.m || 1, from: a.from ?? null, auto: !!a.auto };
      } else {
        // ブラインド：本人の見え方が変わったマスだけ。場所の手がかりになる連鎖の動きは送らない。
        const prev = L.boardFor({ ...g, owner: a.before.owner, cnt: a.before.cnt }, me, false);
        // 行動の種類（置く・溜める・移す）は公開。場所（どこから・どこへ）は送らない
        v.anim = { id: a.id, by: a.by, combo: a.combo, truncated: a.truncated, diff: L.boardDiff(prev, board), eliminated: a.eliminated, kind: a.kind || 'place', auto: !!a.auto };
      }
    }
    return v;
  }
}
