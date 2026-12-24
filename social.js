// «Поділитися в соцмережах»: під кожну мережу - свій матеріал з тієї самої партії.
//   відео 9:16 (TikTok, Reels, Shorts) - ролик із власною музикою: найефектніший момент партії в одному з п’яти
//     сценаріїв (src/reel-plan.js), графіка (reel.js), звук (reel-audio.js), складання MP4 (reel-video.js);
//     для кожної мережі - свій типовий сценарій і музика, а гравець може змінити момент, сценарій, заголовок і музику;
//   сторіс 9:16 (Instagram, Facebook), допис 4:5 (Instagram, Facebook, LinkedIn, Threads), допис 16:9 (X);
//   текст допису під мережу: не більше чотирьох хештегів, посилання на партію хід за ходом (?r=...) - там, де воно клікабельне.
// Усе робиться на самому пристрої й нікуди не надсилається. Модулі ролика вантажаться, лише коли його роблять.
import { tr, en, cap, plural } from './i18n.js?v=69a933afe881';
import * as native from './native.js?v=69a933afe881';
import { CARD_NAME, saveImage, loadImage, pieceSrc, badgeSrc, wrapText } from './share.js?v=69a933afe881';
import { readMoves, findMoments, scenariosFor, buildPlan, gameOdds, factOf } from './reel-plan.js?v=69a933afe881';

const BASE = CARD_NAME.replace(/\.png$/, '');
const SITE_NAME = 'trofeini.vn.ua';

// --- мережі ------------------------------------------------------------------------------
// formats: video (9:16, рух), story (9:16), feed (4:5), wide (16:9) - у порядку охоплення: перший формат
// рекомендований (Reels і Shorts мережа показує й тим, хто не підписаний; сторіс - лише підписникам 24 години,
// зате з наліпкою-посиланням; допис лишається в профілі). upload - куди на ПК завантажити файл;
// intent - сторінка нового допису з уже вписаним текстом (там, де мережа таке дає).
// reel - типовий ролик. TikTok, Reels, X, LinkedIn, Threads - найефектніший момент партії; Shorts і Facebook (quiz) -
// задача: відлік тримає глядача, а повторний перегляд YouTube теж рахує. style - музика (reel-audio.js).
const NETS = [
  { id: 'tiktok', name: 'TikTok', formats: ['video'], upload: 'https://www.tiktok.com/upload', reel: { style: 'drive' } },
  { id: 'instagram', name: 'Instagram', formats: ['video', 'story', 'feed'], upload: 'https://www.instagram.com/', reel: { style: 'drive' } },
  { id: 'facebook', name: 'Facebook', formats: ['video', 'feed', 'story'], upload: 'https://www.facebook.com/', reel: { quiz: true, style: 'chill' } },
  { id: 'youtube', name: 'YouTube', formats: ['video'], upload: 'https://www.youtube.com/upload', reel: { quiz: true, style: 'epic' } },
  { id: 'x', name: 'X', formats: ['wide', 'video'], intent: (text, url) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, reel: { style: 'epic' } },
  { id: 'linkedin', name: 'LinkedIn', formats: ['feed', 'video'], intent: (text) => `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`, reel: { style: 'chill' } },
  { id: 'threads', name: 'Threads', formats: ['feed', 'video'], intent: (text) => `https://www.threads.net/intent/post?text=${encodeURIComponent(text)}`, reel: { style: 'drive' } },
];
const NET = Object.fromEntries(NETS.map((n) => [n.id, n]));
// Браузер на телефоні не може передати файл конкретному застосунку - лише системному меню «Поділитися»: у ньому
// гравець вибирає мережу, і файл відкривається в її редакторі. (Посилання intent:// відкриває застосунок мережі
// лише на головній - без файлу, а браузер ще й питає дозволу на завантаження; перевірено на телефоні.)
// Прямо в застосунок мережі без меню файл передає лише застосунок «Трофейні шахи» (рідна частина, setPackage).
const isAndroid = () => /Android/i.test(navigator.userAgent);
const fmtLabel = (net, f) => (f === 'video' ? ({ instagram: 'Reels', facebook: 'Reels', youtube: 'Shorts' }[net] ?? tr('Відео')) : f === 'story' ? tr('Сторіс') : tr('Допис'));
const FILE = { story: '-story', feed: '-post', wide: '-x' };
const plain = (s) => s.replace(/\*/g, '');              // *так* у заголовках ролика позначено слова, виділені кольором

// --- момент партії -------------------------------------------------------------------------
// назва моменту одним реченням: «Кінь дав мат ходом слона», «Жертва ферзя», «Мат за 2 ходи»
function momentName(g, ev, m) {
  if (m.theme === 'sacrifice') return cap(tr('Жертва {piece}', { piece: g.words.TRO_GEN[m.taken] }));
  if (m.theme === 'mate2') return tr('Мат за 2 ходи');
  return plain(factOf(g, ev[m.ply], m.theme));
}

