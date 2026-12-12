// 効果音：Web Audio API でその場で作る（音のファイルは使わない）
let ctx = null;
let enabled = false;

export function setSound(on) {
  enabled = !!on;
  if (enabled && !ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; }
  }
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

function tone(freq, start, dur, type = 'sine', vol = 0.15) {
  if (!enabled || !ctx) return;
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export const sfx = {
  place() { tone(660, 0, 0.08, 'triangle', 0.12); },
  burst(step) {
    const f = 220 * Math.pow(2, Math.min(step, 36) / 12);
    tone(f, 0, 0.12, 'square', 0.05);
    tone(f * 1.5, 0.02, 0.1, 'sine', 0.06);
  },
  bigCombo() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.07, 0.25, 'triangle', 0.12)); },
  win() { [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.13)); },
};
