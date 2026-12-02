// Tiny synthesized sound effects (no audio files, nothing copyrighted).
let ctx = null;

export function unlockAudio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
  } catch {}
}

function tone(freq, dur, { type = "sine", gain = 0.18, at = 0, slide = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.linearRampToValueAtTime(freq + slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sfx = {
  open() { tone(523, 0.12, { type: "triangle", gain: 0.12 }); tone(784, 0.18, { type: "triangle", gain: 0.12, at: 0.08 }); },
  tick() { tone(1100, 0.05, { type: "square", gain: 0.06 }); },
  timeUp() { tone(196, 0.7, { type: "sawtooth", gain: 0.16 }); tone(147, 0.7, { type: "sawtooth", gain: 0.12 }); },
  reveal() { [659, 831, 988].forEach((f, i) => tone(f, 0.25, { type: "triangle", gain: 0.12, at: i * 0.07 })); },
  correct() { tone(880, 0.12, { type: "triangle", gain: 0.12 }); tone(1320, 0.22, { type: "triangle", gain: 0.12, at: 0.09 }); },
  wrong() { tone(220, 0.3, { type: "square", gain: 0.08, slide: -60 }); },
};