// --- тексти дописів ------------------------------------------------------------------------
const tagsOf = (netId, sc) => {
  const quiz = sc === 'puzzle';
  const t = en ? ['#chess', quiz ? '#chesspuzzle' : '#chessvariant', '#trophychess'] : ['#шахи', '#chess', quiz ? '#шаховазадача' : '#трофейнішахи'];
  const own = { tiktok: '#chesstok', instagram: '#chessreels', youtube: '#Shorts' }[netId];
  return (own ? [...t, own] : t).join(' ');
};
// перший рядок допису - про що ролик, іншими словами, ніж у самому ролику, і зі щирим запитанням. Просити лайки,
// коментарі чи репости не можна: дописи з таким проханням Facebook показує рідше
function leadOf(g, v) {
  const e = v.m && g.ev[v.m.ply];
  if (v.sc === 'puzzle') return v.m.theme === 'mate2' || v.m.two ? tr('Мат за 2 ходи. Який перший хід?') : e.mate ? tr('Мат за 1 хід. Знайдете до кінця відліку?') : tr('Який хід зробили б ви?');
  if (v.sc === 'sacrifice') return tr('Віддати {piece} заради мату. Ви б наважилися?', { piece: g.words.ACC[v.m.taken] });
  if (v.sc === 'game') return tr('Уся партія за {sec} с. Де стався перелом?', { sec: Math.round(v.total) });
  if (v.sc === 'impossible') return tr('{fact}. І це за правилами!', { fact: momentName(g, g.ev, v.m) });
  if (v.sc === 'moment') return tr('{fact}. Ви помітили б цей хід?', { fact: momentName(g, g.ev, v.m) });
  return v.hook;                                      // картинки: гачок той самий, що й на них
}
// v - {sc, m, total} ролика або {hook} картинки
export function captionFor(netId, g, v) {
  const lead = leadOf(g, v), tags = tagsOf(netId, v.sc), url = g.url;
  const about = g.classical ? tr('Зіграно в грі «Трофейні шахи».') : tr('Трофейні шахи: фігура, що бере, отримує хід узятої.');
  const play = tr('Грати безкоштовно: {site}', { site: SITE_NAME });
  switch (netId) {
    case 'tiktok':
    case 'instagram': return `${lead}\n${about} ${play}\n${tags}`;      // посилання в підписі не клікабельні - лише коротка адреса
    case 'youtube': {                                   // це назва Shorts: до 100 знаків; посилання в описі Shorts не клікабельні
      const full = `${lead} ${tr('Трофейні шахи')} ${tags}`;
      return full.length <= 100 ? full : `${lead} ${tags}`;
    }
    case 'facebook': return `${lead}\n${about}\n${tr('Партія хід за ходом: {url}', { url })}`;
    case 'linkedin':
      return [lead, tr('Трофейні шахи – варіант шахів, де фігура, що бере, отримує один хід узятої фігури. Безкоштовна гра в браузері та в Google Play, без реклами.'),
        tr('Партія хід за ходом: {url}', { url }), en ? '#chess #gamedev #indiegame' : '#шахи #chess #gamedev'].join('\n\n');
    case 'threads': return `${lead} ${tr('Партія хід за ходом: {url}', { url })} ${en ? '#chess' : '#шахи'}`;
    default: return `${lead} ${en ? '#chess' : '#шахи #chess'}\n${tr('Партія хід за ходом: {url}', { url })}`;       // x: посилання останнім
  }
}
// X сам дописує в кінець посилання з параметра url - у тексті його не дублюємо
const intentText = (netId, text, url) => (netId === 'x' ? text.replace(' ' + url, '') : text);

// --- картинки: заготовки -------------------------------------------------------------------
const ARTS = new Map();
async function prepare(g, sq) {
  const key = Math.round(sq * 100);
  if (ARTS.has(key)) return ARTS.get(key);
  const job = (async () => {
    const css = getComputedStyle(document.documentElement);
    const v = (name, d) => css.getPropertyValue(name).trim() || d;
    const font = v('--f-brand', 'sans-serif');
    try { await Promise.race([document.fonts.load(`800 60px ${font}`), new Promise((r) => setTimeout(r, 1500))]); } catch { /* системний шрифт */ }
    const raster = async (src, size) => {
      const im = await loadImage(src);
      const c = document.createElement('canvas');
      c.width = c.height = Math.max(1, Math.round(size));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      return c;
    };
    const A = {
      v, font, sq,
      light: v('--sq-light', '#eeeed2'), dark: v('--sq-dark', '#769656'), hl: v('--last-to', 'rgba(255,255,51,.5)'),
      gold: v('--gold', '#e6b43c'), goldInk: v('--gold-ink', '#f0c860'), bg: v('--bg', '#302e2b'), soft: v('--ink-soft', '#bab9b8'), accent: v('--accent', '#81b64c'),
      full: {}, small: {}, badge: {}, logo: await raster(pieceSrc(`pc w ${g.letters[2]}`), 64),
    };
    for (const col of ['w', 'b']) {
      for (let t = 1; t <= 6; t++) {
        const src = pieceSrc(`pc ${col} ${g.letters[t]}`);
        A.full[col + t] = await raster(src, sq * 0.9);
        A.small[col + t] = await raster(src, sq * 0.67);
      }
    }
    for (let t = 1; t <= 5; t++) A.badge[t] = await raster(badgeSrc(`pc b ${g.letters[t]}`), sq * 0.39 * 0.78);
    return A;
  })();
  ARTS.set(key, job);
  job.catch(() => ARTS.delete(key));
  return job;
}

function drawPiece(c, A, g, pc, charge, x, y, sq) {
  const col = g.colorOf(pc) === g.white ? 'w' : 'b', t = g.typeOf(pc);
  if (!charge) c.drawImage(A.full[col + t], x + sq * 0.05, y + sq * 0.05, sq * 0.9, sq * 0.9);
  else {
    // фігура із зарядом - як на дошці: менша, в лівому нижньому куті, із золотим сяйвом, і значок угорі праворуч
    c.save(); c.shadowColor = 'rgba(230,180,60,.95)'; c.shadowBlur = sq * 0.09;
    c.drawImage(A.small[col + t], x + sq * 0.04, y + sq * (1 - 0.04 - 0.67), sq * 0.67, sq * 0.67);
    c.restore();
    const d = sq * 0.39, cx = x + sq - sq * 0.02 - d / 2, cy = y + sq * 0.02 + d / 2;
    c.beginPath(); c.arc(cx, cy, d / 2 + sq * 0.025, 0, Math.PI * 2); c.fillStyle = '#ffffff'; c.fill();
    c.beginPath(); c.arc(cx, cy, d / 2, 0, Math.PI * 2); c.fillStyle = A.gold; c.fill();
    c.drawImage(A.badge[charge], cx - d * 0.39, cy - d * 0.39, d * 0.78, d * 0.78);
  }
}

