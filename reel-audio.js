// Звук ролика: музика й ефекти, синтезовані тут-таки за планом із src/reel-plan.js.
// Жодного чужого запису - мережа не вимкне звук за авторські права, а в самій мережі поверх можна додати популярний.
// Кінець звуку переходить у початок (хвости відлуння загорнуто), гучність - близько -14 LUFS, піки - до -1 дБ.
export const SR = 48000;
// темп - частина стилю: від нього залежить увесь розклад ролика (події стоять на долях)
export const MUSIC = { drive: { bpm: 126 }, epic: { bpm: 110 }, chill: { bpm: 98 }, moves: { bpm: 120 } };

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const rng = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const MIN = 0.0001;

// --- інструменти -----------------------------------------------------------------------------------
class Kit {
  constructor(c, seed) {
    this.c = c; this.r = rng(seed + 5);
    const n = SR * 2, buf = c.createBuffer(1, n, SR), d = buf.getChannelData(0), r = rng(99);
    for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
    this.white = buf;
    const len = Math.floor(SR * 1.7), ir = c.createBuffer(2, len, SR);
    for (let ch = 0; ch < 2; ch++) { const q = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < len; i++) { const t = i / len; lp += (r() * 2 - 1 - lp) * (0.55 - 0.45 * t); q[i] = lp * (1 - t) ** 3.2 * (i < 240 ? i / 240 : 1); } }
    this.master = c.createGain(); this.master.connect(c.destination);
    this.music = this.bus(1); this.fx = this.bus(1);
    const conv = c.createConvolver(); conv.buffer = ir; conv.normalize = true;
    this.verb = c.createGain(); this.verb.gain.value = 0.9; this.verb.connect(conv); conv.connect(this.master);
    this.sat = {};
  }

  bus(g) { const b = this.c.createGain(); b.gain.value = g; b.connect(this.master); return b; }
  gain(v, to) { const g = this.c.createGain(); g.gain.value = v; g.connect(to); return g; }
  pan(v, to) { if (!this.c.createStereoPanner || !v) return to; const p = this.c.createStereoPanner(); p.pan.value = v; p.connect(to); return p; }
  filter(type, f, q, to) { const b = this.c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; }
  drive(k, to) {
    const curve = (this.sat[k] ??= Float32Array.from({ length: 1025 }, (_, i) => { const x = i / 512 - 1; return (Math.tanh(k * (x + 0.12)) - Math.tanh(k * 0.12)) / Math.tanh(k); }));
    const w = this.c.createWaveShaper(); w.curve = curve; w.oversample = '2x'; w.connect(to); return w;
  }

  // обвідна: атака a, спад до нуля за d
  env(t, g, a, d, to) { const e = this.c.createGain(); e.gain.setValueAtTime(MIN, 0); e.gain.setValueAtTime(MIN, t); e.gain.exponentialRampToValueAtTime(Math.max(MIN, g), t + a); e.gain.exponentialRampToValueAtTime(MIN, t + a + d); e.connect(to); return e; }
  // рівна нота з м’якими краями
  hold(t, g, a, d, rel, to) { const e = this.c.createGain(); e.gain.setValueAtTime(0, 0); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.setValueAtTime(g, Math.max(t + a, t + d - rel)); e.gain.linearRampToValueAtTime(0, t + d); e.connect(to); return e; }
  osc(type, f, t, d, to, detune = 0) { const o = this.c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (detune) o.detune.value = detune; o.connect(to); o.start(t); o.stop(t + d); return o; }
  noise(t, d, to, rate = 1) { const s = this.c.createBufferSource(); s.buffer = this.white; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(t, this.r() * 1.5); s.stop(t + d); return s; }
  send(node, v) { const g = this.gain(v, this.verb); node.connect(g); return node; }

  kick(t, g = 1, to = this.music) {
    const e = this.env(t, g, 0.002, 0.3, to), o = this.osc('sine', 175, t, 0.34, e);
    o.frequency.exponentialRampToValueAtTime(58, t + 0.06); o.frequency.exponentialRampToValueAtTime(44, t + 0.3);
    // клацання й «тук» посередині спектра - саме їх чути з телефона
    this.noise(t, 0.02, this.filter('highpass', 2600, 0.7, this.env(t, g * 0.55, 0.001, 0.014, to)));
    const m = this.osc('triangle', 620, t, 0.06, this.env(t, g * 0.42, 0.001, 0.045, to)); m.frequency.exponentialRampToValueAtTime(180, t + 0.05);
  }

  // бас 808: насичення додає обертони - інакше динамік телефона його не відтворить
  sub(t, midi, d, g = 0.5, to = this.music) {
    const f = hz(midi), e = this.env(t, g, 0.004, d, this.filter('highpass', 38, 0.7, this.filter('lowpass', 2600, 0.5, to))), s = this.drive(6, e), o = this.osc('sine', f * 1.9, t, d + 0.02, this.gain(0.8, s));
    o.frequency.exponentialRampToValueAtTime(f, t + 0.035);
    this.osc('triangle', f * 2, t, d + 0.02, this.gain(0.3, s));
    this.osc('sawtooth', f * 4, t, d + 0.02, this.filter('bandpass', f * 9, 0.7, this.env(t, g * 0.5, 0.004, d * 0.7, to)), 6);
  }

  clap(t, g = 0.4, to = this.music) {
    const f = this.filter('bandpass', 1500, 0.8, this.send(this.gain(1, to), 0.25));
    for (const [dt, v, d] of [[0, 0.7, 0.012], [0.011, 0.6, 0.012], [0.023, 1, 0.13]]) this.noise(t + dt, d + 0.02, this.env(t + dt, g * v, 0.001, d, f));
  }

  snare(t, g = 0.35, to = this.music) {
    this.noise(t, 0.2, this.filter('highpass', 1100, 0.6, this.env(t, g, 0.001, 0.15, this.send(this.gain(1, to), 0.18))));
    const o = this.osc('triangle', 240, t, 0.12, this.env(t, g * 0.8, 0.001, 0.09, to)); o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
  }

  hat(t, g = 0.12, open = false, to = this.music) { const d = open ? 0.16 : 0.035; this.noise(t, d + 0.02, this.filter('highpass', 7600, 0.8, this.env(t, g, 0.001, d, this.pan(this.r() * 0.5 - 0.25, to)))); }
  crash(t, g = 0.3, d = 1.5, to = this.fx) { const e = this.env(t, g, 0.002, d, this.send(this.gain(1, to), 0.2)); this.noise(t, d + 0.05, this.filter('highpass', 4200, 0.5, e)); this.noise(t, d * 0.4, this.filter('bandpass', 6800, 2.5, e), 0.7); }

  // «ковбел» фонку: два прямокутники в нечіткій квінті через смуговий фільтр
  bell(t, midi, g = 0.2, d = 0.26, to = this.music) {
    const f = hz(midi), out = this.send(this.gain(1, this.pan(this.r() * 0.3 - 0.15, to)), 0.16), e = this.env(t, g, 0.001, d, out), b = this.filter('bandpass', Math.min(5200, f * 2.7), 0.9, e);
    this.osc('square', f, t, d + 0.02, this.gain(0.8, b)); this.osc('square', f * 1.504, t, d + 0.02, this.gain(0.55, b));
    this.osc('square', f, t, 0.04, this.filter('bandpass', Math.min(6000, f * 3.4), 1.4, this.env(t, g * 0.9, 0.001, 0.03, out)));
  }

  // акорд пилок через фільтр, що відкривається (f0 → f1)
  saws(t, notes, d, g, f0, f1, { a = 0.01, rel = 0.05, q = 0.8, to = this.music, wide = 9, send = 0.12 } = {}) {
    const lp = this.filter('lowpass', f0, q, this.hold(t, g / Math.sqrt(notes.length), a, d, rel, this.send(this.gain(1, to), send)));
    lp.frequency.setValueAtTime(f0, t); lp.frequency.exponentialRampToValueAtTime(f1, t + d);
    for (const m of notes) for (const [det, p] of [[-wide, -0.5], [wide, 0.5]]) this.osc('sawtooth', hz(m), t, d + 0.02, this.pan(p, lp), det);
  }

  // короткий щипок струнних
  pluck(t, midi, d, g, f = 1800, to = this.music) {
    const e = this.env(t, g, 0.004, d, this.send(this.gain(1, to), 0.14)), lp = this.filter('lowpass', f, 1.1, e);
    lp.frequency.setValueAtTime(f, t); lp.frequency.exponentialRampToValueAtTime(f * 0.35, t + d);
    this.osc('sawtooth', hz(midi), t, d + 0.02, lp, -7); this.osc('sawtooth', hz(midi), t, d + 0.02, lp, 7); this.osc('square', hz(midi - 12), t, d + 0.02, this.gain(0.35, lp));
  }

  // електропіаніно: синус із частотною модуляцією
  keys(t, notes, d, g, to = this.music) {
    notes.forEach((m, i) => {
      const f = hz(m), at = t + i * 0.012, e = this.env(at, g / Math.sqrt(notes.length), 0.006, d, this.send(this.gain(1, this.pan((i % 2 ? 1 : -1) * 0.25, to)), 0.22)), o = this.osc('sine', f, at, d + 0.02, e);
      const mod = this.env(at, f * 1.6, 0.002, d * 0.35, o.frequency); this.osc('sine', f, at, d + 0.02, mod);
      const tine = this.env(at, f * 0.9, 0.001, 0.07, o.frequency); this.osc('sine', f * 7, at, 0.1, tine);
    });
  }

  taiko(t, g = 0.8, f = 86, to = this.music) {
    const out = this.send(this.gain(1, to), 0.3), o = this.osc('sine', f * 1.9, t, 0.6, this.env(t, g, 0.002, 0.46, this.drive(2, out))); o.frequency.exponentialRampToValueAtTime(f, t + 0.06); o.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.4);
    this.noise(t, 0.12, this.filter('bandpass', 1300, 0.6, this.env(t, g * 1.5, 0.001, 0.075, out)));
  }

  // --- ефекти подій
  thump(t, g, f0, f1, d, to = this.fx) { const o = this.osc('sine', f0, t, d + 0.02, this.env(t, g, 0.002, d, this.drive(2.4, to))); o.frequency.exponentialRampToValueAtTime(f1, t + d * 0.45); }
  wood(t, freq, g) {                                      // стук фігури - як у самій грі
    this.noise(t, 0.05, this.filter('bandpass', freq, 1.1, this.env(t, g * 1.5, 0.001, 0.035, this.fx)));
    const o = this.osc('sine', freq / 7, t, 0.1, this.env(t, g * 0.9, 0.001, 0.09, this.fx)); o.frequency.exponentialRampToValueAtTime(freq / 12, t + 0.08);
  }

  chime(t, f, g, d = 0.5) { const e = this.env(t, g, 0.003, d, this.send(this.gain(1, this.fx), 0.35)); this.osc('sine', f, t, d + 0.02, e); this.osc('sine', f * 2.01, t, d * 0.6, this.gain(0.3, e)); this.osc('triangle', f * 3.02, t, 0.09, this.gain(0.18, e)); }

  whoosh(t, d, g = 0.5) {
    const p = this.c.createStereoPanner ? this.c.createStereoPanner() : this.gain(1, this.fx), e = this.c.createGain(), b = this.filter('bandpass', 420, 1.1, e);
    if (p.pan) { p.pan.setValueAtTime(-0.5, t); p.pan.linearRampToValueAtTime(0.5, t + d); p.connect(this.fx); }
    e.gain.setValueAtTime(MIN, 0); e.gain.setValueAtTime(g * 0.2, t); e.gain.exponentialRampToValueAtTime(g, t + d * 0.86); e.gain.exponentialRampToValueAtTime(MIN, t + d + 0.05); e.connect(p);
    b.frequency.setValueAtTime(420, t); b.frequency.exponentialRampToValueAtTime(3600, t + d * 0.88); b.frequency.exponentialRampToValueAtTime(900, t + d + 0.05);
    this.noise(t, d + 0.06, b);
  }

  glass(t, g) {
    this.noise(t, 0.16, this.filter('highpass', 3200, 0.7, this.env(t, g * 0.5, 0.001, 0.11, this.fx)));
    for (let i = 0; i < 15; i++) { const at = t + this.r() ** 2 * 0.26, f = 2300 + this.r() * 5200; this.osc(i % 3 ? 'sine' : 'triangle', f, at, 0.24, this.env(at, g * (0.05 + this.r() * 0.09), 0.001, 0.04 + this.r() * 0.16, this.send(this.gain(1, this.pan(this.r() * 1.4 - 0.7, this.fx)), 0.3))); }
  }

  riser(t, d, root, g = 0.3) {
    const e = this.c.createGain(); e.gain.setValueAtTime(MIN, 0); e.gain.setValueAtTime(MIN, t); e.gain.exponentialRampToValueAtTime(g, t + d); e.gain.linearRampToValueAtTime(0, t + d + 0.012); e.connect(this.fx);
    const b = this.filter('bandpass', 380, 1.3, e); b.frequency.setValueAtTime(380, t); b.frequency.exponentialRampToValueAtTime(7200, t + d); this.noise(t, d + 0.02, b);
    const lp = this.filter('lowpass', 300, 1, this.gain(0.42, e)); lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(5200, t + d);
    for (const [m, det] of [[root + 24, -8], [root + 24, 8], [root + 31, 0]]) { const o = this.osc('sawtooth', hz(m), t, d + 0.02, lp, det); o.frequency.exponentialRampToValueAtTime(hz(m + 12), t + d); }
  }

  // перемотка плівки: зрив, а тоді писк, що прискорюється
  rewind(t, d, g = 0.4) {
    const o = this.osc('sawtooth', 330, t, 0.16, this.filter('lowpass', 1600, 1, this.env(t, g * 0.7, 0.002, 0.14, this.fx))); o.frequency.exponentialRampToValueAtTime(36, t + 0.14);
    const n = Math.max(8, Math.round(d * 19));
    for (let i = 0; i < n; i++) {
      const at = t + 0.1 + (d - 0.12) * (i / n) ** 0.86, f = 420 * 2 ** ((i / n) * 2.3 + this.r() * 0.5), len = 0.028 + this.r() * 0.03, e = this.env(at, g * (0.16 + 0.2 * (i / n)), 0.002, len, this.pan(this.r() - 0.5, this.fx));
      const q = this.osc(i % 2 ? 'square' : 'sawtooth', f, at, len + 0.02, this.filter('bandpass', f * 1.6, 1.2, e)); q.frequency.exponentialRampToValueAtTime(f * 1.7, at + len);
    }
    const b = this.filter('bandpass', 900, 2.2, this.hold(t + 0.05, g * 0.5, 0.05, d - 0.05, 0.04, this.fx)); b.frequency.setValueAtTime(900, t); b.frequency.exponentialRampToValueAtTime(5200, t + d); this.noise(t + 0.05, d, b, 1.4);
  }

  // мідь «браам» - удар кінотрейлера
  brass(t, midi, g, d = 1.5) {
    const lp = this.filter('lowpass', 220, 1.4, this.drive(1.8, this.env(t, g, 0.02, d, this.send(this.gain(1, this.fx), 0.35)))); lp.frequency.setValueAtTime(220, t); lp.frequency.exponentialRampToValueAtTime(2600, t + 0.09); lp.frequency.exponentialRampToValueAtTime(320, t + d);
    for (const [m, det, v] of [[midi, -9, 0.4], [midi, 8, 0.4], [midi + 7, 4, 0.26], [midi + 12, -5, 0.3], [midi - 12, 0, 0.4]]) this.osc('sawtooth', hz(m), t, d + 0.05, this.gain(v, lp), det);
  }

  boom(t, g, d = 1.1) { this.thump(t, g, 150, 38, d); this.noise(t, 0.3, this.filter('lowpass', 4200, 0.6, this.env(t, g * 0.8, 0.001, 0.2, this.send(this.gain(1, this.fx), 0.4)))); }
}

