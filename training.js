// Розділ «Тренування» (сайт і застосунок, лише класичні шахи): задачі, гра з тренером, ендшпіль, прогрес.
// Задачі - відкрита база Lichess (CC0, research/puzzles/build.mjs); рушій і книга майстрів - ті самі, що в грі,
// у фоновому потоці (train-worker.js); ендшпіль із пішаком, ферзем чи турою - точні таблиці (src/endgame.js).
// Прогрес зберігається на пристрої (localStorage, ключ tsh:train) і в акаунті гри (таблиця training_progress):
// сторінка зливає свій стан зі станом акаунта (train-merge.js) при відкритті, після змін і при поверненні до неї.
import { WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, typeOf, colorOf } from './core.js?v=06b6c6b150a0';
import { fromFen, toFen, fromUci, toUci } from './fen.js?v=06b6c6b150a0';
import { decodeThemes, bucketOf, BUCKETS } from './puzzle-themes.js?v=06b6c6b150a0';
import { LEVELS } from './level-table.js?v=06b6c6b150a0';
import { LESSONS } from './train-lessons.js?v=06b6c6b150a0';
import { Board, pieceHtml, sqName, NOM, animOf } from './board.js?v=06b6c6b150a0';
import { tr, plural, en, LOCALE } from './i18n.js?v=06b6c6b150a0';
import * as cloud from './cloud.js?v=06b6c6b150a0';
import { mergeTrain, same, sameProgress, blankTrain, clone, trimReview } from './train-merge.js?v=06b6c6b150a0';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MATE = 30000;
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem('tsh:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tsh:' + k, JSON.stringify(v)); } catch { /* сховище недоступне - працюємо без нього */ } },
};
const rand = () => Math.floor(Math.random() * 2 ** 31);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (t = Date.now()) => new Date(t).toLocaleDateString('sv');      // РРРР-ММ-ДД за місцевим часом
const DAY = 86400000;
// виграшні шанси за оцінкою (як у Lichess): від -1 до 1; межі помилок - у quality()
const wc = (cp) => 2 / (1 + Math.exp(-0.00368208 * Math.max(-3000, Math.min(3000, cp)))) - 1;
const isMate = (s) => Math.abs(s) > MATE - 300;
const mateIn = (s) => Math.ceil((MATE - Math.abs(s)) / 2);

// --- збережений прогрес ---------------------------------------------------------------------
const DEF = {
  v: 1, rating: null, n: 0, hist: [], rh: [], seen: {}, themes: {}, days: {}, goal: 10, diff: 0, review: [],
  coach: { warn: true, book: true, games: [] }, game: null, eg: {}, tab: 'puzzles', level: null, color: 'w', solved: 0, tried: 0,
};
let T = { ...clone(DEF), ...(store.get('train') || {}) };
T.coach = { ...DEF.coach, ...T.coach };
// gameAt - коли востаннє змінилася партія з тренером (хід, нова партія, розбір): за ним злиття з акаунтом
// обирає свіжішу партію; st - коли гравець востаннє змінив налаштування; epoch - коли скинули прогрес
let lastGame = JSON.stringify(T.game ?? null);
const save = () => {
  const g = JSON.stringify(T.game ?? null);
  if (g !== lastGame) { lastGame = g; T.gameAt = Date.now(); }
  store.set('train', T);
  schedulePush();
};
const setting = () => { T.st = Date.now(); };
// прогрес справді йде в акаунт: хмара є, гравець увійшов і вікова перевірка не вимкнула вхід
const synced = () => cloud.enabled && !!cloud.signedIn?.() && !cloud.limited?.();

// --- прогрес в акаунті ------------------------------------------------------------------------
// Після змін - запис в акаунт за кілька секунд (і одразу, коли сторінку ховають); при відкритті сторінки і при
// поверненні до неї - стан з акаунта зливається з місцевим. Без хмари (немає зв’язку, вікова перевірка, перегляд
// без бібліотеки Supabase) усе працює як раніше - лише на пристрої.
cloud.ownTrain?.();
let pushTimer = 0, syncing = null, syncAgain = false, lastPull = 0;
function schedulePush(ms = 6000) {
  if (!cloud.enabled) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushTimer = 0; syncTrain(); }, ms);
}
function syncTrain() {
  if (!cloud.enabled) return Promise.resolve();
  if (syncing) { syncAgain = true; return syncing; }
  syncing = (async () => {
    try {
      await cloud.ready;
      const remote = await cloud.pullTrain();
      if (remote === undefined) return;
      lastPull = Date.now();
      // нічого ще не зроблено, а в акаунті прогресу немає - порожній рядок не заводимо
      if (remote === null && blankTrain(T)) return;
      const M = mergeTrain(T, remote);
      if (!same(M, T)) applyMerged(M);
      if (!sameProgress(M, remote)) await cloud.pushTrain(M);
    } catch { /* немає зв’язку - спробуємо при наступній зміні */ }
  })().finally(() => { syncing = null; if (syncAgain) { syncAgain = false; schedulePush(1500); } });
  return syncing;
}
// стан з акаунта відрізняється від місцевого: беремо злитий і перемальовуємо відкриту вкладку,
// не перебиваючи того, що гравець робить зараз (задачу, хід машини, вправу)
function applyMerged(M) {
  const hadRating = T.rating != null, game = T.game ?? null, gameChanged = !same(M.game ?? null, game);
  T = { ...clone(DEF), ...M };
  T.coach = { ...DEF.coach, ...T.coach };
  // партія та сама - лишаємо той самий об’єкт: хід машини, аналіз чи розбір, що саме тривають, пишуть у нього.
  // Інша (з іншого пристрою) - усе, що стосувалося попередньої, скидаємо, навіть якщо відкрито іншу вкладку
  if (gameChanged) { if (cur === COACH && pending.size) resetWorker(); coachReset(); } else T.game = game;
  lastGame = JSON.stringify(T.game ?? null);
  store.set('train', T);
  if (!cur) return;
  $('about').hidden = cur !== PROGRESS && T.rating != null;
  if (cur === PROGRESS) renderProgress();
  else if (cur === PUZZLES) {
    if (!hadRating && T.rating != null && !P.pos && !P.loading) { noBoard(); nextPuzzle(); }
    else if (!P.busy && !P.loading) PUZZLES.enter();
  } else if (cur === COACH) {
    if (gameChanged) COACH.enter(); else if (!G()) renderCoachPane();
  } else if (cur === ENDGAME && !E.L) ENDGAME.enter();
}
cloud.ready?.then(() => syncTrain());
// гравець увійшов в інший акаунт (наприклад, у вкладці гри): прогрес з пристрою зливається з тим акаунтом
let uidSeen = null;
cloud.onChange?.(() => {
  const id = cloud.me()?.id ?? null;
  if (id && id !== uidSeen) { const later = uidSeen !== null; uidSeen = id; if (later) syncTrain(); }
  if (cur === PROGRESS) renderProgress();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (pushTimer) { clearTimeout(pushTimer); pushTimer = 0; syncTrain(); } }
  else if (Date.now() - lastPull > 60000) syncTrain();
});
function addDay(points) {
  if (!points) return;
  const d = day(), before = T.days[d] || 0;
  T.days[d] = before + points;
  const keys = Object.keys(T.days).sort();
  while (keys.length > 120) delete T.days[keys.shift()];
  if (before < T.goal && T.days[d] >= T.goal) goalReached();
}
// ціль дня виконано: коротке повідомлення поверх сторінки і дзвіночок
function goalReached() {
  const st = streak();
  toast(tr('Ціль дня виконано!') + (st > 1 ? ' ' + tr('Серія: {n} {days} поспіль.', { n: st, days: plural(st, ['день', 'дні', 'днів'], ['day', 'days']) }) : ''));
  setTimeout(() => sound('goal'), 650);
}
let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  if (!el) return;
  el.textContent = text; el.hidden = false;
  requestAnimationFrame(() => el.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('on'); setTimeout(() => { el.hidden = true; }, 300); }, 3600);
}
// день n днів тому - за календарем, а не мінус 24 години: у ніч переведення годинника доба триває 23 чи 25 годин
const dayAgo = (n) => { const d = new Date(); return day(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime()); };
function streak() {
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const d = dayAgo(i);
    if ((T.days[d] || 0) >= T.goal) n++;
    else if (i > 0) break;                 // сьогодні ще можна встигнути - серію не обриваємо
  }
  return n;
}
const today = () => T.days[day()] || 0;

// --- нотація ----------------------------------------------------------------------------------
const LETTER = en ? { 2: 'N', 3: 'B', 4: 'R', 5: 'Q', 6: 'K' } : { 2: 'К', 3: 'С', 4: 'Т', 5: 'Ф', 6: 'Кр' };
const CAPTURE = en ? 'x' : ':';
// рокіровка: в українському записі - нулями (0-0, 0-0-0), як у додатку C Правил FIDE; англійською - O-O, як у PGN
const CASTLE = en ? ['O-O', 'O-O-O'] : ['0-0', '0-0-0'];
// знахідний відмінок «вашого коня», «вашу туру»
const ACC_YOUR = en ? { 1: 'your pawn', 2: 'your knight', 3: 'your bishop', 4: 'your rook', 5: 'your queen' }
  : { 1: 'вашого пішака', 2: 'вашого коня', 3: 'вашого слона', 4: 'вашу туру', 5: 'вашого ферзя' };
const ACC_BOTH = en ? { 1: 'two of your pawns', 2: 'both your knights', 3: 'both your bishops', 4: 'both your rooks' }
  : { 1: 'двох ваших пішаків', 2: 'обох ваших коней', 3: 'обох ваших слонів', 4: 'обидві ваші тури' };
const ACC_THEIR = en ? { 1: 'a pawn', 2: 'a knight', 3: 'a bishop', 4: 'a rook', 5: 'the queen' }
  : { 1: 'пішака', 2: 'коня', 3: 'слона', 4: 'туру', 5: 'ферзя' };
function san(p, m) {
  let s;
  if (m.flag === 3) s = CASTLE[0];
  else if (m.flag === 4) s = CASTLE[1];
  else {
    const t = typeOf(p.board[m.from]), cap = !!p.board[m.to] || m.flag === 2;
    if (t === PAWN) s = (cap ? 'abcdefgh'[m.from & 7] + CAPTURE : '') + sqName(m.to) + (m.promo ? '=' + LETTER[m.promo] : '');
    else {
      const rivals = p.generate().filter((x) => x.to === m.to && x.from !== m.from && typeOf(p.board[x.from]) === t);
      let d = '';
      if (rivals.length) {
        if (!rivals.some((x) => (x.from & 7) === (m.from & 7))) d = 'abcdefgh'[m.from & 7];
        else if (!rivals.some((x) => (x.from >> 3) === (m.from >> 3))) d = String((m.from >> 3) + 1);
        else d = sqName(m.from);
      }
      s = LETTER[t] + d + (cap ? CAPTURE : '') + sqName(m.to);
    }
  }
  p.make(m, true);
  const check = p.inCheck(), mate = check && !p.generate().length;
  p.unmake();
  return s + (mate ? '#' : check ? '+' : '');
}
const sanUci = (p, u) => { const m = fromUci(p, u); return m ? san(p, m) : u; };
function posFrom(fen, moves) {
  const p = fromFen(fen);
  for (const u of moves) { const m = fromUci(p, u); if (!m) break; p.make(m); }
  return p;
}
// коротке «чому» до підказки: що робить хід. Мат, взяття, шах і перетворення - точно; напад, порятунок фігури
// і розвиток - проста евристика за полями під боєм (без перебору), тому може й промовчати. Напад рахуємо, лише коли
// він щось загрожує (ціль дорожча за нападника або не захищена) і фігуру на новому полі не вигідно забрати
const VALUE = { 1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 100 };
// фігура кольору c на полі sq стоїть надійно: суперник її не б’є, або вона захищена, а нападники не дешевші за неї
function holds(p, sq, c) {
  const q = p.clone(); q.side = c ^ 8; q.ep = -1;
  const by = q.generate().filter((x) => x.to === sq).map((x) => VALUE[typeOf(q.board[x.from])]);
  return !by.length || (p.isAttacked(sq, c, false) && Math.min(...by) >= VALUE[typeOf(p.board[sq])]);
}
function whyMove(p, m, score = null) {
  const me = p.side, t = typeOf(p.board[m.from]);
  const victim = m.flag === 2 ? PAWN : typeOf(p.board[m.to]);
  const q = p.clone();
  q.make(m);
  const check = q.inCheck();
  if (check && !q.generate().length) return tr('мат');
  if (score != null && score > MATE - 300) { const n = mateIn(score); return tr('веде до мату за {n} {moves}', { n, moves: plural(n, ['хід', 'ходи', 'ходів'], ['move', 'moves']) }); }
  if (m.promo) return m.promo === QUEEN ? tr('пішак стає ферзем') : tr('пішак стає новою фігурою');
  if (m.flag === 3 || m.flag === 4) return tr('король ховається, а тура вступає в гру');
  // на кого тепер нападає фігура, що походила (уявний хід ще раз тим самим кольором)
  const r = q.clone(); r.side = me; r.ep = -1;
  const safe = holds(q, m.to, me);
  const hits = !safe ? [] : r.generate().filter((x) => x.from === m.to && r.board[x.to] && typeOf(r.board[x.to]) !== KING)
    .filter((x) => VALUE[typeOf(r.board[x.to])] > VALUE[t] || !q.isAttacked(x.to, me ^ 8, false))
    .map((x) => typeOf(r.board[x.to])).sort((a, b) => VALUE[b] - VALUE[a]);
  if (victim) {
    const x = { piece: ACC_THEIR[victim], next: ACC_THEIR[hits[0]] };
    return check ? (hits.length ? tr('забирає {piece} із шахом і нападає на {next}', x) : tr('забирає {piece} із шахом', x))
      : hits.length ? tr('забирає {piece} і нападає на {next}', x) : tr('забирає {piece}', x);
  }
  if (check) return hits.length ? tr('шах, а заразом напад на {piece}', { piece: ACC_THEIR[hits[0]] }) : tr('шах');
  if (hits.length >= 2) return hits[0] === hits[1] ? tr('вилка: напад одразу на дві фігури') : tr('вилка: напад одразу на {a} і {b}', { a: ACC_THEIR[hits[0]], b: ACC_THEIR[hits[1]] });
  // фігура стояла під боєм (її вигідно було забрати), а на новому полі - ні
  if (safe && t !== KING && !holds(p, m.from, me)) return t === PAWN ? tr('відводить пішака з-під удару') : tr('відводить фігуру з-під удару');
  if (hits.length) return tr('нападає на {piece}', { piece: ACC_THEIR[hits[0]] });
  if (p.ply < 24 && (t === KNIGHT || t === BISHOP) && (m.from >> 3) === (me === WHITE ? 0 : 7)) return tr('розвиває фігуру');
  if (p.ply < 20 && t === PAWN && [27, 28, 35, 36].includes(m.to)) return tr('займає центр');
  return '';
}
// той самий вигляд підказки в усіх вкладках: «Хід Кc3 – розвиває фігуру.»
const hintText = (p, m, score = null, book = false) => { const w = whyMove(p, m, score) || (book ? tr('так грали майстри') : ''); return tr('Хід {move}', { move: `<b>${san(p, m)}</b>` }) + (w ? ' – ' + w : '') + '.'; };
function insufficient(p) {
  const minors = [], other = [];
  for (let sq = 0; sq < 64; sq++) {
    const t = typeOf(p.board[sq]);
    if (!t || t === KING) continue;
    if (t === KNIGHT || t === BISHOP) minors.push(sq); else other.push(sq);
  }
  if (other.length) return false;
  if (minors.length <= 1) return true;
  // лише слони одного кольору полів
  return minors.every((sq) => typeOf(p.board[sq]) === BISHOP && ((sq >> 3) + (sq & 7)) % 2 === ((minors[0] >> 3) + (minors[0] & 7)) % 2);
}
function outcome(p) {
  if (!p.generate().length) return p.inCheck() ? { result: p.side === WHITE ? 'black' : 'white', reason: 'mate' } : { result: 'draw', reason: 'stalemate' };
  if (insufficient(p)) return { result: 'draw', reason: 'material' };
  if (p.half >= 100) return { result: 'draw', reason: 'fifty' };
  if (p.isRepetition()) return { result: 'draw', reason: 'repetition' };
  return null;
}

// --- фоновий тренер -------------------------------------------------------------------------
let W = null, wid = 0;
const pending = new Map();
function worker() {
  if (W) return W;
  W = new Worker(new URL('./train-worker.js?v=06b6c6b150a0', import.meta.url), { type: 'module' });
  W.onmessage = (e) => {
    const d = e.data, p = pending.get(d.id);
    if (!p) return;
    if (d.progress) { p.onProgress?.(d.progress, d.total); return; }
    pending.delete(d.id);
    if (d.error) p.reject(new Error(d.error)); else p.resolve(d);
  };
  W.onerror = () => { for (const p of pending.values()) p.reject(new Error('worker')); pending.clear(); W = null; };
  return W;
}
function ask(op, data = {}, onProgress = null) {
  return new Promise((resolve, reject) => {
    const id = ++wid;
    pending.set(id, { resolve, reject, onProgress });
    worker().postMessage({ id, op, ...data });
  });
}
function resetWorker() {
  W?.terminate(); W = null;
  for (const p of pending.values()) p.reject(new Error('cancel'));
  pending.clear();
}