const kingSq = (g, pos) => {
  if (!pos.inCheck()) return -1;
  for (let s = 0; s < 64; s++) { const pc = pos.board[s]; if (pc && g.typeOf(pc) === 6 && g.colorOf(pc) === pos.side) return s; }
  return -1;
};

// st: {x, y, size, flip, pos, last, check (поле короля під шахом), arrow: {from, to}}
function drawBoard(c, A, g, st) {
  const { x, y, size, flip, pos } = st, sq = size / 8;
  const at = (s) => { const f = s & 7, r = s >> 3; return flip ? [x + (7 - f) * sq, y + r * sq] : [x + f * sq, y + (7 - r) * sq]; };
  for (let s = 0; s < 64; s++) {
    const [px, py] = at(s);
    c.fillStyle = ((s >> 3) + (s & 7)) % 2 === 0 ? A.dark : A.light;
    c.fillRect(px, py, sq, sq);
    if (st.last && (st.last.from === s || st.last.to === s)) { c.fillStyle = A.hl; c.fillRect(px, py, sq, sq); }
    if (st.check === s) { c.fillStyle = 'rgba(220,50,40,.6)'; c.fillRect(px, py, sq, sq); }
  }
  if (st.arrow) {
    // стрілка під фігурами - значок заряду лишається видно
    const [ax, ay] = at(st.arrow.from), [bx, by] = at(st.arrow.to);
    const x1 = ax + sq / 2, y1 = ay + sq / 2, x2 = bx + sq / 2, y2 = by + sq / 2, len = Math.hypot(x2 - x1, y2 - y1);
    if (len > 1) {
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len, ex = x2 - ux * sq * 0.2, ey = y2 - uy * sq * 0.2, hw = sq * 0.22, hb = sq * 0.38;
      c.save(); c.fillStyle = 'rgba(255,170,0,.78)'; c.strokeStyle = 'rgba(255,170,0,.78)'; c.lineWidth = sq * 0.16; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(ex - ux * hb * 0.8, ey - uy * hb * 0.8); c.stroke();
      c.beginPath(); c.moveTo(ex, ey); c.lineTo(ex - ux * hb - uy * hw, ey - uy * hb + ux * hw); c.lineTo(ex - ux * hb + uy * hw, ey - uy * hb - ux * hw); c.closePath(); c.fill();
      c.restore();
    }
  }
  for (let s = 0; s < 64; s++) {
    const pc = pos.board[s];
    if (pc) drawPiece(c, A, g, pc, pos.t1[s], ...at(s), sq);
  }
}