// --- події плану -------------------------------------------------------------------------------------
const FX = {
  move: (k, e) => k.wood(e.t, 1500, 0.75 * e.g),
  capture: (k, e) => { k.wood(e.t, 1100, 1.05 * e.g); k.wood(e.t + 0.045, 850, 0.55 * e.g); k.thump(e.t, 0.26 * e.g, 190, 60, 0.14); },
  check: (k, e) => k.chime(e.t, 987.8, 0.2 * e.g, 0.3),
  whoosh: (k, e) => k.whoosh(e.t, e.d, 1.3 * e.g),
  impact: (k, e) => { k.boom(e.t, 0.6 * e.g, 0.6); k.crash(e.t, 0.55 * e.g, 0.8); k.wood(e.t, 1100, 1.1 * e.g); },
  shatter: (k, e) => k.glass(e.t, 1.5 * e.g),
  ding: (k, e) => { k.chime(e.t, 1318.5, 0.4 * e.g, 0.5); k.chime(e.t + 0.09, 1975.5, 0.34 * e.g, 0.8); [2637, 3136, 3951].forEach((f, i) => k.chime(e.t + 0.14 + i * 0.045, f, 0.1 * e.g, 0.35)); },
  heart: (k, e, B) => { for (const [dt, v, f] of [[0, 1, 104], [0.3 * B, 0.66, 88]]) { k.thump(e.t + dt, 0.55 * v * e.g, f, f * 0.55, 0.17); k.noise(e.t + dt, 0.07, k.filter('lowpass', 900, 1.4, k.env(e.t + dt, 1.7 * v * e.g, 0.002, 0.055, k.fx))); } k.noise(e.t + 0.5 * B, 0.02, k.filter('bandpass', 3400, 2, k.env(e.t + 0.5 * B, 0.3 * e.g, 0.001, 0.014, k.fx))); },
  riser: (k, e, B, root) => k.riser(e.t, e.d, root, 0.6 * e.g),
  tick: (k, e) => { const f = e.last ? 2350 : 1760; k.osc('sine', f, e.t, 0.05, k.env(e.t, 0.5 * e.g, 0.001, 0.04, k.send(k.gain(1, k.fx), 0.16))); k.noise(e.t, 0.02, k.filter('bandpass', f * 1.5, 2, k.env(e.t, 0.8 * e.g, 0.001, 0.014, k.fx))); },
  rewind: (k, e) => k.rewind(e.t, e.d, 1.5 * e.g),
  boom: (k, e, B, root) => { k.boom(e.t, 0.7 * e.g, 0.8); k.crash(e.t, 0.7 * e.g, 1.2); k.brass(e.t, root + 24, 0.42 * e.g, 0.8); },
  mate: (k, e, B, root) => { k.boom(e.t, 0.8 * e.g, 1.1); k.crash(e.t, 0.95 * e.g, 2); k.brass(e.t, root + 24, 0.62 * e.g, 1.5); },
  thud: (k, e) => { k.wood(e.t, 620, 1.2 * e.g); k.thump(e.t, 0.36 * e.g, 130, 55, 0.18); k.wood(e.t + 0.11, 760, 0.55 * e.g); k.wood(e.t + 0.19, 820, 0.3 * e.g); },
  pop: (k, e) => { const o = k.osc('sine', 480, e.t, 0.09, k.env(e.t, 0.3 * e.g, 0.002, 0.07, k.fx)); o.frequency.exponentialRampToValueAtTime(1150, e.t + 0.05); },
};
// наскільки музика поступається події: [глибина, секунд до відновлення]
const DUCK = { impact: [0.75, 0.22], boom: [0.7, 0.2], mate: [0.7, 0.26], ding: [0.35, 0.25], capture: [0.3, 0.12], thud: [0.25, 0.12], check: [0.15, 0.1] };

