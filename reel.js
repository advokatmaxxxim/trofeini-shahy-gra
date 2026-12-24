// Малює ролик за планом із src/reel-plan.js: дошка з рухомою камерою, ефекти, тексти.
// Кадр 1080×1920. Тексти й важливі події - у зоні, яку не закривають кнопки й підписи TikTok, Reels і Shorts:
// від верху щонайменше 240 точок, від низу 380; сітка профілю Instagram (3:4) теж нічого не обрізає.
// paint(c, t) малює будь-яку мить незалежно від попередніх - кадри можна брати вибірково (тести, перегляд).
import { typeOf, colorOf, WHITE } from './core.js?v=69a933afe881';
import { tr, en } from './i18n.js?v=69a933afe881';
import { loadImage, pieceSrc, badgeSrc } from './share.js?v=69a933afe881';

export const VW = 1080, VH = 1920;
const SQ = 115, BOARD = SQ * 8, RIM = 30, FULL = BOARD + RIM * 2;
const CX = 540, CY = 952;                              // центр дошки в спокої
const TOP = { y: 350, h: 222, w: 960 }, LOW = 1502;    // зони тексту над і під дошкою
const SITE = 'trofeini.vn.ua';
const FONT = 'TshReel, Archivo, "Helvetica Neue", Arial, sans-serif';
const TAU = Math.PI * 2;

const clamp = (u, a = 0, b = 1) => Math.max(a, Math.min(b, u));
const lerp = (a, b, u) => a + (b - a) * u;
const EASE = {
  lin: (u) => u, in: (u) => u * u * u, out: (u) => 1 - (1 - u) ** 3, io: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  sine: (u) => 0.5 - 0.5 * Math.cos(Math.PI * u),
};
// поява з перельотом: 0 → 1,1 → 1
const pop = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2);
// випадковість, однакова для того самого зерна: ролик малюється однаково скільки завгодно разів
const rng = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