// текст у кілька рядків: найбільший кегль, з яким текст влазить у maxLines рядків і висоту maxH
function fit(c, A, text, maxW, maxLines, sizes, maxH, weight = 800) {
  for (const size of sizes) {
    c.font = `${weight} ${size}px ${A.font}`;
    const lines = wrapText(c, text, maxW);
    if (lines.length <= maxLines && lines.length * size * 1.12 <= maxH) return { lines, size, weight };
  }
  const size = sizes[sizes.length - 1];
  c.font = `${weight} ${size}px ${A.font}`;
  const lines = wrapText(c, text, maxW).slice(0, maxLines);
  return { lines, size, weight };
}
function drawFit(c, A, f, x, yTop, align = 'center', color = '#fff') {
  c.font = `${f.weight} ${f.size}px ${A.font}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'top';
  f.lines.forEach((line, i) => c.fillText(line, x, yTop + i * f.size * 1.12));
  return yTop + f.lines.length * f.size * 1.12;
}
function drawLogo(c, A, x, y, s) {
  c.fillStyle = A.accent;
  c.beginPath(); c.roundRect ? c.roundRect(x, y, s, s, s * 0.18) : c.rect(x, y, s, s); c.fill();
  c.drawImage(A.logo, x + s * 0.08, y + s * 0.1, s * 0.84, s * 0.84);
  c.beginPath(); c.arc(x + s - s * 0.13, y + s * 0.13, s * 0.145, 0, Math.PI * 2); c.fillStyle = A.gold; c.fill();
}
function pill(c, A, text, cx, cy, size, bg, ink) {
  c.font = `800 ${size}px ${A.font}`;
  const w = c.measureText(text).width + size * 1.4, h = size * 1.7;
  c.fillStyle = bg; c.beginPath(); c.roundRect ? c.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2) : c.rect(cx - w / 2, cy - h / 2, w, h); c.fill();
  c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, cx, cy + size * 0.04);
}
const toBlob = (cv) => new Promise((res) => cv.toBlob(res, 'image/png'));
const canvas = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; };

// картинка показує найефектніший хід партії зі стрілкою, а якщо такого немає - фінальну позицію
function posterOf(g) {
  const m = g.moments.find((x) => x.theme !== 'mate2');
  return { ply: m ? m.ply : g.frames.length - 1, hook: m ? momentName(g, g.ev, m) + '!' : g.title };
}
function posterState(g, an) {
  const f = g.frames[an.ply];
  return { pos: f.pos, last: f.last, check: kingSq(g, f.pos), arrow: f.last, flip: g.flip };
}

// --- картинки ------------------------------------------------------------------------------
const VW = 1080, VH = 1920, VB = { x: 60, y: 500, size: 960 };   // сторіс 9:16
async function renderStory(g, an) {
  const A = await prepare(g, VB.size / 8), cv = canvas(VW, VH), c = cv.getContext('2d');
  c.fillStyle = A.bg; c.fillRect(0, 0, VW, VH);
  topBlock(c, A, an.hook, g.tagline, 200);
  drawBoard(c, A, g, { ...VB, ...posterState(g, an) });
  c.font = `500 34px ${A.font}`; c.fillStyle = A.soft; c.textAlign = 'center'; c.textBaseline = 'top';
  c.fillText(fitOne(c, g.sub, VW - 120), VW / 2, VB.y + VB.size + 36);
  pill(c, A, tr('Грати: {site}', { site: SITE_NAME }), VW / 2, VB.y + VB.size + 170, 50, A.gold, '#1f1d1b');
  return toBlob(cv);
}
// гачок і пояснення правила вгорі сторіс
function topBlock(c, A, hook, tagline, yTop) {
  const f = fit(c, A, hook, VW - 120, 3, [84, 76, 68, 60, 54], 230);
  drawFit(c, A, f, VW / 2, yTop + (230 - f.lines.length * f.size * 1.12) / 2);
  c.font = `600 34px ${A.font}`; c.fillStyle = A.goldInk; c.textAlign = 'center'; c.textBaseline = 'top';
  c.fillText(fitOne(c, tagline, VW - 120), VW / 2, yTop + 244);
}
function fitOne(c, text, maxW) {
  let t = text;
  while (c.measureText(t).width > maxW && t.length > 10) t = t.slice(0, -2).trimEnd() + '…';
  return t;
}
async function renderFeed(g, an) {
  const W = 1080, H = 1350, B = { x: 90, y: 280, size: 900 };
  const A = await prepare(g, B.size / 8), cv = canvas(W, H), c = cv.getContext('2d');
  c.fillStyle = A.bg; c.fillRect(0, 0, W, H);
  const f = fit(c, A, an.hook, W - 120, 3, [68, 60, 54, 48], 200);
  drawFit(c, A, f, W / 2, 50 + (200 - f.lines.length * f.size * 1.12) / 2);
  drawBoard(c, A, g, { ...B, ...posterState(g, an) });
  footer(c, A, g, 60, H - 116, W - 60);
  return toBlob(cv);
}
// підпис унизу: значок гри, назва, правило, адреса
function footer(c, A, g, x, y, right, s = 76) {
  drawLogo(c, A, x, y, s);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillStyle = '#ffffff'; c.font = `800 ${Math.round(s * 0.52)}px ${A.font}`; c.fillText(tr('Трофейні шахи'), x + s + 20, y + s * 0.46);
  c.fillStyle = A.soft; c.font = `500 ${Math.round(s * 0.34)}px ${A.font}`; c.fillText(fitOne(c, g.tagline, right - x - s - 20 - (right > 1200 ? 0 : 300)), x + s + 20, y + s * 0.9);
  if (right <= 1200) { c.fillStyle = A.goldInk; c.font = `800 ${Math.round(s * 0.44)}px ${A.font}`; c.textAlign = 'right'; c.fillText(SITE_NAME, right, y + s * 0.46); }
}
async function renderWide(g, an) {
  const W = 1600, H = 900, B = { x: 50, y: 50, size: 800 };
  const A = await prepare(g, B.size / 8), cv = canvas(W, H), c = cv.getContext('2d');
  c.fillStyle = A.bg; c.fillRect(0, 0, W, H);
  drawBoard(c, A, g, { ...B, ...posterState(g, an) });
  const X = 910, RW = W - X - 50;
  drawLogo(c, A, X, 60, 64);
  c.fillStyle = '#fff'; c.font = `800 36px ${A.font}`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(tr('Трофейні шахи'), X + 84, 92);
  const f = fit(c, A, an.hook, RW, 4, [64, 58, 52, 46], 320);
  const yb = drawFit(c, A, f, X, 190, 'left');
  const s2 = fit(c, A, g.sub, RW, 2, [32, 28], 80, 500);
  drawFit(c, A, s2, X, yb + 24, 'left', A.soft);
  const t2 = fit(c, A, g.tagline, RW, 2, [32, 28], 80, 600);
  drawFit(c, A, t2, X, 690, 'left', A.goldInk);
  c.fillStyle = A.goldInk; c.font = `800 46px ${A.font}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(SITE_NAME, X, 840);
  return toBlob(cv);
}

// --- панель ---------------------------------------------------------------------------------
const pc = () => !native.inApp && !matchMedia('(pointer: coarse)').matches;
export function panelHtml() {
  const rows = NETS.map((n) => `<div class="soc-row"><b>${n.name}</b><span>${n.formats.map((f, i) => `<button type="button" class="btn${i ? '' : ' rec'}" data-soc="${n.id}:${f}">${fmtLabel(n.id, f)}</button>`).join('')}</span></div>`).join('');
  return `<div class="soc">${rows}</div><p class="note soc-legend">${tr('Зелена кнопка – формат із найбільшим охопленням. Reels і Shorts мережа показує й тим, хто на вас не підписаний; сторіс бачать лише підписники 24 години, зате в неї можна додати наліпку-посилання; допис лишається в профілі, а у Facebook, X, LinkedIn і Threads посилання в ньому клікабельне.')}</p><div class="soc-out" hidden></div>`;
}