// --- музика: по шістнадцятих, відповідно до епізоду ролика ----------------------------------------------
const RIFFS = [
  [[0, 12], [3, 12], [6, 15], [8, 12], [11, 10], [14, 7]],
  [[0, 12], [2, 12], [4, 15], [7, 14], [8, 12], [11, 7], [14, 10]],
  [[0, 7], [3, 7], [6, 8], [8, 7], [10, 3], [12, 5], [14, 3]],
  [[0, 12], [3, 10], [6, 12], [8, 15], [10, 14], [12, 12], [14, 7]],
];
const PROG = [0, 0, -4, -2];                              // i - i - VI - VII натурального мінору, по такту на акорд
const SCALE = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0];       // натуральний мінор: чужу ноту підіймаємо на півтон
const inKey = (midi, root) => (SCALE[(((midi - root) % 12) + 12) % 12] ? midi : midi + 1);
const SONG = {
  // фонк: чотири удари, ковбел, 808
  drive(k, s) {
    const { t, step, at, B, root, sec, riff, bar, last, quiz } = s, R = root + PROG[bar % 4], q = step % 16, on = step % 4 === 0;
    const full = sec === 'drop' || sec === 'groove' || sec === 'outro', up = full ? 1 : sec === 'hook' ? 0.95 : sec === 'build' ? 0.8 : 0;
    if (up) {
      if (on) k.kick(t, 0.6 * (full ? 1 : 0.9));
      if (q % 8 === 4) k.clap(t, 1.3 * up);
      if (step % 2 === 0) k.hat(t, (q % 4 === 2 ? 0.62 : 0.36) * up, q % 8 === 6);
      else if (sec !== 'hook') k.hat(t, 0.24 * up);
      for (const [p, len] of [[0, 2.6], [6, 1.2], [10, 1.4], [14, 0.9]]) if (q === p) k.sub(t, R + (p === 14 ? 12 : 0), len * B * 0.55, 0.27 * up);
      for (const [p, n] of riff) if (q === p) { k.bell(t, root + 24 + n, 1.5 * up, 0.3); if (full && q % 4 === 0) k.bell(t, root + 36 + n, 0.55); }
      if (sec === 'build' && last < 1.01) k.snare(t, 0.3 + 0.5 * (1 - last));
    } else if (sec === 'story') {
      if (q === 0 || q === 10) k.kick(t, 0.5);
      if (q === 8) k.clap(t, 0.85);
      if (step % 2 === 0) k.hat(t, 0.24);
      if (q === 0) k.sub(t, R, 3 * B, 0.2);
      for (const [p, n] of riff) if (q === p) k.bell(t, root + 24 + n, 0.55, 0.42);
    } else if (sec === 'tension' && quiz) countdown(k, s, R);
  },
  // кінотрейлер: струнні шістнадцятими, барабани тайко
  epic(k, s) {
    const { t, step, at, B, root, sec, bar, last, quiz } = s, R = root + PROG[bar % 4], q = step % 16;
    const full = sec === 'drop' || sec === 'groove' || sec === 'outro', up = full ? 1 : sec === 'hook' ? 0.9 : sec === 'build' ? 0.8 : sec === 'story' ? 0.5 : 0;
    const PAT = [0, 0, 3, 0, 7, 0, 3, 0, 0, 0, 3, 0, 8, 7, 3, 2];
    if (up) {
      if (sec !== 'story' || step % 2 === 0) k.pluck(t, inKey(R + 24 + PAT[q], root), 0.17, (q % 4 === 0 ? 0.62 : 0.42) * up, full ? 4600 : 3200);
      if (full && q % 4 === 0) k.pluck(t, inKey(R + 36 + PAT[q], root), 0.24, 0.34, 6500);
      const hits = sec === 'story' ? [0, 8] : [0, 3, 6, 8, 11, 12, 14];
      if (hits.includes(q)) k.taiko(t, (q % 8 === 0 ? 0.62 : 0.4) * up, q % 8 === 0 ? 74 : 104);
      if (q === 0) { k.saws(t, [R + 12, R + 19, R + 24, R + (PROG[bar % 4] ? 28 : 27)], 4 * B, 0.2 * up, 900, full ? 4200 : 2200, { a: 0.08, rel: 0.2, send: 0.3 }); k.sub(t, R, 3.6 * B, 0.17 * up); }
      if (sec === 'build' && last < 1.01) k.taiko(t, 0.3 + 0.5 * (1 - last), 120);
    } else if (sec === 'tension' && quiz) countdown(k, s, R);
  },
  // лоу-фай: електропіаніно, м’який біт
  chill(k, s) {
    const { t, step, at, B, root, sec, bar, quiz } = s, C = [[12, 15, 19, 22, 26], [8, 15, 19, 24, 27], [3, 15, 19, 22, 26], [10, 14, 17, 22, 24]][bar % 4], bass = [0, -4, 3, -2][bar % 4], q = step % 16, sw = step % 2 ? 0.028 : 0;
    const beat = !['rewind', 'tension', 'strike'].includes(sec), up = sec === 'story' ? 0.7 : 1;
    if (beat) {
      if (q === 0 || q === 10) k.kick(t + sw, 0.5 * up);
      if (q === 4 || q === 12) k.snare(t, 0.5 * up);
      if (step % 2 === 0) k.hat(t, (q % 4 === 2 ? 0.3 : 0.18) * up);
      if (q === 0 || q === 7) k.keys(t + sw, C.map((n) => root + 24 + n), q ? 1.1 : 1.5, (q ? 0.42 : 0.6) * up);
      if (q === 0 || q === 6 || q === 11) k.sub(t + sw, root + bass + (q === 11 ? 7 : 0), 0.55, 0.17 * up);
      const mel = [[2, 31], [5, 34], [8, 38], [14, 36]]; if (sec !== 'story') for (const [p, n] of mel) if (q === p && bar % 2) k.keys(t + sw, [root + 24 + n], 0.8, 0.3);
    } else if (sec === 'tension' && quiz) countdown(k, s, root, 0.6);
    else if (sec === 'tension' && q % 8 === 0) k.keys(t, [root + 24, root + 31, root + 36], 1.4, 0.36);
  },
  moves() {},
};
// відлік у «Задачі»: пульс частішає, бас щоцифри підіймається на півтону
function countdown(k, { t, step, into, B }, R, soft = 1) {
  const digit = Math.min(4, Math.floor(into / 2)), n = Math.round(into * 4) % 4;
  if (into >= 10) return;                                // «Час!» - самі ефекти
  if (n === 0) k.kick(t, 0.42 * soft);
  if (n % 2 === 0 || digit >= 3) k.pluck(t, R + 24 + digit, 0.13, (n === 0 ? 0.55 : 0.38) * soft, 2200 + digit * 900);
  if (digit >= 2 && step % 2 === 0) k.hat(t, 0.16 + digit * 0.05);
  if (n === 0 && Math.round(into) % 2 === 0) k.sub(t, R + digit, 1.8 * B, 0.14 * soft);
}