const canvas = (w, h) => { const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h)); return cv; };
function rrect(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

// --- заготовки: шрифт, фігури, дошка, тло ---------------------------------------------------------
// Montserrat Black із кирилицею - два файли (31 КБ), вантажаться, лише коли роблять ролик
let fontJob = null;
function fonts() {
  return (fontJob ??= (async () => {
    const face = (file, unicodeRange) => { const f = new FontFace('TshReel', `url("${new URL(file, import.meta.url).href}")`, { weight: '900', unicodeRange }); return f.load().then((x) => document.fonts.add(x)); };
    const all = Promise.all([
      face('./montserrat-900-cyr.woff2', 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'),
      face('./montserrat-900-lat.woff2', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215'),
    ]);
    try { await Promise.race([all, new Promise((r) => setTimeout(r, 5000))]); } catch { /* системний шрифт */ }
  })());
}

let artJob = null;
export function prepareArt(letters) {
  return (artJob ??= buildArt(letters).catch((e) => { artJob = null; throw e; }));
}
async function buildArt(letters) {
  const css = getComputedStyle(document.documentElement), v = (n, d) => css.getPropertyValue(n).trim() || d;
  await fonts();
  const A = {
    light: v('--sq-light', '#eeeed2'), dark: v('--sq-dark', '#769656'), hl: v('--last-to', 'rgba(255,255,51,.5)'),
    gold: v('--gold', '#e6b43c'), goldInk: v('--gold-ink', '#f0c860'), accent: v('--accent', '#81b64c'),
    big: {}, mid: {}, ghost: {}, icon: {}, charged: new Map(), boards: {}, words: new Map(), layouts: new Map(),
  };
  const raster = async (src, size) => { const im = await loadImage(src), cv = canvas(size, size); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); return cv; };
  const tint = (cv, color) => { const o = canvas(cv.width, cv.height), c = o.getContext('2d'); c.drawImage(cv, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = color; c.fillRect(0, 0, o.width, o.height); return o; };
  for (const col of ['w', 'b']) for (let t = 1; t <= 6; t++) {
    const src = pieceSrc(`pc ${col} ${letters[t]}`);
    A.big[col + t] = await raster(src, 236); A.mid[col + t] = await raster(src, 112);
  }
  for (let t = 1; t <= 6; t++) { A.ghost['g' + t] = tint(A.mid['w' + t], '#ffc845'); A.ghost['w' + t] = tint(A.mid['w' + t], '#ffffff'); }
  for (let t = 1; t <= 5; t++) A.icon[t] = await raster(badgeSrc(`pc b ${letters[t]}`), 110);
  // золотий кружечок заряду
  A.disc = {};
  for (let t = 1; t <= 5; t++) {
    const cv = canvas(140, 140), c = cv.getContext('2d');
    c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 8; c.shadowOffsetY = 3;
    c.fillStyle = '#fff'; c.beginPath(); c.arc(70, 70, 60, 0, TAU); c.fill(); c.shadowColor = 'transparent';
    c.fillStyle = A.gold; c.beginPath(); c.arc(70, 70, 53, 0, TAU); c.fill();
    c.drawImage(A.icon[t], 29, 29, 82, 82);
    A.disc[t] = cv;
  }
  // м’які плями: світло для «прожектора», сяйво, тінь під фігурою
  const blob = (stops, s = 256) => { const cv = canvas(s, s), c = cv.getContext('2d'), gr = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); for (const [p, col] of stops) gr.addColorStop(p, col); c.fillStyle = gr; c.fillRect(0, 0, s, s); return cv; };
  A.hole = blob([[0, 'rgba(0,0,0,1)'], [0.55, 'rgba(0,0,0,.95)'], [1, 'rgba(0,0,0,0)']]);
  A.glow = blob([[0, 'rgba(255,200,69,.75)'], [0.5, 'rgba(255,190,50,.28)'], [1, 'rgba(255,190,50,0)']]);
  A.shadow = blob([[0, 'rgba(0,0,0,.5)'], [0.6, 'rgba(0,0,0,.28)'], [1, 'rgba(0,0,0,0)']], 128);
  // тло: зелений сутінок, світло за дошкою, силуети фігур. Непрозоре й малюється цілими точками - так найдешевше
  {
    const cv = canvas(1160, 2000), c = cv.getContext('2d', { alpha: false }), gr = c.createLinearGradient(0, 0, 0, 2000);
    gr.addColorStop(0, '#1d3a22'); gr.addColorStop(0.5, '#16281a'); gr.addColorStop(1, '#0c130d'); c.fillStyle = gr; c.fillRect(0, 0, 1160, 2000);
    const g1 = c.createRadialGradient(580, 950, 60, 580, 950, 1050); g1.addColorStop(0, 'rgba(150,214,88,.42)'); g1.addColorStop(0.6, 'rgba(129,182,76,.14)'); g1.addColorStop(1, 'rgba(129,182,76,0)'); c.fillStyle = g1; c.fillRect(0, 0, 1160, 2000);
    const r = rng(11);
    c.globalAlpha = 0.07;
    for (let i = 0; i < 9; i++) { const s = 220 + r() * 260; c.save(); c.translate(r() * 1160, r() * 2000); c.rotate((r() - 0.5) * 1.2); c.drawImage(A.ghost['w' + (1 + (i % 6))], -s / 2, -s / 2, s, s); c.restore(); }
    A.bg = cv;
  }
  { const cv = canvas(VW, VH), c = cv.getContext('2d'), gr = c.createRadialGradient(540, 940, 560, 540, 960, 1250); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.62)'); c.fillStyle = gr; c.fillRect(0, 0, VW, VH); A.vig = cv; }
  { const cv = canvas(8, 240), c = cv.getContext('2d'); c.fillStyle = 'rgba(0,0,0,.3)'; for (let y = 0; y < 240; y += 6) c.fillRect(0, y, 8, 3); A.lines = cv; }
  A.knight = await raster(pieceSrc(`pc w ${letters[2]}`), 150);
  return A;
}

// дошка з облямівкою, буквами й цифрами (глядачі пишуть відповідь у коментарях - їм потрібні назви полів)
function boardOf(A, flip) {
  const key = flip ? 'f' : 'n';
  if (A.boards[key]) return A.boards[key];
  const glyph = (s, color, size) => { const cv = canvas(measure(`900 ${size * 2}px ${FONT}`, s) + 4, size * 2.6), c = cv.getContext('2d'); c.font = `900 ${size * 2}px ${FONT}`; c.fillStyle = color; c.textBaseline = 'middle'; c.fillText(s, 2, size * 1.3); return { cv, w: cv.width / 2, h: cv.height / 2 }; };
  const tags = [];
  for (let q = 0; q < 8; q++) {
    // ліве нижнє поле темне з обох боків дошки
    const a = glyph(String(flip ? q + 1 : 8 - q), q % 2 ? A.light : A.dark, 21), b = glyph('abcdefgh'[flip ? 7 - q : q], q % 2 ? A.dark : A.light, 21);
    tags.push([a, 6, q * SQ + 5], [b, (q + 1) * SQ - 6 - b.w, BOARD - 5 - b.h]);
  }
  const site = glyph(SITE, 'rgba(240,200,96,.85)', 19);
  tags.push([site, BOARD / 2 - site.w / 2, BOARD + RIM / 2 - site.h / 2 + 1]);
  return (A.boards[key] = tags);
}
function drawBoard(c, A, tags) {
  c.fillStyle = '#26211c'; rrect(c, -RIM, -RIM, FULL, FULL, 20); c.fill();
  c.strokeStyle = 'rgba(240,200,96,.6)'; c.lineWidth = 3; rrect(c, 1.5 - RIM, 1.5 - RIM, FULL - 3, FULL - 3, 19); c.stroke();
  c.fillStyle = A.light; c.fillRect(0, 0, BOARD, BOARD);
  c.fillStyle = A.dark; c.beginPath();
  for (let r = 0; r < 8; r++) for (let f = (r + 1) % 2; f < 8; f += 2) c.rect(f * SQ, r * SQ, SQ, SQ);
  c.fill();
  for (const [g, x, y] of tags) c.drawImage(g.cv, x, y, g.w, g.h);
}
// фігура із зарядом - як на дошці гри: менша, із золотим сяйвом і значком угорі праворуч
function chargedSprite(A, id, kind) {
  const key = id + kind;
  if (A.charged.has(key)) return A.charged.get(key);
  const s = 236, cv = canvas(s, s), c = cv.getContext('2d');
  c.save(); c.shadowColor = 'rgba(255,190,50,1)'; c.shadowBlur = s * 0.1;
  for (let i = 0; i < 2; i++) c.drawImage(A.big[id], s * 0.02, s * 0.27, s * 0.71, s * 0.71);
  c.restore();
  const d = s * 0.47; c.drawImage(A.disc[kind], s - d, -s * 0.01, d, d);
  A.charged.set(key, cv);
  return cv;
}

// --- тексти ----------------------------------------------------------------------------------------
// «*слово*» - золотим. Слово малюється один раз на свій аркуш (обведення, тінь), далі - лише масштаб
function parse(s, raw) {
  const out = [];
  let hl = false;
  for (const x of (raw ? s : s.toLocaleUpperCase(en ? 'en' : 'uk')).split(/\s+/).filter(Boolean)) {
    const n = (x.match(/\*/g) || []).length, clean = x.replace(/\*/g, '');
    const on = hl || n > 0;
    if (n % 2) hl = !hl;
    if (clean) out.push({ s: clean, hl: on });
  }
  return out;
}
let probe = null;
const measure = (font, s) => { probe ??= canvas(8, 8).getContext('2d'); probe.font = font; return probe.measureText(s).width; };
function wordSprite(A, s, size, color, stroke = 0.2) {
  const key = `${size}|${color}|${stroke}|${s}`;
  let w = A.words.get(key);
  if (w) return w;
  const font = `900 ${size}px ${FONT}`, width = measure(font, s), pad = Math.ceil(size * 0.3), cv = canvas(width + pad * 2, size * 1.3 + pad * 2), c = cv.getContext('2d');
  c.font = font; c.textBaseline = 'alphabetic'; c.lineJoin = 'round';
  const y = pad + size * 0.98;
  if (stroke) {
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = size * stroke; c.strokeText(s, pad, y + size * 0.07);
    c.strokeStyle = '#120f0c'; c.strokeText(s, pad, y);
  }
  c.fillStyle = color; c.fillText(s, pad, y);
  w = { cv, width, pad };
  A.words.set(key, w);
  return w;
}
// рядки: найбільший кегль, з яким текст влазить; рядки приблизно рівні, слово з 1-2 знаків (прийменник, число)
// не лишається в кінці рядка, тире - на його початку
function layout(A, s, maxW, maxH, sizes, raw = false) {
  const key = `${maxW}|${maxH}|${sizes[0]}|${raw}|${s}`;
  if (A.layouts.has(key)) return A.layouts.get(key);
  const words = parse(s, raw), bare = words.map((w) => w.s.replace(/[^\p{L}\p{N}]/gu, '').length);
  const glued = words.map((w, i) => i > 0 && ((bare[i - 1] > 0 && bare[i - 1] < 3 && !/[.!?…,:]$/.test(words[i - 1].s)) || !bare[i]));      // на одному рядку з попереднім
  let res = null;
  for (const size of sizes) {
    const font = `900 ${size}px ${FONT}`, sp = size * 0.27, ws = words.map((w) => measure(font, w.s));
    const wrap = (lim) => {
      const lines = [];
      let line = [], x = 0;
      words.forEach((w, i) => {
        if (!glued[i]) {                               // чи влізе слово разом з усіма, що приклеєні до нього
          let need = ws[i];
          for (let q = i + 1; glued[q]; q++) need += sp + ws[q];
          if (line.length && x + sp + need > lim) { lines.push({ ws: line, w: x }); line = []; x = 0; }
        }
        const x0 = line.length ? x + sp : 0;
        line.push({ ...w, x: x0, w: ws[i] });
        x = x0 + ws[i];
      });
      if (line.length) lines.push({ ws: line, w: x });
      return lines;
    };
    let lines = wrap(maxW);
    const last = size === sizes[sizes.length - 1];
    if (!last && (lines.length * size * 1.1 > maxH || Math.max(...lines.map((l) => l.w)) > maxW || lines.length > (size > 70 ? 2 : 3))) continue;
    for (let lim = maxW; lines.length > 1 && lim > maxW * 0.5; lim -= 12) { const l = wrap(lim); if (l.length !== lines.length) break; lines = l; }   // рівні рядки
    res = { size, lines, h: lines.length * size * 1.1 };
    // самотнє коротке слово в рядку: краще весь текст одним рядком, хай і трохи дрібніше
    if (lines.length > 1 && size > 76 && Math.min(...lines.map((l) => l.w)) < Math.max(...lines.map((l) => l.w)) * 0.5) {
      for (const one of sizes) if (one >= 76 && one < size) {
        const font1 = `900 ${one}px ${FONT}`, sp1 = one * 0.27;
        let x = 0;
        const line = words.map((w, i) => { const wd = measure(font1, w.s), q = { ...w, x: i ? x + sp1 : 0, w: wd }; x = q.x + wd; return q; });
        if (x <= maxW) { res = { size: one, lines: [{ ws: line, w: x }], h: one * 1.1 }; break; }
      }
    }
    break;
  }
  A.layouts.set(key, res);
  return res;
}
// x, y - центр блоку; lt - секунд від появи, left - секунд до зникнення
function drawText(c, A, s, x, y, maxW, maxH, sizes, lt, left, solid) {
  const L = layout(A, s, maxW, maxH, sizes);
  const out = clamp(left / 0.09), whole = solid ? 1 + 0.14 * (1 - EASE.out(clamp(lt / 0.16))) : 1;
  let n = 0;
  c.save();
  c.globalAlpha = out; c.translate(x, y); c.scale(whole * (0.92 + 0.08 * out), whole * (0.92 + 0.08 * out));
  L.lines.forEach((line, li) => {
    const base = -L.h / 2 + li * L.size * 1.1 + L.size * 0.55;
    for (const w of line.ws) {
      const sc = solid ? 1 : pop((lt - n++ * 0.045) / 0.17);
      if (sc <= 0) continue;
      const sp = wordSprite(A, w.s, L.size, w.hl ? A.goldInk : '#ffffff'), cx = -line.w / 2 + w.x + w.w / 2, k = 0.4 + 0.6 * sc;
      c.drawImage(sp.cv, cx - (sp.cv.width * k) / 2, base - (sp.cv.height * k) / 2 + L.size * 0.02, sp.cv.width * k, sp.cv.height * k);
    }
  });
  c.restore();
}
const BIG_SIZES = [116, 108, 100, 92, 84, 76, 70, 64, 58, 52, 46];

// --- художник ----------------------------------------------------------------------------------------
export function createPainter(plan, g, A) {
  const { frames } = g, B = plan.beat, flip = g.flip, tags = boardOf(A, flip);
  const mask = canvas(270, 480), mc = mask.getContext('2d');
  const shade = (c, y0, y1, stops) => { const gr = c.createLinearGradient(0, y0, 0, y1); for (const [p, a] of stops) gr.addColorStop(p, `rgba(9,16,10,${a})`); return gr; };
  let top = null, low = null;
  const XY = (s) => { const f = s & 7, r = s >> 3; return flip ? [(7 - f) * SQ, r * SQ] : [f * SQ, (7 - r) * SQ]; };
  const MID = (s) => { const [x, y] = XY(s); return [x + SQ / 2, y + SQ / 2]; };
  const id = (pc) => (colorOf(pc) === WHITE ? 'w' : 'b') + typeOf(pc);
  const kings = new Map();
  const checkSq = (i) => {
    if (!kings.has(i)) {
      const p = frames[i].pos;
      let k = -1;
      if (p.inCheck()) for (let s = 0; s < 64; s++) if (p.board[s] && typeOf(p.board[s]) === 6 && colorOf(p.board[s]) === p.side) k = s;
      kings.set(i, k);
    }
    return kings.get(i);
  };

  const camAt = (t) => {
    let a = plan.cam[0], b = null;
    for (const k of plan.cam) { if (k.t <= t + 1e-6) a = k; else { b = k; break; } }
    if (!b || b.e === 'cut' || t <= a.t) return a;
    const u = EASE[b.e](clamp((t - a.t) / (b.t - a.t)));
    return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z: a.z * (b.z / a.z) ** u };
  };
  // точка на шляху (літера Г чи пряма) за часткою довжини
  const along = (pts, u) => {
    const len = [];
    let sum = 0;
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); len.push(d); sum += d; }
    let left = clamp(u) * sum;
    for (let i = 0; i < len.length; i++) { if (left <= len[i] || i === len.length - 1) { const k = len[i] ? left / len[i] : 1; return [lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)]; } left -= len[i]; }
    return pts[pts.length - 1];
  };
  // що на дошці в мить t
  const boardAt = (t) => {
    let s = plan.seg[0];
    for (const q of plan.seg) { if (q.t0 <= t + 1e-6) s = q; else break; }
    const d = s.t1 - s.t0, lt = t - s.t0;
    if (s.k === 'still') return { i: s.i, noLast: s.noLast, noCheck: s.noCheck, bare: s.bare && t < s.bare.till ? s.bare.sq : -1 };
    let u, lift = 0.05;
    if (s.k === 'back') u = 1 - clamp(lt / d);
    else if (s.mode === 'snap') { u = lt >= s.land ? 1 : EASE.out(lt / s.land); lift = 0.08; }
    else if (s.mode === 'glide') { u = EASE.sine(clamp(lt / d)); lift = 0.26; }
    else { const x = clamp(lt / d); u = 0.42 * x + 0.58 * x ** 5; lift = 0.3; }
    if (u >= 1) return { i: s.i, noCheck: s.noCheck };
    const b = frames[s.i - 1].pos, { from, to } = frames[s.i].last, pc = b.board[from];
    const mv = [{ sq: from, pc, kind: b.t1[from], pts: (s.route || [from, to]).map(MID), u, lift: lift * Math.sin(Math.PI * clamp(u)), trail: s.trail }];
    const hide = new Set([from]);
    if (typeOf(pc) === 6 && Math.abs((from & 7) - (to & 7)) === 2 && !frames[s.i].tk) {        // рокіровка: їде й тура
      const rf = to > from ? from + 3 : from - 4, rt = (from + to) >> 1;
      if (b.board[rf]) { mv.push({ sq: rf, pc: b.board[rf], kind: b.t1[rf], pts: [MID(rf), MID(rt)], u, lift: 0 }); hide.add(rf); }
    }
    return { i: s.i - 1, mv, hide, noCheck: s.noCheck || u > 0.5 };
  };
  const evalAt = (t) => {
    let s = plan.seg[0];
    for (const q of plan.seg) { if (q.t0 <= t + 1e-6) s = q; else break; }
    const b = plan.evals[s.i], a = s.k === 'move' ? plan.evals[s.i - 1] : b;
    const now = lerp(a, b, EASE.out(clamp((t - s.t0) / Math.min(0.3, s.t1 - s.t0)))), last = plan.evalEnd;
    return last && t > last.t ? lerp(now, last.v, EASE.out(clamp((t - last.t) / 0.45))) : now;
  };

  const drawPiece = (c, pc, kind, x, y, k = 1, z = 1) => {
    const spr = kind ? chargedSprite(A, id(pc), kind) : z * k > 1.12 ? A.big[id(pc)] : A.mid[id(pc)], s = (kind ? 1 : 0.92) * SQ * k;
    c.drawImage(spr, x - s / 2, y - s / 2, s, s);
  };
  const act = (t, k) => plan.fx.filter((f) => f.k === k && t >= f.t0 && t < f.t1);

  // --- ефекти на дошці
  const FX = {
    route(c, f, t) {
      const pts = f.path.map(MID), u = EASE.out(clamp((t - f.t0) / Math.min(0.34, (f.t1 - f.t0) * 0.5))), a = clamp((f.t1 - t) / 0.15);
      c.save(); c.globalAlpha = 0.9 * a; c.lineCap = 'round'; c.lineJoin = 'round';
      const path = () => { c.beginPath(); c.moveTo(...pts[0]); for (let q = 1; q <= 24; q++) c.lineTo(...along(pts, (u * q) / 24)); };
      c.strokeStyle = 'rgba(30,20,0,.55)'; c.lineWidth = SQ * 0.25; path(); c.stroke();
      c.strokeStyle = A.gold; c.lineWidth = SQ * 0.16; path(); c.stroke();
      if (u > 0.98) { const [x, y] = pts[pts.length - 1]; c.lineWidth = SQ * 0.07; c.beginPath(); c.arc(x, y, SQ * 0.42, 0, TAU); c.stroke(); }
      c.restore();
    },
    mark(c, f, t) {
      const [x, y] = MID(f.sq), k = pop((t - f.t0) / 0.18) * clamp((f.t1 - t) / 0.08), pulse = 1 + 0.07 * Math.sin((t - f.t0) * 9);
      if (k <= 0) return;
      c.save(); c.translate(x, y); c.scale(k * pulse, k * pulse);
      if (f.cap) { c.strokeStyle = A.gold; c.lineWidth = SQ * 0.08; c.beginPath(); c.arc(0, 0, SQ * 0.42, 0, TAU); c.stroke(); }
      else { const r = SQ * 0.23; c.beginPath(); c.moveTo(0, -r); c.lineTo(r, 0); c.lineTo(0, r); c.lineTo(-r, 0); c.closePath(); c.lineWidth = SQ * 0.07; c.strokeStyle = '#fff'; c.stroke(); c.fillStyle = A.gold; c.fill(); }
      c.restore();
    },
    guard(c, f, t) {
      const [x, y] = XY(f.sq), a = clamp((t - f.t0) / 0.1) * clamp((f.t1 - t) / 0.2), r = SQ * 0.2;
      c.save(); c.globalAlpha = a; c.fillStyle = 'rgba(214,43,31,.62)'; c.fillRect(x, y, SQ, SQ);
      c.strokeStyle = '#fff'; c.lineWidth = SQ * 0.09; c.lineCap = 'round'; c.translate(x + SQ / 2, y + SQ / 2);
      c.beginPath(); c.moveTo(-r, -r); c.lineTo(r, r); c.moveTo(r, -r); c.lineTo(-r, r); c.stroke(); c.restore();
    },
    // золоте кільце йде за фігурою із зарядом: f.at[i] - її поле після i-го півходу
    hero(c, f, t, st) {
      const m = st.mv?.find((q) => q.sq === f.at[st.i]), [x, y] = m ? along(m.pts, m.u) : MID(f.at[st.i]), a = clamp((t - f.t0) / 0.15) * clamp((f.t1 - t) / 0.12), p = 0.5 + 0.5 * Math.sin((t - f.t0) * (TAU / B));
      c.save(); c.globalAlpha = a * 0.8; c.drawImage(A.glow, x - SQ * 1.3, y - SQ * 1.3, SQ * 2.6, SQ * 2.6);
      c.globalAlpha = a; c.strokeStyle = A.gold; c.lineWidth = SQ * 0.08; c.beginPath(); c.arc(x, y, SQ * (0.6 + 0.07 * p), 0, TAU); c.stroke(); c.restore();
    },
    halo(c, f, t) {
      const [x, y] = MID(f.sq), a = clamp((t - f.t0) / 0.15) * clamp((f.t1 - t) / 0.12), p = 0.5 + 0.5 * Math.sin((t - f.t0) * (TAU / B) - 1.2);
      c.save(); c.globalAlpha = a; c.strokeStyle = A.gold; c.lineWidth = SQ * (0.07 + 0.03 * p);
      c.beginPath(); c.arc(x, y, SQ * (0.56 + 0.08 * p), 0, TAU); c.stroke(); c.restore();
    },
    ring(c, f, t) {
      const [x, y] = MID(f.sq), u = clamp((t - f.t0) / (f.t1 - f.t0)), e = EASE.out(u);
      c.save(); c.globalAlpha = 1 - u; c.strokeStyle = f.gold ? A.gold : '#fff'; c.lineWidth = SQ * 0.18 * (1 - u);
      c.beginPath(); c.arc(x, y, SQ * (0.4 + e * 1.7), 0, TAU); c.stroke(); c.restore();
    },
    burst(c, f, t) {
      const [x, y] = MID(f.sq), u = clamp((t - f.t0) / (f.t1 - f.t0)), r = rng(f.sq * 31 + Math.round(f.t0 * 100) + 7);
      c.save(); c.lineCap = 'round';
      for (let i = 0; i < f.n; i++) {
        const an = r() * TAU, sp = SQ * (1 + r() * 2), w = 4 + r() * 6, d1 = sp * EASE.out(u), d0 = sp * EASE.out(clamp(u - 0.12));
        c.globalAlpha = clamp((1 - u) * 1.6); c.strokeStyle = f.gold ? (r() < 0.7 ? '#ffd35c' : '#fff') : r() < 0.6 ? '#fff' : '#ffd35c'; c.lineWidth = w * (1 - u * 0.7);
        c.beginPath(); c.moveTo(x + Math.cos(an) * d0, y + Math.sin(an) * d0); c.lineTo(x + Math.cos(an) * d1, y + Math.sin(an) * d1); c.stroke();
      }
      c.restore();
    },
    // взята фігура розлітається на уламки в бік удару
    shards(c, f, t) {
      const [x, y] = MID(f.sq), dt = t - f.t0, d = f.t1 - f.t0, [fx0, fy0] = MID(f.from), spr = A.big[id(f.pc)], r = rng(f.sq * 17 + 5);
      const L = Math.hypot(x - fx0, y - fy0) || 1, dx = (x - fx0) / L, dy = (y - fy0) / L, N = 3, S = SQ * 0.92, cell = S / N;
      c.save(); c.globalAlpha = clamp((1 - dt / d) * 2);
      for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) for (let half = 0; half < 2; half++) {
        const ox = (ix + 0.5) * cell - S / 2, oy = (iy + 0.5) * cell - S / 2, sp = SQ * (2.2 + r() * 3.4);
        const vx = dx * sp * 0.75 + ox * (3 + r() * 3) + (r() - 0.5) * SQ, vy = dy * sp * 0.75 + oy * (3 + r() * 2) - SQ * (0.8 + r() * 1.6), rot = (r() - 0.5) * 14;
        c.save(); c.translate(x + ox + vx * dt, y + oy + vy * dt + 0.5 * SQ * 11 * dt * dt); c.rotate(rot * dt);
        c.beginPath();
        if (half) { c.moveTo(-cell / 2, -cell / 2); c.lineTo(cell / 2, -cell / 2); c.lineTo(-cell / 2, cell / 2); } else { c.moveTo(cell / 2, cell / 2); c.lineTo(cell / 2, -cell / 2); c.lineTo(-cell / 2, cell / 2); }
        c.closePath(); c.clip(); c.drawImage(spr, -ox - S / 2, -oy - S / 2, S, S); c.restore();
      }
      c.restore();
    },
    // заряд: значок узятої фігури злітає вгору і сідає на того, хто взяв
    gain(c, f, t) {
      const u = clamp((t - f.t0) / (f.t1 - f.t0)), [x0, y0] = MID(f.from), [tx, ty] = XY(f.to), x1 = tx + SQ * 0.765, y1 = ty + SQ * 0.225;
      const p = (q) => { const e = EASE.io(clamp((q - 0.22) / 0.78)), hx = (x0 + x1) / 2 + SQ * 0.25, hy = Math.min(y0, y1) - SQ * 1.5, a = 1 - e; return [a * a * x0 + 2 * a * e * hx + e * e * x1, a * a * y0 + 2 * a * e * hy + e * e * y1]; };
      const size = SQ * lerp(1, 0.47, EASE.io(clamp((u - 0.3) / 0.7))) * pop(u / 0.16);
      c.save();
      for (let q = 5; q > 0; q--) { const [x, y] = p(u - q * 0.035); c.globalAlpha = 0.16 * (1 - q / 6); c.drawImage(A.glow, x - size, y - size, size * 2, size * 2); }
      const [x, y] = p(u);
      c.globalAlpha = 0.9; c.drawImage(A.glow, x - size * 1.3, y - size * 1.3, size * 2.6, size * 2.6);
      c.globalAlpha = 1; c.drawImage(A.disc[f.kind], x - size / 2, y - size / 2, size, size); c.restore();
    },
    badge(c, f, t) {
      const [x, y] = XY(f.sq), k = pop((t - f.t0) / 0.2), r = SQ * 0.27, cx = x + SQ * 0.93, cy = y + SQ * 0.07;
      if (k <= 0) return;
      c.save(); c.translate(clamp(cx, r, BOARD - r * 0.4), clamp(cy, r * 0.4, BOARD)); c.scale(k, k);
      c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.arc(0, 4, r * 1.08, 0, TAU); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, r * 1.08, 0, TAU); c.fill();
      c.fillStyle = { '?!': '#e0701c', '!!': '#159a8c', '#': '#d62b1f' }[f.s] ?? '#3f8f3a'; c.beginPath(); c.arc(0, 0, r * 0.95, 0, TAU); c.fill();
      c.fillStyle = '#fff'; c.font = `900 ${Math.round(r * 1.12)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(f.s, 0, r * 0.06); c.restore();
    },
  };

  // --- кадр
  const paint = (c, time) => {
    const t = time > plan.total - plan.loop ? time - plan.total : time;        // кінець ролика - це його початок
    const cam = camAt(t);
    let z = cam.z, sx = 0, sy = 0;
    for (const f of act(t, 'shake')) { const d = t - f.t0, a = f.a * Math.exp(-d * 8); sx += a * Math.sin(d * 78 + 1); sy += a * Math.cos(d * 91); }
    const beatAt = plan.sections.find((q) => t >= q.t0 && t < q.t1)?.k;
    if (/build|groove|drop|outro/.test(beatAt)) z *= 1 + 0.012 * Math.exp(-(((t % B) + B) % B) / 0.1);      // дошка «дихає» в такт
    c.globalAlpha = 1; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'low';     // спрайти вже майже потрібного розміру
    c.drawImage(A.bg, Math.round(-40 - (cam.x - 4) * 9), Math.round(-40 - (cam.y - 4) * 9));
    const stage = () => { c.save(); c.translate(CX + sx, CY + sy); c.scale(z, z); c.translate(-cam.x * SQ, -cam.y * SQ); };
    const screen = (x, y) => [CX + sx + (x - cam.x * SQ) * z, CY + sy + (y - cam.y * SQ) * z];

    const st = boardAt(t), fr = frames[st.i], pos = fr.pos, falls = act(t, 'fall'), down = falls.length ? falls[falls.length - 1] : null;
    stage();
    drawBoard(c, A, tags);
    if (fr.last && !st.noLast) { c.fillStyle = fr.tk ? 'rgba(255,190,40,.62)' : A.hl; for (const s of [fr.last.from, fr.last.to]) { const [x, y] = XY(s); c.fillRect(x, y, SQ, SQ); } }
    const chk = st.noCheck ? -1 : checkSq(st.i);
    if (chk >= 0) { const [x, y] = XY(chk); c.fillStyle = `rgba(222,45,32,${0.55 + 0.2 * Math.sin(t * 11)})`; c.fillRect(x, y, SQ, SQ); }
    for (const f of act(t, 'guard')) FX.guard(c, f, t);
    for (let s = 0; s < 64; s++) {
      const pc = pos.board[s];
      if (!pc || st.hide?.has(s) || (down && down.sq === s)) continue;
      const [x, y] = MID(s);
      drawPiece(c, pc, s === st.bare ? 0 : pos.t1[s], x, y, 1, z);
    }
    if (down && pos.board[down.sq]) {                                          // король падає
      const [x, y] = MID(down.sq), d = t - down.t0, u = down.done ? 1 : clamp(d / (0.45 * B)), an = (Math.PI / 2) * (u < 1 ? u ** 3 : down.done ? 1 : 1 - 0.1 * Math.exp(-(d - 0.45 * B) * 9) * Math.sin((d - 0.45 * B) * 26));
      c.save(); c.translate(x, y + SQ * 0.12 * Math.min(1, u ** 2)); c.rotate(an); const s = SQ * 0.92; c.drawImage(A.big[id(pos.board[down.sq])], -s / 2, -s / 2, s, s); c.restore();
    }
    c.restore();

    // прожектор: усе, крім героя й короля, темніє
    let dim = 0;
    const holes = [];
    for (const f of act(t, 'spot')) { dim = Math.max(dim, 0.48 * clamp((t - f.t0) / 0.35) * (f.cut ? 1 : clamp((f.t1 - t) / 0.2))); holes.push(...f.sqs); }
    if (dim > 0) {
      mc.globalCompositeOperation = 'source-over'; mc.clearRect(0, 0, 270, 480); mc.fillStyle = `rgba(6,4,2,${dim})`; mc.fillRect(0, 0, 270, 480);
      mc.globalCompositeOperation = 'destination-out';
      const spots = holes.map(MID);
      if (st.mv) spots.push(along(st.mv[0].pts, st.mv[0].u));
      for (const p of spots) { const [x, y] = screen(...p), r = SQ * z * 1.25; mc.drawImage(A.hole, (x - r) / 4, (y - r) / 4, r / 2, r / 2); }
      c.drawImage(mask, 0, 0, VW, VH);
    }

    stage();
    for (const k of ['route', 'mark', 'halo', 'hero']) for (const f of act(t, k)) FX[k](c, f, t, st);
    for (const m of st.mv ?? []) {
      const [x, y] = along(m.pts, m.u), k = 1 + m.lift;
      if (m.trail) for (let q = 5; q > 0; q--) { const e = m.u - q * 0.055; if (e < 0) continue; const [gx, gy] = along(m.pts, e); c.globalAlpha = (m.trail === 'gold' ? 0.42 : 0.2) * (1 - q / 6); const s = SQ * 0.92; c.drawImage(A.ghost[(m.trail === 'gold' ? 'g' : 'w') + typeOf(m.pc)], gx - s / 2, gy - s / 2, s, s); }
      c.globalAlpha = 1;
      if (m.trail === 'gold') c.drawImage(A.glow, x - SQ * 1.15, y - SQ * 1.15, SQ * 2.3, SQ * 2.3);
      const sh = SQ * (0.8 + m.lift); c.drawImage(A.shadow, x - sh / 2 + SQ * m.lift * 0.25, y - sh / 2 + SQ * (0.12 + m.lift * 0.5), sh, sh);
      drawPiece(c, m.pc, m.kind, x, y - SQ * m.lift * 0.5, k, z);
    }
    for (const k of ['shards', 'ring', 'burst', 'gain', 'badge']) for (const f of act(t, k)) FX[k](c, f, t);
    c.restore();

    c.drawImage(A.vig, 0, 0);
    const veil = clamp((z - 1.03) * 5);
    if (veil > 0) {
      top ??= shade(c, 0, 600, [[0, 0.94], [0.55, 0.8], [0.78, 0.42], [1, 0]]); low ??= shade(c, 1330, VH, [[0, 0], [0.5, 0.42], [1, 0.8]]);
      c.globalAlpha = veil; c.fillStyle = top; c.fillRect(0, 0, VW, 600); c.fillStyle = low; c.fillRect(0, 1330, VW, VH - 1330); c.globalAlpha = 1;
    }
    for (const f of act(t, 'vhs')) vhs(c, f, t);
    for (const f of act(t, 'confetti')) confetti(c, f, t);
    for (const f of act(t, 'timer')) timer(c, f, t);
    for (const f of act(t, 'evalbar')) evalBar(c, f, t, screen);
    for (const f of act(t, 'brand')) brand(c, f, t);
    for (const f of act(t, 'big')) big(c, f, t, screen);
    for (const x of plan.texts) {
      if (t < x.t0 || t >= x.t1) continue;
      if (x.area === 'top') drawText(c, A, x.s, CX, TOP.y, TOP.w, TOP.h, BIG_SIZES, t - x.t0, x.t1 - t, x.solid);
      else if (x.area === 'low') label(c, x, t);
    }
    for (const f of act(t, 'flash')) { c.globalAlpha = clamp(f.a * Math.exp(-(t - f.t0) / 0.075)); c.fillStyle = '#fffaf0'; c.fillRect(0, 0, VW, VH); c.globalAlpha = 1; }
  };

  // напис під дошкою: темна плашка
  const label = (c, x, t) => {
    const L = layout(A, x.s, 800, 70, x.plain ? [56, 48, 42] : [50, 46, 42, 38, 34], x.plain), k = x.solid ? 1 : pop((t - x.t0) / 0.18), w = L.lines[0].w + 76, a = clamp((x.t1 - t) / 0.06);
    c.save(); c.translate(CX, LOW); c.scale(0.7 + 0.3 * k, 0.7 + 0.3 * k); c.globalAlpha = x.solid ? 1 : clamp(k) * a;
    c.fillStyle = 'rgba(16,13,10,.86)'; rrect(c, -w / 2, -43, w, 86, 43); c.fill();
    for (const q of L.lines[0].ws) { const sp = wordSprite(A, q.s, L.size, q.hl ? A.goldInk : '#fff', 0); c.drawImage(sp.cv, -L.lines[0].w / 2 + q.x - sp.pad, -sp.cv.height / 2 - L.size * 0.02); }
    c.restore();
  };
  // хто виграє: смуга білих і чорних під дошкою, посередині - хід, що зараз на дошці. Камера наближається - смуга опускається
  // разом із рамкою, а не лягає на неї
  const evalBar = (c, f, t, screen) => {
    const p = evalAt(t), x0 = 72, w = VW - 144, h = 62, y = Math.max(LOW - 44, screen(0, BOARD + RIM)[1] + 16), me = flip ? 1 - p : p, a = clamp((t - f.t0) / 0.2) * clamp((f.t1 - t) / 0.12), x = plan.texts.find((q) => q.area === 'bar' && t >= q.t0 && t < q.t1);
    c.save(); c.globalAlpha = a;
    c.fillStyle = A.gold; rrect(c, x0 - 5, y - 5, w + 10, h + 10, 22); c.fill();
    rrect(c, x0, y, w, h, 18); c.clip();
    c.fillStyle = flip ? '#f4f1ea' : '#15110d'; c.fillRect(x0, y, w, h);
    c.fillStyle = flip ? '#15110d' : '#f4f1ea'; c.fillRect(x0, y, w * me, h);
    c.fillStyle = A.gold; c.fillRect(x0 + w * me - 3, y, 6, h);
    if (x) {
      const L = layout(A, x.s, 420, 60, [42, 38, 34], true), tw = L.lines[0].w + 44;
      c.fillStyle = 'rgba(30,26,21,.94)'; rrect(c, CX - tw / 2, y + 5, tw, h - 10, 16); c.fill();
      for (const q of L.lines[0].ws) { const sp = wordSprite(A, q.s, L.size, '#fff', 0); c.drawImage(sp.cv, CX - L.lines[0].w / 2 + q.x - sp.pad, y + h / 2 - sp.cv.height / 2 - 1); }
    }
    c.restore();
  };
  // великий напис удару: коса стрічка
  const big = (c, f, t, screen) => {
    const dt = t - f.t0, left = f.t1 - t, size = f.small ? 128 : 236, text = f.s.toLocaleUpperCase(en ? 'en' : 'uk'), font = `900 ${size}px ${FONT}`, wide = measure(font, text), fitK = Math.min(1, 800 / wide);        // праворуч - кнопки мережі
    const k = (dt < 0.1 ? lerp(2.3, 0.94, EASE.out(dt / 0.1)) : lerp(0.94, 1.05, EASE.out(clamp((dt - 0.1) / 0.5)))) * fitK, a = clamp(dt / 0.05) * clamp(left / 0.12);
    const kSq = f.k === 'big' && plan.moment ? checkSq(boardAt(t).i) : -1, ky = kSq >= 0 ? screen(...MID(kSq))[1] : 0;
    if (f.y == null) f.y = kSq >= 0 && ky > CY + 10 ? 690 : 1205;                // не закривати короля
    c.save(); c.globalAlpha = a; c.translate(CX, f.y); c.rotate(-0.07); c.scale(k, k);
    const w = wide + size * 0.5, h = size * 1.18, sk = h * 0.16;
    c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.moveTo(-w / 2 + sk, -h / 2 + 14); c.lineTo(w / 2 + sk, -h / 2 + 14); c.lineTo(w / 2 - sk, h / 2 + 14); c.lineTo(-w / 2 - sk, h / 2 + 14); c.closePath(); c.fill();
    c.fillStyle = f.small ? A.gold : '#d62b1f'; c.beginPath(); c.moveTo(-w / 2 + sk, -h / 2); c.lineTo(w / 2 + sk, -h / 2); c.lineTo(w / 2 - sk, h / 2); c.lineTo(-w / 2 - sk, h / 2); c.closePath(); c.fill();
    c.fillStyle = f.small ? '#1a1510' : '#fff'; c.font = font; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(text, 0, size * 0.355);
    c.restore();
  };
  const PAPER = ['#ffd35c', '#ffffff', '#81b64c', '#e6b43c', '#ff7a5c'];
  const confetti = (c, f, t) => {
    const dt = t - f.t0, r = rng(77);
    c.save();
    for (let i = 0; i < 84; i++) {
      const left = i % 2, x0 = left ? -30 : VW + 30, y0 = 700 + r() * 420, vx = (left ? 1 : -1) * (260 + r() * 760), vy = -(620 + r() * 980), w = 14 + r() * 16, h = 10 + r() * 12, ph = r() * TAU, sp = 5 + r() * 9, drag = 1.5, delay = r() * 0.18, d = dt - delay, col = PAPER[Math.floor(r() * 5)];
      if (d <= 0) continue;
      const q = (1 - Math.exp(-drag * d)) / drag, x = x0 + vx * q + 26 * Math.sin(ph + d * 3), y = y0 + vy * q + 330 * d * d * 0.5 + 120 * d;
      if (y > VH + 30) continue;
      c.save(); c.globalAlpha = clamp((f.t1 - t) / 0.4); c.translate(x, y); c.rotate(ph + d * sp * 0.6); c.scale(1, Math.cos(ph + d * sp)); c.fillStyle = col; c.fillRect(-w / 2, -h / 2, w, h); c.restore();
    }
    c.restore();
  };
  // відлік у «Задачі»: хто ходить, цифра, смужка часу
  const timer = (c, f, t) => {
    const u = clamp((t - f.start) / (f.t1 - f.start)), n = Math.max(1, f.n - Math.floor(u * f.n + 1e-6)), ph = (u * f.n) % 1, hot = n <= 2 && u > 0, x0 = 118, w = 844, y = LOW - 12;
    c.save();
    c.fillStyle = 'rgba(16,13,10,.88)'; rrect(c, x0 - 28, y - 58, w + 56, 124, 34); c.fill();
    c.beginPath(); c.arc(x0 + 26, y - 8, 25, 0, TAU); c.fillStyle = f.side === WHITE ? '#fff' : '#171310'; c.fill(); c.lineWidth = 5; c.strokeStyle = f.side === WHITE ? '#8d857a' : '#fff'; c.stroke();
    const L = layout(A, f.label, 560, 60, [50, 46, 42]);
    for (const q of L.lines[0].ws) { const sp = wordSprite(A, q.s, L.size, '#fff', 0); c.drawImage(sp.cv, x0 + 72 + q.x - sp.pad, y - 8 - sp.cv.height / 2); }
    const sp = wordSprite(A, String(n), 92, hot ? '#ff5a48' : A.goldInk, 0), k = u > 0 ? 1 + 0.35 * Math.exp(-ph * 9) : 1;
    c.drawImage(sp.cv, x0 + w - 34 - (sp.cv.width * k) / 2, y - 12 - (sp.cv.height * k) / 2, sp.cv.width * k, sp.cv.height * k);
    c.fillStyle = 'rgba(255,255,255,.16)'; rrect(c, x0, y + 42, w, 12, 6); c.fill();
    c.fillStyle = hot ? '#ff5a48' : A.gold; rrect(c, x0, y + 42, Math.max(12, w * (1 - u)), 12, 6); c.fill();
    c.restore();
  };
  // перемотка: рядки екрана, зсуви смуг, знак ◀◀
  const vhs = (c, f, t) => {
    const fr0 = Math.floor(t * 30), r = rng(fr0 + 3), a = clamp((t - f.t0) / 0.06) * clamp((f.t1 - t) / 0.06);
    c.save(); c.globalAlpha = a;
    c.fillStyle = 'rgba(24,40,92,.28)'; c.fillRect(0, 0, VW, VH);
    for (let y = 0; y < VH; y += 240) c.drawImage(A.lines, 0, y, VW, 240);
    for (let i = 0; i < 5; i++) { const y = r() * VH, h = 6 + r() * 60; c.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.16})`; c.fillRect(0, y, VW, h); }
    c.fillStyle = '#fff'; c.globalAlpha = a * (fr0 % 8 < 6 ? 1 : 0.35);
    for (const x of [CX - 74, CX + 6]) { c.beginPath(); c.moveTo(x + 68, LOW - 42); c.lineTo(x + 68, LOW + 42); c.lineTo(x, LOW); c.closePath(); c.fill(); }
    c.restore();
  };
  // наприкінці: значок гри, назва й адреса під дошкою (дошка лишається в кадрі)
  const brand = (c, f, t) => {
    const u = EASE.out(clamp((t - f.t0) / 0.28)), dy = (1 - u) * 160, out = clamp((f.t1 - t) / 0.08), name = tr('Трофейні шахи').toLocaleUpperCase(en ? 'en' : 'uk');
    c.save(); c.globalAlpha = u * out; c.translate(0, dy);
    const L = 96, sizeN = 56, wN = measure(`900 ${sizeN}px ${FONT}`, name), x = CX - (L + 26 + wN) / 2, y = 1338;
    c.fillStyle = A.accent; rrect(c, x, y, L, L, 20); c.fill(); c.drawImage(A.knight, x + 7, y + 9, 82, 82);
    c.fillStyle = A.gold; c.beginPath(); c.arc(x + L - 12, y + 12, 14, 0, TAU); c.fill();
    const s1 = wordSprite(A, name, sizeN, '#ffffff', 0.16); c.drawImage(s1.cv, x + L + 26 - s1.pad, y + L / 2 - s1.cv.height / 2);
    const pulse = 1 + 0.03 * Math.exp(-(((t - f.t0) % B) / 0.12)), sizeA = 60, wA = measure(`900 ${sizeA}px ${FONT}`, SITE) + 84;
    c.translate(CX, 1494); c.scale(pulse, pulse); c.fillStyle = 'rgba(0,0,0,.4)'; rrect(c, -wA / 2, -46, wA, 104, 52); c.fill();
    c.fillStyle = A.gold; rrect(c, -wA / 2, -52, wA, 104, 52); c.fill();
    c.fillStyle = '#1a1510'; c.font = `900 ${sizeA}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(SITE, 0, sizeA * 0.31);
    c.restore();
  };

  return { total: plan.total, paint };
}