const SCENES = {
  impossible: [tr('Неможливий хід'), tr('як це можливо?')], sacrifice: [tr('Жертва'), tr('віддати, щоб виграти')], moment: [tr('Ключовий хід'), tr('і як до нього дійшло')],
  puzzle: [tr('Задача'), tr('глядач шукає хід')], game: [tr('Уся партія'), tr('у ритмі музики')],
};
const STYLES = [['drive', tr('Драйв')], ['epic', tr('Напруга')], ['chill', tr('Спокій')], ['moves', tr('Лише ходи')]];
const KEEP = 5;                // стільки готових роликів тримаємо в пам’яті: повернутися до попереднього варіанта - без очікування

// {g, panel, say, images: Map(формат → файл), clips: Map(ключ → файл), opts: Map(мережа → налаштування ролика),
//  odds - шанси сторін для «Усієї партії», job - ролик, що готується, cur - що зараз на панелі, sound - чи ввімкнено звук}
let CTX = null;
const part = (sel) => CTX.panel.querySelector('.soc-out ' + sel);
const shown = (el) => !!el?.isConnected && el.getClientRects().length > 0;
const tell = (m) => { const el = part('.soc-msg'); if (el) el.textContent = m; else CTX.say(m); };

// g - партія й усе, що потрібно для малювання (збирає app.js); panel - елемент панелі; say - рядок повідомлення під нею
export function open(panel, g, say) {
  CTX?.job?.abort();
  if (CTX?.g.url !== g.url) {
    for (const a of [...(CTX?.images.values() ?? []), ...(CTX?.clips.values() ?? [])]) URL.revokeObjectURL(a.href);
    const ev = readMoves(g.frames);
    CTX = { g: { ...g, ev, moments: findMoments(g.frames, ev), tr, plural, cap }, images: new Map(), clips: new Map(), opts: new Map(), odds: null, sound: false };
  }
  Object.assign(CTX, { panel, say, job: null, cur: null });
  panel.innerHTML = panelHtml();
  panel.hidden = false;
  if (!panel.dataset.socBound) {
    panel.dataset.socBound = '1';
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('input', (e) => { if (e.target.matches('.soc-text') && CTX?.cur) { CTX.cur.text = e.target.value; CTX.cur.edited = true; } });
  }
  say('');
}

async function onClick(e) {
  const b = e.target.closest('[data-soc],[data-so],[data-ro]');
  if (!b || !CTX) return;
  if (b.dataset.soc) { const [netId, fmt] = b.dataset.soc.split(':'); choose(netId, fmt, b); return; }
  if (b.dataset.ro) { option(b.dataset.ro); return; }
  const cur = CTX.cur, act = b.dataset.so;
  if (!cur) return;
  if (act === 'sound') { toggleSound(); return; }
  try {
    if (act === 'copy') { await copyText(cur.text); tell(tr('Текст допису скопійовано.')); return; }
    if (act === 'open') {                              // посилання відкриється само (target=_blank); у ньому - текст, яким він є зараз
      const net = NET[cur.netId];
      if (net.intent) b.href = net.intent(intentText(cur.netId, cur.text, CTX.g.url), CTX.g.url);
      copyText(cur.text).catch(() => {});
      return;
    }
    if (!cur.a) return;
    if (act === 'save') await save();
    if (act === 'copy-img') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': cur.a.blob })]); tell(tr('Картинку скопійовано – вставте її в допис (Ctrl+V).')); }
    if (act === 'send') await sendNative();
    if (act === 'any') await sendNative(true);
    if (act === 'share') {
      copyText(cur.text).catch(() => {});
      const file = new File([cur.a.blob], cur.a.name, { type: cur.a.blob.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text: cur.text });
      else await save();
    }
  } catch (err) {
    if (err?.name !== 'AbortError') tell(tr('Не вдалося. Збережіть файл і додайте його в мережу вручну.'));
  }
}

function choose(netId, fmt, b) {
  CTX.job?.abort(); CTX.job = null;
  CTX.panel.querySelectorAll('[data-soc]').forEach((x) => x.classList.toggle('on', x === b));
  CTX.cur = { netId, fmt, a: null, text: '' };
  CTX.say('');
  if (fmt === 'video') startReel(); else showImage(CTX.cur);
}

// --- картинки --------------------------------------------------------------------------------
async function showImage(cur) {
  const { g } = CTX;
  close();
  tell(tr('Готуємо картинку…'));
  try {
    const an = posterOf(g);
    if (!CTX.images.has(cur.fmt)) {
      const blob = await { story: renderStory, feed: renderFeed, wide: renderWide }[cur.fmt](g, an);
      CTX.images.set(cur.fmt, { blob, name: BASE + FILE[cur.fmt] + '.png', href: URL.createObjectURL(blob) });
    }
    if (CTX.cur !== cur) return;                       // поки малювали, вибрали інше
    cur.a = CTX.images.get(cur.fmt); cur.text = captionFor(cur.netId, g, { hook: an.hook });
    CTX.say('');
    layout(`<div class="soc-prev ${cur.fmt}"><img src="${cur.a.href}" alt=""></div>`);
    tell(hintOf(cur));
    if (native.inApp) await sendNative();
    else if (pc()) saveImage(cur.a.blob, cur.a.name);
  } catch { if (CTX.cur === cur) tell(tr('Не вдалося підготувати картинку.')); }
}

// --- ролик -----------------------------------------------------------------------------------
let modules = null;
const reelModules = () => (modules ??= import('./reel-video.js?v=69a933afe881').catch((e) => { modules = null; throw e; }));
const seedOf = (s) => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return (h % 9973) + 1; };