const sectionAt = (plan, t) => plan.sections.find((q) => t >= q.t0 - 1e-6 && t < q.t1 - 1e-6) ?? plan.sections[plan.sections.length - 1];

// --- звук цілком ----------------------------------------------------------------------------------------
// style - drive | epic | chill | moves; seed - число партії (тональність і мотив у різних партій різні)
// Рахується відрізками по кілька секунд: у кожному - лише свої ноти, а хвости накладаються на наступний. Один граф
// на весь ролик тримав би тисячі вузлів щомиті; так виходить у рази швидше, ще й на кількох ядрах одразу.
export async function renderAudio(plan, { style = 'drive', seed = 1 } = {}) {
  const tail = 1.8, L = Math.round(plan.total * SR), r = rng(seed), B = plan.beat;
  const root = 29 + Math.floor(r() * 6), riff = RIFFS[Math.floor(r() * RIFFS.length)], quiz = plan.scenario === 'puzzle';      // F1…A#1
  const steps = Math.round((plan.total / B) * 4), notes = [];                    // [коли, що зіграти, скільки триває]
  const hit = Math.round(((plan.hitAt ?? 0) / B) * 4);                           // з удару починається новий такт
  if (style !== 'moves') for (let i = 0; i < steps; i++) {
    const t = (i * B) / 4, step = i >= hit ? i - hit : i, s = sectionAt(plan, t + 0.001), o = { step, B, root, sec: s.k, riff, bar: Math.floor(step / 16), into: (t - s.t0) / B, last: (s.t1 - t) / B, quiz };
    notes.push([t, (k, at) => SONG[style](k, { ...o, t: at }), 0]);
  }
  if (style !== 'moves') for (const s of plan.sections) if (s.k === 'tension' && !quiz) {       // гул під напругою
    const d = s.t1 - s.t0 + 1.2 * B;
    notes.push([s.t0, (k, at) => k.saws(at, [root + 24, root + 31], d, 0.085, 320, 3200, { a: 0.3, rel: 0.05, wide: 14, send: 0.25 }), d]);
  }
  for (const e of plan.sfx) if (FX[e.k]) notes.push([Math.max(0, e.t), (k, at) => FX[e.k](k, { g: 1, ...e, t: at }, B, root), e.d ?? 0]);

  // музика поступається подіям і вщухає там, де має бути тиша
  const N = Math.ceil((plan.total + tail * 2 + 8) * 250), curve = new Float32Array(N).fill(1);
  for (const e of plan.sfx) { const d = DUCK[e.k]; if (!d) continue; const g = Math.min(1, e.g ?? 1), i0 = Math.max(0, Math.floor((e.t - 0.012) * 250)); for (let i = i0; i < Math.min(N, i0 + 400); i++) { const v = 1 - d[0] * g * Math.exp(-Math.max(0, i / 250 - e.t) / d[1]); if (v < curve[i]) curve[i] = v; } }
  for (const s of plan.sections) if (s.k === 'strike') for (let i = Math.floor((s.t1 - 0.9 * B) * 250); i < Math.floor(s.t1 * 250) - 2; i++) if (i >= 0) curve[i] *= 0.12;      // тиша перед ударом

  const C = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext, out = [new Float32Array(L), new Float32Array(L)];
  const n = Math.max(1, Math.round(plan.total / 2.2)), part = plan.total / n;
  const piece = async (q) => {
    const a = Math.round(q * part * 250) / 250, b = q === n - 1 ? Infinity : Math.round((q + 1) * part * 250) / 250, own = notes.filter(([t]) => t >= a - 1e-9 && t < b - 1e-9);
    if (!own.length) return null;
    const len = Math.max(part, ...own.map(([t, , d]) => t - a + d)) + tail, c = new C(2, Math.round(len * SR), SR), k = new Kit(c, seed * 31 + q);
    k.music.gain.setValueCurveAtTime(curve.subarray(Math.round(a * 250), Math.round(a * 250) + Math.ceil(len * 250)), 0, len);
    for (const [t, play] of own) play(k, t - a);
    return [await c.startRendering(), Math.round(a * SR)];
  };
  // браузер може не дати стільки контекстів одразу: дочекатися решти й порахувати ті, що не вдалися, по одному
  const got = await Promise.allSettled(Array.from({ length: n }, (_, q) => piece(q))), done = [];
  for (let q = 0; q < n; q++) done.push(got[q].status === 'fulfilled' ? got[q].value : await piece(q));
  for (const x of done) if (x) for (let ch = 0; ch < 2; ch++) { const d = x[0].getChannelData(ch), o = out[ch]; for (let i = 0, j = x[1] % L; i < d.length; i++) { o[j] += d[i]; if (++j === L) j = 0; } }
  master(out, style === 'moves' ? -19 : -14);
  return { L: out[0], R: out[1], seconds: L / SR };
}

