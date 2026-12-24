/** Tiny synthesised sound effects, so there are no audio files to load. */
let ctx: AudioContext | null = null;
let out: GainNode;
let noise: AudioBuffer;
export const audio = { muted: false };

/** Browsers only allow sound after a click or key press. */
export function unlockAudio() {
  if (ctx) { void ctx.resume(); return; }
  try {
    ctx = new AudioContext();
  } catch { return; }
  out = ctx.createGain();
  out.gain.value = 0.35;
  out.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function tone(type: OscillatorType, from: number, to: number, time: number, gain: number, delay = 0) {
  if (!ctx || audio.muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + time);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + time);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + time);
}

function hiss(freq: number, time: number, gain: number) {
  if (!ctx || audio.muted) return;
  const t = ctx.currentTime;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise;
  f.type = 'bandpass';
  f.frequency.value = freq;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + time);
  s.connect(f).connect(g).connect(out);
  s.start(t, 0, time);
}

export const sfx = {
  jump: () => tone('triangle', 220, 480, 0.13, 0.35),
  hop: () => tone('triangle', 330, 700, 0.12, 0.3),
  land: () => hiss(240, 0.08, 0.6),
  grab: () => { tone('square', 900, 500, 0.05, 0.14); hiss(2600, 0.06, 0.5); },
  release: () => tone('square', 420, 260, 0.05, 0.08),
  plug: () => { tone('sine', 520, 520, 0.07, 0.3); tone('sine', 780, 780, 0.1, 0.3, 0.07); },
  unplug: () => { tone('sine', 620, 620, 0.06, 0.3); tone('sine', 390, 390, 0.1, 0.3, 0.06); },
  short: () => { hiss(1800, 0.35, 0.9); tone('sawtooth', 300, 40, 0.35, 0.25); },
  reboot: () => tone('sine', 200, 800, 0.3, 0.25),
  reel: () => tone('square', 1300, 1100, 0.018, 0.05),
  swap: () => tone('sine', 700, 1000, 0.07, 0.2),
  charge: (level: number) => tone('sawtooth', 120 + level * 300, 130 + level * 320, 0.06, 0.09),
  open: () => { [392, 523, 659].forEach((f, i) => tone('triangle', f, f, 0.22, 0.32, i * 0.09)); hiss(300, 0.4, 0.8); },
  checkpoint: () => [523, 784].forEach((f, i) => tone('triangle', f, f, 0.16, 0.3, i * 0.1)),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.35, 0.35, i * 0.12)),
};