// --- звук -------------------------------------------------------------------------------------
const soundOn = () => store.get('sound', true) !== false;
let actx = null;
function audio() {
  if (!actx) { const C = globalThis.AudioContext || globalThis.webkitAudioContext; if (!C) return null; try { actx = new C(); } catch { return null; } }
  if (actx.state === 'suspended' || actx.state === 'interrupted') actx.resume().catch(() => {});
  return actx;
}
for (const ev of ['pointerdown', 'pointerup', 'keydown']) addEventListener(ev, () => { if (soundOn()) audio(); }, { passive: true });
function knock(c, t, freq = 1500, gain = 0.45) {
  const n = Math.ceil(c.sampleRate * 0.05), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
  const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.1; g.gain.value = gain;
  src.connect(bp); bp.connect(g); g.connect(c.destination); src.start(t);
}
function bell(c, t, freq, gain = 0.09, len = 0.4) {
  const o = c.createOscillator(), g = c.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + len + 0.02);
}
function sound(kind) {
  if (!soundOn()) return;
  const c = audio();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + 0.005;
  if (kind === 'move') knock(c, t);
  else if (kind === 'capture') { knock(c, t, 1100, 0.6); knock(c, t + 0.045, 850, 0.3); }
  else if (kind === 'ok') { bell(c, t, 880, 0.07, 0.25); bell(c, t + 0.1, 1318.5, 0.08, 0.4); }
  else if (kind === 'bad') { bell(c, t, 330, 0.08, 0.3); bell(c, t + 0.12, 262, 0.08, 0.4); }
  else if (kind === 'end') { bell(c, t, 659.3); bell(c, t + 0.15, 784); bell(c, t + 0.3, 1046.5, 0.09, 0.7); }
  else if (kind === 'goal') { bell(c, t, 784, 0.07); bell(c, t + 0.12, 987.8, 0.07); bell(c, t + 0.24, 1174.7, 0.08); bell(c, t + 0.38, 1568, 0.09, 0.8); }
}
const moveSound = (p, m) => sound(p.board[m.to] || m.flag === 2 ? 'capture' : 'move');
const SOUND_ICON = {
  on: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  off: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
};
function renderSound() {
  const b = $('btn-sound'), on = soundOn();
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? tr('Звук увімкнено') : tr('Звук вимкнено'));
  b.querySelector('svg').innerHTML = on ? SOUND_ICON.on : SOUND_ICON.off;
}
$('btn-sound').onclick = () => { store.set('sound', !soundOn()); renderSound(); if (soundOn()) { audio(); setTimeout(() => sound('move'), 30); } };

// --- діалоги -----------------------------------------------------------------------------------
function askPromo(cands) {
  const box = $('promo-opts'), dlg = $('dlg-promo');
  box.innerHTML = '';
  return new Promise((resolve) => {
    for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) {
      const m = cands.find((x) => x.promo === pr);
      if (!m) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.innerHTML = pieceHtml(pr, board.pos.side); b.setAttribute('aria-label', NOM[pr]);
      b.onclick = () => { dlg.close(); resolve(m); };
      box.appendChild(b);
    }
    dlg.onclose = () => resolve(null);
    dlg.showModal();
  });
}
function confirmBox(title, text, yes) {
  const dlg = $('dlg-confirm');
  $('confirm-title').textContent = title; $('confirm-text').textContent = text; $('confirm-yes').textContent = yes;
  return new Promise((resolve) => {
    $('confirm-yes').onclick = () => { dlg.close(); resolve(true); };
    $('confirm-no').onclick = () => { dlg.close(); resolve(false); };
    dlg.onclose = () => resolve(false);
    dlg.showModal();
  });
}
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

// --- каркас сторінки ----------------------------------------------------------------------------
const pane = $('pane');
function status(main, event = '', cls = '') {
  const m = $('st-main');
  m.textContent = main; m.className = 'main' + (cls ? ' ' + cls : '');
  $('st-event').innerHTML = event;
}
const board = new Board($('board'), {
  mover: () => cur?.mover?.() ?? null,
  onMove: (m, o) => cur?.onMove?.(m, o),
  askPromo,
});
let cur = null;
// на телефоні вибір (вправа, тема, «Почати партію») буває нижче дошки: після нього показати дошку
function showBoard() {
  const el = document.querySelector('.play');
  if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
const sideName = (c) => (c === WHITE ? tr('білі') : tr('чорні'));
const strip = (id, html) => { const el = $(id); if (el.innerHTML !== html) el.innerHTML = html; };
const avatar = (c) => `<span class="ava" aria-hidden="true">${pieceHtml(KING, c)}</span>`;
const toolBtn = (act, label, icon, extra = '') => `<button class="tool${extra}" type="button" data-act="${act}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span class="lbl">${label}</span></button>`;
const ICON = {
  hint: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>', fwd: '<path d="M9 6l6 6-6 6"/>',
  again: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 3.5v5h5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  threat: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4"/>',
  flip: '<path d="M7 3.5v17M3.5 17 7 20.5l3.5-3.5M17 20.5v-17M13.5 7 17 3.5 20.5 7"/>',
  flag: '<path d="M5 21V3.5M5 4h12.5l-2.5 4.5 2.5 4.5H5"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
};
const onAct = (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) cur?.act?.(b.dataset.act, b);
};
for (const el of [pane, $('strip-top'), $('strip-bottom')]) el.addEventListener('click', onAct);
pane.addEventListener('change', (e) => { const b = e.target.closest('[data-set]'); if (b) cur?.set?.(b.dataset.set, b); });

const TAB_ORDER = ['puzzles', 'coach', 'endgame', 'progress'];
// дошка не потрібна на вкладці «Прогрес» і поки новачок обирає свій рівень
const noBoard = () => $('app').classList.toggle('hidden-board', T.tab === 'progress' || (T.tab === 'puzzles' && T.rating == null));
function setTab(name, { focus = false } = {}) {
  if (!MODES[name]) name = 'puzzles';
  cur?.leave?.();
  cur = MODES[name];
  T.tab = name; save();
  for (const t of document.querySelectorAll('.tab')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  }
  $('panel').setAttribute('aria-labelledby', 'tab-' + name);
  noBoard();
  $('status').hidden = name === 'progress';
  $('about').hidden = name !== 'progress' && T.rating != null;
  // повна адреса: на англійській сторінці є <base href="../">, і голий «#coach» вів би на головну гри
  try { history.replaceState(null, '', location.pathname + location.search + '#' + name); } catch { /* без адреси */ }
  board.clearMarks();
  cur.enter();
}
document.querySelector('.tabs').addEventListener('click', (e) => { const t = e.target.closest('.tab'); if (t) setTab(t.dataset.tab); });
document.querySelector('.tabs').addEventListener('keydown', (e) => {
  const i = TAB_ORDER.indexOf(T.tab);
  const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: 3 }[e.key];
  if (j == null) return;
  e.preventDefault();
  setTab(TAB_ORDER[(j + 4) % 4], { focus: true });
});

// --- теми задач ---------------------------------------------------------------------------------
// назва і коротке пояснення; TOPICS - теми, з яких можна тренуватися окремо (той самий список - у генераторі задач)
const THEME = {
  mateIn1: [tr('Мат у 1 хід'), tr('Хід, після якого королю нікуди подітися.')],
  mateIn2: [tr('Мат у 2 ходи'), tr('Шах чи тихий хід – і наступним ходом мат.')],
  mateIn3: [tr('Мат у 3 ходи'), tr('Довша матова атака: кожен хід – шах або неминуча загроза.')],
  mateIn4: [tr('Мат у 4 ходи'), ''], mateIn5: [tr('Мат у 5 ходів'), ''],
  hangingPiece: [tr('Незахищена фігура'), tr('Фігуру суперника ніщо не захищає – заберіть її.')],
  fork: [tr('Вилка'), tr('Одна фігура нападає одразу на дві – суперник урятує лише одну.')],
  pin: [tr('Зв’язка'), tr('Фігура не може піти: за нею стоїть цінніша фігура або король.')],
  skewer: [tr('Лінійний удар'), tr('Напад на цінну фігуру, за якою стоїть інша: перша відходить – другу забирають.')],
  discoveredAttack: [tr('Відкритий напад'), tr('Фігура відходить і відкриває напад іншої фігури, що стояла за нею.')],
  discoveredCheck: [tr('Відкритий шах'), tr('Фігура відходить – і шах дає фігура за нею.')],
  doubleCheck: [tr('Подвійний шах'), tr('Шах двома фігурами одразу: рятує лише хід королем.')],
  trappedPiece: [tr('Спіймана фігура'), tr('Фігурі суперника нікуди відступити – нападіть на неї.')],
  capturingDefender: [tr('Знищення захисника'), tr('Заберіть фігуру, яка захищає іншу фігуру чи важливе поле.')],
  deflection: [tr('Відволікання'), tr('Змусьте фігуру суперника піти з поля, яке вона мусить стерегти.')],
  attraction: [tr('Заманювання'), tr('Жертвою змусьте фігуру, часто короля, стати на погане поле.')],
  promotion: [tr('Перетворення пішака'), tr('Проведіть пішака в ферзі.')],
  advancedPawn: [tr('Просунутий пішак'), tr('Пішак за крок-два до перетворення вирішує партію.')],
  intermezzo: [tr('Проміжний хід'), tr('Замість очікуваного ходу спершу зробіть інший, із загрозою, на яку треба відповісти.')],
  defensiveMove: [tr('Захист'), tr('Знайдіть хід, що відбиває загрозу і не дає втратити матеріал.')],
  sacrifice: [tr('Жертва'), tr('Віддайте матеріал, щоб отримати більше: мат чи виграш фігури.')],
  quietMove: [tr('Тихий хід'), tr('Хід без шаху і взяття, який готує неминучу загрозу.')],
  xRayAttack: [tr('Рентген'), tr('Фігура діє крізь іншу фігуру на лінії.')],
  zugzwang: [tr('Цугцванг'), tr('Будь-який хід суперника погіршує його позицію.')],
  clearance: [tr('Звільнення лінії'), tr('Фігура звільняє поле чи лінію для іншої фігури.')],
  interference: [tr('Перекриття'), tr('Поставте фігуру між фігурою суперника і полем, яке вона захищає.')],
  exposedKing: [tr('Відкритий король'), tr('Король без прикриття пішаків – атакуйте його.')],
  kingsideAttack: [tr('Атака на короля'), ''], queensideAttack: [tr('Атака на ферзевому фланзі'), ''],
  attackingF2F7: [tr('Удар по f2 / f7'), tr('Найслабше поле на початку партії – поруч із королем, його захищає лише король.')],
  backRankMate: [tr('Мат по останній горизонталі'), tr('Король замкнений власними пішаками, і тура чи ферзь ставить мат на крайньому ряду.')],
  smotheredMate: [tr('Спертий мат'), tr('Кінь ставить мат королю, якого обступили власні фігури.')],
  anastasiaMate: [tr('Мат Анастасії'), ''], arabianMate: [tr('Арабський мат'), ''], bodenMate: [tr('Мат Бодена'), ''],
  doubleBishopMate: [tr('Мат двома слонами'), ''], epauletteMate: [tr('Еполетний мат'), ''], cornerMate: [tr('Мат у куті'), ''],
  enPassant: [tr('Взяття на проході'), ''], underPromotion: [tr('Перетворення не у ферзя'), ''], castling: [tr('Рокіровка'), ''],
  opening: [tr('Дебют'), ''], middlegame: [tr('Мідлшпіль'), ''],
  endgame: [tr('Ендшпіль'), tr('Мало фігур на дошці: важить кожен темп і кожен пішак.')],
  rookEndgame: [tr('Туровий ендшпіль'), ''], pawnEndgame: [tr('Пішаковий ендшпіль'), ''], queenEndgame: [tr('Ферзевий ендшпіль'), ''],
  bishopEndgame: [tr('Слоновий ендшпіль'), ''], knightEndgame: [tr('Кінний ендшпіль'), ''], queenRookEndgame: [tr('Ферзь і тура в ендшпілі'), ''],
};
const TOPICS = ['mateIn1', 'hangingPiece', 'mateIn2', 'fork', 'pin', 'backRankMate', 'skewer', 'discoveredAttack', 'doubleCheck',
  'trappedPiece', 'capturingDefender', 'deflection', 'attraction', 'promotion', 'defensiveMove', 'intermezzo', 'sacrifice',
  'mateIn3', 'smotheredMate', 'quietMove', 'zugzwang', 'endgame'];
const themeName = (k) => THEME[k]?.[0] ?? k;
function topicStat(k) { const s = T.themes[k]; return s && s[0] ? Math.round((100 * s[1]) / s[0]) : null; }

// ================================================================================================
// ЗАДАЧІ
// ================================================================================================
const BUCKET = new Map();
const VER = new URL(import.meta.url).searchParams.get('v') || '';
function loadBucket(b) {
  if (b < 0 || b >= BUCKETS) return Promise.resolve([]);
  if (!BUCKET.has(b)) {
    const url = new URL(`puzzles/p${String(b).padStart(2, '0')}.txt${VER ? '?v=' + VER : ''}`, import.meta.url);
    BUCKET.set(b, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then((t) => t.trim().split('\n').map(parseRow)).catch((e) => { BUCKET.delete(b); throw e; }));
  }
  return BUCKET.get(b);
}
function parseRow(raw) {
  const [id, fen, moves, rating, th] = raw.split('|');
  return { id, fen, moves: moves.split(' '), rating: Number(rating), themes: decodeThemes(th), raw };
}
// повторення помилок: уперше - за кілька хвилин (і після кількох інших задач), далі через 1, 3, 7 і 21 день
const REVIEW_DAYS = [5 / 1440, 1, 3, 7, 21];
// засвоєна задача лишається коротким записом {id, box, done, at}: злиття з акаунтом (train-merge.js) інакше повернуло б
// її копію; at - коли запис востаннє змінився, за ним злиття обирає свіжіший
const reviews = () => T.review.filter((x) => !x.done);
const dueReviews = () => reviews().filter((x) => x.due <= Date.now()).sort((a, b) => a.due - b.due);
function addReview(item) {
  const now = Date.now(), fresh = { ...item, box: 0, due: now + REVIEW_DAYS[0] * DAY, at: now };
  const i = T.review.findIndex((x) => x.id === item.id);
  if (i >= 0) T.review[i] = fresh; else T.review.push(fresh);
  T.review = trimReview(T.review);
}
// early - задача ще не мала повертатися (гравець сам відкрив «Мої помилки»): успіх розкладу не змінює
function reviewResult(item, win, early = false) {
  const i = T.review.findIndex((x) => x.id === item.id), r = T.review[i], now = Date.now();
  if (!r || r.done) return;
  if (!win) { r.box = 0; r.due = now + REVIEW_DAYS[0] * DAY; r.at = now; return; }
  if (early) return;
  r.box++; r.at = now;
  if (r.box >= REVIEW_DAYS.length) T.review[i] = { id: r.id, box: r.box, done: 1, at: now };     // засвоєно
  else r.due = now + REVIEW_DAYS[r.box] * DAY;
}
function rate(user, puzzle, score) {
  const K = T.n < 10 ? 60 : T.n < 40 ? 36 : 22;
  const E = 1 / (1 + 10 ** ((puzzle - user) / 400));
  return Math.max(400, Math.round(user + K * (score - E)));
}
function pushHist() {
  const d = day(), last = T.hist[T.hist.length - 1];
  if (last && last[0] === d) last[1] = T.rating; else T.hist.push([d, T.rating]);
  if (T.hist.length > 365) T.hist.shift();
}

const P = { mode: 'auto', theme: null, src: null, since: 0, early: false, woven: false, row: null, item: null, pos: null, sol: null, good: null, best: null, step: 0, me: WHITE,
  failed: false, hint: 0, shown: false, done: false, busy: false, repeat: false, delta: null, snaps: [], view: -1, msg: null, loading: false, err: false,
  tok: 0 };   // tok зростає з кожною новою задачею: пояснення чи показ рішення, що ще тривають, її не чіпають

async function pickPuzzle() {
  if (P.mode === 'review') {
    const due = dueReviews();
    if (due.length) return { item: due[0] };
    // ще не час, але гравець хоче повторити: найближча за розкладом (не та сама, що щойно)
    const ahead = reviews().filter((x) => x.id !== P.item?.id).sort((a, b) => a.due - b.due);
    if (ahead.length) return { item: ahead[0], early: true };
    P.mode = 'auto';
    P.msg = reviews().length ? tr('Інших помилок для повторення поки немає – далі звичайні задачі.') : tr('Помилок для повторення немає – далі звичайні задачі.');
  }
  // у звичайному потоці: задача, якій настав час повторення, з’являється після кількох нових
  if (P.mode === 'auto' && P.since >= 3) { const due = dueReviews(); if (due.length) return { item: due[0], woven: true }; }
  const target = T.rating + T.diff * 150 + Math.round((Math.random() - 0.5) * 80);
  const want = P.mode === 'theme' ? P.theme : null;
  const home = bucketOf(target);
  for (const spread of [0, 1, 2, 4, BUCKETS]) {
    const bs = [];
    for (let b = home - spread; b <= home + spread; b++) if (b >= 0 && b < BUCKETS) bs.push(b);
    const rows = (await Promise.all(bs.map(loadBucket))).flat().filter((r) => !T.seen[r.id] && (!want || r.themes.includes(want)));
    if (rows.length >= (spread < BUCKETS ? 3 : 1)) {
      rows.sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target));
      return { row: rows[Math.floor(Math.random() * Math.min(12, rows.length))] };
    }
  }
  // усе розв’язано: ще раз, але без рейтингу
  const rows = (await loadBucket(home)).filter((r) => !want || r.themes.includes(want));
  return { row: rows[Math.floor(Math.random() * rows.length)], again: true };
}

