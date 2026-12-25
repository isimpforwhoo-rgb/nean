/*
 * NEAN — tiny synthesized sounds for the secret codes.
 *
 * No audio files: a few Web Audio oscillator notes per gesture (frog croaks,
 * bunny hop, cat purr, mushroom chimes, star twinkle, clock whoosh). Callers
 * only invoke these when the gesture's effect group is on, so sounds are never
 * played for a disabled group; `playSfx` never throws and silently counts the
 * sound if the browser has no AudioContext.
 */
const NOTES = {
  croak: [
    { f: 118, d: 0.13, type: 'square', gain: 0.045, delay: 0, slide: 96 },
    { f: 104, d: 0.15, type: 'square', gain: 0.045, delay: 0.16, slide: 88 },
    { f: 132, d: 0.2, type: 'square', gain: 0.05, delay: 0.34, slide: 108 }
  ],
  hop: [
    { f: 300, d: 0.16, type: 'triangle', gain: 0.06, delay: 0, slide: 760 }
  ],
  purr: [
    { f: 72, d: 0.55, type: 'sawtooth', gain: 0.028, delay: 0, wobble: 24 },
    { f: 108, d: 0.45, type: 'triangle', gain: 0.022, delay: 0.05, wobble: 18 }
  ],
  chime: [
    { f: 880, d: 0.24, type: 'sine', gain: 0.05, delay: 0 },
    { f: 1318.5, d: 0.26, type: 'sine', gain: 0.045, delay: 0.13 },
    { f: 1740, d: 0.32, type: 'sine', gain: 0.04, delay: 0.26 }
  ],
  twinkle: [
    { f: 1568, d: 0.13, type: 'triangle', gain: 0.04, delay: 0 },
    { f: 2093, d: 0.2, type: 'triangle', gain: 0.035, delay: 0.11 },
    { f: 2637, d: 0.24, type: 'sine', gain: 0.028, delay: 0.22 }
  ],
  whoosh: [
    { f: 560, d: 0.32, type: 'sine', gain: 0.04, delay: 0, slide: 130 }
  ]
};

const EMPTY_KINDS = { croak: 0, hop: 0, purr: 0, chime: 0, twinkle: 0, whoosh: 0 };
let played = 0;
let last = '';
let kinds = { ...EMPTY_KINDS };
let actx = null;

function getCtx() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  try {
    if (!actx) actx = new AC();
    if (actx.state === 'suspended') Promise.resolve(actx.resume()).catch(() => {});
    return actx;
  } catch {
    return null;
  }
}

/** Play one of the tiny synth sounds ('croak' | 'hop' | 'purr' | 'chime' | 'twinkle' | 'whoosh'). */
export function playSfx(kind) {
  if (!NOTES[kind]) return false;
  played += 1;
  kinds[kind] = (kinds[kind] || 0) + 1;
  last = kind;
  try {
    const ctx = getCtx();
    if (!ctx) return true;
    const t0 = ctx.currentTime + 0.012;
    for (const n of NOTES[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = t0 + (n.delay || 0);
      const end = start + n.d;
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.f, start);
      if (n.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, n.slide), end);
      if (n.wobble) {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.setValueAtTime(n.wobble, start);
        lfoGain.gain.setValueAtTime(n.f * 0.08, start);
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        lfo.start(start);
        lfo.stop(end + 0.02);
      }
      const g = n.gain || 0.04;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(g, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.03);
    }
  } catch (err) {
    // Sound is a nice-to-have; never let it break a gesture.
    console.warn('[sfx] could not play', kind, err && err.message);
  }
  return true;
}

/** Debug/test snapshot. */
export function sfxSnapshot() {
  return { played, last, kinds: { ...kinds } };
}

/** Reset counters (used when the signed-in shell closes). */
export function resetSfx() {
  played = 0;
  last = '';
  kinds = { ...EMPTY_KINDS };
}
