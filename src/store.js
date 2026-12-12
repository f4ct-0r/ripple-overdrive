// localStorage の読み書き（必ず try/catch）。テスト用に ?who= ごとに名前を分ける。
export const RECORD_VERSION = 1;

export function makeStore(who) {
  const prefix = 'hajike.' + (who ? who + '.' : '');
  const get = (k, def) => {
    try {
      const s = localStorage.getItem(prefix + k);
      return s == null ? def : JSON.parse(s);
    } catch (e) { return def; }
  };
  const set = (k, v) => {
    try { localStorage.setItem(prefix + k, JSON.stringify(v)); return true; } catch (e) { return false; }
  };
  const del = (k) => { try { localStorage.removeItem(prefix + k); } catch (e) { /* 無視 */ } };
  return { get, set, del };
}

export function randomId(len = 16) {
  const a = new Uint8Array(len);
  try { crypto.getRandomValues(a); } catch (e) { for (let i = 0; i < len; i++) a[i] = Math.floor(Math.random() * 256); }
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode() {
  const a = new Uint8Array(6);
  try { crypto.getRandomValues(a); } catch (e) { for (let i = 0; i < 6; i++) a[i] = Math.floor(Math.random() * 256); }
  return [...a].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}

export function validCode(s) {
  return typeof s === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}

// 記録の読み込み：形が正しいものだけ取り込む
export function cleanRecords(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((r) => r && typeof r === 'object' && typeof r.date === 'string' && Number.isInteger(r.players))
    .map((r) => ({
      key: String(r.key || r.date).slice(0, 60),
      date: r.date.slice(0, 40),
      players: r.players,
      modes: String(r.modes || '').slice(0, 60),
      result: ['win', 'lose', 'watch'].includes(r.result) ? r.result : 'watch',
      maxCombo: Number.isInteger(r.maxCombo) ? r.maxCombo : 0,
    }))
    .slice(-500);
}