// типовий ролик мережі: найефектніший момент партії, а для «задачних» мереж - найкращий мат, який можна загадати
function defaults(netId) {
  const { frames, moments } = CTX.g, { quiz, style } = NET[netId].reel;
  let mi = quiz ? moments.findIndex((m) => m.ply > 1 && (m.two || /^(charge-)?mate/.test(m.theme))) : 0;
  const sc = quiz && mi >= 0 ? 'puzzle' : scenariosFor(frames, moments[(mi = 0)])[0];
  return sc && { mi, sc, vi: 0, own: '', style, seed: seedOf(netId + CTX.g.url) };
}
const keyOf = (o) => [o.sc === 'game' ? '' : o.mi, o.sc, o.own || o.vi, o.style, o.seed].join('|');
const planOf = (o, R) => buildPlan({ ...CTX.g, odds: CTX.odds }, CTX.g.moments[o.mi] ?? null, { scenario: o.sc, hook: o.own, variant: o.vi, bpm: R.MUSIC[o.style].bpm });

function startReel() {
  const { cur, opts } = CTX, o = opts.get(cur.netId) ?? defaults(cur.netId);
  if (!o) { close(); tell(tr('У партії замало ходів для ролика.')); return; }
  opts.set(cur.netId, o);
  cur.o = o;
  layout(`<div class="soc-edit"><div class="soc-prev video"><div class="reel"><canvas width="405" height="720"></canvas><span class="reel-bar"><i></i></span></div></div><details class="reel-opts"${pc() ? ' open' : ''}><summary>${tr('Змінити ролик')}</summary><div class="reel-set"></div></details></div>`, true);
  makeReel();
}

async function makeReel() {
  const ctx = CTX, { cur } = ctx, { o } = cur, ctrl = new AbortController(), { signal } = ctrl;
  ctx.job?.abort(); ctx.job = ctrl;
  cur.a = null;
  part('.reel').classList.add('busy');
  ctx.panel.querySelectorAll('[data-file]').forEach((b) => { b.disabled = true; });
  const progress = (p) => { const bar = part('.reel-bar i'); if (signal.aborted || !bar) return; bar.style.width = `${p * 100}%`; tell(tr('Готуємо відео… {p} %', { p: Math.round(p * 100) })); };
  progress(0);
  try {
    const R = await reelModules();
    if (signal.aborted) return;
    if (!R.videoSupport()) { close(); tell(tr('Цей браузер не вміє створювати відео. Оновіть його або виберіть сторіс чи допис.')); return; }
    let plan = planOf(o, R);
    showOptions(plan);
    if (!cur.edited) { cur.text = captionFor(cur.netId, ctx.g, { sc: plan.scenario, m: plan.moment, total: plan.total }); part('.soc-text').value = cur.text; }
    const key = keyOf(o);
    if (!ctx.clips.has(key)) {
      if (o.sc === 'game' && !ctx.odds) {
        ctx.odds = await gameOdds(ctx.g.frames, { nodes: ctx.g.frames.length > 80 ? 500 : 1200, pause: () => new Promise((r) => setTimeout(r)), signal });
        plan = planOf(o, R);
      }
      const view = part('.reel canvas').getContext('2d');
      const onFrame = (cv) => {
        if (!shown(ctx.panel)) { ctrl.abort(); close(); return; }                       // вікно закрили - далі не малюємо
        part('.reel video')?.remove(); part('.reel-snd')?.remove();
        view.drawImage(cv, 0, 0, 405, 720);
      };
      const blob = await R.renderReel({ plan, game: { frames: ctx.g.frames, flip: ctx.g.flip }, letters: ctx.g.letters, style: o.style, seed: o.seed }, { onProgress: progress, onFrame, signal });
      if (signal.aborted) return;
      ctx.clips.set(key, { blob, name: `${BASE}-${o.sc}${blob.type === 'video/webm' ? '.webm' : '.mp4'}`, href: URL.createObjectURL(blob) });
      for (const [k, a] of ctx.clips) { if (ctx.clips.size <= KEEP) break; URL.revokeObjectURL(a.href); ctx.clips.delete(k); }
    }
    cur.a = ctx.clips.get(key);
    ctx.job = null;
    play(cur.a.href);
    ctx.panel.querySelectorAll('[data-file]').forEach((b) => { b.disabled = false; });
    tell(hintOf(cur));
  } catch (e) {
    if (signal.aborted) return;
    ctx.job = null;
    close();
    // на сайті файли роликів завантажуються, коли роблять перший ролик (застосунок має їх у собі)
    const offline = !native.inApp && (navigator.onLine === false || /dynamically imported|module script/i.test(e?.message ?? ''));
    tell(offline ? tr('Немає зв’язку. Для першого ролика гра має завантажити кілька файлів – підключіться до інтернету й спробуйте ще раз.')
      : e?.message !== 'too slow' ? tr('Не вдалося створити відео на цьому пристрої. Спробуйте сторіс чи допис.')
      : native.inApp ? tr('Телефон не встигає записати відео. Оновіть «Android System WebView» у Google Play і спробуйте ще раз – або виберіть сторіс чи допис.')
      : tr('Браузер не встигає записати відео. Спробуйте Chrome, Edge чи Safari останньої версії – або виберіть сторіс чи допис.'));
  }
}