// --- гучність ---------------------------------------------------------------------------------------------
// інтегральна гучність за ITU-R BS.1770 (коефіцієнти для 48 кГц)
export function loudness([l, r]) {
  const hop = 4800, blocks = [];
  const part = [l, r].map((x) => {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    const e = new Float64Array(Math.ceil(x.length / hop));
    for (let i = 0; i < x.length; i++) {
      const w = x[i] + 1.69065929318241 * a1 - 0.73248077421585 * a2, y = 1.53512485958697 * w - 2.69169618940638 * a1 + 1.19839281085285 * a2; a2 = a1; a1 = w;
      const v = y + 1.99004745483398 * b1 - 0.99007225036621 * b2, z = v - 2 * b1 + b2; b2 = b1; b1 = v;
      e[Math.floor(i / hop)] += z * z;
    }
    return e;
  });
  for (let i = 0; i + 4 <= part[0].length; i++) { let s = 0; for (let j = 0; j < 4; j++) s += part[0][i + j] + part[1][i + j]; blocks.push(s / (hop * 4)); }
  const db = (p) => -0.691 + 10 * Math.log10(p + 1e-12), mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const loud = blocks.filter((p) => db(p) > -70), gate = db(mean(loud)) - 10;
  return db(mean(loud.filter((p) => db(p) > gate)));
}
// до потрібної гучності й обмежити піки: коефіцієнт завчасно спадає перед піком і поволі повертається
function master(ch, target) {
  const n = ch[0].length, look = 144, rel = Math.exp(-1 / (0.09 * SR)), top = 0.76;      // запас: мережа стискає звук ще раз, і піки трохи виростають
  for (let pass = 0; pass < 3; pass++) {
    const g = 10 ** (Math.min(24, target - loudness(ch)) / 20), need = new Float32Array(n);
    for (let i = 0; i < n; i++) { const p = Math.max(Math.abs(ch[0][i]), Math.abs(ch[1][i])) * g; need[i] = p > top ? top / p : 1; }
    // найменше значення у вікні попереду + згладжування
    const min = new Float32Array(n), dq = new Int32Array(n);
    let h = 0, e = 0;
    for (let i = n - 1; i >= 0; i--) { while (e > h && need[dq[e - 1]] >= need[i]) e--; dq[e++] = i; while (dq[h] > i + look) h++; min[i] = need[dq[h]]; }
    let a = 1, s = 1;
    for (let i = 0; i < n; i++) { a = min[i] < a ? min[i] : min[i] + (a - min[i]) * rel; s += (a - s) * (a < s ? 0.05 : 0.02); const q = Math.min(s, need[i]) * g; ch[0][i] *= q; ch[1][i] *= q; }
  }
}
