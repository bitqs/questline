'use strict';
/* Slime adaptive score — a procedural, state-driven soundtrack. WebAudio, zero deps.
 *
 *   idle       warm pad + the Slime motif on an FM pluck (home key, major)
 *   encounter  boss theme: tonic + mode seeded from the boss name, impact on the next bar
 *   combat     layers by combo — 0–3 kick + hats · 4–9 + bass + arp · 10+ one-bar build → DROP
 *              (supersaw lead plays the motif, sidechain pump on pad / bass / arp / lead)
 *   tension    boss HP < 30 %: minor turn (harmonic minor, i–VI–i–V), filter arc, riser, clock
 *   victory    boss_down → bVI–bVII–I fanfare from the next bar, then idle in the parallel major
 *   stingers   level-up / chest / loot / badge / quest — in key, quantized to the beat
 *   SFX        the classic SlimeAudio recipes re-pitched onto the current chord (3 round-robin
 *              variants), softened, quantized to the 16th, sitting well under the music
 *
 * One engine, two clocks: live (AudioContext + look-ahead scheduler; opt-in via the 🎵 button,
 * which then plays this instead of the legacy chiptune — ?score=0 keeps the chiptune) and
 * offline (OfflineAudioContext → WAV) for demo renders: SlimeScore.renderOffline({timeline}).
 * UMD: the pure music helpers are unit-tested in node (test/score.test.js).
 * Observer principle: viewer-side only; nothing here touches the session.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SlimeScore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // ── music theory (pure) ───────────────────────────────────────────────────
  const BPM = 120;
  const SPB = 60 / BPM;          // seconds per beat
  const S16 = SPB / 4;           // one 16th
  const BAR = SPB * 4;
  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MODES = {
    ionian:   [0, 2, 4, 5, 7, 9, 11],
    aeolian:  [0, 2, 3, 5, 7, 8, 10],
    dorian:   [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    harmonic: [0, 2, 3, 5, 7, 8, 11],
  };
  const MODE_LABEL = {
    ionian: ['major', '大调'], aeolian: ['minor', '小调'], dorian: ['dorian', '多利亚小调'],
    phrygian: ['phrygian', '弗里几亚小调'], harmonic: ['harmonic minor', '和声小调'],
  };
  const BOSS_MODES = ['aeolian', 'dorian', 'phrygian', 'harmonic'];
  // 4-bar progressions as scale-degree chord roots (diatonic triads → qualities follow the mode)
  const PROG = {
    ionian:   [0, 5, 3, 4],   // I  vi IV V
    aeolian:  [0, 5, 2, 6],   // i  VI III VII  (the epic one)
    dorian:   [0, 3, 6, 4],   // i  IV VII v
    phrygian: [0, 1, 5, 6],   // i  bII VI vii
    harmonic: [0, 5, 3, 4],   // i  VI iv V
    tension:  [0, 5, 0, 4],   // on harmonic minor: i VI i V
  };
  // The Slime motif — the through-line. [16th step, scale degree, length in 16ths], 4 bars.
  // Same 3-3-2 rhythm everywhere: pluck in idle, brass at the encounter, supersaw in the drop,
  // and its head becomes the victory fanfare.
  const MOTIF = [
    [0, 4, 3], [3, 4, 3], [6, 5, 2], [8, 4, 3], [11, 2, 3], [14, 1, 2],
    [16, 2, 3], [19, 2, 3], [22, 4, 2], [24, 0, 6], [30, 1, 2],
    [32, 4, 3], [35, 4, 3], [38, 5, 2], [40, 4, 3], [43, 2, 3], [46, 1, 2],
    [48, 1, 3], [51, 1, 3], [54, 3, 2], [56, 6, 4], [60, 5, 2], [62, 4, 2],
  ];
  // Victory fanfare: semitones over the tonic, motif rhythm, over bVI → bVII → I (2 bars).
  const FANFARE = [[0, 12, 3], [3, 12, 3], [6, 15, 2], [8, 14, 3], [11, 14, 3], [14, 17, 2],
    [16, 19, 3], [19, 19, 3], [22, 24, 12]];

  /** FNV-1a 32-bit. @param {string} s */
  function hashStr(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  /** Tonic MIDI note in the bass register (G1..F#2) for a pitch class. @param {number} pc */
  function tonicMidi(pc) { return 31 + ((pc - 7 + 12) % 12); }
  /** Boss key: tonic + minor-family mode, deterministic from the boss name. @param {string} name */
  function keyFor(name) {
    const h = hashStr(String(name || ''));
    const pc = h % 12;
    return { pc, tonic: tonicMidi(pc), mode: BOSS_MODES[(h >>> 8) % BOSS_MODES.length] };
  }
  const HOME = { pc: 0, tonic: tonicMidi(0), mode: 'ionian' };
  /** @param {{pc:number,mode:string}} k @param {boolean} [zh] */
  function keyName(k, zh) {
    const m = MODE_LABEL[k.mode] || [k.mode, k.mode];
    return NOTE_NAMES[k.pc] + (zh ? ' ' + m[1] : ' ' + m[0]);
  }
  /** @param {{tonic:number,mode:string}} k @param {number} deg any integer scale degree */
  function degToMidi(k, deg) {
    const sc = MODES[k.mode] || MODES.aeolian;
    const o = Math.floor(deg / 7), i = ((deg % 7) + 7) % 7;
    return k.tonic + 12 * o + sc[i];
  }
  function inScale(k, midi) { return (MODES[k.mode] || MODES.aeolian).includes((((Math.round(midi) - k.tonic) % 12) + 12) % 12); }
  /** Nearest scale pitch (ties go down). */
  function snapToScale(k, midi) {
    const m = Math.round(midi);
    for (let d = 0; d <= 6; d++) { if (inScale(k, m - d)) return m - d; if (inScale(k, m + d)) return m + d; }
    return m;
  }
  /** Next grid point ≥ t on a grid of `grid` seconds starting at `origin`. */
  function nextGrid(t, origin, grid) { return origin + Math.ceil((t - origin) / grid - 1e-6) * grid; }
  /** Combat layer from combo: 0–3 → 1, 4–9 → 2, 10+ → 3 (drop). */
  function levelForCombo(c) { return c >= 10 ? 3 : c >= 4 ? 2 : 1; }
  function octaveNear(midi, center) { return midi + 12 * Math.round((center - midi) / 12); }
  /** Close voicing of chord degrees around a centre note. */
  function voice(k, degs, center) { return degs.map((d) => octaveNear(degToMidi(k, d), center)).sort((a, b) => a - b); }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function ftom(f) { return 69 + 12 * Math.log2(f / 440); }
  const major = (k) => ({ pc: k.pc, tonic: k.tonic, mode: 'ionian' });
  /** Same event → sound mapping as arena.js audioFor (used by the offline renderer). */
  function sfxNameFor(d) {
    switch (d.kind) {
      case 'resolve': return d.kill ? 'kill' : ((d.combo || 0) >= 10 ? 'crit' : 'hit');
      case 'minion_down': return 'kill';
      case 'boss_broken': return 'crit';
      case 'ultimate': return 'ultimate';
      case 'choice_open': case 'choice_made': return 'choice';
      case 'cast': return d.tool === 'Agent' ? 'summon' : null;
      case 'potion': return 'potion';
      case 'turn_end': case 'plan_scroll': case 'plan_approved': return 'ui';
      default: return null;
    }
  }
  // The classic SlimeAudio SFX recipes (public/audio.js): [freq, dur, wave, vol, slideTo, delay]
  // or ['noise', dur, vol]. The score re-pitches them into the current key.
  const SFX_RECIPES = {
    hit: [[220, 0.07, 'square', 0.18, 150]],
    crit: [[330, 0.1, 'square', 0.22, 540], ['noise', 0.08, 0.09]],
    kill: [[170, 0.18, 'sawtooth', 0.2, 55], ['noise', 0.12, 0.08]],
    choice: [[660, 0.06, 'triangle', 0.14]],
    summon: [[180, 0.14, 'sawtooth', 0.15, 320]],
    potion: [[500, 0.12, 'sine', 0.14, 920]],
    ui: [[880, 0.04, 'square', 0.1]],
    ultimate: [[110, 0.32, 'sawtooth', 0.22, 55], ['noise', 0.26, 0.12], [440, 0.22, 'square', 0.13, 880, 0.05]],
  };

  // ── DSP helpers ───────────────────────────────────────────────────────────
  function mulberry(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function satCurve(k) {
    const n = 2048, c = new Float32Array(n), nk = Math.tanh(k);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / nk; }
    return c;
  }

  /**
   * The engine: owns the mix graph and the arrangement state; every note is scheduled ahead
   * on the context clock. Works on AudioContext and OfflineAudioContext alike.
   * @param {BaseAudioContext} ctx @param {AudioNode} out
   * @param {{calm?:boolean, origin?:number, volume?:number, stem?:string, seed?:number}} [opts]
   */
  function createEngine(ctx, out, opts) {
    opts = opts || {};
    const calm = !!opts.calm;
    const rnd = mulberry(opts.seed || 0x51173);
    const origin = typeof opts.origin === 'number' ? opts.origin : ctx.currentTime + 0.15;
    // calm mode = soft mix: quieter drums/hats/FX, shallow pump, darker lead
    const K = calm ? { drums: 0.45, hats: 0.35, duck: 0.4, fx: 0.35, lead: 0.7, cut: 0.45 }
      : { drums: 1, hats: 1, duck: 1, fx: 1, lead: 1, cut: 1 };
    const SFXV = 1.2;  // re-pitched SFX trim: repeated hits measured ≥13 LU under the music

    // ── mix graph ──
    const master = ctx.createGain();
    master.gain.value = opts.volume == null ? 1 : opts.volume;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.1;
    master.connect(limiter).connect(out);
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -12; glue.knee.value = 8; glue.ratio.value = 2;
    glue.attack.value = 0.015; glue.release.value = 0.2;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass'; tone.Q.value = 0.6;
    const OPEN = calm ? 6500 : 20000;
    tone.frequency.value = OPEN;
    const music = ctx.createGain();
    const musicOut = ctx.createGain(); musicOut.gain.value = 0.55;   // headroom: the limiter only kisses the drop
    music.connect(tone).connect(glue).connect(musicOut).connect(master);
    const sfxBus = ctx.createGain();
    sfxBus.connect(master);
    if (opts.stem === 'music') sfxBus.gain.value = 0;
    if (opts.stem === 'sfx') music.gain.value = 0;
    const duck = ctx.createGain(); duck.connect(music);          // sidechained instruments
    const drums = ctx.createGain(); drums.gain.value = K.drums; drums.connect(music);
    const kickBus = ctx.createGain(); kickBus.gain.value = K.drums;
    const kickSat = ctx.createWaveShaper(); kickSat.curve = satCurve(1.8);
    kickBus.connect(kickSat).connect(music);
    const SAT = satCurve(2.2);
    // noise + space
    const noiseBuf = (() => {
      const n = Math.floor(ctx.sampleRate * 2), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = rnd() * 2 - 1;
      return b;
    })();
    const reverb = ctx.createConvolver();
    reverb.buffer = (() => {
      const sr = ctx.sampleRate, n = Math.floor(sr * 2.6), b = ctx.createBuffer(2, n, sr);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); let lp = 0;
        for (let i = 0; i < n; i++) {
          lp += ((rnd() * 2 - 1) - lp) * 0.3;     // warm (one-pole lowpassed) tail
          d[i] = lp * Math.pow(1 - i / n, 2.4) * Math.min(1, i / (sr * 0.015));
        }
      }
      return b;
    })();
    const revSend = ctx.createGain(); revSend.connect(reverb);
    const revRet = ctx.createGain(); revRet.gain.value = 0.55; reverb.connect(revRet).connect(music);
    const delay = ctx.createDelay(2); delay.delayTime.value = SPB * 0.75;    // dotted 8th
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3000;
    const delSend = ctx.createGain(); delSend.connect(delay);
    delay.connect(dlp); dlp.connect(fb); fb.connect(delay);
    const delRet = ctx.createGain(); delRet.gain.value = 0.45; dlp.connect(delRet).connect(music);

    // ── building blocks ──
    function sendFx(node, rev, del) {
      if (rev) { const g = ctx.createGain(); g.gain.value = rev; node.connect(g).connect(revSend); }
      if (del) { const g = ctx.createGain(); g.gain.value = del; node.connect(g).connect(delSend); }
    }
    function perc(t, peak, a, decay, dest) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
      g.gain.setTargetAtTime(0, t + a, decay / 4);
      g.connect(dest); return g;
    }
    function filt(type, f, q, dest) {
      const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
      b.connect(dest); return b;
    }
    function noise(t, dur, dest) {
      const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.connect(dest);
      if (dur > 1.5) { s.loop = true; s.start(t, rnd() * 1.5); s.stop(t + dur); } else s.start(t, rnd() * 0.45, dur);
    }
    function osc(type, f, t, stop, dest, detune) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
      if (detune) o.detune.setValueAtTime(detune, t);
      o.connect(dest); o.start(t); o.stop(stop); return o;
    }

    // ── drums ──
    let duckDepth = 0;
    function sidechain(t) {
      const d = duckDepth * K.duck; if (d < 0.02) return;
      duck.gain.setTargetAtTime(1 - d, t, 0.004);
      duck.gain.setTargetAtTime(1, t + 0.06, 0.085);
    }
    function kick(t, vel) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(175, t);
      o.frequency.exponentialRampToValueAtTime(60, t + 0.045);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.25);
      o.connect(perc(t, 0.9 * vel, 0.002, 0.32, kickBus)); o.start(t); o.stop(t + 0.6);
      noise(t, 0.03, filt('bandpass', 3800, 0.9, perc(t, 0.3 * vel, 0.001, 0.018, kickBus)));  // beater click: audible on phones
      sidechain(t);
    }
    function hat(t, vel, open) {
      const g = perc(t, (open ? 0.24 : 0.2) * vel * K.hats, 0.001, open ? 0.22 : 0.04, drums);
      noise(t, open ? 0.3 : 0.07, filt('highpass', open ? 7200 : 8500, 0.7, g));
    }
    function clap(t, vel) {
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
      [0, 0.011, 0.022].forEach((o) => { g.gain.setValueAtTime(0.55 * vel, t + o); g.gain.setTargetAtTime(0.06 * vel, t + o + 0.001, 0.0035); });
      g.gain.setValueAtTime(0.45 * vel, t + 0.033); g.gain.setTargetAtTime(0, t + 0.033, 0.045);
      g.connect(drums); sendFx(g, 0.2 * K.fx);
      noise(t, 0.4, filt('bandpass', 1350, 1.1, g));
    }
    function snare(t, vel) {
      noise(t, 0.2, filt('bandpass', 2600, 0.7, perc(t, 0.32 * vel, 0.001, 0.13, drums)));
      const b = perc(t, 0.22 * vel, 0.001, 0.08, drums);
      const o = osc('triangle', 230, t, t + 0.2, b); o.frequency.exponentialRampToValueAtTime(165, t + 0.08);
    }
    function tom(t, vel, f0) {
      const g = perc(t, 0.75 * vel * K.drums, 0.003, 0.55, kickBus); sendFx(g, 0.3);
      const o = osc('sine', f0 * 1.7, t, t + 0.9, g); o.frequency.exponentialRampToValueAtTime(f0, t + 0.07);
      noise(t, 0.06, filt('lowpass', 1100, 0.7, perc(t, 0.2 * vel, 0.001, 0.05, drums)));
    }
    function crash(t, vel) {
      const g = perc(t, 0.12 * vel * K.fx, 0.002, 1.9, drums); sendFx(g, 0.3);
      noise(t, 2.3, filt('highpass', 5000, 0.6, g));
    }
    function boom(t, vel) {
      const g = perc(t, 0.8 * vel * K.fx, 0.004, 1.3, kickBus); sendFx(g, 0.35);
      const o = osc('sine', 95, t, t + 1.8, g); o.frequency.exponentialRampToValueAtTime(31, t + 1.0);
    }
    function tick(t, vel) {   // tension clock
      osc('sine', 2093, t, t + 0.05, perc(t, 0.05 * vel * K.fx, 0.001, 0.02, drums));
    }
    function riser(t, dur, vel, k) {
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.13 * vel * K.fx, t + dur * 0.97); g.gain.linearRampToValueAtTime(0, t + dur);
      g.connect(music); sendFx(g, 0.35);
      const bp = filt('bandpass', 400, 2.5, g);
      bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(calm ? 3500 : 9000, t + dur);
      noise(t, dur, bp);
      // pitched layer in key: a saw climbing two octaves from the tonic
      const pg = ctx.createGain(); pg.gain.setValueAtTime(0.0001, t);
      pg.gain.exponentialRampToValueAtTime(0.035 * vel * K.fx, t + dur * 0.97); pg.gain.linearRampToValueAtTime(0, t + dur);
      pg.connect(duck);
      const o = osc('sawtooth', mtof(k.tonic + 24), t, t + dur, filt('lowpass', 2400, 0.8, pg));
      o.frequency.exponentialRampToValueAtTime(mtof(k.tonic + 48), t + dur);
    }
    function swell(t, dur) {   // reverse-cymbal into an impact
      if (dur <= 0.05) return;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t - dur);
      g.gain.exponentialRampToValueAtTime(0.16 * K.fx, t - 0.01); g.gain.linearRampToValueAtTime(0, t);
      g.connect(music);
      const lp = filt('lowpass', 500, 0.7, g);
      lp.frequency.setValueAtTime(500, t - dur); lp.frequency.exponentialRampToValueAtTime(9000, t);
      noise(t - dur, dur, lp);
    }

    // ── tonal instruments ──
    function pad(t, dur, midis, vol, cut, dest) {
      const g = ctx.createGain(); const a = 0.3, r = 0.6;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a);
      g.gain.setValueAtTime(vol, t + dur - 0.04); g.gain.setTargetAtTime(0, t + dur - 0.04, r / 3);
      g.connect(dest); sendFx(g, 0.4);
      const lp = filt('lowpass', cut * K.cut, 0.5, g);
      const per = ctx.createGain(); per.gain.value = 1 / (midis.length * 1.6); per.connect(lp);
      midis.forEach((m) => [-9, 9].forEach((dt) => osc('sawtooth', mtof(m), t, t + dur + r * 2, per, dt + (rnd() - 0.5) * 4)));
    }
    /** FM pluck (ratio 2) / bell (ratio 3.5). */
    function fm(t, midi, vel, dur, dest, ratio, rev, del) {
      const f = mtof(midi);
      const g = perc(t, vel, 0.004, dur, dest); sendFx(g, rev, del);
      const car = osc('sine', f, t, t + dur + 0.2, g);
      const mg = ctx.createGain(); mg.gain.setValueAtTime(f * 2.4, t); mg.gain.setTargetAtTime(f * 0.3, t, 0.1);
      osc('sine', f * ratio, t, t + dur + 0.2, mg); mg.connect(car.frequency);
    }
    function brass(t, midi, dur, vel) {
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.06);
      g.gain.setValueAtTime(vel, t + dur); g.gain.setTargetAtTime(0, t + dur, 0.08);
      g.connect(duck); sendFx(g, 0.35);
      const lp = filt('lowpass', 500, 1.2, g);
      lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1900 * K.cut, t + 0.08); lp.frequency.setTargetAtTime(950 * K.cut, t + 0.1, 0.2);
      const mix = ctx.createGain(); mix.gain.value = 0.5; mix.connect(lp);
      [-7, 7].forEach((c) => osc('sawtooth', mtof(midi), t, t + dur + 0.5, mix, c));
    }
    function pluck(t, midi, vel, cut) {
      const g = perc(t, vel, 0.002, 0.17, duck); sendFx(g, 0.12, 0.28);
      const lp = filt('lowpass', cut, 4, g);
      lp.frequency.setValueAtTime(cut * 3, t); lp.frequency.setTargetAtTime(cut * 0.8, t, 0.04);
      osc('sawtooth', mtof(midi), t, t + 0.3, lp);
    }
    function bassNote(t, midi, dur, vel) {   // offbeat mid bass — carries the low end on phones
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.005);
      g.gain.setTargetAtTime(0, t + dur * 0.55, 0.03); g.connect(duck);
      const sh = ctx.createWaveShaper(); sh.curve = SAT; sh.connect(g);
      const lp = filt('lowpass', 600, 2.2, sh);
      lp.frequency.setValueAtTime(2000, t); lp.frequency.setTargetAtTime(520, t, 0.045);
      osc('sawtooth', mtof(midi), t, t + dur + 0.2, lp);
      osc('square', mtof(midi - 12), t, t + dur + 0.2, lp);
    }
    function sub(t, midi, dur, vel) {   // 808-style sub; saturated so the harmonics survive phone speakers
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.012);
      g.gain.setValueAtTime(vel, t + dur - 0.07); g.gain.linearRampToValueAtTime(0, t + dur); g.connect(duck);
      const sh = ctx.createWaveShaper(); sh.curve = SAT; sh.connect(g);
      const o = osc('sine', mtof(midi) * 1.5, t, t + dur + 0.05, sh); o.frequency.exponentialRampToValueAtTime(mtof(midi), t + 0.04);
    }
    const DET = [-26, -16, -7, 0, 7, 16, 26];
    function supersaw(t, midi, dur, vel, dest) {
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.008);
      g.gain.setTargetAtTime(vel * 0.78, t + 0.01, 0.08); g.gain.setValueAtTime(vel * 0.78, t + dur);
      g.gain.setTargetAtTime(0, t + dur, 0.05);
      g.connect(dest); sendFx(g, 0.25, 0.16);
      const lp = filt('lowpass', 10000 * K.cut, 0.5, g);
      const hp = filt('highpass', 200, 0.5, lp);
      const mix = ctx.createGain(); mix.gain.value = 0.2; mix.connect(hp);
      DET.forEach((c) => osc('sawtooth', mtof(midi), t + rnd() * 0.004, t + dur + 0.35, mix, c + (rnd() - 0.5) * 4));
      osc('square', mtof(midi - 12), t, t + dur + 0.35, mix);
    }

    // ── arrangement state ──
    const st = {
      step: 0, section: 'idle', key: HOME, k: HOME, bossName: '', level: 0, combo: 0,
      lastHit: -1e9, levelSince: 0, buildBar: -1, tension: false, wantTension: false, tensionBar: 0,
      pct: /** @type {number|null} */ (null), pctAtEnc: /** @type {number|null} */ (null), encAt: -1e9,
      sectionBar: 0, victoryBar: -1, lastBossDown: -1e9, pb: 0, phrase: 0, root: 0,
      chord: [60, 64, 67], pendingEnc: /** @type {any} */ (null), pendingVictory: false, pendingWake: false,
    };
    /** @type {{t:number,id:string,en:string,zh:string}[]} */
    const log = [];
    function mark(t, id, en, zh) { log.push({ t: +(t - origin).toFixed(3), id, en, zh }); }
    const MIX = {   // per layer: pad level / cutoff, sidechain depth
      idle: { pad: 0.2, cut: 2000, duck: 0 },
      encounter: { pad: 0.16, cut: 1300, duck: 0 },
      1: { pad: 0.17, cut: 2600, duck: 0.3 },
      2: { pad: 0.15, cut: 3400, duck: 0.45 },
      3: { pad: 0.17, cut: 6500, duck: 0.72 },
    };
    const bassOf = (k, r) => octaveNear(degToMidi(k, r), 38);   // roots kept in D1–Ab2
    const melOf = (k, deg, center) => degToMidi(k, deg) + (octaveNear(k.tonic, center) - k.tonic);
    function filterArc(t, dur) {   // tension: the whole mix opens up from a muffled start
      const f = tone.frequency;
      if (f.cancelAndHoldAtTime) f.cancelAndHoldAtTime(t); else f.cancelScheduledValues(t);
      f.setValueAtTime(calm ? 1200 : 2200, t); f.exponentialRampToValueAtTime(OPEN, t + dur);
    }
    function filterOpen(t) {
      const f = tone.frequency;
      if (f.cancelAndHoldAtTime) f.cancelAndHoldAtTime(t); else f.cancelScheduledValues(t);
      f.linearRampToValueAtTime(OPEN, t + 0.25);
    }
    const LEVEL_TXT = {
      1: ['Combo 1–3 · kick + hats', '连击 1–3：底鼓 + 镲片'],
      2: ['Combo 4–9 · + bass + arp', '连击 4–9：+ 贝斯 + 琶音'],
      3: ['Combo 10+ · DROP: supersaw + sidechain', '连击 10+：DROP！超级锯齿波 + 侧链'],
    };

    function onBar(bar, t) {
      if (st.pendingVictory) {
        st.pendingVictory = false; st.pendingEnc = null;
        st.section = 'victory'; st.victoryBar = bar; st.level = 0; st.buildBar = -1;
        if (st.tension) filterOpen(t);
        st.tension = false; st.wantTension = false; duckDepth = 0;
        mark(t, 'victory', 'Boss down · victory cadence bVI–bVII–I', '击败 Boss：胜利终止式（下一小节进）');
      } else if (st.pendingEnc) {
        const k = st.pendingEnc; st.pendingEnc = null;
        if (st.tension) filterOpen(t);
        st.section = 'encounter'; st.key = k; st.level = 0; st.sectionBar = bar; st.buildBar = -1; st.tension = false;
        boom(t, 1); crash(t, 0.7);
        mark(t, 'encounter', 'Boss theme · ' + keyName(k) + ' (seeded from its name)', 'Boss 主题：' + keyName(k, true) + '（由 Boss 名字生成）');
      } else if (st.pendingWake && st.section === 'idle') {
        st.section = 'encounter'; st.sectionBar = bar;
      }
      st.pendingWake = false;
      if (st.section === 'victory' && bar >= st.victoryBar + 4) {
        st.section = 'idle'; st.key = major(st.key); st.sectionBar = bar;
        mark(t, 'idle', 'Idle · ' + keyName(st.key) + ' (parallel major)', '待机：' + keyName(st.key, true) + '（同主音大调）');
      }
      if (st.section === 'encounter' || st.section === 'combat') {
        const quiet = t - st.lastHit;
        let target = levelForCombo(st.combo);
        if (quiet > 40) target = 0; else if (quiet > 20) target = Math.min(target, 1);
        const was = st.level;
        if (st.buildBar >= 0 && bar === st.buildBar + 1) {
          st.level = 3; st.buildBar = -1; st.levelSince = bar; st.sectionBar = bar;
          crash(t, 1); boom(t, 0.7);
          mark(t, 'drop', LEVEL_TXT[3][0], LEVEL_TXT[3][1]);
        } else if (target === 3 && st.level < 3 && st.buildBar < 0) {
          st.buildBar = bar; st.level = Math.max(st.level, 2); st.levelSince = bar;
          mark(t, 'build', 'Combo 10 · one-bar build (riser + snare roll)', '连击 10：蓄力一小节（上升音 + 军鼓滚奏）');
        } else if (target > st.level && target < 3 && st.buildBar < 0) {
          st.level = target; st.levelSince = bar;
        } else if (target < st.level && bar - st.levelSince >= 4 && st.buildBar < 0) {
          st.level = target; st.levelSince = bar;
        }
        if (st.level !== was && st.level > 0 && st.level < 3 && st.buildBar < 0) mark(t, 'level' + st.level, LEVEL_TXT[st.level][0], LEVEL_TXT[st.level][1]);
        st.section = st.level > 0 ? 'combat' : 'encounter';
        if (st.wantTension !== st.tension) {
          st.tension = st.wantTension; st.tensionBar = bar;
          if (st.tension) {
            st.sectionBar = bar; filterArc(t, BAR * 4);
            mark(t, 'tension', 'Boss HP < 30% · tension: minor turn, filter, riser', 'Boss 血量 < 30%：紧张！转和声小调 + 滤波 + 上升音');
          } else filterOpen(t);
        }
      }
      // harmony for this bar
      const k = st.tension ? { pc: st.key.pc, tonic: st.key.tonic, mode: 'harmonic' } : st.key;
      const prog = st.tension ? PROG.tension : (PROG[k.mode] || PROG.aeolian);
      st.k = k;
      st.pb = (bar - st.sectionBar) % 4;
      st.phrase = Math.floor((bar - st.sectionBar) / 4);
      st.root = prog[st.pb];
      const r = st.root;
      st.chord = voice(k, st.section === 'idle' ? [r, r + 2, r + 4, r + 6] : [r, r + 2, r + 4], 60);
      if (st.section === 'victory') return;
      const L = st.section === 'combat' ? st.level : 0;
      const M = st.section === 'idle' ? MIX.idle : L === 0 ? MIX.encounter : MIX[L];
      duckDepth = M.duck;
      pad(t, BAR, st.chord, M.pad, M.cut, duck);
      const bm = bassOf(k, r);
      if (st.section === 'encounter') sub(t, bm, BAR, 0.13);
      if (L >= 2) sub(t, bm, L === 3 ? BAR : BAR / 2, L === 3 ? 0.3 : 0.2);
      if (L === 2) sub(t + BAR / 2, bm, BAR / 2, 0.2);
      if (st.buildBar === bar) riser(t, BAR, 1, k);
      if (st.tension && st.pb === 3) riser(t, BAR, 0.8, k);
    }

    const ARP = [0, 1, 2, 3, 4, 3, 2, 1];
    const MOTIF_AT = /** @type {Record<number, number[]>} */ ({});
    MOTIF.forEach((n) => { MOTIF_AT[n[0]] = n; });

    function victoryStep(vb, s, t) {
      const k = st.key, maj = major(k);
      const tri = (semis) => semis.map((x) => octaveNear(k.tonic + x, 62)).sort((a, b) => a - b);
      if (vb === 0) {
        if (s === 0) { crash(t, 1); boom(t, 0.9); }
        if (s === 0 || s === 8) {
          const ch = tri(s === 0 ? [8, 12, 15] : [10, 14, 17]);
          ch.forEach((m) => supersaw(t, m, BAR / 2 - 0.02, 0.16 * K.lead, music));
          pad(t, BAR / 2, ch, 0.16, 3000, music);
          sub(t, octaveNear(k.tonic + (s === 0 ? 8 : 10), k.tonic + 4), BAR / 2, 0.4);
        }
        if (s % 4 === 0) kick(t, 0.95);
        if (s >= 8) snare(t, 0.3 + 0.7 * ((s - 8) / 7));
      } else if (vb === 1 && s === 0) {
        crash(t, 1); boom(t, 1); kick(t, 1);
        const ch = tri([0, 4, 7, 12]);
        ch.forEach((m) => supersaw(t, m, BAR * 1.5, 0.15 * K.lead, music));
        pad(t, BAR * 2, ch, 0.2, 3200, music);
        sub(t, octaveNear(k.tonic, k.tonic + 4), BAR * 1.5, 0.45);
      } else if (vb === 2 && s === 0) {
        pad(t, BAR * 2, voice(maj, [0, 2, 4, 6], 60), 0.16, 1500, music);
      }
      // fanfare (motif rhythm) on the lead, doubled by a bell an octave up
      const fs = vb * 16 + s;
      FANFARE.forEach(([at, semi, len]) => {
        if (at !== fs) return;
        const m = octaveNear(k.tonic, 64) + semi;
        supersaw(t, m, len * S16 - 0.02, 0.42 * K.lead, music);
        fm(t, m + 12, 0.1, len * S16 + 0.4, music, 3.5, 0.3, 0.2);
      });
      // the motif comes home in major (bars 3–4 of the cadence)
      if (vb >= 2) {
        const n = MOTIF_AT[(vb - 2) * 16 + s];
        if (n) fm(t, melOf(maj, n[1], 67), 0.16, n[2] * S16 + 0.5, music, 2, 0.35, 0.25);
      }
    }

    function scheduleStep(step, t) {
      const s = step % 16, bar = Math.floor(step / 16);
      if (s === 0) onBar(bar, t);
      if (st.section === 'victory') { victoryStep(bar - st.victoryBar, s, t); return; }
      const L = st.section === 'combat' ? st.level : 0;
      const building = st.buildBar === bar;
      const k = st.k;
      // drums
      if (st.section === 'encounter') {
        if (s === 0) tom(t, 0.55, 62);
        if (s === 8) tom(t, 0.38, 84);
        if (s === 14 && st.pb % 2 === 1) tom(t, 0.28, 62);
      }
      if (L >= 1) {
        if (s % 4 === 0 && !(building && s >= 12)) kick(t, L === 3 ? 1 : L === 2 ? 0.88 : 0.8);
        if (s % 4 === 2) hat(t, L === 3 ? 0.85 : L === 2 ? 0.6 : 0.75, L >= 2);
        else if (s % 2 === 1) hat(t, (L === 3 ? 0.38 : L === 2 ? 0.3 : 0.22) + rnd() * 0.12, false);
        else if (L === 3) hat(t, 0.32, false);
        if (L >= 2 && (s === 4 || s === 12) && !building) { clap(t, L === 3 ? 1 : 0.6); if (L === 3) snare(t, 0.55); }
        if (L === 3 && st.pb === 0 && s === 0 && st.phrase > 0) crash(t, 0.8);
        if (L === 3 && st.pb === 3 && st.phrase % 2 === 1 && s >= 12) snare(t, 0.45 + (s - 12) * 0.15);
      }
      if (building) {
        if (s < 8 ? s % 2 === 0 : true) snare(t, 0.3 + 0.7 * (s / 15));
        if (s === 14) duck.gain.setTargetAtTime(0.08, t, 0.01);   // the breath before the drop
      }
      if (st.tension && s % 2 === 0) tick(t, s % 4 === 0 ? 1 : 0.6);
      // bass
      if (L >= 2 && s % 4 === 2) bassNote(t, bassOf(k, st.root) + 12, S16 * 2, L === 3 ? 0.2 : 0.17);
      if (st.tension && L < 2 && s % 2 === 0) bassNote(t, k.tonic + 12, S16 * 1.5, 0.12);
      // arp
      if (L >= 2 || building) {
        const ch = st.chord;
        const tones = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12];
        const cut = building ? 1600 * Math.pow(4, s / 15) : (L === 3 ? 3200 : 2000);
        pluck(t, tones[ARP[s % 8]], L === 3 ? 0.06 : 0.075, cut * K.cut);
      }
      // the motif
      if (building) return;
      const n = MOTIF_AT[st.pb * 16 + s];
      if (!n) return;
      const [, deg, len] = n, dur = len * S16;
      if (st.section === 'idle') {
        if (st.phrase % 2 === 0 || len >= 4) fm(t, melOf(k, deg, 67), st.phrase % 2 === 0 ? 0.2 : 0.12, dur + 0.5, music, 2, 0.35, 0.25);
      } else if (L === 0) {
        if (n[0] % 8 === 0) brass(t, melOf(k, deg, 55), 7 * S16, 0.15);
      } else if (L === 3) {
        supersaw(t, melOf(k, deg, 64), dur - 0.02, 0.46 * K.lead, music);   // lead rides over the pump
        if (!calm) supersaw(t, melOf(k, deg, 64) + 12, dur - 0.02, 0.14, music);   // octave sparkle
      } else if (st.tension) {
        brass(t, melOf(k, deg, 60), dur - 0.02, 0.17);
      } else if (L === 1 || st.phrase % 2 === 0) {
        fm(t, melOf(k, deg, 67), L === 1 ? 0.16 : 0.12, dur + 0.3, duck, 2, 0.25, 0.25);
      }
    }

    // ── in-key stingers (musical; quantized to the beat) ──
    const STING = {
      levelup: { degs: [0, 2, 4, 7, 9], en: 'Level up · in-key stinger', zh: '升级：调内音效（卡在拍点）' },
      chest_silver: { degs: [4, 5, 6, 7], en: 'Chest · in-key stinger', zh: '开宝箱：调内音效（卡在拍点）' },
      chest_gold: { degs: [0, 2, 4, 7, 9, 11, 14], en: 'Gold chest · in-key stinger', zh: '金宝箱：调内琶音（卡在拍点）' },
      chest_jackpot: { degs: [0, 2, 4, 7, 9, 11, 14, 16, 18, 21], en: 'JACKPOT · in-key stinger', zh: '大奖宝箱：调内琶音 + 主旋律' },
      loot: { degs: [4, 7], en: 'Loot · in-key stinger', zh: '掉落：调内音效' },
      badge: { degs: [2, 4, 7], en: 'Badge · in-key stinger', zh: '徽章：调内音效' },
      quest: { degs: [4, 7, 9, 11], en: 'Quest · in-key stinger', zh: '任务完成：调内音效' },
    };
    function stinger(name, now, wait) {
      const sp = STING[name]; if (!sp) return;
      const t = nextGrid(now + (wait || 0) + 0.03, origin, SPB);
      const k = st.section === 'idle' || st.section === 'victory' || st.lastBossDown > now - 12 ? major(st.key) : st.k;
      sp.degs.forEach((d, i) => fm(t + i * S16, melOf(k, d, 72), name === 'loot' ? 0.09 : 0.13, 0.9, music, 3.5, 0.3, 0.22));
      if (name === 'chest_jackpot') { crash(t, 0.8); boom(t, 0.6); }
      if (name === 'levelup' || name.startsWith('chest_g') || name === 'chest_jackpot') pad(t, BAR, voice(k, [0, 2, 4, 7], 72), 0.07, 2600, music);
      mark(t, 'sting', sp.en, sp.zh);
    }

    // ── the classic SFX, re-pitched onto the current chord ──
    const rr = /** @type {Record<string, number>} */ ({});
    function chordToneNear(m0, v) {
      const pcs = st.chord.map((m) => ((m % 12) + 12) % 12);
      const cands = [];
      for (let m = Math.floor(m0) - 12; m <= Math.ceil(m0) + 12; m++) if (pcs.includes(((m % 12) + 12) % 12)) cands.push(m);
      cands.sort((a, b) => Math.abs(a - m0) - Math.abs(b - m0));
      return cands[Math.min(v, cands.length - 1)] || Math.round(m0);
    }
    function sfx(name, now) {
      const rec = SFX_RECIPES[name]; if (!rec) return;   // encounter / victory / level-up … are score cues
      const t = nextGrid(now + 0.01, origin, S16);
      const v = rr[name] = ((rr[name] == null ? -1 : rr[name]) + 1) % 3;   // 3 round-robin variants
      const k = st.k;
      rec.forEach((p) => {
        if (p[0] === 'noise') {   // softened: lowpassed 'thock' instead of white hiss
          noise(t, +p[1] + 0.04, filt('lowpass', 2200, 0.7, perc(t, +p[2] * SFXV, 0.002, +p[1], sfxBus)));
          return;
        }
        const [f, dur, wave, vol, to, del] = /** @type {[number, number, OscillatorType, number, number?, number?]} */ (p);
        const m0 = ftom(f), m = chordToneNear(m0, v), tt = t + (del || 0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(vol * SFXV, tt + Math.min(0.01, dur / 3));
        g.gain.exponentialRampToValueAtTime(0.0001, tt + dur + 0.08);
        g.connect(sfxBus); sendFx(g, 0.12);
        const o = osc(wave === 'square' ? 'triangle' : wave, mtof(m), tt, tt + dur + 0.12, filt('lowpass', 2400, 0.7, g));
        if (to) o.frequency.exponentialRampToValueAtTime(mtof(snapToScale(k, ftom(to) + (m - m0))), tt + dur);
      });
    }

    // ── inputs ──
    function event(d, now) {
      if (!d || typeof d.kind !== 'string') return;
      switch (d.kind) {
        case 'encounter': {
          const name = String(d.bossName || d.boss || '');
          if (name && name === st.bossName && st.section !== 'idle' && st.section !== 'victory') break;
          st.bossName = name; st.pendingEnc = keyFor(name); st.pendingVictory = false;
          st.encAt = now; st.pctAtEnc = st.pct; st.wantTension = false; st.combo = 0; st.lastHit = -1e9;
          const tb = nextGrid(now + 0.25, origin, BAR);
          swell(tb, Math.min(1.2, tb - now - 0.05));
          break;
        }
        case 'resolve':
          if (typeof d.combo === 'number') st.combo = d.combo;
          st.lastHit = now;
          if (st.section === 'idle') st.pendingWake = true;
          break;
        case 'boss_down': st.pendingVictory = true; st.pendingEnc = null; st.lastBossDown = now; st.bossName = ''; break;
        case 'level_up': stinger('levelup', now, 0); break;
        case 'chest_open':   // the arena holds the reveal 1.8 s after a kill, the flash lands ~0.5 s in
          stinger('chest_' + (d.chestTier || 'silver'), now, (now - st.lastBossDown < 2.5 ? 1.8 : 0) + 0.5); break;
        case 'loot_drop': case 'egg_drop': stinger('loot', now, 0); break;
        case 'badge_unlocked': stinger('badge', now, 0); break;
        case 'quest_done': stinger('quest', now, 0); break;
        case 'prestige': stinger('chest_jackpot', now, 0); break;
        default: break;
      }
    }
    function setBossPct(p, now) {
      if (typeof p !== 'number' || !isFinite(p)) return;
      if (now - st.encAt < 6 && p === st.pctAtEnc) return;   // stale HP of the previous boss
      st.pct = p;
      st.wantTension = p < 30 && st.section !== 'idle' && st.section !== 'victory' && !st.pendingVictory;
    }
    function pump(now, ahead) {
      const horizon = now + (ahead == null ? 0.2 : ahead);
      if (origin + st.step * S16 < now - 0.1) st.step = Math.ceil((now - origin) / BAR) * 16;   // fell behind (tab slept)
      while (origin + st.step * S16 < horizon) { scheduleStep(st.step, origin + st.step * S16); st.step++; }
    }
    function fadeOut(now) {
      const g = master.gain;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.6);
    }
    function dispose() { try { master.disconnect(); limiter.disconnect(); } catch (e) { /* already gone */ } }
    function setVolume(v, now) { master.gain.setTargetAtTime(Math.max(0, Math.min(1.5, v)), now, 0.05); }
    return { event, sfx, setBossPct, pump, fadeOut, dispose, setVolume, log, state: st };
  }

  // ── offline render (demo videos / CI listening) ───────────────────────────
  /** @param {AudioBuffer} buf */
  function encodeWav(buf) {
    const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate;
    const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
    let peak = 0;
    for (const d of data) for (let i = 0; i < n; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
    const gain = peak > 0.98 ? 0.98 / peak : 1;
    const bytes = new Uint8Array(44 + n * ch * 2), dv = new DataView(bytes.buffer);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * ch * 2, true);
    let off = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i] * gain));
      dv.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true); off += 2;
    }
    return { bytes, peak };
  }
  /**
   * Render a scripted (or recorded) fight offline.
   * @param {{timeline?: {t:number, d:any}[], duration?:number, sampleRate?:number, calm?:boolean,
   *          stem?:string, sfx?:boolean, seed?:number}} [o]  timeline items: SlimeEvents, or
   *          {kind:'boss_pct', pct} for boss-HP updates; t in seconds from the start.
   */
  async function renderOffline(o) {
    o = o || {};
    const sr = o.sampleRate || 48000, dur = o.duration || 60;
    const ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
    const eng = createEngine(ctx, ctx.destination, { calm: o.calm, origin: 0, stem: o.stem, seed: o.seed });
    const tl = (o.timeline || []).slice().sort((a, b) => a.t - b.t);
    let i = 0;
    for (let vt = 0; vt < dur; vt += 0.025) {
      while (i < tl.length && tl[i].t <= vt) {
        const { t, d } = tl[i++];
        if (d.kind === 'boss_pct') { eng.setBossPct(d.pct, t); continue; }
        eng.event(d, t);
        const name = o.sfx === false ? null : sfxNameFor(d);
        if (name) eng.sfx(name, t);
      }
      eng.pump(vt, 0.2);
    }
    const buf = await ctx.startRendering();
    const { bytes, peak } = encodeWav(buf);
    let bin = '';
    for (let j = 0; j < bytes.length; j += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(j, j + 0x8000)));
    return { wav: btoa(bin), peak, log: eng.log };
  }

  // ── live: replaces the 🎵 chiptune when loaded in the arena ───────────────
  const LIVE_VOL = 0.5;
  function attachLive() {
    const A = /** @type {any} */ (window).SlimeAudio;
    let off = false;
    try { off = /[?&]score=0\b/.test(location.search) || localStorage.getItem('slimeScore') === '0'; } catch (e) { /* private mode */ }
    if (!A || off) return;
    /** @type {AudioContext|null} */ let actx = null;
    /** @type {any} */ let eng = null;
    let timer = 0;
    let on = false;
    try { on = localStorage.getItem('slimeMusic') === '1'; } catch (e) { on = false; }
    const calm = () => document.body.classList.contains('calm');
    function start() {
      if (eng) return;
      const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (!AC) return;
      actx = actx || new AC({ latencyHint: 'playback' });
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      const c = /** @type {AudioContext} */ (actx);
      eng = createEngine(c, c.destination, { calm: calm(), volume: LIVE_VOL, seed: (Date.now() & 0xffff) + 1 });
      timer = setInterval(() => { if (eng) eng.pump(c.currentTime, document.hidden ? 1.2 : 0.2); }, 25);
    }
    function stop() {
      if (!eng || !actx) return;
      const e = eng; eng = null; clearInterval(timer);
      e.fadeOut(actx.currentTime); setTimeout(() => e.dispose(), 900);
    }
    const orig = { play: A.play, stopBgm: A.stopBgm };
    A.isMusicOn = () => on;
    A.setMusic = async (v) => {
      on = !!v;
      try { localStorage.setItem('slimeMusic', on ? '1' : '0'); } catch (e) { /* private mode */ }
      try { orig.stopBgm(); } catch (e) { /* legacy idle */ }
      if (on) start(); else stop();
    };
    A.startBgm = () => { if (on) start(); };
    A.stopBgm = () => stop();
    A.play = (name) => {
      if (eng && actx) { if (A.isSfxOn()) eng.sfx(name, actx.currentTime); return; }
      orig.play(name);
    };
    const hook = () => {
      const SA = /** @type {any} */ (window).SlimeArena;
      if (!SA || !SA.on) return false;
      SA.on((d) => { if (eng && actx) eng.event(d, actx.currentTime); });
      setInterval(() => { const p = SA.stats && SA.stats.bossPct; if (eng && actx && typeof p === 'number') eng.setBossPct(p, actx.currentTime); }, 500);
      return true;
    };
    if (!hook()) { const iv = setInterval(() => { if (hook()) clearInterval(iv); }, 250); }
    // music left on last time: start on the first gesture (autoplay policy)
    if (on) {
      const go = () => { start(); window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go); };
      window.addEventListener('pointerdown', go); window.addEventListener('keydown', go);
    }
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') attachLive();

  return {
    BPM, MODES, PROG, MOTIF, FANFARE, SFX_RECIPES, HOME,
    hashStr, keyFor, keyName, degToMidi, snapToScale, nextGrid, levelForCombo, voice, sfxNameFor,
    createEngine, renderOffline, encodeWav,
  };
});
