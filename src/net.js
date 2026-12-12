// Ripple Overdrive：通信層。画面とロジックはこの形（send / onMessage / onPeerJoin / onPeerLeave）だけに依存する。
// 本番：Trystero（Nostr で相手を見つけ WebRTC で直接つなぐ）。テスト：BroadcastChannel（同じブラウザのタブ同士）。
import { joinRoom } from 'trystero/nostr';

const APP_ID = 'ripple-overdrive-2026';

function emitter() {
  const hs = { msg: [], join: [], leave: [] };
  return {
    on: (k, f) => hs[k].push(f),
    emit: (k, ...a) => hs[k].forEach((f) => { try { f(...a); } catch (e) { console.error(e); } }),
  };
}

export function createTrysteroNet(code) {
  const ev = emitter();
  const room = joinRoom({ appId: APP_ID, password: code }, 'room-' + code);
  const [sendMsg, getMsg] = room.makeAction('msg');
  getMsg((data, peerId) => ev.emit('msg', data, peerId));
  room.onPeerJoin((peerId) => ev.emit('join', peerId));
  room.onPeerLeave((peerId) => ev.emit('leave', peerId));
  return {
    kind: 'trystero',
    send: (msg, peerId) => { try { sendMsg(msg, peerId || null); } catch (e) { console.warn(e); } },
    onMessage: (f) => ev.on('msg', f),
    onPeerJoin: (f) => ev.on('join', f),
    onPeerLeave: (f) => ev.on('leave', f),
    leave: () => room.leave(),
  };
}

export function createLocalNet(code, who, log) {
  const ev = emitter();
  const id = (who || 'x') + '-' + Math.random().toString(36).slice(2, 10);
  const bc = new BroadcastChannel('ripple-' + code);
  const peers = new Map(); // id -> 最後に聞こえた時刻
  const post = (m) => bc.postMessage({ ...m, from: id });
  const seen = (pid) => {
    const isNew = !peers.has(pid);
    peers.set(pid, Date.now());
    if (isNew) ev.emit('join', pid);
  };
  bc.onmessage = (e) => {
    const m = e.data;
    if (!m || m.from === id) return;
    if (m.to && m.to !== id) return;
    switch (m.k) {
      case 'hello': seen(m.from); post({ k: 'hi', to: m.from }); break;
      case 'hi': case 'hb': seen(m.from); break;
      case 'bye': if (peers.delete(m.from)) ev.emit('leave', m.from); break;
      case 'd':
        seen(m.from);
        if (log) log(m.data, m.from);
        ev.emit('msg', JSON.parse(JSON.stringify(m.data)), m.from);
        break;
    }
  };
  post({ k: 'hello' });
  const hb = setInterval(() => {
    post({ k: 'hb' });
    const now = Date.now();
    for (const [pid, t] of peers) if (now - t > 4000) { peers.delete(pid); ev.emit('leave', pid); }
  }, 1000);
  const bye = () => { try { post({ k: 'bye' }); } catch (e) { /* 閉じたあと */ } };
  addEventListener('pagehide', bye);
  return {
    kind: 'local',
    id,
    send: (msg, peerId) => post({ k: 'd', to: peerId || null, data: msg }),
    onMessage: (f) => ev.on('msg', f),
    onPeerJoin: (f) => ev.on('join', f),
    onPeerLeave: (f) => ev.on('leave', f),
    leave: () => { bye(); clearInterval(hb); bc.close(); },
  };
}