// готовий ролик грає по колу; звук вмикають дотиком (без дотику браузер відео зі звуком не запустить)
const ICON = { on: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>', off: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>' };
let eye = null;
function play(href) {
  const box = part('.reel'), v = document.createElement('video'), b = document.createElement('button');
  box.querySelectorAll('video,.reel-snd').forEach((x) => x.remove());
  box.classList.remove('busy');
  Object.assign(v, { src: href, loop: true, playsInline: true, muted: !CTX.sound });
  v.dataset.so = 'sound';
  b.type = 'button'; b.className = 'reel-snd'; b.dataset.so = 'sound';
  box.append(v, b);
  soundLabel();
  v.play().catch(() => { v.muted = true; CTX.sound = false; soundLabel(); v.play().catch(() => {}); });
  // поза екраном (вікно закрили, панель прогорнули) ролик мовчить
  eye?.disconnect();
  eye = new IntersectionObserver((list) => { if (list[list.length - 1].isIntersecting && !document.hidden) v.play().catch(() => {}); else v.pause(); }, { threshold: 0.15 });
  eye.observe(v);
}
document.addEventListener('visibilitychange', () => { const v = CTX && part('.reel video'); if (!v) return; if (document.hidden) v.pause(); else if (shown(v)) v.play().catch(() => {}); });
function soundLabel() {
  const b = part('.reel-snd');
  if (!b) return;
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${CTX.sound ? ICON.on : ICON.off}</svg>${CTX.sound ? '' : tr('Увімкнути звук')}`;
  b.setAttribute('aria-label', CTX.sound ? tr('Вимкнути звук') : tr('Увімкнути звук'));
}
function toggleSound() {
  const v = part('.reel video');
  if (!v) return;
  CTX.sound = !CTX.sound;
  if (CTX.sound) v.currentTime = 0;                    // зі звуком - від початку
  v.muted = !CTX.sound;
  v.play().catch(() => {});
  soundLabel();
}

// налаштування ролика: момент, сценарій, заголовок, музика
function showOptions(plan) {
  const { g, cur: { o } } = CTX, box = part('.reel-set'), was = document.activeElement?.dataset?.ro;
  const list = g.moments.slice(0, 6), scenes = scenariosFor(g.frames, g.moments[o.mi]);
  const chip = (ro, on, name, sub) => `<button type="button" class="chip${sub ? ' duo' : ''}" data-ro="${ro}" aria-pressed="${on}">${name}${sub ? `<small>${sub}</small>` : ''}</button>`;
  box.innerHTML = (list.length > 1 ? `<label class="reel-f"><span>${tr('Момент')}</span><select data-ro="moment">${list.map((m, i) => `<option value="${i}"${i === o.mi ? ' selected' : ''}>${cap(tr('хід {n}', { n: Math.ceil(m.ply / 2) }))}: ${/^mate(-quick)?$/.test(m.theme) ? tr('Мат!') : momentName(g, g.ev, m)}</option>`).join('')}</select></label>` : '')
    + (scenes.length > 1 ? `<div class="reel-f"><span>${tr('Сценарій')}</span><div class="chips">${scenes.map((s) => chip('sc:' + s, s === o.sc, ...SCENES[s])).join('')}</div></div>` : '')
    + `<div class="reel-f"><span>${tr('Заголовок')}</span><div class="reel-hook"><input type="text" maxlength="60" data-ro="hook" aria-label="${tr('Заголовок')}">${plan.hooks.length > 1 ? `<button type="button" class="btn" data-ro="next">${tr('Інший')}</button>` : ''}</div></div>`
    + `<div class="reel-f"><span>${tr('Музика')}</span><div class="chips">${STYLES.map(([id, name]) => chip('mu:' + id, id === o.style, name)).join('')}</div></div>`;
  box.querySelector('[data-ro="hook"]').value = plain(plan.hook);
  CTX.cur.hook = plan.hook;
  if (was) box.querySelector(`[data-ro="${was}"]`)?.focus({ preventScroll: true });
}
// свій заголовок: у полі зірочок немає, тож виділяємо кольором самі - ту саму фразу, що була, або останнє слово
function accent(text, from) {
  const s = plain(text).replace(/\s+/g, ' ').trim(), old = from.match(/\*([^*]+)\*/)?.[1];
  if (old && s.includes(old)) return s.replace(old, () => `*${old}*`);
  const i = s.lastIndexOf(' ');
  return s && `${s.slice(0, i + 1)}*${s.slice(i + 1)}*`;
}
function option(ro, value) {
  const { g, cur } = CTX, o = cur?.o;
  if (!o || ro === 'moment' && value === undefined || ro === 'hook' && value === undefined) return;        // дотик до списку чи поля - ще не вибір
  const [k, v] = ro.split(':');
  if (k === 'moment') {
    o.mi = Number(value);
    const list = scenariosFor(g.frames, g.moments[o.mi]);
    if (o.sc === 'game' || !list.includes(o.sc)) o.sc = list[0];
    o.own = ''; o.vi = 0;
  }
  if (k === 'sc') { if (o.sc === v) return; o.sc = v; o.own = ''; o.vi = 0; }
  if (k === 'mu') { if (o.style === v) o.seed++; o.style = v; }                                             // той самий стиль ще раз - інша мелодія
  if (k === 'next') { o.own = ''; o.vi++; }
  if (k === 'hook') { const own = accent(value, cur.hook); if (own === cur.hook) return; o.own = own; }
  makeReel();
}
function onChange(e) {
  const ro = e.target.dataset.ro;
  if (ro === 'moment' || ro === 'hook') option(ro, e.target.value);
}

// --- кнопки, текст, поради -----------------------------------------------------------------------
function close() {
  eye?.disconnect();
  const out = CTX.panel.querySelector('.soc-out');
  if (out) { out.innerHTML = ''; out.hidden = true; }
}
function layout(preview, wait = false) {
  const { cur, g } = CTX, net = NET[cur.netId], isVideo = cur.fmt === 'video', out = CTX.panel.querySelector('.soc-out');
  if (!out) return;
  const btn = (so, name, main = false) => `<button type="button" class="btn${main ? ' primary' : ''}" data-so="${so}"${so === 'copy' ? '' : ` data-file${wait ? ' disabled' : ''}`}>${name}</button>`;
  const saveName = isVideo ? tr('Зберегти відео') : tr('Зберегти картинку'), openName = tr('Відкрити {net}', { net: net.name }), btns = [];
  if (native.inApp) btns.push(btn('send', openName, true), btn('save', saveName), btn('any', tr('Інший застосунок…')));
  else if (pc()) {
    const href = net.intent ? net.intent(intentText(cur.netId, cur.text, g.url), g.url) : net.upload;
    const link = `<a class="btn${isVideo ? '' : ' primary'}" data-so="open" href="${href}" target="_blank" rel="noopener">${openName}</a>`;
    if (isVideo) btns.push(btn('save', saveName, true), link); else btns.push(link, btn('save', saveName));
    if (!isVideo && navigator.clipboard?.write && window.ClipboardItem) btns.push(btn('copy-img', tr('Скопіювати картинку')));
  } else btns.push(btn('share', tr('Поділитися в {net}', { net: net.name }), true), btn('save', saveName));
  btns.push(btn('copy', tr('Скопіювати текст')));
  const tips = isVideo ? `<details class="soc-tips"><summary>${tr('Як отримати більше переглядів')}</summary><ul>${TIPS.map((t) => `<li>${t}</li>`).join('')}</ul></details>` : '';
  out.innerHTML = `${preview}<p class="note soc-msg" role="status"></p><div class="soc-acts">${btns.join('')}</div><textarea class="soc-text" rows="4" aria-label="${tr('Текст допису')}"></textarea>${tips}`;
  part('.soc-text').value = cur.text;
  out.hidden = false;
  try { out.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch { /* старий браузер */ }
}
const TIPS = [
  tr('Акаунт має бути публічним: дописи закритого акаунта мережі не рекомендують.'),
  tr('У кожну мережу завантажуйте файл звідси. Ролик, скачаний з іншої мережі, має її водяний знак – такі показують рідше.'),
  tr('Не публікуйте той самий ролик двічі: змініть момент, сценарій чи заголовок.'),
  tr('Музику створює сама гра, тож підстав вимкнути звук через авторські права немає. Популярний звук можна додати поверх у самій мережі – тихіше, щоб було чути удари.'),
  tr('Відповідайте на коментарі. А от просити лайки й репости не варто: такі дописи Facebook показує рідше.'),
  tr('Гарантованого рецепта немає: спробуйте різні моменти й порівняйте, скільки людей додивилося до кінця.'),
];
function hintOf(cur) {
  const net = NET[cur.netId].name, video = cur.fmt === 'video', parts = [];
  if (native.inApp) parts.push(video ? tr('Ролик готовий. Текст допису скопіюється сам – вставте його в підпис.') : tr('Текст допису скопійовано – вставте його в підпис.'));
  else if (pc()) {
    parts.push(video ? tr('Ролик готовий: збережіть його.') : tr('Картинку збережено.'));
    parts.push(NET[cur.netId].intent ? tr('Відкрийте {net}: текст допису вже вписано, додайте збережений файл.', { net }) : tr('Відкрийте {net} і завантажте збережений файл; текст допису скопіюється сам.', { net }));
  } else {
    parts.push(tr('Натисніть «Поділитися в {net}» і виберіть {net} у меню – файл відкриється в його редакторі. Текст допису скопіюється сам.', { net }));
    if (isAndroid()) parts.push(tr('Без меню, одразу в {net}, файл передає застосунок «Трофейні шахи» з Google Play.', { net }));
  }
  if (cur.a?.blob.type === 'video/webm') parts.push(native.inApp ? tr('Відео вийшло у форматі WebM, а його приймають не всі мережі. Оновіть «Android System WebView» у Google Play – зазвичай тоді виходить MP4.')
    : tr('Цей браузер зберіг відео у форматі WebM, а його приймають не всі мережі. У Chrome, Edge чи Safari вийде MP4.'));
  if (cur.fmt === 'story') parts.push(tr('У сторіс додайте наліпку «Посилання» з адресою {site}.', { site: SITE_NAME }));
  return parts.join(' ');
}
async function copyText(text) {
  if (native.inApp && native.send({ t: 'copy', text })) return;
  await navigator.clipboard.writeText(text);
}
async function save() {
  const { a, fmt } = CTX.cur;
  if (native.inApp) {
    if (await native.saveToGallery(a)) tell(fmt === 'video' ? tr('Відео збережено в галерею телефона.') : tr('Картинку збережено в галерею телефона.'));
    else await sendNative(true);                       // Android 9 і старіші: лише системне меню
    return;
  }
  saveImage(a.blob, a.name);
  tell(fmt === 'video' ? tr('Відео збережено.') : tr('Картинку збережено.'));
}
// застосунок: одразу в застосунок мережі (якщо його немає - системне меню); any - системне меню
async function sendNative(any = false) {
  const cur = CTX.cur;
  native.send({ t: 'copy', text: cur.text });
  const ok = await native.share({ text: cur.text, blob: cur.a.blob, name: cur.a.name, to: any ? '' : cur.netId });
  if (!ok) tell(tr('Не вдалося відкрити меню «Поділитися».'));
}
