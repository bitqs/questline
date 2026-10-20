'use strict';
/* Procedural music bed for /slime:replay — zero deps, written sample by sample.
   128 BPM, A minor (Am–F–C–G), cut to the same scene plan as the picture:
   impact on every scene cut, kick from the layout change on, pitched plucks on
   each combo hit (in key, rising with the combo, kept well under the bed),
   a riser into the finishing blow, a major lift for the chest/victory, and a
   soft outro under the stats card. Returns a 16-bit stereo WAV buffer. */

const SR = 44100;

/** @param {{ duration: number, beat: number, scenes: Array<{ id: string, at: number, dur: number }> }} plan
 *  @param {{ combo: Array<{ at: number, combo: number }>, kills: number[], slash: number, chestOpen: number, bossLand: number }} sched
 *  @returns {Buffer} */
function render(plan, sched) {
  const N = Math.ceil((plan.duration + 1.5) * SR);
  const L = new Float32Array(N), R = new Float32Array(N);
  const B = plan.beat;
  const sc = Object.fromEntries(plan.scenes.map((s) => [s.id, s]));
  /** @param {number} i @param {number} l @param {number} [r] */
  const add = (i, l, r) => { if (i >= 0 && i < N) { L[i] += l; R[i] += r == null ? l : r; } };
  /** @param {number} m */
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  let seed = 1;
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };

  // sidechain envelope: duck the bed after every kick
  /** @type {number[]} */
  const kicks = [];
  /** @param {number} t */
  const groove = (t) => t >= (sc.concept ? sc.concept.at : 0) && t < (sc.outro ? sc.outro.at : plan.duration) && !(sc.finish && t >= sc.finish.at && t < sched.slash);
  for (let t = sc.concept ? sc.concept.at : 0; t < plan.duration - 0.01; t += B) if (groove(t)) kicks.push(t);
  const duck = new Float32Array(N).fill(1);
  for (const k of kicks) for (let j = 0; j < 0.3 * SR; j++) { const i = Math.round(k * SR) + j; if (i < N) duck[i] = Math.min(duck[i], 0.35 + 0.65 * Math.min(1, j / (0.22 * SR))); }

  // chords per bar: Am F C G (minor) → F G Am C… lift to C major area for chest/victory
  const minor = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const major = [[48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60]];
  const liftAt = sc.chest ? sc.chest.at : sc.victory ? sc.victory.at : 1e9;
  /** @param {number} t */
  const chordAt = (t) => { const bar = Math.floor(t / (4 * B)); return (t >= liftAt ? major : minor)[bar % 4]; };

  // pad (saw-ish, detuned, lowpassed by averaging) + sub bass
  let lpL = 0, lpR = 0, lpB = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    if (t > plan.duration + 0.8) break;
    const ch = chordAt(t);
    const fadeIn = Math.min(1, t / 0.3), end = Math.max(0, Math.min(1, (plan.duration + 0.8 - t) / 1.6));
    let pl = 0, pr = 0;
    for (const m of ch) {
      const f = hz(m + 12);
      pl += ((t * f * 1.003) % 1) * 2 - 1; pr += ((t * f * 0.997) % 1) * 2 - 1;
    }
    lpL += 0.06 * (pl - lpL); lpR += 0.06 * (pr - lpR);
    const padGain = (t < (sc.concept ? sc.concept.at : 0) ? 0.05 : 0.075) * fadeIn * end;
    // sub bass: root, eighth-note pulse
    const root = hz(ch[0] - 12), e8 = (t / (B / 2)) % 1;
    const bassEnv = groove(t) ? Math.exp(-e8 * 3) : (t >= (sc.outro ? sc.outro.at : 1e9) ? 0.4 : 0);
    const bass = Math.sin(2 * Math.PI * root * t) + 0.3 * Math.sin(4 * Math.PI * root * t);
    lpB += 0.2 * (bass - lpB);
    add(i, (lpL * padGain + lpB * 0.16 * bassEnv * end) * duck[i], (lpR * padGain + lpB * 0.16 * bassEnv * end) * duck[i]);
  }

  // kick
  for (const k of kicks) {
    const s0 = Math.round(k * SR);
    let ph = 0;
    for (let j = 0; j < 0.35 * SR; j++) {
      const tt = j / SR, f = 48 + 110 * Math.exp(-tt * 28);
      ph += 2 * Math.PI * f / SR;
      add(s0 + j, Math.sin(ph) * Math.exp(-tt * 7) * 0.55);
    }
  }
  // offbeat hats + clap on 2/4 inside the groove
  for (let t = 0; t < plan.duration; t += B / 2) {
    if (!groove(t)) continue;
    const off = Math.round(t / (B / 2)) % 2 === 1;
    const s0 = Math.round(t * SR);
    let hp = 0;
    if (off) for (let j = 0; j < 0.06 * SR; j++) { const n = noise(); const h = n - hp; hp = n; add(s0 + j, h * Math.exp(-j / SR * 60) * 0.05, h * Math.exp(-j / SR * 60) * 0.06); }
    const beatIdx = Math.round(t / B);
    if (!off && beatIdx % 2 === 1 && t >= (sc.boss ? sc.boss.at : 0)) for (let j = 0; j < 0.18 * SR; j++) { const n = noise(); add(s0 + j, n * Math.exp(-j / SR * 22) * 0.08); }
  }
  // impacts on scene cuts (boom + noise tail), biggest on frame 0 / boss land / slash
  /** @param {number} t @param {number} amp */
  const impact = (t, amp) => {
    const s0 = Math.round(t * SR);
    let ph = 0;
    for (let j = 0; j < 1.2 * SR; j++) {
      const tt = j / SR, f = 38 + 70 * Math.exp(-tt * 9);
      ph += 2 * Math.PI * f / SR;
      const n = noise() * Math.exp(-tt * 14) * 0.35;
      add(s0 + j, (Math.sin(ph) * Math.exp(-tt * 3.2) + n) * amp);
    }
  };
  impact(0, 0.75);
  for (const s of plan.scenes) if (s.id !== 'hook' && s.id !== 'outro' && s.id !== 'combo') impact(s.at, 0.32);
  if (sched.bossLand) impact(sched.bossLand, 0.6);
  if (sched.slash) impact(sched.slash, 0.8);
  // riser into the slash and the chest
  /** @param {number} from @param {number} to @param {number} amp */
  const riser = (from, to, amp) => {
    const s0 = Math.round(from * SR), n = Math.round((to - from) * SR);
    let ph = 0;
    for (let j = 0; j < n; j++) { const k = j / n; ph += 2 * Math.PI * (200 + 1400 * k * k) / SR; add(s0 + j, (Math.sin(ph) * 0.25 + noise() * 0.5) * k * k * amp); }
  };
  if (sched.slash && sc.finish) riser(sc.finish.at, sched.slash, 0.22);
  if (sched.chestOpen && sc.chest) riser(sc.chest.at, sched.chestOpen, 0.14);
  // plucks: combo hits (A minor pentatonic, climbing with the combo) and kills (two-note chime)
  const pent = [0, 3, 5, 7, 10];
  /** @param {number} t @param {number} midi @param {number} amp @param {number} pan */
  const pluck = (t, midi, amp, pan) => {
    const s0 = Math.round(t * SR), f = hz(midi);
    for (let j = 0; j < 0.32 * SR; j++) {
      const tt = j / SR, v = (Math.sin(2 * Math.PI * f * tt) + 0.35 * Math.sin(4 * Math.PI * f * tt)) * Math.exp(-tt * 14) * amp;
      add(s0 + j, v * (1 - pan), v * (1 + pan));
    }
  };
  for (const h of sched.combo) {
    const step = Math.min(14, Math.floor(h.combo / 3));
    const m = 69 + pent[step % 5] + 12 * Math.floor(step / 5);
    pluck(h.at, m, 0.07, (h.combo % 2 ? 0.25 : -0.25));
  }
  sched.kills.forEach((t, i) => { pluck(t, 76 + (i % 2) * 3, 0.08, 0); pluck(t + B / 4, 81 + (i % 2) * 3, 0.06, 0); });
  // victory sparkle arpeggio (C major) over the victory scene
  if (sc.victory) for (let k = 0; k < 16; k++) pluck(sc.victory.at + k * (B / 2), [72, 76, 79, 84][k % 4] + (k >= 8 ? 12 : 0), 0.05, (k % 2 ? 0.3 : -0.3));

  // soft clip + write WAV
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(Math.tanh(L[i] * 1.2) * 30000), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.tanh(R[i] * 1.2) * 30000), 46 + i * 4);
  }
  return buf;
}

module.exports = { render };