function snap(last = null) { P.snaps.push({ pos: P.pos.clone(), last }); P.view = -1; }
async function nextPuzzle() {
  const tok = ++P.tok;
  P.loading = true; P.err = false; board.clearMarks();
  renderPuzzlePane();
  let pick;
  try { pick = await pickPuzzle(); } catch { if (tok !== P.tok) return; P.loading = false; P.err = true; renderPuzzlePane(); showP(tr('Не вдалося завантажити задачі'), tr('Перевірте інтернет і спробуйте ще раз.'), 'bad'); return; }
  if (tok !== P.tok) return;               // поки завантажувалося, гравець попросив іншу
  P.loading = false;
  startPuzzle(pick);
}
const showP = (...a) => { if (onP()) status(...a); };
function startPuzzle(pick, { repeat = false } = {}) {
  const tok = ++P.tok;
  if (!repeat) {
    // звідки задача - для підпису над дошкою (режим міг змінитися, поки задача ще на дошці)
    P.src = pick.item ? 'review' : P.mode === 'theme' && P.theme ? 'theme:' + P.theme : 'auto';
    P.since = pick.item ? 0 : P.since + 1;
    P.early = !!pick.early; P.woven = !!pick.woven;
  }
  Object.assign(P, { row: pick.row ?? null, item: pick.item ?? null, step: 0, failed: false, hint: 0, shown: false, done: false, busy: false,
    repeat: repeat || !!pick.again, delta: null, snaps: [], view: -1, final: null });
  board.clearMarks();
  if (P.item && P.item.kind === 'g') {
    // власна помилка з розібраної партії: знайти кращий хід
    P.pos = fromFen(P.item.fen); P.sol = null; P.good = P.item.good; P.best = P.item.best; P.me = P.pos.side;
    snap();
    if (onP()) { board.orient = P.me; board.set(P.pos); puzzleTurnStatus(); renderPuzzlePane(); }
    return;
  }
  const row = pick.row ?? parseRow(P.item.raw);
  P.row = row;
  P.pos = fromFen(row.fen); P.sol = row.moves; P.good = null; P.me = P.pos.side ^ 8;
  if (!P.item && !P.repeat) { T.seen[row.id] = 1; trimSeen(); save(); }
  snap();
  if (onP()) { board.orient = P.me; board.set(P.pos); status(tr('Суперник ходить…'), ''); }
  P.busy = true;
  renderPuzzlePane();
  setTimeout(() => {
    if (tok !== P.tok) return;
    playSolutionMove('opp');
    P.busy = false;
    if (onP()) { puzzleTurnStatus(); renderPuzzlePane(); }
  }, onP() ? 650 : 0);
}
function trimSeen() {
  const k = Object.keys(T.seen);
  if (k.length > 6000) for (const id of k.slice(0, 1000)) delete T.seen[id];
}
const onP = () => cur === MODES.puzzles;
// задача на дошці, до якої гравець ще не торкався: ні ходу, ні підказки
const untouched = () => !!P.pos && !P.done && !P.failed && !P.hint && P.step <= (P.sol ? 1 : 0);
// покинути задачу, не зробивши жодного ходу, можна без штрафу; почату чи з підказкою - зараховуємо як нерозв’язану
function leavePuzzle() {
  if (!P.pos || P.done || P.failed || P.repeat || untouched() || P.busy) return;
  P.failed = true; puzzleResult(false);
  P.msg = (P.msg ? P.msg + ' ' : '') + tr('Попередню задачу зараховано як нерозв’язану: ви її вже почали.');
}
// хід розв’язку; якщо вкладка зараз інша - лише в стані задачі, без дошки і звуку
// знеособлений лічильник (cloud.countPlay): кожен вид вправ - раз за відкриття сторінки, партія з тренером - ще й коли дограна
const counted = new Set();
function countPlay(mode, level = 0, event = 'start') {
  const k = event === 'end' ? '' : mode;
  if (k && counted.has(k)) return;
  if (k) counted.add(k);
  cloud.countPlay?.(mode, { level, event });
}
function playSolutionMove(who) {
  const m = fromUci(P.pos, P.sol[P.step]);
  const vis = onP(), a = vis && animOf(P.pos, m, who);
  if (vis) moveSound(P.pos, m);
  P.pos.make(m); P.step++;
  snap({ from: m.from, to: m.to });
  if (vis) { board.set(P.pos, { last: m }); board.animate(a); }
}
function goalText() {
  if (P.item?.kind === 'g') return tr('Це позиція з вашої партії. Знайдіть хід, кращий за зіграний.');
  const th = P.row.themes;
  const n = [1, 2, 3, 4, 5].find((k) => th.includes('mateIn' + k));
  const made = Math.max(0, (P.step - 1) >> 1);          // скільки своїх ходів розв’язку вже зроблено
  if (n) {
    const left = n - made;
    if (made && left === 1) return tr('Залишився один хід – поставте мат.');
    if (made && left > 1) return tr('Продовжуйте: мат за {n} {moves}.', { n: left, moves: plural(left, ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
    return tr('Знайдіть мат за {n} {moves}.', { n, moves: plural(n, ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
  }
  if (made) return tr('Продовжуйте: знайдіть наступний сильний хід.');
  if (th.includes('equality')) return tr('Знайдіть хід, що рятує партію.');
  if (th.includes('defensiveMove')) return tr('Знайдіть найкращий захист.');
  return tr('Знайдіть найсильніше продовження.');
}
function puzzleTurnStatus() {
  if (P.done || !onP()) return;
  status(tr('Ваш хід: {side}', { side: sideName(P.me) }), goalText() + (P.msg ? ' ' + P.msg : ''));
  P.msg = null;
}

async function onPuzzleMove(m, { dragged }) {
  if (P.done || P.busy) return;
  countPlay('puzzles');
  const tok = P.tok, before = P.pos.clone();
  const uci = toUci(m), s = san(before, m);
  const a = animOf(P.pos, m, 'me', dragged);
  moveSound(P.pos, m);
  P.pos.make(m);
  const mate = P.pos.inCheck() && !P.pos.generate().length;
  const right = P.good ? P.good.includes(uci) || mate : uci === P.sol[P.step] || mate;
  board.clearMarks();
  board.marks.set(m.to, right ? 'ok' : 'bad');
  board.set(P.pos, { last: m });
  board.animate(a);
  if (right) {
    P.step++;
    snap({ from: m.from, to: m.to });
    if (P.good || mate || P.step >= P.sol.length) return puzzleSolved();
    status(tr('Так! Продовжуйте.'), tr('Зараз відповість суперник.'), 'ok');
    sound('ok');
    P.busy = true;
    await sleep(onP() ? 520 : 0);
    if (tok !== P.tok) return;
    board.marks.clear();
    playSolutionMove('opp');
    P.busy = false;
    puzzleTurnStatus();
    renderPuzzlePane();
    return;
  }
  // не той хід: зараховуємо невдачу (один раз), пояснюємо рушієм і повертаємо хід
  sound('bad');
  if (!P.failed) { P.failed = true; puzzleResult(false); }
  P.busy = true;
  status(tr('Не той хід: {move}', { move: s }), tr('Дивимося, що на це відповість суперник…'), 'bad');
  renderPuzzlePane();
  const t0 = performance.now();
  let why = '';
  try {
    // тренер може бути зайнятий розбором партії - тоді без пояснення, щоб не чекати
    const r = await Promise.race([ask('reply', { fen: toFen(P.pos), moves: [], budget: 40000 }), sleep(2500).then(() => ({}))]);
    if (r.move && onP() && tok === P.tok) {
      const rm = fromUci(P.pos, r.move);
      const rs = san(P.pos, rm), victim = P.pos.board[rm.to];
      board.arrows = [{ from: rm.from, to: rm.to, kind: 'threat' }];
      board.render();
      if (isMate(r.score) && r.score > 0) why = mateIn(r.score) <= 1 ? tr('Суперник відповідає {move} – і ставить мат.', { move: `<b>${rs}</b>` })
        : tr('Суперник відповідає {move} – і ставить мат за {n} {moves}.', { move: `<b>${rs}</b>`, n: mateIn(r.score), moves: plural(mateIn(r.score), ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
      else if (victim && r.score > 150) why = tr('Суперник відповідає {move} і забирає {piece}.', { move: `<b>${rs}</b>`, piece: ACC_YOUR[typeOf(victim)] });
      else if (r.score > 150) why = tr('Суперник відповідає {move} – і перевага в нього.', { move: `<b>${rs}</b>` });
    }
  } catch { /* без пояснення */ }
  if (onP()) await sleep(Math.max(0, 1500 - (performance.now() - t0)));
  if (tok !== P.tok) return;
  P.pos.unmake();
  P.busy = false;
  if (!onP()) return;
  board.clearMarks();
  board.set(P.pos, { last: P.snaps[P.snaps.length - 1].last });
  status(tr('Не той хід: {move}', { move: s }), (why ? why + ' ' : '') + tr('Спробуйте ще раз або відкрийте рішення.'), 'bad');
  renderPuzzlePane();
}
function puzzleResult(win) {
  if (P.repeat) return;                    // повтор уже пройденої задачі - без балів і без змін у рейтингу
  T.tried++;
  if (win) T.solved++;
  addDay(1);
  if (P.item) { reviewResult(P.item, win, P.early); save(); return; }
  const before = T.rating;
  T.rating = rate(T.rating, P.row.rating, win ? 1 : 0); T.n++;
  P.delta = T.rating - before;
  pushHist();
  T.rh.push(T.rating);
  if (T.rh.length > 60) T.rh.shift();
  for (const k of P.row.themes) if (THEME[k]) { const s = T.themes[k] ?? (T.themes[k] = [0, 0]); s[0]++; if (win) s[1]++; }
  if (!win) addReview({ id: P.row.id, kind: 'p', raw: P.row.raw });
  save();
}
function puzzleSolved() {
  P.done = true;
  const clean = !P.failed && !P.hint && !P.shown;
  if (!P.failed) puzzleResult(clean);
  if (onP() && !P.shown) sound(clean ? 'end' : 'ok');
  const themes = (P.row?.themes ?? []).filter((k) => THEME[k] && !/^(mate|crushing|advantage|equality|opening|middlegame)$/.test(k));
  let ev = '';
  if (P.delta != null) ev += tr('Рейтинг: {r} ({d}).', { r: T.rating, d: (P.delta >= 0 ? '+' : '') + P.delta }) + ' ';
  if (P.row && !P.item) ev += tr('Складність задачі: {r}.', { r: P.row.rating }) + ' ';
  if (P.repeat) { /* повтор - без змін у рейтингу */ }
  else if (P.item) ev += clean ? (P.early ? tr('Добре! За розкладом ця задача ще повернеться.') : tr('Повторення зараховано.')) + ' ' : tr('Задача повернеться через кілька хвилин.') + ' ';
  else if (!clean) ev += (P.mode === 'auto' ? tr('Задачу додано до «Мої помилки»: вона повернеться через кілька задач.') : tr('Задачу додано до «Мої помилки».')) + ' ';
  const line = solutionLine();
  if (line) ev += '<br>' + tr('Рішення: {line}', { line: `<b>${line}</b>` });
  if (themes.length) ev += '<br>' + themes.slice(0, 3).map((k) => `<b>${themeName(k)}</b>${THEME[k][1] ? ' – ' + THEME[k][1] : ''}`).join('<br>');
  P.final = [clean ? tr('Розв’язано!') : P.shown ? tr('Ось рішення') : P.failed ? tr('Розв’язано, але з помилкою') : tr('Розв’язано з підказкою'), ev, clean ? 'ok' : ''];
  showP(...P.final);
  renderPuzzlePane();
  setTimeout(() => pane.querySelector('[data-act="next"]')?.focus({ preventScroll: true }), 0);
}
// рішення текстом: «1.Тc7+ Кb6 2.Т:c4» (перший хід задачі - суперника, він до рішення не входить)
function solutionLine() {
  if (P.item?.kind === 'g') { const m = fromUci(fromFen(P.item.fen), P.item.best); return m ? san(fromFen(P.item.fen), m) : ''; }
  const r = P.row;
  if (!r) return '';
  const p = fromFen(r.fen), m0 = fromUci(p, r.moves[0]);
  if (!m0) return '';
  p.make(m0);
  let s = '';
  r.moves.slice(1).forEach((u, i) => {
    const m = fromUci(p, u);
    if (!m) return;
    const no = 1 + (p.ply >> 1);
    s += (p.side === WHITE ? `${no}.` : i === 0 ? `${no}…` : '') + san(p, m) + ' ';
    p.make(m);
  });
  return s.trim();
}
function expectedMove() {
  if (P.good) return fromUci(P.pos, P.best);
  return fromUci(P.pos, P.sol[P.step]);
}
// у матовій задачі - скільки ходів до мату лишилося (як оцінка), щоб підказка казала про мат, а не про взятого дорогою пішака
function puzzleMate() {
  const n = !P.good && [1, 2, 3, 4, 5].find((k) => P.row?.themes.includes('mateIn' + k));
  const left = n ? n - Math.max(0, (P.step - 1) >> 1) : 0;
  return left > 0 ? MATE - (2 * left - 1) : null;
}
function puzzleHint() {
  if (P.done || P.busy) return;
  const m = expectedMove();
  if (!m) return;
  P.hint++;
  board.clearMarks();
  if (P.hint === 1) { board.focus.add(m.from); status(tr('Підказка'), tr('Ходить ця фігура. Куди?')); }
  else { board.arrows = [{ from: m.from, to: m.to, kind: 'hint' }]; status(tr('Підказка'), hintText(P.pos, m, puzzleMate())); }
  board.render();
  renderPuzzlePane();
}
async function puzzleShow() {
  if (P.done || P.busy) return;
  P.shown = true;
  if (!P.failed) { P.failed = true; puzzleResult(false); }
  board.clearMarks();
  if (P.good) {
    const m = fromUci(P.pos, P.best);
    board.arrows = [{ from: m.from, to: m.to, kind: 'best' }];
    board.render();
    P.done = true;
    P.final = [tr('Ось рішення'), hintText(P.pos, m) + (P.repeat ? '' : ' ' + tr('Задача повернеться через кілька хвилин.')), ''];
    status(...P.final);
    renderPuzzlePane();
    return;
  }
  P.busy = true;
  renderPuzzlePane();
  const tok = P.tok;
  while (P.step < P.sol.length) {
    const mine = P.pos.side === P.me;
    playSolutionMove(mine ? 'me' : 'opp');
    if (onP()) {
      board.marks.clear();
      if (mine) board.marks.set(P.snaps[P.snaps.length - 1].last.to, 'best');
      board.render();
      status(tr('Ось рішення'), '');
      await sleep(800);
      if (tok !== P.tok) return;
    }
  }
  P.busy = false;
  puzzleSolved();
}
function puzzleView(i) {
  if (!P.done || !P.snaps.length) return;
  P.view = Math.max(0, Math.min(P.snaps.length - 1, i));
  const s = P.snaps[P.view];
  board.clearMarks();
  board.set(s.pos, { last: s.last });
  renderPuzzlePane();
}

// один рядок над дошкою: рейтинг, звідки задача, ціль дня в балах (другого рядка немає - дошка не стрибає)
function goalPill() {
  const n = today(), done = n >= T.goal, st = streak();
  const pct = Math.min(100, Math.round((100 * n) / T.goal));
  return `<span class="day${done ? ' done' : ''}" title="${tr('Ціль дня в балах: задача – 1, вправа на ендшпіль – 3, партія з тренером – до 5.')}">`
    + `<span class="lbl">${done ? tr('Ціль дня виконано') : tr('Ціль дня')}</span> <b>${n}/${T.goal}</b>${st ? ` <span class="st" title="${tr('Серія: дні поспіль із виконаною ціллю')}">· ${st}&thinsp;${tr('дн.')}</span>` : ''}`
    + `<span class="goal" aria-hidden="true"><i style="width:${pct}%"></i></span></span>`;
}
function puzzleStrips() {
  strip('strip-bottom', '');
  if (T.rating == null) { strip('strip-top', ''); return; }
  const src = P.item ? (P.woven ? tr('Повторення помилки') : tr('Мої помилки'))
    : P.src?.startsWith('theme:') ? tr('Тема: {t}', { t: themeName(P.src.slice(6)) }) : tr('Під ваш рівень');
  strip('strip-top', `<span class="pill gold" title="${tr('Ваш рейтинг у задачах')}">${tr('Рейтинг')} ${T.rating}</span>`
    + (P.done && P.row && !P.item ? `<span class="pill" title="${tr('Складність задачі за рейтингом Lichess')}">${tr('Складність')} ${P.row.rating}</span>` : '')
    + `<span class="who sub${P.done ? ' opt' : ''}">${src}</span>` + goalPill());
}
function renderPuzzlePane() {
  if (cur !== MODES.puzzles) return;
  puzzleStrips();
  if (T.rating == null) {
    pane.innerHTML = `<section class="card good"><h2>${tr('Підберемо задачі під вас')}</h2><p>${tr('Як ви зараз граєте? Рейтинг сам підлаштується за 10–15 задач.')}</p>
      <div class="chips">${[[600, tr('Тільки вчуся'), tr('знаю, як ходять фігури')], [900, tr('Граю для себе'), tr('інколи програю фігуру')], [1200, tr('Граю впевнено'), tr('бачу прості удари')], [1500, tr('Граю в клубі'), tr('є розряд чи рейтинг')]]
        .map(([r, a, b]) => `<button class="chip" type="button" data-act="level" data-r="${r}">${a}<small>${b}</small></button>`).join('')}</div></section>`;
    status(tr('Ласкаво просимо до тренування'), tr('Почніть із задач: оберіть, як ви граєте.'));
    return;
  }
  if (P.err) { pane.innerHTML = `<button class="btn primary wide" type="button" data-act="next">${tr('Спробувати ще раз')}</button>`; return; }
  const inReview = reviews().length;
  let tools;
  if (P.done) {
    const n = P.snaps.length, v = P.view < 0 ? n - 1 : P.view;
    tools = toolBtn('prev', tr('Назад'), ICON.prev) + toolBtn('fwd', tr('Вперед'), ICON.fwd) + toolBtn('again', tr('Ще раз'), ICON.again) + toolBtn('next', tr('Далі'), ICON.next, ' next');
    tools = tools.replace('data-act="prev"', `data-act="prev"${v <= 0 ? ' disabled' : ''}`).replace('data-act="fwd"', `data-act="fwd"${v >= n - 1 ? ' disabled' : ''}`);
  } else {
    const dis = P.busy || P.loading || !P.pos ? ' disabled' : '';
    tools = toolBtn('hint', P.hint ? tr('Ще підказка') : tr('Підказка'), ICON.hint).replace('data-act="hint"', `data-act="hint"${dis || (P.hint >= 2 ? ' disabled' : '')}`)
      + toolBtn('show', tr('Рішення'), ICON.eye).replace('data-act="show"', `data-act="show"${dis}`)
      + toolBtn('skip', tr('Інша задача'), ICON.next).replace('data-act="skip"', `data-act="skip"${dis}`);
  }
  const modeChips = `<div class="chips" role="group" aria-label="${tr('Які задачі')}">
      <button class="chip" type="button" data-act="mode" data-v="auto" aria-pressed="${P.mode === 'auto'}">${tr('Під мій рівень')}</button>
      <button class="chip" type="button" data-act="mode" data-v="theme" aria-pressed="${P.mode === 'theme'}">${tr('За темою')}</button>
      <button class="chip" type="button" data-act="mode" data-v="review" aria-pressed="${P.mode === 'review'}">${tr('Мої помилки')}${inReview ? ` (${inReview})` : ''}</button></div>`;
  const diff = `<div class="chips" role="group" aria-label="${tr('Складність')}">${[[-1, tr('Легше')], [0, tr('Звичайні')], [1, tr('Складніше')]]
    .map(([v, l]) => `<button class="chip" type="button" data-act="diff" data-v="${v}" aria-pressed="${T.diff === v}">${l}</button>`).join('')}</div>`;
  const picking = P.mode === 'theme' && (P.pickTopic || !P.theme);
  const topics = picking ? `<div class="topics">${TOPICS.map((k) => {
    const s = topicStat(k);
    return `<button class="topic" type="button" data-act="topic" data-v="${k}" aria-pressed="${P.theme === k}"><b>${themeName(k)}</b><span>${s == null ? tr('ще не пробували') : tr('розв’язано {p} %', { p: s })}</span></button>`;
  }).join('')}</div>` : '';
  pane.innerHTML = `<div class="toolbar">${tools}</div>
    <section class="card"><h3>${tr('Які задачі')}</h3>${modeChips}${picking ? `<p>${tr('Оберіть тему – далі задачі лише на неї.')}</p>` : ''}${topics}`
    + (P.mode === 'theme' && !picking ? `<p class="row"><span>${tr('Тема: {t}', { t: `<b>${themeName(P.theme)}</b>` })}${THEME[P.theme]?.[1] ? ' – ' + THEME[P.theme][1] : ''}</span> <button class="btn" type="button" data-act="mode" data-v="theme">${tr('Змінити тему')}</button></p>` : '')
    + `${P.mode !== 'review' ? diff : ''}</section>`;
}

const PUZZLES = {
  enter() {
    board.orient = P.me;
    if (P.loading) { renderPuzzlePane(); status(tr('Завантаження…'), ''); return; }
    if (T.rating == null) { board.set(fromFen(START)); renderPuzzlePane(); return; }
    if (P.pos) {
      const s = P.view >= 0 ? P.snaps[P.view] : null;
      board.set(s ? s.pos : P.pos, { last: s ? s.last : P.snaps[P.snaps.length - 1]?.last });
      if (P.done && P.final) status(...P.final); else puzzleTurnStatus();
      renderPuzzlePane();
      return;
    }
    nextPuzzle();
  },
  mover() { return !P.done && !P.busy && !P.loading && P.pos && P.view < 0 ? P.me : null; },
  onMove: onPuzzleMove,
  act(a, el) {
    if (a === 'level') { T.rating = Number(el.dataset.r); T.hist = [[day(), T.rating]]; T.rh = [T.rating]; setting(); save(); $('about').hidden = true; noBoard(); nextPuzzle(); }
    else if (a === 'next' || a === 'skip') {
      if (a === 'skip') leavePuzzle();
      nextPuzzle();
    } else if (a === 'hint') puzzleHint();
    else if (a === 'show') puzzleShow();
    else if (a === 'again') startPuzzle({ row: P.item?.kind === 'g' ? null : P.row, item: P.item }, { repeat: true });
    else if (a === 'prev') puzzleView((P.view < 0 ? P.snaps.length - 1 : P.view) - 1);
    else if (a === 'fwd') puzzleView((P.view < 0 ? P.snaps.length - 1 : P.view) + 1);
    else if (a === 'mode') {
      const v = el.dataset.v;
      if (v === 'theme') { P.mode = 'theme'; P.pickTopic = true; renderPuzzlePane(); pane.querySelector('[data-act="topic"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
      if (v === 'review' && !reviews().length) {
        status(tr('Помилок для повторення поки немає'), tr('Задачі, які не вдалося розв’язати з першої спроби, з’являться тут і повертатимуться, доки не закріпляться: через кілька хвилин, потім через 1, 3, 7 і 21 день.'));
        return;
      }
      if (v === 'review' && !dueReviews().length) P.msg = tr('Час повторення ще не настав – повторюємо наперед.');
      P.mode = v; renderPuzzlePane();
      if (P.done || !P.pos || v === 'review' || (v === 'auto' && P.src !== 'auto' && untouched())) { if (v === 'review') leavePuzzle(); nextPuzzle(); }
    } else if (a === 'topic') { leavePuzzle(); P.mode = 'theme'; P.theme = el.dataset.v; P.pickTopic = false; nextPuzzle(); showBoard(); }
    else if (a === 'diff') {
      const v = Number(el.dataset.v), changed = v !== T.diff;
      T.diff = v; setting(); save(); renderPuzzlePane();
      if (changed && untouched()) nextPuzzle();          // задачу ще не почато - одразу дати таку, як просили
    }
  },
};
function weakestTopic() {
  let best = null, low = 101;
  for (const k of TOPICS) { const s = T.themes[k]; if (!s || s[0] < 3) continue; const p = (100 * s[1]) / s[0]; if (p < low) { low = p; best = k; } }
  return best;
}

// ================================================================================================
// ГРА З ТРЕНЕРОМ
// ================================================================================================
const C = { pos: null, an: new Map(), anv: new Map(), book: new Map(), gen: 0, busy: false, hint: 0, warn: null, view: null, tbv: null, reviewing: null, note: '',
  bookHtml: '', outBook: false, lastEval: null };
const G = () => T.game;
const recLevel = () => { const r = T.rating ?? 900; return r < 700 ? 1 : r < 900 ? 2 : r < 1100 ? 3 : r < 1300 ? 4 : r < 1500 ? 5 : r < 1700 ? 6 : 7; };
const levelName = (l) => tr(LEVELS[l]?.name ?? '');
// аналіз позиції перед півходом ply (кеш за номером півходу; після повернення ходу дальші записи скидаються)
function analysis(ply) {
  const g = G();
  if (!C.an.has(ply)) {
    const pr = ask('analyse', { fen: g.fen, moves: g.moves.slice(0, ply), budget: 60000 }).catch(() => null).then((r) => {
      // запис ще той самий (не скинутий поверненням ходу) - тоді й результат для цієї позиції
      if (r && G() === g && C.an.get(ply) === pr) { C.anv.set(ply, r); if (ply % 2 === (g.me === WHITE ? 0 : 1)) C.lastEval = { ply, score: r.score }; }
      return r;
    });
    C.an.set(ply, pr);
  }
  return C.an.get(ply);
}
function forgetFrom(ply) {
  for (const m of [C.an, C.anv, C.book]) for (const k of [...m.keys()]) if (k > ply) m.delete(k);
  if (C.lastEval && C.lastEval.ply > ply) C.lastEval = null;
}
function bookAt(ply) {
  const g = G();
  if (ply >= 30) return Promise.resolve([]);
  if (!C.book.has(ply)) C.book.set(ply, ask('book', { fen: g.fen, moves: g.moves.slice(0, ply) }).then((r) => r.moves).catch(() => []));
  return C.book.get(ply);
}
// усе, що стосується поточної партії на сторінці (позиція, кеш аналізу, попередження, розбір), - спочатку
function coachReset() {
  Object.assign(C, { pos: null, an: new Map(), anv: new Map(), book: new Map(), gen: C.gen + 1, busy: false, hint: 0, warn: null, view: null, tbv: null,
    reviewing: null, note: '', bookHtml: '', outBook: false, lastEval: null, orient: null });
}
function coachStart(level, color) {
  if (pending.size) resetWorker();         // скасувати розбір чи аналіз попередньої партії
  const me = color === 'r' ? (Math.random() < 0.5 ? WHITE : BLACK) : color === 'b' ? BLACK : WHITE;
  T.game = { fen: START, moves: [], me, level, hints: 0, warns: 0, undos: 0, takebacks: [], over: null, review: null, started: Date.now() };
  T.level = level; T.color = color; setting();
  coachReset();
  C.pos = fromFen(START); board.orient = me; C.orient = me;
  save();
  coachTurn();
}
function coachTurn() {
  const g = G();
  save();
  board.clearMarks();
  board.set(C.pos, { last: lastMove() });
  const out = outcome(C.pos);
  if (out) { coachFinish(out); return; }
  if (C.pos.side !== g.me) coachEngine();
  else coachUserTurn();
}
function lastMove() {
  const g = G();
  if (!g?.moves.length) return null;
  const p = posFrom(g.fen, g.moves.slice(0, -1));
  const m = fromUci(p, g.moves[g.moves.length - 1]);
  return m && { from: m.from, to: m.to };
}
async function coachEngine() {
  const g = G(), gen = ++C.gen;
  C.busy = true;
  status(tr('Машина думає…'), C.note);
  renderCoachPane();
  const t0 = performance.now();
  let r;
  try { r = await ask('play', { fen: g.fen, moves: g.moves, level: g.level, seed: rand() }); } catch { if (gen === C.gen) { C.busy = false; status(tr('Тренер не відповідає'), tr('Оновіть сторінку – партія збережена.'), 'bad'); } return; }
  await sleep(Math.max(0, 380 - (performance.now() - t0)));
  if (gen !== C.gen || cur !== MODES.coach) { if (gen === C.gen) C.busy = false; return; }
  const m = fromUci(C.pos, r.move);
  const a = animOf(C.pos, m, 'opp');
  moveSound(C.pos, m);
  C.pos.make(m); g.moves.push(r.move);
  C.busy = false;
  coachTurn();
  board.animate(a);
}
function coachUserTurn() {
  const g = G(), ply = g.moves.length;
  C.hint = 0;
  const an = analysis(ply);
  status(tr('Ваш хід'), C.note);
  renderCoachPane();
  if (T.coach.book) bookAt(ply).then(() => { if (G() === g && g.moves.length === ply && cur === MODES.coach) renderCoachPane(); });
  if (T.coach.warn && ply >= 2) spotChance(g, ply, an);
}
// суперник помилився: оцінка для вас після його ходу різко зросла порівняно з тією, що була після вашого ходу
async function spotChance(g, ply, an) {
  const prev = C.anv.get(ply - 2);
  const mine = prev?.scores.find((x) => x[0] === g.moves[ply - 2])?.[1];
  if (mine == null || isMate(mine)) return;
  const a = await an;
  if (!a || G() !== g || g.moves.length !== ply || cur !== MODES.coach || C.busy || C.warn || C.hint) return;
  if (a.score < 150 || wc(a.score) - wc(mine) < 0.3) return;
  const p = posFrom(g.fen, g.moves.slice(0, ply - 1)), om = fromUci(p, g.moves[ply - 1]);
  if (!om) return;
  const text = isMate(a.score) ? tr('Суперник помилився: {move}. Тепер у вас є мат – знайдіть його!', { move: `<b>${san(p, om)}</b>` })
    : tr('Суперник помилився: {move}. Подивіться уважно, як цим скористатися!', { move: `<b>${san(p, om)}</b>` });
  C.note = (C.note ? C.note + '<br>' : '') + text;
  status(tr('Ваш хід'), C.note, 'ok');
}
// якість ходу за оцінками найкращого і зіграного - одна для попередження під час партії і для розбору після неї.
// Груба помилка - справжня біда: суперник отримує мат; позиція різко погіршилась і стала поганою; або хід просто
// віддає матеріал (від 2,5 пішака) - навіть коли перевага велика: новачкові це однаково треба побачити.
// was - оцінка після вашого попереднього ходу: якщо ви й так попереду більш ніж на ферзя і нічого не втратили, то не взяти
// ще більше - не помилка. Далі - за втратою виграшних шансів: 0.2 і більше - помилка, 0.1 - неточність
function quality(best, mine, was = null) {
  const d = Math.max(0, wc(best) - wc(mine)), loss = best - mine;
  const enough = mine >= 900 && was != null && !isMate(was) && mine >= was - 100;
  const blunder = (mine < -MATE + 300 && best > -MATE + 300) || (d >= 0.3 && loss >= 250 && mine < 300) || (!isMate(best) && !isMate(mine) && loss >= 250 && !enough);
  return { d, q: blunder ? 'bl' : d >= 0.2 ? 'mi' : d >= 0.1 ? 'in' : null };
}
function judge(a, uci) {
  if (!a || !a.scores.length) return null;
  const best = a.scores[0][1];
  const mine = (a.scores.find((x) => x[0] === uci) ?? [null, best])[1];
  const x = quality(best, mine);
  return {
    d: x.d, best, mine, bestMove: a.best, blunder: x.q === 'bl',
    only: uci === a.best && a.scores.length > 1 && a.scores[1][1] <= best - 150 && best > -300 && best < MATE - 300,
  };
}
const warnStatus = () => (C.warn.miss ? status(tr('Ви пропускаєте нагоду'), tr('Поверніть хід і пошукайте сильніший або грайте далі.'), 'bad')
  : status(tr('Обережно: груба помилка'), tr('Поверніть хід або грайте далі.'), 'bad'));
async function onCoachMove(m, { dragged }) {
  const g = G();
  if (!g || g.over || C.busy || C.warn) return;
  countPlay('coach', g.level);
  const ply = g.moves.length, before = C.pos.clone();
  const uci = toUci(m), s = san(before, m);
  const a = animOf(C.pos, m, 'me', dragged);
  moveSound(C.pos, m);
  C.pos.make(m); g.moves.push(uci);
  save();                                  // одразу: інакше синхронізація в цю мить узяла б партію з акаунта, ще без цього ходу
  board.clearMarks();
  board.set(C.pos, { last: m });
  board.animate(a);
  C.note = '';
  status(tr('Машина думає…'), '');
  renderCoachPane();
  const gen = ++C.gen;
  // ходи майстрів - що порадити після ходу (з назвою ходу: повідомлення живе й під час наступного «Ваш хід»)
  const book = T.coach.book ? await Promise.race([bookAt(ply), sleep(60).then(() => null)]) : null;
  if (book?.length) {
    const total = book.reduce((x, y) => x + y[1], 0), hit = book.find((x) => x[0] === uci);
    C.note = hit ? tr('{move} – хід майстрів: так грали в {p} % партій.', { move: `<b>${s}</b>`, p: Math.max(1, Math.round((100 * hit[1]) / total)) })
      : tr('Замість {move} майстри тут частіше грали {moves}.', { move: `<b>${s}</b>`, moves: book.slice(0, 2).map((x) => `<b>${sanUci(before, x[0])}</b>`).join(tr(' або ')) });
  }
  if (gen !== C.gen || cur !== MODES.coach) return;
  if (T.coach.warn && !outcome(C.pos)) {
    C.busy = true;
    const slow = setTimeout(() => { if (gen === C.gen) status(tr('Тренер дивиться на ваш хід…'), ''); }, 250);
    const an = await analysis(ply);
    clearTimeout(slow);
    if (gen !== C.gen) return;
    const v = judge(an, uci);
    // позиція не гірша, ніж після вашого попереднього ходу: ви нічого не втрачаєте, а лише не помічаєте помилки суперника
    const was = v?.blunder && ply >= 2 && v.mine > -MATE + 300 ? (await analysis(ply - 2))?.scores.find((x) => x[0] === g.moves[ply - 2])?.[1] : null;
    if (gen !== C.gen) return;
    const miss = was != null && !isMate(was) && v.mine >= was - 100;
    if (v?.blunder && quality(v.best, v.mine, was).q === 'bl') {
      let text = '';
      if (miss) text = v.best > MATE - 300 ? tr('Суперник щойно помилився, і тут є мат. Після {mine} нагода мине.', { mine: `<b>${s}</b>` })
        : tr('Суперник щойно помилився, і тут є хід, що дає велику перевагу. Після {mine} нагода мине.', { mine: `<b>${s}</b>` });
      else try {
        const r = await ask('reply', { fen: g.fen, moves: g.moves, budget: 40000 });
        if (gen !== C.gen) return;
        if (r.move) {
          const rm = fromUci(C.pos, r.move), rs = san(C.pos, rm), victim = C.pos.board[rm.to];
          board.arrows = [{ from: rm.from, to: rm.to, kind: 'bad' }];
          board.render();
          if (r.score > MATE - 300) text = mateIn(r.score) <= 1 ? tr('Після {mine} суперник ставить мат: {move}.', { mine: `<b>${s}</b>`, move: `<b>${rs}</b>` })
            : tr('Після {mine} суперник починає матову атаку: {move}, мат за {n} {moves}.', { mine: `<b>${s}</b>`, move: `<b>${rs}</b>`, n: mateIn(r.score), moves: plural(mateIn(r.score), ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
          else if (v.best > MATE - 300) text = tr('Тут був мат, а після {mine} його вже немає.', { mine: `<b>${s}</b>` });
          else if (victim) {
            text = tr('Після {mine} суперник забирає {piece}: {move}.', { mine: `<b>${s}</b>`, piece: ACC_YOUR[typeOf(victim)], move: `<b>${rs}</b>` });
            // втрата значно більша за взяту фігуру (пастка Блекберна: пішак g2, а далі мат) - пояснюємо й те, що буде потім
            if (v.best - v.mine > 100 * VALUE[typeOf(victim)] + 150) {
              const e = await explainReply(g, r.move);
              if (gen !== C.gen) return;
              const a = e.targets[0], next = e.mate ?? (e.lost && VALUE[e.lost.t] > VALUE[PAWN] ? e.lost : null);
              if (e.check && a) text += ' ' + tr('Це шах і водночас напад на {piece}.', { piece: ACC_YOUR[a] });
              else if (a) text += ' ' + tr('Водночас це напад на {piece}.', { piece: ACC_YOUR[a] });
              if (e.mate) text += ' ' + tr('А далі – матова атака: {move}, мат за {n} {moves}.', { move: `<b>${e.mate.san}</b>`, n: e.mate.n, moves: plural(e.mate.n, ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
              else if (next) text += ' ' + tr('А далі суперник забирає ще й {piece}: {cap}.', { piece: ACC_YOUR[next.t], cap: `<b>${next.san}</b>` });
              if (next) { board.arrows.push({ from: next.from, to: next.to, kind: 'threat' }); board.render(); }
            }
          }
          else {
            const e = await explainReply(g, r.move);
            if (gen !== C.gen) return;
            const mine = `<b>${s}</b>`, move = `<b>${rs}</b>`, cap = e.lost && `<b>${e.lost.san}</b>`, [a, b] = e.targets;
            const next = e.mate ?? e.lost;
            if (next) { board.arrows.push({ from: next.from, to: next.to, kind: 'threat' }); board.render(); }
            if (e.mate) text = tr('Після {mine} суперник відповідає {move}, а далі – матова атака: {cap}, мат за {n} {moves}.', { mine, move, cap: `<b>${e.mate.san}</b>`, n: e.mate.n, moves: plural(e.mate.n, ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
            else if (e.check && a && e.lost?.t === a) text = tr('Після {mine} суперник відповідає {move} – шах і водночас напад на {piece}. Поки ви захищаєтеся від шаху, суперник забере {taken}: {cap}.', { mine, move, piece: ACC_YOUR[a], taken: (en ? ACC_YOUR : ACC_THEIR)[a], cap });
            else if (!e.check && b && e.lost && a === b) text = tr('Після {mine} суперник відповідає {move} – вилка: напад одразу на {both}. Обох не врятувати: {cap}.', { mine, move, both: ACC_BOTH[a], cap });
            else if (!e.check && b && e.lost && [a, b].includes(e.lost.t)) text = tr('Після {mine} суперник відповідає {move} – вилка: напад одразу на {a} і {b}. Обидві фігури не врятувати: {cap}.', { mine, move, a: ACC_YOUR[a], b: ACC_YOUR[b], cap });
            else if (e.lost) text = tr('Після {mine} суперник відповідає {move}, а далі забирає {piece}: {cap}.', { mine, move, piece: ACC_YOUR[e.lost.t], cap });
            else if (e.check && a) text = tr('Після {mine} суперник відповідає {move} – шах і водночас напад на {piece}.', { mine, move, piece: ACC_YOUR[a] });
            else if (a) text = tr('Після {mine} суперник відповідає {move} і нападає на {piece}.', { mine, move, piece: ACC_YOUR[a] });
            else text = tr('Після {mine} суперник відповідає {move}, і ваша позиція різко погіршується.', { mine, move });
          }
        }
      } catch { if (gen !== C.gen) return; }
      if (cur !== MODES.coach) { C.busy = false; C.gen++; return; }
      g.warns++;
      C.warn = { miss, text: text || tr('Після {mine} позиція різко погіршується.', { mine: `<b>${s}</b>` }) };
      C.busy = false;
      sound('bad');
      warnStatus();
      renderCoachPane();
      save();
      return;
    }
    if (v?.only && !before.inCheck() && !before.board[m.to] && !C.note) C.note = tr('{move} – єдиний сильний хід, знайдено!', { move: `<b>${s}</b>` });
    C.busy = false;
  }
  coachTurn();
}
// чим небезпечна відповідь суперника, яка сама нічого не бере: шах, на що нападає фігура, що походила,
// і що забирає суперник далі за продовженням машини (кілька коротких пошуків, до першого взяття чи мату)
async function explainReply(g, ru) {
  const me = g.me, q = C.pos.clone(), rm = fromUci(q, ru);
  q.make(rm);
  const check = q.inCheck(), at = typeOf(q.board[rm.to]);
  // уявний другий хід тієї самої фігури: що з ваших фігур вона б'є (дорожчі за неї або незахищені)
  const r2 = q.clone(); r2.side ^= 8; r2.ep = -1;
  const targets = r2.generate().filter((x) => x.from === rm.to && r2.board[x.to] && colorOf(r2.board[x.to]) === me && typeOf(r2.board[x.to]) !== KING)
    .filter((x) => VALUE[typeOf(r2.board[x.to])] > VALUE[at] || !q.isAttacked(x.to, me, false))
    .map((x) => typeOf(r2.board[x.to])).sort((x, y) => VALUE[y] - VALUE[x]);
  let lost = null, mate = null, gained = 0;
  const moves = [...g.moves, ru], p = q.clone();
  for (let i = 0; i < 6 && !lost; i++) {
    let r;
    try { r = await ask('reply', { fen: g.fen, moves, budget: 20000 }); } catch { break; }
    const m = r.move && fromUci(p, r.move);
    if (!m) break;
    if (p.side !== me && r.score > MATE - 300) { mate = { san: san(p, m), n: mateIn(r.score), from: m.from, to: m.to }; break; }
    const victim = m.flag === 2 ? PAWN : typeOf(p.board[m.to]);
    if (victim && p.side === me) gained = Math.max(gained, VALUE[victim]);
    else if (victim && VALUE[victim] > gained) lost = { t: victim, san: san(p, m), from: m.from, to: m.to };
    else if (victim) break;   // звичайний розмін - не те, що варто пояснювати
    p.make(m); moves.push(r.move);
  }
  return { check, targets, lost, mate };
}
function coachTakeback(warned = false) {
  const g = G();
  if (!g || g.over) return;
  const miss = C.warn?.miss;
  C.gen++; C.busy = false; C.warn = null; C.note = '';
  // назад до останнього вашого ходу (разом із відповіддю машини, якщо вона вже була)
  let k = g.moves.length - 1;
  while (k >= 0 && (k % 2 === 0 ? WHITE : BLACK) !== g.me) k--;
  if (k < 0) return;
  // повернутий хід лишає слід: його покаже розбір, а помилка стане задачею
  const tb = g.takebacks ?? (g.takebacks = []);
  // з оцінкою, яку тренер уже мав (лише зіграний хід і найкращі) - щоб розбір не розходився з попередженням
  const an = C.anv.get(k), mv = g.moves[k], was = C.anv.get(k - 2)?.scores.find((x) => x[0] === g.moves[k - 2])?.[1];
  tb.push({ fen: toFen(posFrom(g.fen, g.moves.slice(0, k))), move: mv, warned,
    ...(an && { a: { best: an.best, score: an.score, scores: an.scores.filter((x) => x[0] === mv || x[1] >= an.score - 30), was } }) });
  if (tb.length > 40) tb.shift();
  g.moves = g.moves.slice(0, k);
  if (!warned) g.undos++;
  forgetFrom(k);
  C.pos = posFrom(g.fen, g.moves);
  board.clearMarks();
  coachTurn();
  if (warned) status(tr('Хід повернуто'), miss ? tr('Подивіться, що змінив останній хід суперника.') : tr('Подумайте ще: що нападає і що під боєм?'));
}
async function coachHint() {
  const g = G();
  if (!g || g.over || C.busy || C.warn || C.pos.side !== g.me) return;
  const ply = g.moves.length;
  status(tr('Тренер шукає хід…'), '');
  const a = await analysis(ply);
  if (G() !== g || g.moves.length !== ply || !a?.best || cur !== MODES.coach) return;
  const m = fromUci(C.pos, a.best);
  C.hint++; g.hints++;
  board.clearMarks();
  if (C.hint === 1) { board.focus.add(m.from); status(tr('Підказка'), tr('Ходить ця фігура. Куди?')); }
  else { board.arrows = [{ from: m.from, to: m.to, kind: 'hint' }]; status(tr('Підказка'), hintText(C.pos, m, a.score, a.book?.includes(a.best))); }
  board.render();
  save();
  renderCoachPane();
}
async function coachThreat() {
  const g = G();
  if (!g || g.over || C.busy || C.warn) return;
  const ply = g.moves.length;
  status(tr('Тренер дивиться за суперника…'), '');
  let t;
  try { t = await ask('threat', { fen: g.fen, moves: g.moves, budget: 40000 }); } catch { return; }
  if (G() !== g || g.moves.length !== ply || cur !== MODES.coach) return;
  board.clearMarks();
  if (t.inCheck) { status(tr('Вам шах'), tr('Спершу захистіть короля: відійдіть, закрийтеся або заберіть фігуру, що дає шах.')); board.render(); return; }
  if (t.none || (t.gain < 120 && !t.mate)) { status(tr('Явної загрози немає'), tr('Можна спокійно розвивати фігури й будувати свій план.')); board.render(); return; }
  const q = C.pos.clone(); q.side ^= 8; q.ep = -1;
  const m = fromUci(q, t.move), s = san(q, m);
  board.arrows = [{ from: m.from, to: m.to, kind: 'threat' }];
  board.render();
  const text = t.mate ? tr('Суперник погрожує матом: {move}.', { move: `<b>${s}</b>` })
    : t.capture ? tr('Суперник погрожує забрати {piece}: {move}.', { piece: ACC_YOUR[t.capture], move: `<b>${s}</b>` })
      : tr('Суперник погрожує ходом {move} виграти матеріал.', { move: `<b>${s}</b>` });
  status(tr('Загроза'), text, 'bad');
}
const REASON = {
  mate: () => tr('Мат.'), stalemate: () => tr('Пат: ходити нікуди, але й шаху немає.'), repetition: () => tr('Позиція повторилася тричі.'),
  fifty: () => tr('50 ходів без взяття і ходу пішака.'), material: () => tr('Нікому вже не поставити мат.'), resign: () => tr('Ви здалися.'),
};
function coachFinish(out) {
  const g = G();
  if (g.over) { renderCoachPane(); return; }
  g.over = out;
  if (g.moves.length >= 10) countPlay('coach', g.level, 'end');
  const res = out.result === 'draw' ? 'draw' : (out.result === 'white') === (g.me === WHITE) ? 'win' : 'loss';
  g.res = res;
  if (out.reason === 'resign' && C.lastEval && C.lastEval.ply >= g.moves.length - 2) g.resignScore = C.lastEval.score;
  T.coach.games.push({ d: day(), t: Date.now(), level: g.level, me: g.me === WHITE ? 'w' : 'b', res, n: g.moves.length, hints: g.hints, warns: g.warns, tb: g.takebacks?.length || 0 });
  if (T.coach.games.length > 60) T.coach.games.shift();
  // бали за ціль дня - за зіграну партію: перемога - 5, інакше по балу за кожні 4 свої ходи (миттєва здача - 0)
  const own = g.moves.filter((_, i) => (i % 2 === 0 ? WHITE : BLACK) === g.me).length;
  addDay(res === 'win' ? 5 : Math.min(5, Math.floor(own / 4)));
  save();
  sound('end');
  board.clearMarks(); board.render();      // стрілка підказки чи загрози вже ні до чого
  coachEndStatus();
  renderCoachPane();
}
function coachEndStatus() {
  const g = G();
  const title = g.res === 'win' ? tr('Перемога!') : g.res === 'loss' ? tr('Поразка') : tr('Нічия');
  let ev = REASON[g.over.reason]?.() ?? '';
  if (g.res === 'win' && g.level < 7) ev += ' ' + tr('Спробуйте рівень вище: {name}.', { name: `<b>${levelName(g.level + 1)}</b>` });
  else if (g.res === 'loss' && g.over.reason === 'resign') ev += ' ' + (g.resignScore >= 200 ? tr('Позиція була на вашу користь – наступного разу варто грати далі. Розбір покаже, як можна було виграти.') : tr('Розбір покаже, де можна було зіграти краще.'));
  else if (g.res === 'loss') ev += ' ' + tr('Розбір покаже, де партія зламалася, а помилки стануть вашими задачами.');
  status(title, ev, g.res === 'win' ? 'ok' : g.res === 'loss' ? 'bad' : '');
}
async function coachReview() {
  const g = G();
  if (!g || !g.moves.length) return;
  const first = fromFen(g.fen).side;
  const plies = g.moves.map((_, i) => i).filter((i) => (i % 2 === 0 ? first : first ^ 8) === g.me);
  const tbs = (g.takebacks ?? []).slice(-12);
  const total = plies.length + tbs.length;
  const progress = (k) => {
    C.reviewing = { k, n: total };
    const bar = pane.querySelector('.progress i');
    if (bar) bar.style.width = Math.round((100 * k) / Math.max(1, total)) + '%';
  };
  C.reviewing = { k: 0, n: total };
  renderCoachPane();
  status(tr('Тренер розбирає партію…'), '');
  let r;
  const tbItems = [];
  try {
    // позиції, які тренер уже оцінив під час партії, беремо з тими самими оцінками: розбір каже те саме, що казало
    // попередження, і закінчується швидше
    const known = Object.fromEntries([...C.anv].map(([k, a]) => [k, { best: a.best, score: a.score, scores: a.scores, book: a.book }]));
    r = await ask('review', { fen: g.fen, moves: g.moves, plies, budget: 40000, known }, (k) => progress(k));
    // повернуті ходи: оцінка ходу в тій позиції, де його зіграли
    for (const t of tbs) {
      const a = t.a ?? await ask('analyse', { fen: t.fen, moves: [], budget: 40000 });
      const mine = (a.scores.find((x) => x[0] === t.move) ?? [null, a.score])[1];
      const { a: _, ...rest } = t;
      tbItems.push({ ...rest, played: t.move, was: a.was, best: a.best, bestScore: a.score, playedScore: mine, good: a.scores.filter((x) => x[1] >= a.score - 30).map((x) => x[0]) });
      progress(plies.length + tbItems.length);
    }
  } catch { C.reviewing = null; renderCoachPane(); return; }
  if (G() !== g) return;
  C.reviewing = null;
  let accSum = 0;
  const after = new Map(r.items.map((x) => [x.ply, x.playedScore]));
  const grade = (item) => {
    const { was = after.get(item.ply - 2), ...x } = item;
    return { ...x, ...quality(x.bestScore, x.playedScore ?? x.bestScore, was) };
  };
  const items = r.items.map((x) => {
    const best = x.bestScore, mine = x.playedScore ?? best;
    const winBefore = 50 + 50 * wc(best), winAfter = 50 + 50 * wc(mine);
    accSum += Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, winBefore - winAfter)) - 3.1669));
    return grade(x);
  });
  // помилки суперника: після його ходу ваша оцінка різко зросла порівняно з тією, що була після вашого ходу
  const byPly = new Map(items.map((x) => [x.ply, x]));
  const opp = [];
  for (const x of items) {
    const prev = byPly.get(x.ply - 2);
    if (!prev || prev.playedScore == null || isMate(prev.playedScore)) continue;
    if (x.bestScore >= 150 && wc(x.bestScore) - wc(prev.playedScore) >= 0.3) opp.push({ ply: x.ply - 1, best: x.best, played: x.played, used: !x.q });
  }
  const tb = tbItems.map(grade);
  g.review = { items, opp, tb, acc: items.length ? Math.round(accSum / items.length) : 100 };
  const last = T.coach.games[T.coach.games.length - 1];
  if (last && last.n === g.moves.length) last.acc = g.review.acc;
  // грубі помилки й помилки (зокрема повернуті) - у повторення як задачі «знайдіть кращий хід»
  let added = 0;
  const bad = [...items.filter((x) => x.q === 'bl' || x.q === 'mi').map((x) => ({ id: 'g' + g.started + '-' + x.ply, fen: toFen(posFrom(g.fen, g.moves.slice(0, x.ply))), x })),
    ...tb.filter((x) => x.q === 'bl' || x.q === 'mi').map((x) => ({ id: 'g' + g.started + '-t' + x.fen.split(' ').slice(0, 2).join('') + x.played, fen: x.fen, x }))];
  for (const b of bad.slice(0, 8)) {
    if (!T.review.some((y) => y.id === b.id)) { addReview({ id: b.id, kind: 'g', fen: b.fen, good: b.x.good, best: b.x.best }); added++; }
  }
  g.review.added = added;
  for (const t of g.takebacks ?? []) delete t.a;      // оцінки вже в розборі
  save();
  if (cur === MODES.coach) coachView(null);
}
const plyLabel = (i) => `${(i >> 1) + 1}${i % 2 ? '…' : '.'}`;
function coachView(v) {
  const g = G();
  C.view = v; C.tbv = null;
  board.clearMarks();
  if (v == null) {
    C.pos = posFrom(g.fen, g.moves);
    board.set(C.pos, { last: lastMove() });
    if (g.review) {
      const c = { bl: 0, mi: 0, in: 0 };
      g.review.items.forEach((x) => { if (x.q) c[x.q]++; });
      const tb = g.review.tb ?? [], tbBad = tb.filter((x) => x.q === 'bl' || x.q === 'mi').length, opp = g.review.opp ?? [];
      status(tr('Точність: {p} %', { p: g.review.acc }), tr('Грубих помилок: {bl} · помилок: {mi} · неточностей: {in}', c)
        + (tb.length ? '<br>' + tr('Повернуто ходів: {n}', { n: tb.length }) + (tbBad ? ' · ' + tr('серед них помилок: {n}', { n: tbBad }) : '') : '')
        + (opp.length ? '<br>' + tr('Суперник помилявся: {n} · ви скористалися: {k}', { n: opp.length, k: opp.filter((x) => x.used).length }) : '')
        + (g.review.added ? '<br>' + tr('Помилки стали задачами: за кілька хвилин вони з’являться в «Задачі → Мої помилки».') : ''));
    }
    renderCoachPane();
    return;
  }
  const p = posFrom(g.fen, g.moves.slice(0, v));
  const prev = v ? posFrom(g.fen, g.moves.slice(0, v - 1)) : null;
  const lm = prev ? fromUci(prev, g.moves[v - 1]) : null;
  board.set(p, { last: lm && { from: lm.from, to: lm.to } });
  const it = g.review?.items.find((x) => x.ply === v);
  const oe = g.review?.opp?.find((x) => x.ply === v - 1);
  if (it && oe && it.best) {
    // нагода після помилки суперника: найкраща відповідь і що зіграли ви
    const pp = posFrom(g.fen, g.moves.slice(0, v - 1)), om = fromUci(pp, g.moves[v - 1]);
    const pm = fromUci(p, it.played), bm = fromUci(p, it.best);
    board.arrows = [{ from: bm.from, to: bm.to, kind: 'best' }];
    if (it.q) board.arrows.unshift({ from: pm.from, to: pm.to, kind: 'bad' });
    const text = tr('Суперник зіграв {move} – це помилка. Найкраща відповідь: {best}.', { move: `<b>${san(pp, om)}</b>`, best: `<b>${san(p, bm)}</b>` }) + ' '
      + (it.q ? tr('Ви зіграли {mine}, і нагода минула.', { mine: `<b>${san(p, pm)}</b>` }) : tr('Ви скористалися нагодою!'));
    status(tr('Хід {n}: помилка суперника', { n: ((v - 1) >> 1) + 1 }), text, it.q ? '' : 'ok');
  } else if (it) {
    const pm = fromUci(p, it.played), bm = it.best && fromUci(p, it.best);
    const moveNo = Math.floor(v / 2) + 1;
    if (it.q && bm) {
      board.arrows = [{ from: pm.from, to: pm.to, kind: 'bad' }, { from: bm.from, to: bm.to, kind: 'best' }];
      let text = tr('Ви зіграли {mine}, краще було {best}.', { mine: `<b>${san(p, pm)}</b>`, best: `<b>${san(p, bm)}</b>` });
      if (it.reply) { const q = p.clone(); q.make(pm); text += ' ' + tr('На ваш хід суперник міг відповісти {move}.', { move: `<b>${sanUci(q, it.reply)}</b>` }); }
      status(tr('Хід {n}: {q}', { n: moveNo, q: Q_NAME[it.q]() }), text, it.q === 'bl' ? 'bad' : '');
    } else {
      board.marks.set(pm.to, it.played === it.best ? 'best' : 'ok');
      status(tr('Хід {n}', { n: moveNo }), it.book ? tr('Так у цій позиції грали майстри.') : it.played === it.best ? tr('Найкращий хід за оцінкою тренера.') : tr('Добрий хід.'));
    }
  } else status(tr('Хід {n}', { n: Math.floor(Math.max(0, v - 1) / 2) + 1 }), '');
  board.render();
  renderCoachPane();
}
// повернутий хід у розборі: позиція, де його зіграли, хід і кращий
function coachViewTb(i) {
  const g = G(), t = g.review?.tb?.[i];
  if (!t) return;
  C.view = null; C.tbv = i;
  const p = fromFen(t.fen), pm = fromUci(p, t.played), bm = t.best && fromUci(p, t.best);
  board.clearMarks();
  board.set(p);
  board.arrows = [{ from: pm.from, to: pm.to, kind: 'bad' }, ...(bm && t.best !== t.played ? [{ from: bm.from, to: bm.to, kind: 'best' }] : [])];
  board.render();
  const text = tr('Ви зіграли {mine} і повернули хід.', { mine: `<b>${san(p, pm)}</b>` }) + (bm && t.best !== t.played ? ' ' + tr('Краще було {best}.', { best: `<b>${san(p, bm)}</b>` }) : '');
  status(t.q ? tr('Повернутий хід: {q}', { q: Q_NAME[t.q]() }) : tr('Повернутий хід'), text, t.q === 'bl' ? 'bad' : '');
  renderCoachPane();
}
const Q_NAME = { bl: () => tr('груба помилка'), mi: () => tr('помилка'), in: () => tr('неточність') };
const Q_MARK = { bl: '??', mi: '?', in: '?!' };

// узяті фігури і перевага в матеріалі (як у грі): фігури суперника, яких уже немає на дошці, і «+N»
const START_COUNT = { 1: 8, 2: 2, 3: 2, 4: 2, 5: 1 };
function capsHtml(p, c) {
  const left = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let diff = 0;
  for (let sq = 0; sq < 64; sq++) {
    const pc = p.board[sq], t = typeOf(pc);
    if (!pc || t === KING) continue;
    if (colorOf(pc) !== c) left[t]++;
    diff += (colorOf(pc) === c ? 1 : -1) * VALUE[t];
  }
  let h = '', n = 0;
  for (const t of [5, 4, 3, 2, 1]) {
    const k = Math.max(0, START_COUNT[t] - left[t]);
    if (!k) continue;
    h += `<span class="grp">${pieceHtml(t, c ^ 8).repeat(k)}</span>`; n += k;
  }
  if (!n && diff <= 0) return '';
  const label = tr('Узято фігур: {n}', { n }) + (diff > 0 ? ', ' + tr('перевага {d}', { d: diff }) : '');
  return `<span class="caps" title="${label}" aria-label="${label}"><span class="cp">${h}</span>${diff > 0 ? `<span class="adv">+${diff}</span>` : ''}</span>`;
}
function coachStrips() {
  const g = G();
  if (!g) {
    // ще до початку партії - ті самі рядки, що будуть у грі: дошка не стрибає після «Почати партію»
    const me = T.color === 'b' ? BLACK : WHITE, lvl = T.level ?? recLevel();
    strip('strip-top', avatar(me ^ 8) + `<span class="who">${tr('Машина')} · ${levelName(lvl)}</span>`);
    strip('strip-bottom', avatar(me) + `<span class="who">${tr('Ви')} · ${T.color === 'r' ? tr('колір випадково') : sideName(me)}</span>`);
    return;
  }
  const opp = g.me ^ 8;
  const top = board.orient === g.me ? opp : g.me;
  const p = C.view != null ? posFrom(g.fen, g.moves.slice(0, C.view)) : C.pos;
  const tbN = g.takebacks?.length || 0;
  const label = (c) => (c === g.me ? tr('Ви') + ' · ' + sideName(c) : tr('Машина') + ' · ' + levelName(g.level));
  const extra = (c) => capsHtml(p, c) + (c === g.me && tbN ? `<span class="pill tb" title="${tr('Скільки разів ви повертали хід у цій партії')}"><span class="long">${tr('повернуто {n}', { n: tbN })}</span><span class="short">↶ ${tbN}</span></span>` : '');
  strip('strip-top', avatar(top) + `<span class="who fit">${label(top)}</span>${extra(top)}<span class="sp"></span><button class="btn icon" type="button" data-act="flip" aria-label="${tr('Розвернути дошку')}" title="${tr('Розвернути дошку')}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.flip}</svg></button>`);
  strip('strip-bottom', avatar(top ^ 8) + `<span class="who fit">${label(top ^ 8)}</span>${extra(top ^ 8)}`);
}
function movesHtml() {
  const g = G();
  const p = fromFen(g.fen);
  const q = Object.fromEntries((g.review?.items ?? []).filter((x) => x.q).map((x) => [x.ply, x.q]));
  const opp = new Set((g.review?.opp ?? []).map((x) => x.ply));
  let h = '';
  g.moves.forEach((u, i) => {
    const m = fromUci(p, u);
    if (!m) return;
    const s = san(p, m);
    p.make(m);
    // поточний: хід, після якого показано позицію, а в розборі помилки - сама помилка
    const isCur = C.tbv == null && (C.view == null ? i === g.moves.length - 1 : q[C.view] ? i === C.view : i === C.view - 1);
    if (i % 2 === 0) h += `<li><span class="n">${(i >> 1) + 1}.</span>`;
    const cls = q[i] ? 'q-' + q[i] : opp.has(i) ? 'q-opp' : '';
    h += `<span data-ply="${i + 1}" class="${cls}${isCur ? ' cur' : ''}"${g.over ? ' role="button" tabindex="0"' : ''}>${s}${q[i] ? Q_MARK[q[i]] : opp.has(i) ? '??' : ''}</span>`;
    if (i % 2 === 1) h += '</li>';
  });
  return g.moves.length % 2 ? h + '</li>' : h;
}
function renderCoachPane() {
  if (cur !== MODES.coach) return;
  const g = G();
  coachStrips();
  if (!g) {
    const rec = recLevel(), lvl = T.level ?? rec;
    pane.innerHTML = `<section class="card"><h2>${tr('Партія з тренером')}</h2>
      <p>${tr('Класичні шахи проти рушія гри. Тренер попередить про грубу помилку, підкаже хід, покаже загрозу суперника і ходи майстрів у дебюті, а після партії розбере її.')}</p>
      <h3>${tr('Рівень суперника')}</h3>
      <div class="levels">${LEVELS.slice(1).map((L, i) => `<button class="chip" type="button" data-act="lvl" data-v="${i + 1}" aria-pressed="${lvl === i + 1}">${i + 1}<small>${tr(L.name)}${i + 1 === rec ? ` · <span class="rec">${tr('радимо')}</span>` : ''}</small></button>`).join('')}</div>
      <h3>${tr('Ваш колір')}</h3>
      <div class="chips">${[['w', tr('Білі')], ['b', tr('Чорні')], ['r', tr('Випадково')]].map(([v, l]) => `<button class="chip" type="button" data-act="col" data-v="${v}" aria-pressed="${(T.color || 'w') === v}">${l}</button>`).join('')}</div>
      <label class="switch"><input type="checkbox" data-set="warn"${T.coach.warn ? ' checked' : ''}><span>${tr('Попереджати про грубі помилки')}<small>${tr('Тренер зупинить і запропонує повернути хід, якщо після нього ви втрачаєте фігуру чи отримуєте мат, і підкаже, коли суперник помилився.')}</small></span></label>
      <label class="switch"><input type="checkbox" data-set="book"${T.coach.book ? ' checked' : ''}><span>${tr('Показувати ходи майстрів у дебюті')}<small>${tr('Що грали в цій позиції в партіях майстрів і як часто.')}</small></span></label>
      <p class="note">${tr('Повертати хід можна скільки завгодно, але розбір покаже й повернуті ходи – помилки серед них теж стануть задачами.')}</p>
      <button class="btn primary wide" type="button" data-act="start">${tr('Почати партію')}</button></section>`;
    if (!T.level) T.level = rec;
    status(tr('Гра з тренером'), tr('Оберіть рівень і колір. Рівень «радимо» – за вашим рейтингом у задачах.'));
    return;
  }
  if (C.reviewing) {
    pane.innerHTML = `<section class="card info"><h2>${tr('Розбір партії')}</h2><p>${tr('Тренер оцінює кожен ваш хід. Це може зайняти до хвилини.')}</p><div class="progress"><i style="width:${Math.round((100 * C.reviewing.k) / Math.max(1, C.reviewing.n))}%"></i></div></section>`;
    return;
  }
  let html = '';
  if (g.over) {
    const total = g.moves.length, v = C.view == null ? total : C.view;
    html += `<div class="toolbar">${toolBtn('vprev', tr('Назад'), ICON.prev).replace('data-act="vprev"', `data-act="vprev"${v <= 0 ? ' disabled' : ''}`)}${toolBtn('vnext', tr('Вперед'), ICON.fwd).replace('data-act="vnext"', `data-act="vnext"${v >= total ? ' disabled' : ''}`)}${toolBtn('newgame', tr('Нова партія'), ICON.play, ' next')}</div>`;
    if (!g.review) html += `<button class="btn primary wide" type="button" data-act="review">${tr('Розбір партії')}</button>`;
    else {
      const list = g.review.items.filter((x) => x.q);
      const tb = (g.review.tb ?? []).map((x, i) => ({ ...x, i })).filter((x) => x.q);
      const opp = g.review.opp ?? [];
      const row = (act, v, cur, mark, cls, text) => `<li><button type="button" data-act="${act}" data-v="${v}" aria-current="${cur}"><span class="q ${cls}">${mark}</span><span class="t">${text}</span></button></li>`;
      html += list.length || tb.length ? `<section class="card"><h3>${tr('Ваші помилки')}</h3><ul class="mistakes">${list.map((x) => {
        const p = posFrom(g.fen, g.moves.slice(0, x.ply));
        return row('goto', x.ply, C.view === x.ply, Q_MARK[x.q], x.q, `${plyLabel(x.ply)} ${sanUci(p, x.played)} – ${tr('краще')} ${x.best ? sanUci(p, x.best) : ''}`);
      }).join('')}${tb.map((x) => {
        const p = fromFen(x.fen);
        return row('tb', x.i, C.tbv === x.i, '↶', x.q, `${plyLabel(p.ply)} ${sanUci(p, x.played)} – ${tr('повернуто')}; ${tr('краще')} ${x.best ? sanUci(p, x.best) : ''}`);
      }).join('')}</ul></section>`
        : `<section class="card good"><p>${g.res === 'loss' ? (g.over.reason === 'resign' ? tr('Помилок за оцінкою тренера немає – можливо, варто було грати далі.') : tr('Помилок за оцінкою тренера немає.')) : tr('Жодної помилки за оцінкою тренера. Чудова партія!')}</p></section>`;
      if (opp.length) html += `<section class="card"><h3>${tr('Помилки суперника')}</h3><ul class="mistakes">${opp.map((x) => {
        const pp = posFrom(g.fen, g.moves.slice(0, x.ply)), p = posFrom(g.fen, g.moves.slice(0, x.ply + 1));
        return row('goto', x.ply + 1, C.view === x.ply + 1, x.used ? '✓' : '!', x.used ? 'ok' : 'opp', `${plyLabel(x.ply)} ${sanUci(pp, g.moves[x.ply])} – ${x.used ? tr('ви скористалися: {move}', { move: sanUci(p, x.played) }) : tr('можна було {move}', { move: x.best ? sanUci(p, x.best) : '' })}`);
      }).join('')}</ul></section>`;
    }
  } else {
    const myTurn = C.pos.side === g.me && !C.busy && !C.warn;
    html += `<div class="toolbar">${toolBtn('hint', tr('Підказка'), ICON.hint)}${toolBtn('threat', tr('Загроза'), ICON.threat)}${toolBtn('undo', tr('Повернути'), ICON.undo)}${toolBtn('resign', tr('Здатися'), ICON.flag)}</div>`;
    if (!myTurn) html = html.replace('data-act="hint"', 'data-act="hint" disabled').replace('data-act="threat"', 'data-act="threat" disabled');
    if (g.moves.length < (g.me === BLACK ? 2 : 1) || C.warn) html = html.replace('data-act="undo"', 'data-act="undo" disabled');
    if (C.warn) html += `<section class="card warn"><h2>${C.warn.miss ? tr('Нагода минає') : tr('Обережно!')}</h2><p>${C.warn.text}</p><div class="row"><button class="btn primary" type="button" data-act="wback">${tr('Повернути хід')}</button><button class="btn" type="button" data-act="wgo">${tr('Грати далі')}</button></div></section>`;
    // ходи майстрів: панель лишається на місці й під час ходу машини (притьмарена), щоб не стрибав макет
    const bp = C.book.get(g.moves.length);
    if (T.coach.book && !C.outBook && g.moves.length < 30) {
      if (myTurn && bp) {
        const ply = g.moves.length;
        bp.then?.((list) => {
          const el = pane.querySelector('#bookbox');
          if (!el || G() !== g || g.moves.length !== ply) return;
          if (!list?.length) { if (C.bookHtml) { C.outBook = true; el.classList.remove('dim'); el.innerHTML = `<h3>${tr('Ходи майстрів')}</h3><p class="book">${tr('Партія вийшла за межі дебютів майстрів – далі грайте самі.')}</p>`; } return; }
          const total = list.reduce((x, y) => x + y[1], 0);
          C.bookHtml = list.slice(0, 4).map((x) => `<b>${sanUci(C.pos, x[0])}</b> ${Math.max(1, Math.round((100 * x[1]) / total))} %`).join(' · ');
          el.hidden = false; el.classList.remove('dim');
          el.innerHTML = `<h3>${tr('Ходи майстрів')}</h3><p class="book">${C.bookHtml}</p>`;
        });
      }
      html += C.bookHtml ? `<section class="card dim" id="bookbox"><h3>${tr('Ходи майстрів')}</h3><p class="book">${C.bookHtml}</p></section>` : '<section class="card" id="bookbox" hidden></section>';
    }
  }
  if (g.moves.length) html += `<ol class="moves" aria-label="${tr('Запис партії')}">${movesHtml()}</ol>`;
  pane.innerHTML = html;
  const ml = pane.querySelector('.moves'), c = ml?.querySelector('.cur');
  if (ml) ml.scrollTop = c && g.over ? c.offsetTop - ml.clientHeight / 2 : ml.scrollHeight;
}
const COACH = {
  enter() {
    const g = G();
    if (g) {
      if (!C.pos) C.pos = posFrom(g.fen, g.moves);
      board.orient = C.orient ?? g.me;            // як гравець розвернув дошку в цій партії
      if (g.over) { if (g.review) coachView(C.view); else { board.set(C.pos, { last: lastMove() }); coachEndStatus(); renderCoachPane(); } return; }
      if (C.warn) { board.set(C.pos, { last: lastMove() }); warnStatus(); renderCoachPane(); return; }
      coachTurn();
      return;
    }
    board.orient = WHITE;
    board.set(fromFen(START));
    renderCoachPane();
  },
  mover() { const g = G(); return g && !g.over && !C.busy && !C.warn && C.view == null && C.pos.side === g.me ? g.me : null; },
  onMove: onCoachMove,
  leave() { if (C.busy && G() && !G().over) { C.gen++; C.busy = false; } },
  async act(a, el) {
    const g = G();
    if (a === 'lvl') { T.level = Number(el.dataset.v); setting(); save(); renderCoachPane(); }
    else if (a === 'col') { T.color = el.dataset.v; setting(); save(); renderCoachPane(); }
    else if (a === 'start') { coachStart(T.level ?? recLevel(), T.color || 'w'); showBoard(); }
    else if (a === 'hint') coachHint();
    else if (a === 'threat') coachThreat();
    else if (a === 'undo') coachTakeback();
    else if (a === 'wback') { coachTakeback(true); }
    else if (a === 'wgo') { C.warn = null; board.clearMarks(); coachTurn(); }
    else if (a === 'flip') { board.orient ^= 8; C.orient = board.orient; board.render(); coachStrips(); }
    else if (a === 'resign') { if (await confirmBox(tr('Здатися?'), tr('Партію буде зараховано як поразку. Потім можна розібрати її з тренером.'), tr('Здатися'))) { C.gen++; C.busy = false; coachFinish({ result: g.me === WHITE ? 'black' : 'white', reason: 'resign' }); } }
    else if (a === 'review') coachReview();
    else if (a === 'newgame') { T.game = null; coachReset(); save(); board.clearMarks(); renderCoachPane(); board.orient = WHITE; board.set(fromFen(START)); status(tr('Гра з тренером'), tr('Оберіть рівень і колір. Рівень «радимо» – за вашим рейтингом у задачах.')); }
    else if (a === 'vprev') coachView(Math.max(0, (C.view ?? g.moves.length) - 1));
    else if (a === 'vnext') { const v = (C.view ?? g.moves.length) + 1; coachView(v >= g.moves.length ? null : v); }
    else if (a === 'goto') coachView(Number(el.dataset.v));
    else if (a === 'tb') coachViewTb(Number(el.dataset.v));
  },
  set(k, el) { T.coach[k] = el.checked; setting(); save(); },
};
// клік по ходу в записі (після кінця партії): помилка - позиція перед нею зі стрілками, інакше - позиція після ходу
function onMovesPick(e) {
  const s = e.target.closest('.moves [data-ply]');
  if (!s || cur !== MODES.coach) return;
  const g = G();
  if (!g?.over) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault?.();
  const i = Number(s.dataset.ply) - 1;
  if (g.review?.items.some((x) => x.ply === i && x.q)) { coachView(i); return; }
  if (g.review?.opp?.some((x) => x.ply === i)) { coachView(i + 1); return; }
  coachView(i + 1 >= g.moves.length ? null : i + 1);
}
pane.addEventListener('click', onMovesPick);
pane.addEventListener('keydown', onMovesPick);

// ================================================================================================
// ЕНДШПІЛЬ
// ================================================================================================
const LESSON_TEXT = {
  rooks: [tr('Лінійний мат двома турами'), tr('Тури по черзі відтісняють короля до краю дошки, як сходинками.'), tr('Одна тура тримає ряд, друга дає шах на наступному. Якщо король підходить до тури – переставте її на інший бік дошки.')],
  queen: [tr('Мат ферзем'), tr('Ферзь звужує королю простір, ваш король підходить на допомогу.'), tr('Ставте ферзя на хід коня від чужого короля і звужуйте його «клітку». Коли король на краю – підведіть свого. Стережіться пату!')],
  rook: [tr('Мат турою'), tr('Тура відрізає короля, ваш король стає навпроти – і тура дає мат на краю.'), tr('Турою відрізайте ряди, а королем підходьте впритул. Мат буде, коли королі стоять один навпроти одного, а тура дає шах збоку.')],
  square: [tr('Правило квадрата'), tr('Чорними: наздоженіть пішака, поки він не став ферзем.'), tr('Уявіть квадрат від пішака до останнього ряду. Якщо ваш король може стати в цей квадрат – він встигає.')],
  pawn: [tr('Пішак у ферзі'), tr('Білими: проведіть пішака в ферзі, не відпустивши виграшу.'), tr('Король іде попереду пішака і займає поля перед ним. Не поспішайте штовхати пішака: спершу король.')],
  oppose: [tr('Захист: опозиція'), tr('Чорними: утримайте нічию проти короля з пішаком.'), tr('Тримайте короля перед пішаком. Станьте навпроти білого короля через одне поле – це опозиція, і він не пройде. Якщо доводиться відступати, відступайте прямо назад, а не вбік: щойно білий король підійде, ви знову станете навпроти.')],
};
const E = { L: null, fen: null, moves: [], pos: null, me: WHITE, par: 0, hints: 0, undos: 0, hold: 0, userMoves: 0, over: null, busy: false, gen: 0, hint: 0, fail: null, startMaterial: 0 };
const onE = () => cur === MODES.endgame;
const egStars = (id) => T.eg[id]?.stars || 0;
const starsHtml = (n) => `<span class="stars" aria-label="${tr('{n} з 3 зірок', { n })}">${[1, 2, 3].map((i) => `<span class="${i <= n ? 'on' : ''}">★</span>`).join('')}</span>`;
function material(p, color) { let n = 0; for (let sq = 0; sq < 64; sq++) { const pc = p.board[sq]; if (pc && colorOf(pc) === color && typeOf(pc) !== KING) n++; } return n; }
const egStat = (id) => T.eg[id] ?? (T.eg[id] = { stars: 0, tries: 0 });
// fixed - та сама позиція ще раз («Заново»); без неї - наступна з набору чи нова випадкова
async function egStart(L, fixed = null) {
  const st = egStat(L.id);
  Object.assign(E, { L, fen: null, pos: null, moves: [], hints: 0, undos: 0, hold: 0, userMoves: 0, over: null, busy: true, gen: E.gen + 1, hint: 0, fail: null, par: 0 });
  const gen = E.gen;
  status(tr('Готуємо вправу…'), L.solver ? tr('Тренер рахує всі позиції цього закінчення – це кілька секунд.') : '');
  // поки готується: позиція саме цієї вправи; для випадкової - той самий набір фігур, притьмарено
  board.clearMarks();
  board.orient = L.user === 'w' ? WHITE : BLACK;
  board.set(fromFen(fixed ?? (L.random ? `8/8/8/4k3/8/8/8/${L.random.piece === 'Q' ? '3QK3' : 'R3K3'} w - - 0 1` : L.fens[st.tries % L.fens.length])));
  $('board').classList.add('wait');
  renderEgPane();
  showBoard();
  let fen;
  try {
    fen = fixed ?? (L.random ? (await ask('egrandom', { piece: L.random.piece, min: L.random.min, max: L.random.max, seed: rand() })).fen : L.fens[st.tries % L.fens.length]);
    if (gen !== E.gen) return;
    if (!fixed) { egStat(L.id).tries++; save(); }
    if (L.solver) { const r = await ask('eg', { fen, moves: [] }); E.par = r.probe ? Math.ceil(r.probe.plies / 2) : 0; }
  } catch { if (gen === E.gen) { E.busy = false; $('board').classList.remove('wait'); status(tr('Не вдалося підготувати вправу'), tr('Оновіть сторінку і спробуйте ще раз.'), 'bad'); } return; }
  if (gen !== E.gen) return;
  $('board').classList.remove('wait');
  if (!onE()) { E.L = null; E.busy = false; return; }
  E.fen = fen; E.pos = fromFen(fen); E.me = L.user === 'w' ? WHITE : BLACK;
  E.startMaterial = material(E.pos, E.me);
  board.orient = E.me;
  E.busy = false;
  board.clearMarks();
  board.set(E.pos);
  egTurn();
}
function egGoalText() {
  const L = E.L;
  if (L.goal === 'mate') return E.par ? tr('Поставте мат. Найкраще – за {n} {moves}.', { n: E.par, moves: plural(E.par, ['хід', 'ходи', 'ходів'], ['move', 'moves']) }) : tr('Поставте мат не більше ніж за {n} ходів.', { n: L.limit });
  if (L.goal === 'promote') return tr('Проведіть пішака в ферзі так, щоб виграш лишився.');
  return tr('Утримайте нічию: ще {n} {moves}.', { n: L.hold - E.hold, moves: plural(L.hold - E.hold, ['хід', 'ходи', 'ходів'], ['move', 'moves']) });
}
function egTurn() {
  renderEgPane();
  if (E.over) return;
  if (E.pos.side !== E.me) egOpponent();
  else status(tr('Ваш хід: {side}', { side: sideName(E.me) }), egGoalText());
}
async function egOpponent(note = '') {
  const gen = ++E.gen;
  E.busy = true;
  status(tr('Суперник думає…'), note);
  renderEgPane();
  const t0 = performance.now();
  let r;
  try {
    r = E.L.solver ? await ask('egmove', { fen: E.fen, moves: E.moves, policy: E.L.goal === 'draw' ? 'tricky' : 'best', seed: rand() })
      : await ask('play', { fen: E.fen, moves: E.moves, mop: true, budget: 40000 });
  } catch { if (gen === E.gen) E.busy = false; return; }
  await sleep(Math.max(0, 420 - (performance.now() - t0)));
  if (gen !== E.gen || cur !== MODES.endgame || !r.move) { if (gen === E.gen) E.busy = false; return; }
  const m = fromUci(E.pos, r.move);
  const a = animOf(E.pos, m, 'opp');
  moveSound(E.pos, m);
  E.pos.make(m); E.moves.push(r.move);
  E.busy = false;
  board.set(E.pos, { last: m });
  board.animate(a);
  // після ходу суперника: чи не скінчилася вправа (наприклад, пат чи взяття пішака в захисті)
  if (egCheckEnd(false)) return;
  egTurn();
}
// true - вправа скінчилася (успіх чи невдача)
function egCheckEnd(afterUser, probe = null) {
  const L = E.L, p = E.pos, legal = p.generate();
  const mate = !legal.length && p.inCheck(), stale = !legal.length && !p.inCheck();
  if (L.goal === 'mate') {
    if (mate) return egSuccess();
    if (stale) return egFail(tr('Пат: у короля немає ходів, але й шаху немає – це нічия.'));
    if (material(p, E.me) < E.startMaterial) return egFail(tr('Фігура під боєм – суперник її забрав, і мату вже не буде.'));
    if (probe && probe.result !== 'loss') return egFail(tr('Після цього ходу виграшу вже немає.'));
    if (afterUser && E.userMoves >= L.limit) return egFail(tr('Ходи вичерпано. Спробуйте ще раз – план у підказці до вправи.'));
  } else if (L.goal === 'promote') {
    if (probe && probe.result !== 'loss') {
      const why = stale ? tr('Пат: у короля немає ходів, але й шаху немає – це нічия.')
        : material(p, E.me) < E.startMaterial ? tr('Пішака забрали.') : tr('Після цього ходу чорні тримають нічию: їхній король встигає стати перед пішаком.');
      return egFail(why);
    }
    if (afterUser && E.moves.length && /[qr]$/.test(E.moves[E.moves.length - 1])) return egSuccess();
    if (afterUser && E.userMoves >= L.limit) return egFail(tr('Ходи вичерпано. Спробуйте ще раз – план у підказці до вправи.'));
  } else {
    if (!material(p, E.me ^ 8) || stale) return egSuccess();
    if (probe && probe.result === 'win') return egFail(L.id === 'square' ? tr('Король уже не встигає за пішаком.') : tr('Після цього ходу білі виграють: їхній король проходить уперед.'));
    if (afterUser && E.hold >= L.hold) return egSuccess();
  }
  return false;
}
async function onEgMove(m, { dragged }) {
  if (E.over || E.busy || E.fail) return;
  countPlay('endgame');
  const a = animOf(E.pos, m, 'me', dragged);
  moveSound(E.pos, m);
  E.pos.make(m); E.moves.push(toUci(m)); E.userMoves++;
  if (E.L.goal === 'draw') E.hold++;
  E.hint = 0;
  board.clearMarks();
  board.set(E.pos, { last: m });
  board.animate(a);
  let probe = null, gen = ++E.gen;
  if (E.L.solver && E.pos.generate().length) {
    E.busy = true;
    try { probe = (await ask('eg', { fen: E.fen, moves: E.moves })).probe; } catch { /* без оцінки */ }
    E.busy = false;
    if (gen !== E.gen) return;
  }
  if (egCheckEnd(true, probe)) return;
  const left = probe && E.L.goal === 'mate' && probe.plies > 0 ? Math.ceil(probe.plies / 2) : 0;
  egOpponent(left ? tr('Добре: до мату щонайбільше {n} {moves}.', { n: left, moves: plural(left, ['хід', 'ходи', 'ходів'], ['move', 'moves']) }) : '');
}
function egSuccess() {
  const L = E.L;
  E.over = 'ok';
  const help = E.hints + E.undos;
  const par = E.par || L.par;
  // зірки за швидкість мату, а з підказками чи поверненнями - не більше двох (у нічиїй і проведенні - лише за допомогу)
  const pace = L.goal !== 'mate' || E.userMoves <= par + 2 ? 3 : E.userMoves <= Math.round(par * 1.5) + 3 ? 2 : 1;
  const stars = Math.min(pace, !help ? 3 : L.goal === 'mate' || help <= 2 ? 2 : 1);
  const st = egStat(L.id);
  st.stars = Math.max(st.stars || 0, stars);
  // ціль дня: перша вдала спроба цієї вправи за день - 3 бали, наступні - по 1
  addDay(st.day === day() ? 1 : 3);
  st.day = day();
  save();
  sound('end');
  board.clearMarks();
  board.render();
  const detail = L.goal === 'mate' ? tr('Мат за {n} {moves}.', { n: E.userMoves, moves: plural(E.userMoves, ['хід', 'ходи', 'ходів'], ['move', 'moves']) }) + (E.par ? ' ' + tr('Найкраще можливе – {n}.', { n: E.par }) : '')
    : L.goal === 'promote' ? tr('Пішак став ферзем, і виграш лишився.') : tr('Нічию утримано.');
  status(tr('Вправу виконано!') + ' ' + '★'.repeat(stars), detail + (pace < 3 ? ' ' + tr('Три зірки – за мат не більше ніж за {n} {moves}.', { n: par + 2, moves: plural(par + 2, ['хід', 'ходи', 'ходів'], ['move', 'moves']) }) : '')
    + (stars < pace ? ' ' + tr('Без підказок і повернень буде більше зірок.') : ''), 'ok');
  renderEgPane();
  return true;
}
function egFail(why) {
  E.fail = why;
  sound('bad');
  status(tr('Не вийшло'), tr('Поверніть хід і спробуйте інакше.'), 'bad');
  renderEgPane();
  return true;
}
function egUndo() {
  if (!E.pos || E.over === 'ok' || E.busy) return;
  E.gen++;
  // назад до свого ходу: свій хід і, якщо був, відповідь суперника
  const n = E.pos.side === E.me ? 2 : 1;
  if (E.moves.length < n) return;
  E.moves = E.moves.slice(0, -n);
  E.userMoves = Math.max(0, E.userMoves - 1);
  if (E.L.goal === 'draw') E.hold = Math.max(0, E.hold - 1);
  E.undos++; E.fail = null; E.over = null;
  E.pos = posFrom(E.fen, E.moves);
  board.clearMarks();
  const prev = E.moves.length ? posFrom(E.fen, E.moves.slice(0, -1)) : null;
  const lm = prev ? fromUci(prev, E.moves[E.moves.length - 1]) : null;
  board.set(E.pos, { last: lm });
  egTurn();
}
async function egHint() {
  if (!E.pos || E.over || E.busy || E.fail || E.pos.side !== E.me) return;
  const gen = E.gen;
  let mv, top = null;
  try {
    if (!E.L.solver) status(tr('Тренер шукає хід…'), '');
    mv = E.L.solver ? (top = (await ask('eg', { fen: E.fen, moves: E.moves })).ranked[0])?.move : (await ask('play', { fen: E.fen, moves: E.moves, mop: true, budget: 80000 })).move;
  } catch { return; }
  if (gen !== E.gen || !mv || !onE()) return;
  const m = fromUci(E.pos, mv);
  E.hint++; E.hints++;
  board.clearMarks();
  if (E.hint === 1) { board.focus.add(m.from); status(tr('Підказка'), tr('Ходить ця фігура. Куди?')); }
  else { board.arrows = [{ from: m.from, to: m.to, kind: 'hint' }]; status(tr('Підказка'), hintText(E.pos, m, E.L.goal === 'mate' && top?.result === 'win' ? MATE - top.plies : null)); }
  board.render();
}
function renderEgPane() {
  if (cur !== MODES.endgame) return;
  strip('strip-top', ''); strip('strip-bottom', '');
  if (!E.L) {
    const done = LESSONS.filter((L) => egStars(L.id) > 0).length;
    pane.innerHTML = `<section class="card"><h2>${tr('Вправи на ендшпіль')}</h2><p>${tr('Базові закінчення, які має знати кожен. Суперник захищається якнайкраще, тренер одразу показує, якщо виграш чи нічия вислизнули.')}</p>
      <p class="note">${tr('Виконано: {n} з {total}', { n: done, total: LESSONS.length })}</p>
      <div class="lessons">${LESSONS.map((L) => `<button class="lesson" type="button" data-act="lesson" data-v="${L.id}"><span class="lt"><b>${LESSON_TEXT[L.id][0]}</b><span>${LESSON_TEXT[L.id][1]}</span></span>${starsHtml(egStars(L.id))}</button>`).join('')}</div></section>`;
    return;
  }
  const L = E.L;
  let html = '';
  if (E.over === 'ok') {
    const i = LESSONS.indexOf(L);
    html += `<div class="toolbar">${toolBtn('again', tr('Ще раз'), ICON.again)}${toolBtn('list', tr('Усі вправи'), ICON.list)}${i < LESSONS.length - 1 ? toolBtn('nextlesson', tr('Наступна'), ICON.next, ' next') : ''}</div>`;
  } else if (E.fail) {
    // невдача: дії лише в картці (без дублів у панелі інструментів)
    html += `<div class="toolbar">${toolBtn('hint', tr('Підказка'), ICON.hint).replace('data-act="hint"', 'data-act="hint" disabled')}${toolBtn('list', tr('Усі вправи'), ICON.list)}</div>`;
    html += `<section class="card warn"><h2>${L.goal === 'draw' ? tr('Нічия вислизнула') : tr('Виграш вислизнув')}</h2><p>${E.fail}</p><div class="row"><button class="btn primary" type="button" data-act="undo">${tr('Повернути хід')}</button><button class="btn" type="button" data-act="again">${tr('Почати заново')}</button></div></section>`;
  } else {
    html += `<div class="toolbar">${toolBtn('hint', tr('Підказка'), ICON.hint)}${toolBtn('undo', tr('Повернути'), ICON.undo)}${toolBtn('again', tr('Заново'), ICON.again)}${toolBtn('list', tr('Усі вправи'), ICON.list)}</div>`;
    if (E.busy || !E.pos || E.pos.side !== E.me) html = html.replace('data-act="hint"', 'data-act="hint" disabled');
    if (!E.moves.length || E.busy) html = html.replace('data-act="undo"', 'data-act="undo" disabled');
  }
  // лічильник ходів і запис
  if (E.pos) {
    // для нічиї скільки лишилося утримати, вже каже стан над панеллю
    if (L.goal !== 'draw') html += `<p class="note eg-count">${tr('Ваших ходів: {n} з {total}', { n: E.userMoves, total: L.limit })}</p>`;
    if (E.moves.length) html += `<ol class="moves" aria-label="${tr('Запис ходів')}">${egMovesHtml()}</ol>`;
  }
  html += `<section class="card"><h3>${LESSON_TEXT[L.id][0]}</h3><p>${LESSON_TEXT[L.id][2]}</p></section>`;
  pane.innerHTML = html;
  const ml = pane.querySelector('.moves');
  if (ml) ml.scrollTop = ml.scrollHeight;
}
function egMovesHtml() {
  const p = fromFen(E.fen);
  let h = '', open = false;
  E.moves.forEach((u, i) => {
    const m = fromUci(p, u);
    if (!m) return;
    const no = 1 + (p.ply >> 1), white = p.side === WHITE;
    if (white || i === 0) { if (open) h += '</li>'; h += `<li><span class="n">${no}${white ? '.' : '…'}</span>`; open = true; }
    h += `<span>${san(p, m)}</span>`;
    p.make(m);
  });
  return open ? h + '</li>' : h;
}
const ENDGAME = {
  enter() {
    if (E.L && !E.pos) E.L = null;           // вправа не встигла підготуватися - назад до списку
    if (E.L && E.pos) {
      board.orient = E.me;
      board.set(E.pos);
      if (E.over === 'ok') renderEgPane(); else if (E.fail) egFail(E.fail); else egTurn();
      return;
    }
    board.orient = WHITE;
    board.set(fromFen(LESSONS[0].fens[0]));          // позиція першої вправи - саме з неї вона й почнеться
    status(tr('Ендшпіль'), tr('Оберіть вправу. Почніть з першої – вона найпростіша.'));
    renderEgPane();
  },
  mover() { return E.pos && !E.over && !E.busy && !E.fail && E.pos.side === E.me ? E.me : null; },
  onMove: onEgMove,
  leave() { if (E.busy) { E.gen++; E.busy = false; } $('board').classList.remove('wait'); },
  act(a, el) {
    if (a === 'lesson') egStart(LESSONS.find((L) => L.id === el.dataset.v));
    else if (a === 'again') egStart(E.L, E.over === 'ok' ? null : E.fen);
    else if (a === 'list') { E.gen++; E.L = null; E.pos = null; ENDGAME.enter(); }
    else if (a === 'nextlesson') egStart(LESSONS[LESSONS.indexOf(E.L) + 1]);
    else if (a === 'hint') egHint();
    else if (a === 'undo') egUndo();
  },
};

// ================================================================================================
// ПРОГРЕС
// ================================================================================================
// графік рейтингу: за днями, а поки днів менше двох - за останніми задачами (щоб і першого дня було що побачити)
function chartSvg() {
  const byDay = T.hist.length >= 2;
  const h = byDay ? T.hist.slice(-60) : (T.rh || []).slice(-60).map((r, i) => [i + 1, r]);
  if (h.length < 2 && !byDay) return `<p class="note">${tr('Після кількох задач тут з’явиться графік вашого рейтингу.')}</p>`;
  const vals = h.map((x) => x[1]), lo = Math.min(...vals) - 20, hi = Math.max(...vals) + 20;
  const W2 = 300, H = 110, x = (i) => 30 + (i * (W2 - 34)) / (h.length - 1), y = (v) => 8 + ((hi - v) * (H - 24)) / (hi - lo);
  const pts = h.map((p, i) => `${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const date = (d) => new Date(d).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  const [a, b] = byDay ? [date(h[0][0]), date(h[h.length - 1][0])] : [tr('початок'), tr('задача {n}', { n: h.length - 1 })];
  const label = byDay ? tr('Рейтинг у задачах за останні дні: від {a} до {b}', { a: vals[0], b: vals[vals.length - 1] })
    : tr('Рейтинг за останніми задачами: від {a} до {b}', { a: vals[0], b: vals[vals.length - 1] });
  return `<svg class="chart" viewBox="0 0 ${W2} ${H}" role="img" aria-label="${label}">
    <polygon class="ar2" points="${x(0)},${H - 16} ${pts} ${x(h.length - 1)},${H - 16}"/><polyline class="ln" points="${pts}"/>
    <text x="0" y="${y(Math.max(...vals)) + 4}">${Math.max(...vals)}</text><text x="0" y="${y(Math.min(...vals)) + 4}">${Math.min(...vals)}</text>
    <text x="30" y="${H - 2}">${a}</text>
    <text x="${W2 - 4}" y="${H - 2}" text-anchor="end">${b}</text></svg>`;
}
function renderProgress() {
  const st = streak();
  // рейтинг тиждень тому: останній запис до того дня, а якщо стільки ще не займалися - перший
  const week = T.hist.filter((x) => x[0] <= dayAgo(7)).pop() ?? T.hist[0];
  const d7 = T.rating != null && week ? T.rating - week[1] : 0;
  const acc = T.tried ? Math.round((100 * T.solved) / T.tried) : null;
  const topics = TOPICS.map((k) => ({ k, s: T.themes[k] })).filter((x) => x.s && x.s[0] >= 1).sort((a, b) => a.s[1] / a.s[0] - b.s[1] / b.s[0]);
  const weak = weakestTopic();
  const games = T.coach.games;
  const byLevel = {};
  for (const g of games) { const b = byLevel[g.level] ?? (byLevel[g.level] = { win: 0, draw: 0, loss: 0 }); b[g.res]++; }
  const lastAcc = games.filter((g) => g.acc != null).slice(-5);
  pane.innerHTML = `
    <section class="card"><h2>${tr('Ваш прогрес')}</h2>
      <div class="tiles">
        <div class="tile"><b>${T.rating ?? '–'}</b><span>${tr('рейтинг у задачах')}${d7 ? ` <span class="pill ${d7 > 0 ? 'up' : 'down'}">${d7 > 0 ? '+' : ''}${d7} ${tr('за тиждень')}</span>` : ''}</span></div>
        <div class="tile"><b>${T.tried}</b><span>${plural(T.tried, ['задачу пройдено', 'задачі пройдено', 'задач пройдено'], ['puzzle done', 'puzzles done'])}${acc != null ? ' · ' + tr('{p} % – з першої спроби без підказок', { p: acc }) : ''}</span></div>
        <div class="tile"><b>${st}</b><span>${tr('серія: дні поспіль із виконаною ціллю')}</span></div>
        <div class="tile"><b>${today()} / ${T.goal}</b><span>${today() >= T.goal ? tr('балів сьогодні, ціль виконано') : tr('балів сьогодні – ціль дня')}</span><span class="goal" aria-hidden="true"><i style="width:${Math.min(100, Math.round((100 * today()) / T.goal))}%"></i></span></div>
      </div>
      <p class="note">${tr('Ціль дня рахується в балах: нова задача чи повторення з «Мої помилки» – 1, вправа на ендшпіль – 3 (повторно того ж дня – 1), партія з тренером – до 5 (бал за кожні 4 свої ходи, перемога – 5). Кнопка «Ще раз» балів не дає.')}</p>
      ${chartSvg()}</section>
    <section class="card"><h3>${tr('Теми задач')}</h3>
      ${topics.length ? `<div class="bars">${topics.map(({ k, s }) => {
        const p = Math.round((100 * s[1]) / s[0]);
        return `<div class="barrow"><span>${themeName(k)}</span><small>${s[1]} / ${s[0]} · ${p} %</small><span class="meter"><i class="${p < 50 ? 'low' : p < 70 ? 'mid' : ''}" style="width:${p}%"></i></span></div>`;
      }).join('')}</div>` : `<p>${tr('Тут з’явиться, які теми вдаються, а які ні. Розв’яжіть кілька задач.')}</p>`}
      ${weak ? `<button class="btn primary wide" type="button" data-act="weak">${tr('Потренувати слабке місце: {t}', { t: themeName(weak) })}</button>` : ''}
      ${topics.length ? `<p class="note">${tr('Слабке місце обираємо серед тем, де вже є щонайменше 3 задачі: за однією-двома висновків не зробиш.')}</p>` : ''}</section>
    <section class="card"><h3>${tr('Партії з тренером')}</h3>
      ${games.length ? `<div class="bars">${Object.entries(byLevel).map(([l, b]) => `<div class="barrow"><span>${l}. ${levelName(Number(l))}</span><small>${tr('Перемоги: {w} · нічиї: {d} · поразки: {l}', { w: b.win, d: b.draw, l: b.loss })}</small></div>`).join('')}</div>
        ${lastAcc.length ? `<p class="note">${tr('Точність в останніх розібраних партіях: {list}', { list: lastAcc.map((g) => g.acc + ' %').join(', ') })}</p>` : ''}`
      : `<p>${tr('Ще не зіграно жодної партії з тренером.')}</p>`}</section>
    <section class="card"><h3>${tr('Ендшпіль')}</h3><div class="bars">${LESSONS.map((L) => `<div class="barrow"><span>${LESSON_TEXT[L.id][0]}</span>${egStars(L.id) ? starsHtml(egStars(L.id)) : `<small>${tr('ще ні')}</small>`}</div>`).join('')}</div></section>
    <section class="card"><h3>${tr('Налаштування')}</h3>
      <p>${tr('Ціль на день, балів:')}</p>
      <div class="chips">${[5, 10, 20, 30].map((g) => `<button class="chip" type="button" data-act="goal" data-v="${g}" aria-pressed="${T.goal === g}">${g}</button>`).join('')}</div>
      <p class="note">${!synced() ? tr('Прогрес зберігається лише на цьому пристрої. Якщо очистити дані сайту чи застосунку, він зникне.')
        + (cloud.enabled && !cloud.limited?.() && cloud.lost?.()?.reason !== 'offline' ? ' ' + tr('Щоб він був однаковим на сайті, в застосунку й на інших пристроях, увійдіть в акаунт через Google або кодом з пошти: у грі – кнопка «Профіль і статистика».') : '')
          : tr('Прогрес зберігається у вашому акаунті гри – він однаковий на сайті, в застосунку й на всіх пристроях, де ви ввійшли в цей акаунт.')}</p>
      <button class="btn" type="button" data-act="reset">${tr('Скинути прогрес тренування')}</button></section>`;
}
const PROGRESS = {
  enter() { strip('strip-top', ''); strip('strip-bottom', ''); renderProgress(); },
  mover() { return null; },
  async act(a, el) {
    if (a === 'goal') { T.goal = Number(el.dataset.v); setting(); save(); renderProgress(); }
    else if (a === 'weak') { P.mode = 'theme'; P.theme = weakestTopic(); P.pickTopic = false; P.pos = null; setTab('puzzles'); }
    else if (a === 'reset') {
      if (!await confirmBox(tr('Скинути прогрес?'), synced()
        ? tr('Рейтинг у задачах, статистика, повторення, вправи й збережена партія з тренером будуть видалені – і на цьому пристрої, і в акаунті гри.')
        : tr('Рейтинг у задачах, статистика, повторення, вправи й збережена партія з тренером будуть видалені з цього пристрою.'), tr('Скинути'))) return;
      // новий епох: на інших пристроях старий прогрес теж поступиться скинутому (train-merge.js)
      T = clone(DEF); T.epoch = Date.now(); save(); schedulePush(500);
      Object.assign(P, { pos: null, row: null, item: null, snaps: [], done: false, busy: false, loading: false, msg: null, mode: 'auto', theme: null, tok: P.tok + 1 });
      coachReset(); E.L = null; E.pos = null;
      renderProgress();
    }
  },
};

const MODES = { puzzles: PUZZLES, coach: COACH, endgame: ENDGAME, progress: PROGRESS };
// клавіші: ← → - ходи розв’язку чи партії після кінця, Enter - наступна задача
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (cur === PUZZLES && P.done) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); PUZZLES.act('prev'); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); PUZZLES.act('fwd'); }
  } else if (cur === COACH && G()?.over) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); COACH.act('vprev'); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); COACH.act('vnext'); }
  }
});

renderSound();
// адреса з #coach, #endgame… - відкрити ту вкладку (зокрема, коли її змінили вручну)
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (MODES[h] && h !== T.tab) setTab(h); });
const hashTab = (location.hash || '').slice(1);
setTab(MODES[hashTab] ? hashTab : T.tab || 'puzzles');
try { sessionStorage.removeItem('tsh:reload'); } catch { /* немає сховища */ }   // сторінка запустилася (див. обробник error у training.html)
// для тестів і налагодження: стан розділу (без впливу на роботу сторінки)
globalThis.__training = { P, C, E, get T() { return T; }, board, ask, explainReply, syncTrain, streak, quality, whyMove: (fen, uci) => { const p = fromFen(fen); return whyMove(p, fromUci(p, uci)); } };
