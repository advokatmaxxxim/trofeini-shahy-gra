// Трофейні шахи: інтерфейс партії.
// Правила - у core.js (те саме ядро, що пройшло perft і самоігри), рушій - у worker.js.
import {
  Position, RULESETS, DEFAULT_RULES_ID, rulesOf, isClassical, WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  typeOf, colorOf, TROPHY_OF_VICTIM,
} from './core.js?v=06b6c6b150a0';
import { Engine, packMove } from './engine.js?v=06b6c6b150a0';
// рушій з книгою дебютів (levels.js → human.js → book.js) рахує воркер; тут лише таблиця рівнів,
// а запасний chooseMove підвантажується в runInline, коли воркера немає
import { LEVELS } from './level-table.js?v=06b6c6b150a0';
import * as net from './online.js?v=06b6c6b150a0';
import * as archive from './history.js?v=06b6c6b150a0';
import * as cloud from './cloud.js?v=06b6c6b150a0';
import * as share from './share.js?v=06b6c6b150a0';
import * as native from './native.js?v=06b6c6b150a0';
import { tr, plural, cap, en, LOCALE } from './i18n.js?v=06b6c6b150a0';
import { boardKeys, moveWords, say } from './a11y.js?v=06b6c6b150a0';

const FILES = 'abcdefgh';
const sqName = (s) => FILES[s & 7] + ((s >> 3) + 1);
// фігура - порожній span, малюнок дає CSS-клас (набір фігур вбудовано в index.html)
// клас фігури з префіксом f, бо клас кольору b (чорні) інакше збігся б зі слоном
const PIECE_LETTER = { 1: 'fp', 2: 'fn', 3: 'fb', 4: 'fr', 5: 'fq', 6: 'fk' };
const pieceHtml = (type, color, extra = '') => `<span class="pc ${color === WHITE ? 'w' : 'b'} ${PIECE_LETTER[type]}${extra}"></span>`;
const badgeHtml = (kind, cls = 'badge') => `<span class="${cls}">${pieceHtml(kind, BLACK)}</span>`;
// нотація: українські літери фігур і «:» для взяття; англійська - N, B, R, Q, K і «x»
const LETTER = en ? { 1: '', 2: 'N', 3: 'B', 4: 'R', 5: 'Q', 6: 'K' } : { 1: '', 2: 'К', 3: 'С', 4: 'Т', 5: 'Ф', 6: 'Кр' };
const TRO_SUFFIX = en ? { 1: 'p', 2: 'N', 3: 'B', 4: 'R', 5: 'Q' } : { 1: 'п', 2: 'К', 3: 'С', 4: 'Т', 5: 'Ф' };
const CAPTURE = en ? 'x' : ':';
// назви фігур: називний відмінок, знахідний (кого взяли) і родовий (заряд кого); англійською - одна форма
const NOM = en ? { 1: 'pawn', 2: 'knight', 3: 'bishop', 4: 'rook', 5: 'queen', 6: 'king' } : { 1: 'пішак', 2: 'кінь', 3: 'слон', 4: 'тура', 5: 'ферзь', 6: 'король' };
const ACC = en ? NOM : { 1: 'пішака', 2: 'коня', 3: 'слона', 4: 'туру', 5: 'ферзя' };
const TRO_GEN = en ? NOM : { 1: 'пішака', 2: 'коня', 3: 'слона', 4: 'тури', 5: 'ферзя' };
const TRO_ACT = en
  ? { 1: 'move once as a pawn (one square forward or capture diagonally forward)', 2: 'move once as a knight', 3: 'move once as a bishop', 4: 'move once as a rook', 5: 'move once as a queen' }
  : { 1: 'раз сходити пішаком (на клітинку вперед або взяти навскіс уперед)', 2: 'раз сходити конем', 3: 'раз сходити слоном', 4: 'раз сходити турою', 5: 'раз сходити ферзем' };
const FEM = { 4: true };
const INS = en ? NOM : { 1: 'пішаком', 2: 'конем', 3: 'слоном', 4: 'турою', 5: 'ферзем', 6: 'королем' };   // пішак «став конем» - перетворення
const unpack = (x) => ({ from: x & 63, to: (x >> 6) & 63, promo: (x >> 12) & 7, tk: (x >> 15) & 7, flag: (x >> 18) & 7 });
const sameMove = (a, b) => a.from === b.from && a.to === b.to && a.promo === b.promo && a.tk === b.tk;

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem('tsh:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tsh:' + k, JSON.stringify(v)); } catch { /* сховище недоступне - працюємо без нього */ } },
};

// кнопка «Назад» браузера на сайті (syncBack нижче); у застосунку «Назад» обробляє Android, у вбудованому фреймі - не чіпаємо
const BACK = { on: !native.inApp && window.top === window, level: 0, busy: 0, timer: 0, hash: location.hash };

// --- стан партії ------------------------------------------------------------
const S = {
  rules: DEFAULT_RULES_ID, // правила партії: трофейні або 'classical' (src/core.js, RULESETS)
  mode: 'ai',            // ai | local | online
  level: 4,              // типовий рівень машини - «Клубний» (і для трофейних, і для класичних шахів)
  me: WHITE,             // мій колір у режимах ai і online
  orient: WHITE,
  control: { base: 600, inc: 2 },   // секунди; null - без годинника
  pos: null,
  moves: [],             // упаковані ходи
  sans: [],
  tks: [],               // чи був хід зарядом - для запису
  durations: [],         // час обдумування кожного ходу, мс; перший хід кожної сторони - 0
  turnStart: 0,          // локальний час початку поточного ходу
  endRun: 0,             // скільки думала сторона, на чиєму ході партія скінчилася (прапорець, здача), мс
  over: null,            // {result: 'white'|'black'|'draw', reason}
  sel: -1,
  showThreats: false,
  undos: 1,
  thinking: false,
  aiReq: 0,
  event: null,           // {text, cls}
  eventMine: null,       // пояснення свого ходу проти машини - лишається після її відповіді
  lastMove: null,
  gid: null,             // онлайн-партія
  drawOffer: null,       // колір, що запропонував нічию (WHITE = 0, тож перевіряти через != null)
  joinedSeen: false,     // уже показали, що суперник приєднався
  connLost: false,       // онлайн: немає зв’язку із сервером
};
const classical = () => isClassical(S.rules);
const hasDrawOffer = () => S.drawOffer != null && !S.over;
const theirDrawOffer = () => hasDrawOffer() && S.drawOffer !== S.me;

// --- дошка ------------------------------------------------------------------
const boardEl = $('board');
const cells = [];
for (let i = 0; i < 64; i++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sq';
  b.addEventListener('click', () => {
    const sq = cellToSq(i);
    if (sq === DRAG.skipSq && performance.now() < DRAG.skipUntil) { DRAG.skipSq = -1; return; }   // уже оброблено натисканням
    onSquare(sq);
  });
  boardEl.appendChild(b);
  cells.push(b);
}
boardKeys(boardEl, cells);
// координати (a-h, 1-8) - окремим шаром поверх дошки, не всередині клітинок: це підказка для очей, а програма
// читання екрана називає клітинку з її aria-label («e2 пішак»)
const coordsEl = document.createElement('div');
coordsEl.className = 'coords';
coordsEl.setAttribute('aria-hidden', 'true');
boardEl.appendChild(coordsEl);
let coordsFor = null;
function renderCoords() {
  if (coordsFor === S.orient) return;
  coordsFor = S.orient;
  let h = '';
  for (let i = 0; i < 64; i++) {
    const row = i >> 3, col = i & 7;
    if (row !== 7 && col !== 0) continue;
    const sq = cellToSq(i), dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
    h += `<span class="cc${dark ? ' dark' : ''}" style="left:${col * 12.5}%;top:${row * 12.5}%">`
      + (row === 7 ? `<span class="coord f">${FILES[sq & 7]}</span>` : '')
      + (col === 0 ? `<span class="coord r">${(sq >> 3) + 1}</span>` : '') + '</span>';
  }
  coordsEl.innerHTML = h;
}
function cellToSq(i) {
  const row = i >> 3, col = i & 7;
  return S.orient === WHITE ? (7 - row) * 8 + col : row * 8 + (7 - col);
}
function sqToCell(sq) {
  const r = sq >> 3, f = sq & 7;
  return S.orient === WHITE ? (7 - r) * 8 + f : r * 8 + (7 - f);
}
// вміст клітинки переписуємо, лише коли він змінився, - так анімація ходу не обривається
const cellHtml = new Array(64).fill(null);

function legalMoves() { return S.over ? [] : S.pos.generate(); }

function myTurn() {
  if (S.over || S.thinking) return false;
  if (S.mode === 'local') return true;
  return S.pos.side === S.me;
}

// колір фігури для читання екрана: «d4 білий пішак», «e5 чорна тура»
const colorWord = (pc) => (en ? (colorOf(pc) === WHITE ? 'white' : 'black')
  : (colorOf(pc) === WHITE ? (FEM[typeOf(pc)] ? 'біла' : 'білий') : (FEM[typeOf(pc)] ? 'чорна' : 'чорний')));

function render() {
  scheduleBack();                                     // перегляд ходу, кінець партії - чи потрібен запис для «Назад»
  const view = VIEW_LIVE.ply != null;                 // перегляд ходу партії, що йде: дошка показує ту позицію
  const p = view ? VIEW_LIVE.pos : S.pos;
  const lastMove = view ? VIEW_LIVE.last : S.lastMove;
  const legal = view ? [] : legalMoves();
  const fromSel = S.sel >= 0 ? legal.filter((m) => m.from === S.sel) : [];
  const blocked = S.sel >= 0 && myTurn() ? p.blockedByCharges().filter((m) => m.from === S.sel && !fromSel.some((x) => x.to === m.to)) : [];
  const threat = S.showThreats ? p.chargeAttackSquares(p.side ^ 8) : null;
  const checkSq = p.inCheck() ? p.kingSquare(p.side) : -1;

  for (let i = 0; i < 64; i++) {
    const sq = cellToSq(i);
    const el = cells[i];
    const dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
    const cls = ['sq'];
    if (dark) cls.push('dark');
    if (lastMove && lastMove.from === sq) cls.push('last', 'from');
    if (lastMove && lastMove.to === sq) cls.push('last', 'to');
    if (sq === S.sel) cls.push('sel');
    if (threat && threat[sq]) cls.push('threat');
    if (sq === checkSq) cls.push('check');
    if (DRAG.ghost && DRAG.press?.sq === sq) cls.push('drag-src');
    if (DRAG.ghost && DRAG.over === sq) cls.push('drag-over');
    el.className = cls.join(' ');
    let html = '';
    const pc = p.board[sq];
    if (pc) {
      html += pieceHtml(typeOf(pc), colorOf(pc), p.t1[sq] ? ' charged' : '');
      if (p.t1[sq]) html += badgeHtml(p.t1[sq]);
    }
    const tgt = fromSel.filter((m) => m.to === sq);
    if (tgt.length) {
      const cap = !!pc || tgt[0].flag === 2;
      html += `<span class="mk ${tgt[0].tk ? 't' : 'n'}${cap ? ' cap' : ''}"></span>`;
    } else if (blocked.some((m) => m.to === sq)) {
      html += '<span class="mk x">×</span>';
    }
    if (cellHtml[i] !== html) { el.innerHTML = html; cellHtml[i] = html; }
    el.setAttribute('aria-label', sqName(sq) + (pc ? ' ' + colorWord(pc) + ' ' + NOM[typeOf(pc)] + (p.t1[sq] ? tr(', заряд {piece}', { piece: TRO_GEN[p.t1[sq]] }) : '') : '')
      + (sq === S.sel ? tr(', вибрано') : tgt.length ? tr(', сюди можна') : ''));
  }
  renderCoords();
  boardEl.classList.toggle('viewing', view);
  renderPlayers();
  renderStatus(legal);
  renderMoves();
  renderButtons();
  updateTitle();
  syncAwake();
}

// онлайн: поки вкладка чи застосунок у фоні, а хід ваш - це видно в заголовку
const TITLE = document.title;
function updateTitle() {
  const mine = S.mode === 'online' && !S.over && net.opponentJoined() && S.pos.side === S.me;
  const t = mine && document.hidden ? '● ' + tr('Ваш хід') + ' – ' + TITLE : TITLE;
  if (document.title !== t) document.title = t;
}
document.addEventListener('visibilitychange', () => { if (S.pos) updateTitle(); });

function levelName(l) { return tr(LEVELS[l]?.name ?? ''); }
// причина завершення партії зберігається українською (в архіві, на сервері, у посиланні ?r=) - показуємо мовою сторінки
function reasonText(r) { return tr(r || ''); }
function winnerText(result) { return result === 'white' ? tr('Перемога білих') : tr('Перемога чорних'); }
// Імена суперників можна приховати: усі («Профіль») або окремого гравця (⋯ біля імені). Перелік - лише на пристрої
const namesHidden = () => store.get('names-hidden', []) ?? [];
const nameShown = () => !store.get('names-off') && !namesHidden().includes(S.oppId);
const oppName = () => (S.mode === 'online' && S.oppId ? S.players?.[S.me === WHITE ? 'black' : 'white']?.name : '') || '';
function sideLabel(color) {
  const name = color === WHITE ? tr('Білі') : tr('Чорні');
  if (S.mode === 'ai') return color === S.me ? tr('Ви') + ' · ' + name.toLowerCase() : `${tr('Машина')} · ${levelName(S.level)}`;
  if (S.mode === 'online') {
    const p = S.players?.[color === WHITE ? 'white' : 'black'];
    const r = p?.rating ? ` (${Math.round(p.rating.rating)})` : '';
    if (color === S.me) return tr('Ви') + ' · ' + name.toLowerCase() + r;
    return (nameShown() && p?.name || tr('Суперник')) + ' · ' + name.toLowerCase() + r;
  }
  return name;
}

function renderPlayers() {
  const top = S.orient === WHITE ? BLACK : WHITE;
  const bottom = top ^ 8;
  for (const [id, color] of [['p-top', top], ['p-bottom', bottom]]) {
    const box = $(id);
    box.querySelector('.label').textContent = sideLabel(color);
    const av = box.querySelector('.avatar');
    const avHtml = pieceHtml(KING, color);
    if (av.innerHTML !== avHtml) av.innerHTML = avHtml;
    box.querySelector('.clock').classList.toggle('cw', color === WHITE);   // годинник білих світлий, чорних темний
    box.classList.toggle('active', !S.over && S.pos.side === color);
    const charges = [];
    for (let sq = 0; sq < 64; sq++) {
      const pc = S.pos.board[sq];
      if (pc && colorOf(pc) === color && S.pos.t1[sq]) charges.push(badgeHtml(S.pos.t1[sq], 'chg'));
    }
    const chEl = box.querySelector('.charges'), chHtml = charges.join('');
    if (chEl.innerHTML !== chHtml) chEl.innerHTML = chHtml;
    renderCaptured(box.querySelector('.captured'), color);
  }
  // суперник онлайн завжди вгорі, доки дошку не розвернуто; ⋯ - біля його імені
  const more = $('name-more');
  more.hidden = !oppName() || !!store.get('names-off');
  const home = $(S.orient === S.me ? 'p-top' : 'p-bottom');
  if (more.parentElement !== home) home.insertBefore(more, home.querySelector('.charges'));
  renderClocks();
}

// Узяті фігури беремо з історії ходів (стек undo позиції), а не з різниці на дошці,
// тож перетворення пішака список не псує. Перевага - за матеріалом на дошці.
const PIECE_POINTS = [0, 1, 3, 3, 5, 9, 0];
function renderCaptured(el, color) {
  const took = [];
  for (const u of S.pos.undo) if (u.capPc && colorOf(u.capPc) !== color) took.push(typeOf(u.capPc));
  took.sort((a, b) => a - b);
  let adv = 0;
  for (let sq = 0; sq < 64; sq++) {
    const pc = S.pos.board[sq];
    if (pc) adv += (colorOf(pc) === color ? 1 : -1) * PIECE_POINTS[typeOf(pc)];
  }
  let html = '';
  for (let i = 0; i < took.length;) {
    let j = i; while (j < took.length && took[j] === took[i]) j++;
    html += '<span class="grp">' + pieceHtml(took[i], color ^ 8).repeat(j - i) + '</span>';
    i = j;
  }
  if (adv > 0) html += `<span class="adv">+${adv}</span>`;
  el.innerHTML = html;
  el.setAttribute('aria-label', took.length ? tr('Узято: ') + took.map((t) => NOM[t]).join(', ') : tr('Узятих фігур немає'));
}

// --- годинник ---------------------------------------------------------------
function clockState(now = performance.now()) {
  if (!S.control) return null;
  const base = S.control.base * 1000, inc = S.control.inc * 1000;
  const used = { [WHITE]: 0, [BLACK]: 0 }, made = { [WHITE]: 0, [BLACK]: 0 };
  S.durations.forEach((d, i) => {
    const side = i % 2 === 0 ? WHITE : BLACK;
    used[side] += d; made[side]++;
  });
  const run = S.pos.side;
  if (S.over) used[run] += S.endRun;               // партія скінчилася посеред ходу - час цього ходу не повертаємо
  else if (made[run] > 0 && S.turnStart) used[run] += now - S.turnStart;
  return {
    [WHITE]: base - used[WHITE] + inc * made[WHITE],
    [BLACK]: base - used[BLACK] + inc * made[BLACK],
  };
}

// Пауза: у партії з машиною чи вдвох годинник стоїть, поки гра прихована (згорнули застосунок, вхідний дзвінок,
// інша вкладка) - початок ходу зсувається на час паузи. В онлайн-партії годинник іде: суперник чекає на хід.
const PAUSE = { at: 0 };
document.addEventListener('visibilitychange', () => {
  const pausable = S.pos && S.control && !S.over && S.mode !== 'online' && S.turnStart;
  if (document.visibilityState === 'hidden') { if (pausable && !PAUSE.at) PAUSE.at = performance.now(); return; }
  if (!PAUSE.at) return;
  const d = performance.now() - PAUSE.at;
  PAUSE.at = 0;
  // хід, зроблений під час паузи (машина ходить і у згорнутій грі), почав новий відлік - зсуваємо лише його частину
  if (pausable) { S.turnStart += Math.min(d, performance.now() - S.turnStart); renderClocks(); }
});

function fmt(ms) {
  ms = Math.max(0, ms);
  if (ms < 20000) return (Math.floor(ms / 100) / 10).toFixed(1);
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
}

function renderClocks() {
  const st = clockState();
  const top = S.orient === WHITE ? BLACK : WHITE;
  for (const [id, color] of [['clock-top', top], ['clock-bottom', top ^ 8]]) {
    const el = $(id);
    el.hidden = !st;
    if (!st) continue;
    el.textContent = fmt(st[color]);
    el.classList.toggle('low', st[color] < 20000 && !S.over && S.pos.side === color);
  }
}

setInterval(() => {
  if (!S.control || S.over || !S.pos) return;
  renderClocks();
  const st = clockState();
  const run = S.pos.side;
  if (S.mode === 'online') {
    if (!net.opponentJoined()) return;
    // свій прапорець фіксуємо самі: суперник міг закрити гру, і партія лишилася б незавершеною
    if (run === S.me) { if (st[run] <= 0) flag(run); return; }
    // прапорець суперника - лише зі зв’язком: його хід міг просто не дійти
    if (S.connLost || net.connected?.() === false) return;
    if (st[run] <= -1500) flag(run);                       // запас на затримку мережі
  } else if (st[run] <= 0) flag(run);
}, 100);

function onlyKing(color) {
  for (let sq = 0; sq < 64; sq++) {
    const pc = S.pos.board[sq];
    if (pc && colorOf(pc) === color && typeOf(pc) !== KING) return false;
  }
  return true;
}

function flag(loser) {
  const winner = loser ^ 8;
  // причини завершення зберігаються українською (в архіві й на сервері), перекладаються під час показу: reasonText()
  const over = onlyKing(winner) ? { result: 'draw', reason: 'час вийшов, але в суперника лишився сам король' }
    : { result: winner === WHITE ? 'white' : 'black', reason: 'час вийшов' };
  // прапорець суперника спершу підтверджує сервер - інакше тут була б перемога, а в базі партія тривала б
  if (S.mode === 'online' && loser !== S.me && net.claimFlag) { net.claimFlag(over); return; }
  finish(over);
  if (S.mode === 'online') net.writeResult(S.over);
}

// --- хід ----------------------------------------------------------------------
// рокіровка: в українському записі - нулями (0-0, 0-0-0), як у додатку C Правил FIDE і в тренуванні; англійською - O-O
function sanOf(m, legal, p = S.pos) {
  if (m.flag === 3) return en ? 'O-O' : '0-0';
  if (m.flag === 4) return en ? 'O-O-O' : '0-0-0';
  const t = typeOf(p.board[m.from]);
  const cap = !!p.board[m.to] || m.flag === 2;
  let s = '';
  if (t === PAWN && !m.tk) {
    s = cap ? FILES[m.from & 7] + CAPTURE : '';
  } else {
    s = LETTER[t] || '';
    const rivals = legal.filter((x) => x.to === m.to && x.from !== m.from && !!x.tk === !!m.tk && typeOf(p.board[x.from]) === t);
    if (rivals.length) {
      const sameFile = rivals.some((x) => (x.from & 7) === (m.from & 7));
      const sameRank = rivals.some((x) => (x.from >> 3) === (m.from >> 3));
      if (!sameFile) s += FILES[m.from & 7];
      else if (!sameRank) s += (m.from >> 3) + 1;
      else s += sqName(m.from);
    }
    if (t === PAWN && cap) s = FILES[m.from & 7];      // пішак, що бере зарядом, - як звичайне взяття пішаком
    if (cap) s += CAPTURE;

  }
  s += sqName(m.to);
  if (m.promo) s += '=' + LETTER[m.promo];
  if (m.tk) s += '*' + TRO_SUFFIX[m.tk];
  return s;
}

function describeCapture(m, before) {
  if (classical()) return null;                       // у класичних шахах про взяття нічого пояснювати
  const p = S.pos;
  const moverColor = before.color;
  const own = S.mode === 'local' ? null : moverColor === S.me;
  const moverName = NOM[before.type];
  const fem = FEM[before.type];
  const adj = own === null ? (moverColor === WHITE ? (fem ? 'Біла ' : 'Білий ') : (fem ? 'Чорна ' : 'Чорний '))
    : own ? (fem ? 'Ваша ' : 'Ваш ') : (fem ? 'Чужа ' : 'Чужий ');
  const who = adj + moverName;
  const vt = before.victimType;
  if (en) return describeCaptureEn(m, before, own);
  const became = m.promo ? ` і став ${INS[m.promo]}` : '';    // перетворюється лише пішак (чоловічий рід)
  if (!vt) {
    if (before.spent) return { text: `${who} витратив${fem ? 'ла' : ''} заряд ${TRO_GEN[before.spent]}${became}.`, cls: '' };
    return m.promo ? { text: `${who} дійшов до останнього ряду${became}.`, cls: '' } : null;
  }
  const kind = TROPHY_OF_VICTIM[vt];
  const nowCount = p.trophyCount(m.to);
  const granted = nowCount > before.count - (m.tk ? 1 : 0);
  const took = `${who} узя${fem ? 'ла' : 'в'} ${ACC[vt]}${became}`;
  let tail = '';
  // заряд узятої фігури - її рід: «Її заряд згорів разом із нею» лише про туру
  if (before.victimCharged) tail = FEM[vt] ? ' Її заряд згорів разом із нею.' : ' Його заряд згорів разом із ним.';
  if (granted) {
    return { text: `${took}: тепер може <b>${TRO_ACT[kind]}</b>.${tail}`, cls: 'charge' };
  }
  let why;
  if (before.type === KING) why = 'король зарядів не отримує';
  else if (m.promo) why = 'новій фігурі цей хід нічого не додає';
  else if (before.count - (m.tk ? 1 : 0) >= 1) why = `у ${fem ? 'неї' : 'нього'} уже є заряд`;
  else why = `${moverName} і так так ходить`;
  return { text: `${took}. Заряду немає: ${why}.${tail}`, cls: '' };
}
// те саме англійською: без роду й відмінків, тому окремо, а не через словник
function describeCaptureEn(m, before, own) {
  const p = S.pos;
  const piece = NOM[before.type];
  const who = own === null ? `${before.color === WHITE ? 'White' : 'Black'}’s ${piece}` : own ? `Your ${piece}` : `The opponent’s ${piece}`;
  const vt = before.victimType;
  const became = m.promo ? ` and became a ${NOM[m.promo]}` : '';
  if (!vt) {
    if (before.spent) return { text: `${who} used its ${NOM[before.spent]} charge${became}.`, cls: '' };
    return m.promo ? { text: `${who} reached the last rank${became}.`, cls: '' } : null;
  }
  const kind = TROPHY_OF_VICTIM[vt];
  const granted = p.trophyCount(m.to) > before.count - (m.tk ? 1 : 0);
  const took = `${who} took a ${NOM[vt]}${became}`;
  const tail = before.victimCharged ? ' Its charge was lost with it.' : '';
  if (granted) return { text: `${took}: now it can <b>${TRO_ACT[kind]}</b>.${tail}`, cls: 'charge' };
  let why;
  if (before.type === KING) why = 'the king gets no charges';
  else if (m.promo) why = 'this move adds nothing to the new piece';
  else if (before.count - (m.tk ? 1 : 0) >= 1) why = 'it already has a charge';
  else why = `a ${piece} already moves like that`;
  return { text: `${took}. No charge: ${why}.${tail}`, cls: '' };
}


function applyMove(m, { duration = null, remote = false, dragged = false } = {}) {
  if (S.over) return false;                           // партія вже скінчилася (час вийшов, поки гравець вибирав фігуру)
  const p = S.pos;
  const legal = p.generate();
  const lm = legal.find((x) => sameMove(x, m));
  if (!lm) return false;
  if (VIEW_LIVE.ply != null) { VIEW_LIVE.ply = null; VIEW_LIVE.pos = null; }   // новий хід - назад до партії
  const now = performance.now();
  const side = p.side;
  const madeBySide = S.moves.filter((_, i) => (i % 2 === 0 ? WHITE : BLACK) === side).length;
  // хід під час паузи (гра згорнута): час після початку паузи на годиннику не рахуємо
  const end = PAUSE.at && PAUSE.at > S.turnStart && S.mode !== 'online' ? PAUSE.at : now;
  const dur = duration ?? (madeBySide === 0 || !S.turnStart ? 0 : end - S.turnStart);
  const san = sanOf(lm, legal);
  const vsq = lm.flag === 2 ? (side === WHITE ? lm.to - 8 : lm.to + 8) : lm.to;
  const victim = p.board[vsq];
  const before = {
    color: side, type: typeOf(p.board[lm.from]), count: p.trophyCount(lm.from), spent: lm.tk,
    victimType: victim ? typeOf(victim) : 0, victimCharged: victim ? p.trophyCount(vsq) > 0 : false,
  };
  const who = remote || (S.mode === 'ai' && side !== S.me) ? 'opp' : S.mode === 'local' ? 'local' : 'me';
  const anim = {
    from: lm.from, to: lm.to, vsq, victim, tk: lm.tk, who, dragged,
    rook: lm.flag === 3 ? (side === WHITE ? [7, 5] : [63, 61]) : lm.flag === 4 ? (side === WHITE ? [0, 3] : [56, 59]) : null,
  };
  p.make(lm);
  anim.granted = !!victim && p.trophyCount(lm.to) > before.count - (lm.tk ? 1 : 0);   // новий заряд за це взяття
  const suffix = p.inCheck() ? (p.generate().length ? '+' : '#') : '';
  S.moves.push(packMove(lm));
  S.sans.push(san + suffix);
  S.tks.push(!!lm.tk);
  S.durations.push(dur);
  S.turnStart = now;
  S.lastMove = { from: lm.from, to: lm.to };
  S.sel = -1;
  S.drawOffer = null;
  const ev = describeCapture(lm, before);
  // проти машини: відповідь приходить за секунду, тож пояснення свого ходу не стираємо - показуємо обидва
  const mine = S.mode === 'ai' && side !== S.me ? S.eventMine : null;
  S.event = mine ? (ev ? { text: mine.text + '<br>' + ev.text, cls: ev.cls || mine.cls } : mine) : ev;
  S.eventMine = S.mode === 'ai' && side === S.me ? ev : null;
  AWAKE.last = now;
  checkOutcome();
  if (S.mode === 'online' && !remote) net.sendMove(S.moves.slice(), S.durations.slice());
  // мат, пат, повторення, 50 ходів - результат на сервер (першим записаний - остаточний; пишуть обидва)
  if (S.mode === 'online' && S.over) net.writeResult(S.over);
  save();
  render();
  animateMove(anim);
  // хід суперника (удвох - кожен хід) вголос: рядок стану каже лише «Ваш хід»
  if (S.moves.length <= 2 && who !== 'opp') countGame('start');
  if (who !== 'me') say(`${who === 'local' ? (side === WHITE ? tr('Білі') : tr('Чорні')) : S.mode === 'ai' ? tr('Машина') : tr('Суперник')}: ${moveWords(lm, side | before.type, victim, p)}.`);
  sound(anim.granted ? 'charge' : victim ? 'capture' : suffix ? 'check' : 'move');
  if (remote) buzz(30);
  if (!S.over) maybeAI();
  return true;
}

// --- анімація ходу -------------------------------------------------------------
// Фігура їде з поля на поле, узята гасне під нею, тура в рокіровці їде разом із королем.
// Хід суперника повільніший і закінчується спалахом рамки, щоб його не проґавити.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.22,.8,.26,1)';
let animBusyUntil = 0;
function animateMove(a) {
  if (reduceMotion.matches || !cells[0].isConnected) return;
  const dur = a.who === 'opp' ? 360 : a.who === 'local' ? 260 : 190;
  animBusyUntil = performance.now() + dur + 450;
  const cellOf = (sq) => cells[sqToCell(sq)];
  const slide = (fromSq, toSq, skipBadge) => {
    const toEl = cellOf(toSq);
    const f = cellOf(fromSq).getBoundingClientRect(), t = toEl.getBoundingClientRect();
    const dx = f.left - t.left, dy = f.top - t.top;
    toEl.classList.add('lift');
    for (const el of toEl.querySelectorAll(':scope > .pc, :scope > .badge')) {
      if (skipBadge && el.classList.contains('badge')) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: dur, easing: EASE });
    }
    setTimeout(() => toEl.classList.remove('lift'), dur + 30);
  };
  if (a.victim) {
    const cell = cellOf(a.vsq);
    const g = document.createElement('span');
    g.className = `pc ghost ${colorOf(a.victim) === WHITE ? 'w' : 'b'} ${PIECE_LETTER[typeOf(a.victim)]}`;
    cell.prepend(g);
    g.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 1, offset: 0.6 }, { opacity: 0, transform: 'scale(.6)' }],
      { duration: dur + 160, easing: 'ease-in', fill: 'forwards' }).finished.finally(() => g.remove());
  }
  if (!a.dragged) slide(a.from, a.to, a.granted);        // перетягнута фігура вже на місці
  if (a.rook) slide(a.rook[0], a.rook[1], false);
  const toEl = cellOf(a.to);
  if (a.granted) {
    toEl.querySelector(':scope > .badge')?.animate([{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.25)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)' }],
      { duration: 420, delay: dur, easing: 'ease-out', fill: 'backwards' });
  }
  if (a.who !== 'me' || a.tk) {
    const ring = document.createElement('span');
    ring.className = 'land' + (a.tk ? ' charge' : '');
    toEl.appendChild(ring);
    ring.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'scale(1)', offset: 0.35 }, { opacity: 0, transform: 'scale(1.06)' }],
      { duration: 700, delay: dur * 0.75, easing: 'ease-out', fill: 'both' }).finished.finally(() => ring.remove());
  }
}

function checkOutcome() {
  const p = S.pos;
  const n = p.generate().length;
  if (n === 0) {
    if (p.inCheck()) finish({ result: p.side === WHITE ? 'black' : 'white', reason: 'мат' });
    else finish({ result: 'draw', reason: 'пат' });
  } else if (p.onlyKings()) finish({ result: 'draw', reason: 'лишилися самі королі' });
  else if (p.half >= p.rules.fiftyMoveLimit) finish({ result: 'draw', reason: 'правило 50 ходів' });
  else if (p.isRepetition()) finish({ result: 'draw', reason: 'трикратне повторення позиції' });
}

// час поточного ходу (для годинника): хід не перший для цієї сторони і відлік іде; пауза (гра прихована) не рахується
function runningTime(now = performance.now()) {
  if (!S.control || !S.turnStart || !S.pos) return 0;
  const side = S.pos.side === WHITE ? 0 : 1;
  if (!S.durations.some((_, i) => i % 2 === side)) return 0;
  const end = PAUSE.at && PAUSE.at > S.turnStart && S.mode !== 'online' ? PAUSE.at : now;
  return Math.max(0, end - S.turnStart);
}

function finish(o, { quiet = false } = {}) {
  if (S.over) return;
  S.endRun = runningTime();
  S.over = o;
  S.thinking = false;
  // партія скінчилася, поки було відкрито вибір фігури для пішака або «Здатися?» - питати вже нема про що
  closeDialog('dlg-promo');
  if ($('dlg-confirm').open) answerConfirm(false);
  recordGame();
  save();
  render();
  watchRematch();
  if (quiet) return;
  // вікно результату - коли останній хід уже доїхав
  const show = () => {
    const wait = animBusyUntil - performance.now();
    if (wait > 0) { setTimeout(show, wait); return; }
    if (S.over === o) showEnd();
  };
  setTimeout(show, 0);
}

function showEnd({ quiet = false } = {}) {
  const o = S.over;
  S.endBack = false;
  let title, text;
  if (o.result === 'draw') { title = tr('Нічия'); text = cap(reasonText(o.reason)) + '.'; }
  else {
    const winner = o.result === 'white' ? WHITE : BLACK;
    const won = winnerText(o.result);
    if (S.mode === 'local') title = won;
    else title = winner === S.me ? tr('Ви виграли') : tr('Ви програли');
    // удвох переможця вже названо в заголовку - не повторюємо
    text = S.mode === 'local' ? `${cap(reasonText(o.reason))}.` : `${cap(reasonText(o.reason))}. ${won}.`;
  }
  const best = bestPieceText();
  if (best) text += ` ${best}`;
  $('end-title').textContent = title;
  $('end-text').textContent = text;
  // «Увійдіть, щоб партія не загубилася» - усім, хто не ввійшов (а не тим, у кого просто зник зв’язок з акаунтом)
  $('end-save').hidden = !cloud.enabled || cloud.signedIn() || !!cloud.limited() || cloud.lost()?.reason === 'offline';
  // одна порада за раз: легший рівень після двох поразок поспіль, інакше - після програної чи нічийної партії
  // з машиною - запросити в «Тренування» (лише на сайті: у застосунку цього абзацу немає)
  const easier = easierLevel();
  $('end-easier').hidden = !easier;
  if (easier) {
    $('end-easier').querySelector('span').textContent = tr('Дві поразки поспіль на рівні «{a}». Спробуйте легший – «{b}»: перемоги теж навчають.', { a: levelName(S.level), b: levelName(easier) });
    $('end-easier-btn').textContent = tr('Грати на «{b}»', { b: levelName(easier) });
  }
  const trainNote = $('end-train');
  if (trainNote) trainNote.hidden = !!easier || !(S.mode === 'ai' && net.kind !== 'artifact' && (o.result === 'draw' || (o.result === 'white' ? WHITE : BLACK) !== S.me));
  $('end-share-row').hidden = S.moves.length < 2;
  $('end-share-msg').hidden = true;
  $('end-share-panel').hidden = true;
  $('end-social-panel').hidden = true;
  renderRematch();
  openDialog('dlg-end');
  if (!quiet) sound('end');
  // партію дограно - нагода ще раз порадити застосунок (web/pwa/install.js; в самому застосунку цього файла немає)
  if (!quiet && !easier && S.moves.length >= archive.PLAYED) dispatchEvent(new Event('tsh:played'));
  endFresh = !quiet && S.moves.length >= archive.PLAYED;
}
// Застосунок: партію дограно, вікно результату закрито. Просити оцінку в Google Play (ReviewPrompt.kt) чи ні, вирішує
// рідна частина; ask - мить слушна: не після поразки, не посеред нової партії й не поверх іншого вікна
let endFresh = false;
$('dlg-end').addEventListener('close', () => {
  if (!endFresh) return;
  endFresh = false;
  setTimeout(() => {
    const lost = S.over && S.mode !== 'local' && S.over.result !== 'draw' && (S.over.result === 'white') !== (S.me === WHITE);
    native.send({ t: 'played', ask: !!S.over && !lost && !document.querySelector('dialog[open]') });
  }, 500);
});
// Після двох (чотирьох, шести…) поразок поспіль від машини на тому самому рівні - рівень, легший на один; самі не міняємо.
// Архів читаємо наперед: вікно результату з’являється одразу, а сховище відповідає із затримкою
let pastGames = [];
let pastTimer = 0;
const readPast = () => { clearTimeout(pastTimer); pastTimer = setTimeout(async () => { pastGames = (await archive.listGames().catch(() => [])).filter((r) => r.mode === 'ai').slice(0, 20); }, 300); };
readPast();
archive.onChange(readPast);
function easierLevel() {
  if (S.mode !== 'ai' || S.level < 2 || S.over.result === 'draw' || (S.over.result === 'white' ? WHITE : BLACK) === S.me) return null;
  const now = { mode: 'ai', level: S.level, outcome: 'loss', moves: S.moves };
  const { n } = archive.lossRun([now, ...pastGames.filter((r) => r.id !== S.gameId)]);
  return S.moves.length >= archive.PLAYED && n && n % 2 === 0 ? S.level - 1 : null;
}
$('end-easier-btn').onclick = () => {
  const level = easierLevel();
  if (!level) return;
  closeDialog('dlg-end');
  store.set('new', { ...(store.get('new') ?? {}), level: String(level) });
  startGame({ mode: 'ai', level, control: S.control, me: S.me, rules: S.rules });
};

// --- поділитися партією: картинка + посилання на перегляд (web/share.js) ------------------------
// посилання завжди на сайт гри: з артефакта claude.ai, з Android-застосунку чи з тестового сервера воно теж має вести туди.
// Мовою того, хто ділиться (англійська гра - /en/): прев’ю посилання в месенджері (назву, опис, банер) месенджер бере
// зі сторінки за посиланням, а сайт статичний - на головній адресі прев’ю завжди українське. Застосунок до 1.1.0
// адреси /en/ не знає і відкриє гру без перегляду партії (так само й запрошення - online-*.js)
// у версії-артефакті (claude.ai) сторінки «Тренування» немає - прибрати посилання з нижнього рядка
if (net.kind === 'artifact') { const a = document.querySelector('.credit a.train'); if (a) { a.nextSibling?.remove(); a.remove(); } $('opt-training')?.remove(); }
const SITE = native.inApp || /(^|\.)trofeini\.vn\.ua$/.test(location.hostname) || net.kind === 'artifact' ? native.SITE_URL + (en ? 'en/' : '') : location.origin + location.pathname;
function shareCaption(rec, frames) {
  const lastTk = frames[frames.length - 1].tk;
  const won = winnerText(rec.result);
  const reason = reasonText(rec.reason);
  const n = Math.ceil((frames.length - 1) / 2);
  const charges = frames.filter((f) => f.tk).length;
  let title;
  if (rec.reason === 'мат') title = lastTk ? tr('Мат зарядом {piece}!', { piece: TRO_GEN[lastTk] }) : tr('Мат!');
  else if (rec.result === 'draw') title = rec.reason.startsWith('нічия') ? cap(reason) : tr('Нічия: ') + reason;
  else title = `${won}: ${reason}`;
  const parts = [];
  if (rec.reason === 'мат') parts.push(won.toLowerCase());
  parts.push(`${n} ${plural(n, ['хід', 'ходи', 'ходів'], ['move', 'moves'])}`);
  if (!isClassical(rec.rules) && charges) parts.push(tr('ходів зарядом: {n}', { n: charges }));
  if (rec.mode === 'ai') parts.push(tr('проти машини ({level})', { level: levelName(rec.level) }));
  const sub = parts.join(' · ');
  const said = /[.!?…]$/.test(title) ? title : title + '.';     // «Мат!» - як є; «Перемога чорних: здача» - з крапкою
  return { title, sub: cap(sub), text: tr('{title} Подивіться партію хід за ходом і спробуйте самі:', { title: said }) };
}
// «Поділитися в месенджерах» - своя панель, як у запрошенні: Telegram, Viber, WhatsApp зверху, далі решта.
//   застосунок: кнопка месенджера одразу відкриває його з картинкою й текстом (рідна частина, Links.SHARE_APPS);
//     «Інше…» - системне меню без соцмереж;
//   телефон у браузері: месенджер отримує текст із посиланням (браузер не може передати файл конкретному
//     застосунку); «Надіслати з картинкою…» - системне меню з картинкою;
//   ПК: месенджер - текст із посиланням; картинку скопіювати (у чат вставляється Ctrl+V) чи зберегти;
//     «Інше…» - системне вікно (у Windows у ньому месенджерів немає, тому воно не головне).
const shareMode = () => (native.inApp ? 'app' : matchMedia('(pointer: coarse)').matches ? 'phone' : 'pc');
let SHARED = null;                 // що показує панель: {blob, text, url}
function sharePanelHtml({ blob, text, url }) {
  const mode = shareMode();
  if (mode === 'app') {
    const more = [`<button type="button" class="btn" data-sg="copy-link">${tr('Скопіювати посилання')}</button>`, `<button type="button" class="btn" data-sg="more">${tr('Інше…')}</button>`];
    return `<span class="sharebar">
    <button type="button" class="btn tg" data-sg="to:telegram">Telegram</button>
    <button type="button" class="btn vb" data-sg="to:viber">Viber</button>
    <button type="button" class="btn wa" data-sg="to:whatsapp">WhatsApp</button>
    ${more.join('')}
  </span>`;
  }
  const full = `${text} ${url}`;
  const tg = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  const vb = `viber://forward?text=${encodeURIComponent(full)}`;
  const wa = `https://wa.me/?text=${encodeURIComponent(full)}`;
  const more = [];
  if (mode === 'phone') {
    if (blob && navigator.share) more.push(`<button type="button" class="btn" data-sg="more">${tr('Надіслати з картинкою…')}</button>`);
    more.push(`<button type="button" class="btn" data-sg="copy-link">${tr('Скопіювати посилання')}</button>`);
  } else if (blob && navigator.clipboard?.write && window.ClipboardItem) more.push(`<button type="button" class="btn" data-sg="copy-img">${tr('Скопіювати картинку')}</button>`);
  if (mode === 'pc' && blob) more.push(`<button type="button" class="btn" data-sg="save">${tr('Зберегти картинку')}</button>`);
  if (mode === 'pc') more.push(`<button type="button" class="btn" data-sg="copy-link">${tr('Скопіювати посилання')}</button>`);
  if (mode === 'pc' && navigator.share) more.push(`<button type="button" class="btn" data-sg="more">${tr('Інше…')}</button>`);
  if (more.length % 2) more[more.length - 1] = more[more.length - 1].replace('class="btn"', 'class="btn full"');
  return `<span class="sharebar">
    <a class="btn tg" href="${tg}" target="_blank" rel="noopener">Telegram</a>
    <a class="btn vb" href="${vb}">Viber</a>
    <a class="btn wa" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>
    ${more.join('')}
  </span>`;
}
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-sg]');
  if (!t || !SHARED) return;
  const panel = t.closest('.share-panel');
  const say = (m) => { const el = panel && $(panel.dataset.msg); if (el) { el.textContent = m; el.hidden = !m; } };
  const { blob, text, url } = SHARED;
  try {
    if (t.dataset.sg === 'copy-img') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); say(tr('Картинку скопійовано – вставте її в чат (Ctrl+V).')); }
    if (t.dataset.sg === 'save') { share.saveImage(blob); say(tr('Картинку збережено.')); }
    if (t.dataset.sg === 'copy-link') {
      if (!(native.inApp && native.send({ t: 'copy', text: `${text} ${url}` }))) await navigator.clipboard.writeText(`${text} ${url}`);
      say(tr('Текст із посиланням скопійовано – вставте його в чат.'));
    }
    if (t.dataset.sg.startsWith('to:')) {
      const ok = await native.share({ text: `${text} ${url}`, blob, name: share.CARD_NAME, to: t.dataset.sg.slice(3), messengers: true });
      say(ok ? '' : tr('Не вдалося. Посилання на партію: ') + url);
    }
    if (t.dataset.sg === 'more') { say(await share.shareCard({ blob, text, url, messengers: true }) || ''); }
  } catch (err) {
    if (err?.name !== 'AbortError') say(tr('Не вдалося. Посилання на партію: ') + url);
  }
});
// кнопка «Поділитися партією» на ПК - перемикач: панель уже відкрита - повторне натискання її ховає
function closeSharePanel(panelId, say) {
  const panel = panelId && $(panelId);
  if (!panel || panel.hidden) return false;
  panel.hidden = true; panel.innerHTML = ''; say('');
  return true;
}
// партія для поділитися: кадри, підписи, посилання на перегляд хід за ходом
function shareData(rec) {
  const frames = buildFrames(rec);
  if (frames.length < 2) return null;
  const cap = shareCaption(rec, frames);
  const bottom = rec.myColor === BLACK ? 'b' : 'w';
  const url = SITE + '?r=' + share.encodeGame({ rules: rec.rules, result: rec.result, reason: rec.reason, moves: rec.moves.slice(0, frames.length - 1), bottom });
  const tagline = isClassical(rec.rules) ? tr('Шахи з машиною, удвох і з другом онлайн') : tr('Фігура, що бере, отримує хід узятої');
  return { frames, cap, bottom, url, tagline };
}
// «Поділитися в месенджерах» (Telegram, Viber, WhatsApp...): картинка фінальної позиції й посилання на перегляд.
// У застосунку системне меню - без соцмереж (для них кнопка «Поділитися в соцмережах»)
async function shareGame(rec, say, panelId, otherId) {
  if (closeSharePanel(panelId, say)) return;
  closeSharePanel(otherId, () => {});
  if (!rec) return;
  const d = shareData(rec);
  if (!d) { say(tr('У партії ще немає ходів.')); return; }
  const { frames, cap, bottom, url, tagline } = d;
  say(tr('Готуємо картинку…'));
  let blob = null;
  try {
    blob = await share.renderCard({
      frame: frames[frames.length - 1], flip: bottom === 'b', title: cap.title, subtitle: cap.sub, tagline,
      letters: PIECE_LETTER, colorOf, typeOf, white: WHITE,
    });
  } catch { /* без картинки - поділимося посиланням */ }
  const panel = panelId && $(panelId);
  if (panel) {
    SHARED = { blob, text: cap.text, url };
    panel.innerHTML = sharePanelHtml(SHARED);
    panel.hidden = false;
    const mode = shareMode();
    say(mode === 'app' ? tr('Месенджер отримає картинку й текст із посиланням: за ним друг подивиться партію хід за ходом.')
      : mode === 'phone' ? tr('Месенджер отримає текст із посиланням: за ним друг подивиться партію хід за ходом. Щоб надіслати ще й картинку – «Надіслати з картинкою…».')
        : tr('Месенджер отримає текст із посиланням: за ним друг подивиться партію хід за ходом. Картинку можна скопіювати й вставити в чат.'));
    return;
  }
  say(await share.shareCard({ blob, text: cap.text, url, messengers: true }) || '');
}
// «Поділитися в соцмережах»: вибір мережі й формату, відео чи картинка саме під неї (web/social.js)
async function shareSocial(rec, say, panelId, otherId) {
  if (closeSharePanel(panelId, say)) return;
  closeSharePanel(otherId, () => {});
  if (!rec) return;
  const d = shareData(rec);
  if (!d) { say(tr('У партії ще немає ходів.')); return; }
  let social;
  try { social = await import('./social.js?v=06b6c6b150a0'); } catch { say(tr('Не вдалося. Посилання на партію: ') + d.url); return; }
  social.open($(panelId), {
    frames: d.frames, url: d.url, flip: d.bottom === 'b', title: d.cap.title, sub: d.cap.sub, tagline: d.tagline, result: rec.result, classical: isClassical(rec.rules),
    letters: PIECE_LETTER, colorOf, typeOf, white: WHITE, words: { NOM, ACC, TRO_GEN, INS, FEM },
  }, say);
}
const currentRec = () => ({ rules: S.rules, moves: S.moves.slice(), result: S.over.result, reason: S.over.reason, myColor: S.mode === 'local' ? null : S.me, mode: S.mode, level: S.level });
// партія за посиланням ?r=... - відкривається в перегляді, як партія з архіву
function openShared(g) {
  openDialog('dlg-stats');
  openReplay({ ...g, myColor: g.bottom === 'b' ? BLACK : WHITE, mode: 'shared', endedAt: null, outcome: null });
}

// --- архів і статистика ----------------------------------------------------------
// Завершена партія записується в архів пристрою (src/history.js); порожні партії не пишемо.
// знеособлений лічильник (cloud.countPlay): партію почато - перший свій хід, дограно - щонайменше десять півходів.
// Онлайн-партію рахує лише той, хто грає білими, інакше вона була б двома
let countedStart = '';
function countGame(event) {
  if (S.mode === 'online' && S.me !== WHITE) return;
  if (event === 'start') { if (countedStart === S.gameId) return; countedStart = S.gameId; }
  cloud.countPlay(S.mode, { rules: S.rules, level: S.mode === 'ai' ? S.level : 0, event });
}
function recordGame() {
  if (S.moves.length >= archive.PLAYED) countGame('end');
  if (S.moves.length < 2 || !S.over) return;
  const rec = archive.buildRecord({
    id: S.gameId, mode: S.mode, level: S.level, control: S.control,
    myColor: S.mode === 'local' ? null : S.me, over: S.over, moves: S.moves, durations: S.durations,
    gid: S.gid, startedAt: S.startedAt, rules: S.rules,
  });
  archive.putGame(rec).catch(() => {});
}

const TRO_NOM = NOM;
const OUT = en ? { win: ['W', 'win'], draw: ['D', 'draw'], loss: ['L', 'loss'] } : { win: ['В', 'перемога'], draw: ['Н', 'нічия'], loss: ['П', 'поразка'] };
const pct = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '0%');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tcText = (c) => (c ? `${Math.round(c.base / 60)}|${c.inc}` : tr('без годинника'));
const opponentText = (r) => (r.mode === 'ai' ? `${tr('Машина')} · ${levelName(r.level) || r.level}` : r.mode === 'online' ? tr('Друг онлайн') : r.mode === 'shared' ? tr('Партія, якою з вами поділилися') : tr('Удвох на пристрої'))
  + (isClassical(r.rules) ? tr(' · класичні') : '');
const dateText = (iso) => { try { return new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

let statsGames = [];

// Кнопка профілю в шапці: гість - значок людини, увійшли - перша літера імені чи пошти в колі (як у застосунках Google);
// без хмари (артефакт claude.ai) входу немає - значок графіка і «Статистика». Гравці не здогадувалися, що вхід - за графіком.
const ICON_PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.9-3.9 3.9-6 7.5-6s6.6 2.1 7.5 6"/></svg>';
const ICON_STATS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>';
// Вихід чи видалення даних під час онлайн-партії: без акаунта її вже не продовжити. Запрошення, яке ще чекає, спершу
// скасовуємо (не довше трьох секунд), а на дошку повертаємо нову партію з машиною
let dropping = false;         // запрошення скасовує сама гра: вікно «Партію скасовано» тут ні до чого
const dropInvite = () => {
  if (S.mode !== 'online' || S.over || net.opponentJoined()) return null;
  dropping = true;
  return Promise.race([net.cancelWaiting(), new Promise((r) => setTimeout(r, 3000))]);
};
function dropOnlineGame() {
  resume = null; dropping = false;
  if (S.mode !== 'online') return;
  net.leave();
  startGame({ mode: 'ai', level: Number(NEW.level), control: { base: 600, inc: 2 }, me: WHITE, rules: S.rules });
}
function profileButton() {
  const b = $('btn-stats'), u = cloud.enabled ? cloud.me() : null;
  const away = cloud.enabled && cloud.lost()?.reason === 'offline' ? cloud.lost().email : '';   // акаунт на місці, немає лише зв’язку
  const who = (u && !u.isGuest ? u.name || u.email || '' : away || '').trim();
  const label = cloud.enabled ? tr('Профіль і статистика') : tr('Статистика');
  b.setAttribute('aria-label', who ? `${label}: ${who}` : label);
  b.title = b.getAttribute('aria-label');
  b.innerHTML = !cloud.enabled ? ICON_STATS : who ? `<span class="ava" aria-hidden="true">${esc([...who][0])}</span>` : ICON_PERSON;
  $('stats-title').textContent = cloud.enabled ? tr('Профіль') : tr('Статистика');
}
profileButton();
cloud.onChange(profileButton);

let myRatings = {}, statsLoading = false;
async function openStats() {
  statsLoading = true;
  $('stats-body').innerHTML = `<p class="note">${tr('Завантажуємо…')}</p>`;
  VIEW.rec = null;
  openDialog('dlg-stats');
  if (cloud.enabled) await Promise.race([cloud.sync().catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
  statsGames = await archive.listGames().catch(() => []);
  const u = cloud.me();
  if (u) myRatings = (await cloud.ratingsOf([u.id]).catch(() => ({})))[u.id]?.ratings ?? {};
  statsLoading = false;
  renderStats();
}
// коли змінився акаунт або архів - перемалювати відкриту статистику (але не перегляд партії)
const restats = async () => {
  // поки вікно завантажується (синхронізація, рейтинг), малює саме openStats - без проміжного старого рейтингу
  if (!$('dlg-stats').open || statsLoading || $('stats-body').querySelector('.mini')) return;
  statsGames = await archive.listGames().catch(() => []);
  renderStats();
};
cloud.onChange(restats);
archive.onChange(restats);

// чому вхід і онлайн недоступні після вікової перевірки Google Play (cloud.limited(), див. native.js)
function ageNote() {
  const r = cloud.limited()?.reason;
  const rest = ' ' + tr('Грати з машиною й удвох на одному пристрої можна як завжди.');
  if (r === 'child') return tr('Вхід в акаунт і онлайн-партії недоступні для гравців, молодших за 13 років.') + rest;
  if (r === 'parent') return tr('Вхід в акаунт і онлайн-партії чекають на дозвіл батьків у Google Family Link.') + rest;
  if (r === 'retry') return tr('Не вдалося перевірити вік через Google Play, тож вхід в акаунт і онлайн-партії поки вимкнені. Перевірте інтернет і перезапустіть гру.') + rest;
  return tr('Щоб входити в акаунт і грати онлайн, підтвердьте вік у застосунку Google Play – цього вимагає закон вашого регіону.') + rest;
}

function accountHtml() {
  if (!cloud.enabled) return '';
  if (cloud.limited()) return `<section class="account"><h3>${tr('Акаунт')}</h3><p class="note">${esc(ageNote())}</p></section>`;
  const u = cloud.me();
  const err = cloud.error();
  const gone = cloud.lost();
  const errHtml = err && !err.lost ? `<p class="acc-err">${esc(err.text)}${err.retryGoogle ? ` <button type="button" class="btn" data-act="google-existing">${tr('Увійти через Google')}</button>` : ''}</p>` : '';
  if (!u && !cloudSettled) return `<section class="account"><p class="note">${tr('Підключаємося до сервера гри…')}</p></section>`;
  // гравець увійшов, але сервер не відповідає: акаунт на місці, нового гостя замість нього не заводимо
  if (gone?.reason === 'offline') {
    return `<section class="account"><h3>${tr('Акаунт')}</h3>${gone.email ? `<p class="acc-lead">${esc(gone.email)}</p>` : ''}
      <p class="note">${tr('Немає зв’язку з сервером гри. Ваш акаунт на місці: партії поки зберігаються на цьому пристрої й потраплять в акаунт, щойно зв’язок відновиться.')}</p>
      <button type="button" class="btn" data-act="reconnect">${tr('Спробувати ще раз')}</button></section>`;
  }
  // документи - мовою сторінки (англійська сторінка має <base href="../">, тож адреси від кореня)
  const doc = (f) => (en ? 'en/' : '') + f;
  const nameRow = `<div class="acc-name"><label for="acc-name">${tr('Ім’я для суперників')}</label><div class="row"><input id="acc-name" maxlength="24" value="${esc(cloud.myName())}" placeholder="${tr('Наприклад, Максим')}"><button type="button" class="btn" data-act="name-save">${tr('Зберегти')}</button></div>
    <p class="note">${tr('Його бачать ті, з ким ви граєте онлайн. Без образ і чужих імен – <a href="{terms}#names" target="_blank" rel="noopener">умови використання</a>.', { terms: doc('terms.html') })}</p>
    <label class="names-off"><input type="checkbox" id="names-off"${store.get('names-off') ? ' checked' : ''}> ${tr('Не показувати імена суперників')}</label></div>`;
  // дані гравця - і для того, хто не входив: з пристрою та, якщо він грав онлайн, з гостьового акаунта
  const dataRow = (more, del) => `<div class="acc-actions" id="acc-actions">
      <button type="button" class="btn" data-act="export">${tr('Вивантажити мої дані')}</button>${more}
      <button type="button" class="btn danger-ghost" data-act="delete">${del}</button>
    </div>
    <p class="note" id="acc-data-msg" hidden></p>`;
  if (!cloud.signedIn()) {
    const sent = cloud.pendingEmail();
    return `<section class="account">
      <h3>${tr('Акаунт')}</h3>
      <p class="acc-lead">${gone ? tr('Сеанс в акаунті на цьому пристрої завершився. Увійдіть знову – партії й прогрес тренування з пристрою перенесуться в акаунт.')
    : tr('Ви граєте як гість. Увійдіть, щоб статистика й рейтинг зберігалися на всіх ваших пристроях і не зникли разом із даними браузера.')}</p>
      ${errHtml}
      <button type="button" class="btn primary wide" data-act="google">${tr('Увійти через Google')}</button>
      ${cloud.iosStandalone() ? `<p class="note">${tr('На iPhone у встановленому застосунку вхід через Google може не спрацювати – тоді увійдіть кодом з пошти або відкрийте гру в Safari.')}</p>` : ''}
      <div class="acc-mail"><input id="acc-email" type="email" inputmode="email" autocomplete="email" placeholder="${tr('або ваша пошта')}" value="${esc(sent || gone?.email || '')}"><button type="button" class="btn" data-act="email">${sent ? tr('Надіслати ще раз') : tr('Отримати код')}</button></div>
      <div class="acc-mail" id="acc-code-row"${sent ? '' : ' hidden'}><input id="acc-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="${tr('код з листа')}"><button type="button" class="btn primary" data-act="code">${tr('Увійти')}</button></div>
      <p class="note" id="acc-msg"${sent ? '' : ' hidden'}>${sent ? tr('Ми надіслали код на {email}. Введіть його в полі вище і натисніть «Увійти».', { email: esc(sent) }) : ''}</p>
      <p class="note">${tr('Входячи, ви приймаєте <a href="{terms}" target="_blank" rel="noopener">умови використання</a> і <a href="{privacy}" target="_blank" rel="noopener">політику конфіденційності</a>. Рейтинг рахується лише в партіях між авторизованими гравцями.', { terms: doc('terms.html'), privacy: doc('privacy.html') })}</p>
      ${nameRow}
      ${dataRow('', tr('Видалити мої дані'))}
    </section>`;
  }
  // рейтинг окремо для трофейних і для класичних шахів; підпис плитки - лише контроль часу
  const tiles = (ids) => ids.map((p) => {
    const r = myRatings[p];
    return `<div class="tile"><b>${r ? Math.round(r.rating) : cloud.START_RATING}</b><span>${tr(cloud.POOL_NAME[p.replace('classical-', '')])}${r ? ` · ${r.games} ${plural(r.games, ['партія', 'партії', 'партій'], ['game', 'games'])}` : tr(' · ще без партій')}</span></div>`;
  }).join('');
  return `<section class="account">
    <h3>${tr('Акаунт')}</h3>
    <p class="acc-lead">${esc(u.email || tr('Увійшли через Google'))}</p>
    ${errHtml}
    <h4 class="pool-h">${tr('Трофейні шахи')}</h4>
    <div class="tiles">${tiles(cloud.TROPHY_POOLS)}</div>
    <h4 class="pool-h">${tr('Класичні шахи')}</h4>
    <div class="tiles">${tiles(cloud.CLASSICAL_POOLS)}</div>
    <p class="note">${tr('Рейтинг рахується в онлайн-партіях з годинником між авторизованими гравцями.')}</p>
    ${nameRow}
    ${dataRow(`
      <button type="button" class="btn" data-act="signout">${tr('Вийти')}</button>`, tr('Видалити акаунт'))}
  </section>`;
}

// номер збірки застосунку чи сайту внизу «Профілю» (щоб гравець міг назвати його, коли пише про помилку), не на головному екрані
const siteVersion = document.querySelector('meta[name="version"]')?.content ?? '';
const versionNote = () => (native.inApp && native.appVersion ? `<p class="note ver">${tr('Версія застосунку {v}', { v: esc(native.appVersion) })}</p>`
  : siteVersion ? `<p class="note ver">${tr('Версія сайту {v}', { v: esc(siteVersion) })}</p>` : '');
function renderStats() {
  scheduleBack();
  const box = $('stats-body');
  const g = statsGames;
  if (!g.length) {
    box.innerHTML = `${accountHtml()}<p class="note">${tr('Тут з’являться ваші партії: результат, рівень машини, заряди і перегляд партії хід за ходом. Зіграйте першу партію до кінця, і вона потрапить сюди.')}</p>
      <div class="foot"><button type="button" class="btn primary" data-act="close">${tr('Зрозуміло')}</button></div>${versionNote()}`;
    return;
  }
  const s = archive.summarize(g);
  const r = s.rated;
  const levels = Object.keys(s.byLevel).map(Number).sort((a, b) => a - b);
  const clLevels = Object.keys(s.classical.byLevel).map(Number).sort((a, b) => a - b);
  const localAll = s.local + s.classical.local;
  const fav = s.charges.byKind.reduce((best, n, k) => (n > (s.charges.byKind[best] || 0) ? k : best), 0);
  const avg = (n) => (s.charges.games ? (n / s.charges.games).toFixed(1).replace('.', en ? '.' : ',') : '0');
  const row = (name, t) => `<tr><td>${name}</td><td class="num">${t.games}</td><td class="num">${t.win}</td><td class="num">${t.draw}</td><td class="num">${t.loss}</td></tr>`;
  let html = accountHtml() + `<div class="tiles">
      <div class="tile"><b>${s.total}</b><span>${plural(s.total, ['партія', 'партії', 'партій'], ['game', 'games'])}</span></div>
      <div class="tile"><b>${pct(r.win, r.games)}</b><span>${tr('перемог')}${r.games ? tr(' ({win} з {games})', { win: r.win, games: r.games }) : ''}</span></div>
      <div class="tile"><b>${s.bestBeaten ? s.bestBeaten : '0'}</b><span>${s.bestBeaten ? tr('найсильніший обіграний рівень: ') + levelName(s.bestBeaten) : tr('рівень машини ще не обіграно')}</span></div>
    </div>`;
  if (levels.length || s.online.games || clLevels.length || s.classical.online.games) {
    // класичні шахи - окремими рядками: сила в них і в трофейних різна
    html += `<div><h3>${tr('Результати')}</h3><div class="tablewrap"><table class="stats"><thead><tr><th>${tr('Суперник')}</th><th class="num">${tr('Партій')}</th><th class="num">${tr('В')}</th><th class="num">${tr('Н')}</th><th class="num">${tr('П')}</th></tr></thead><tbody>
      ${levels.map((l) => row(`${l} · ${levelName(l)}`, s.byLevel[l])).join('')}
      ${s.online.games ? row(tr('Друг онлайн'), s.online) : ''}
      ${clLevels.map((l) => row(`${l} · ${levelName(l)}${tr(' · класичні')}`, s.classical.byLevel[l])).join('')}
      ${s.classical.online.games ? row(tr('Друг онлайн') + tr(' · класичні'), s.classical.online) : ''}
      </tbody></table></div>${localAll ? `<p class="note">${tr('Ще {n} {games} удвох на пристрої – у перемоги й поразки вони не входять.', { n: localAll, games: plural(localAll, ['партія', 'партії', 'партій'], ['game', 'games']) })}</p>` : ''}${s.bestStreak ? `<ul class="facts"><li><span>${tr('Найдовша серія перемог')}</span><b>${s.bestStreak}</b></li></ul>` : ''}</div>`;
  }
  if (s.charges.games) {
    html += `<div><h3>${tr('Заряди')}</h3><ul class="facts">
      <li><span>${tr('Отримано за партію, у середньому')}</span><b>${avg(s.charges.granted)}</b></li>
      <li><span>${tr('Витрачено за партію, у середньому')}</span><b>${avg(s.charges.spent)}</b></li>
      ${fav ? `<li><span>${tr('Найчастіший заряд')}</span><b class="fav">${badgeHtml(fav, 'chg')} ${TRO_NOM[fav]}</b></li>` : ''}
      <li><span>${tr('Перемог матом ходом зарядом')}</span><b>${s.charges.chargeMates}</b></li>
    </ul></div>`;
  }
  html += `<div><h3>${tr('Історія')}</h3><ul class="history">${g.slice(0, 100).map((x, i) => {
    const o = x.outcome ? OUT[x.outcome] : null;
    const res = o ? `<span class="res ${x.outcome}" title="${o[1]}">${o[0]}</span>` : `<span class="res local">${x.result === 'draw' ? '½' : x.result === 'white' ? '1–0' : '0–1'}</span>`;
    const n = Math.ceil(x.moves.length / 2);
    return `<li><button type="button" class="hrow" data-game="${i}">${res}<span class="hmain"><span class="hop">${esc(opponentText(x))}</span><span class="hsub">${esc(reasonText(x.reason))} · ${n} ${plural(n, ['хід', 'ходи', 'ходів'], ['move', 'moves'])} · ${tcText(x.control)}</span></span><span class="hdate">${dateText(x.endedAt)}</span></button></li>`;
  }).join('')}</ul></div>
    <p class="note">${cloud.signedIn() ? tr('Статистика синхронізується з вашим акаунтом.') : cloud.enabled && cloud.lost()?.reason !== 'offline' ? tr('Поки ви гість, статистика прив’язана до цього пристрою.') : tr('Статистика зберігається лише на цьому пристрої.')}</p>
    <div class="foot" id="stats-foot"><button type="button" class="btn danger-ghost" data-act="clear">${tr('Очистити історію')}</button><button type="button" class="btn primary" data-act="close">${tr('Закрити')}</button></div>${versionNote()}`;

  box.innerHTML = html;
}

// перегляд партії з архіву хід за ходом - на окремій дошці у вікні, поточну партію не чіпає
const VIEW = { rec: null, ply: 0, frames: [] };
function buildFrames(rec) {
  const p = Position.start(rulesOf(rec.rules));
  const frames = [{ pos: p.clone(), last: null, san: '' }];
  for (const x of rec.moves) {
    const legal = p.generate();
    const m = legal.find((y) => sameMove(y, unpack(x)));
    if (!m) break;
    const san = sanOf(m, legal, p);
    p.make(m);
    frames.push({ pos: p.clone(), last: { from: m.from, to: m.to }, san: san + (p.inCheck() ? (p.generate().length ? '+' : '#') : ''), tk: m.tk });
  }
  return frames;
}
function openReplay(rec) {
  const frames = buildFrames(rec);
  VIEW.rec = rec; VIEW.frames = frames; VIEW.ply = frames.length - 1;
  renderReplay();
}
function renderReplay() {
  scheduleBack();
  const { rec, frames, ply } = VIEW;
  const f = frames[ply];
  const flip = rec.myColor === BLACK;
  let board = '';
  for (let i = 0; i < 64; i++) {
    const row = i >> 3, col = i & 7;
    const sq = flip ? row * 8 + (7 - col) : (7 - row) * 8 + col;
    const dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
    const last = f.last && (f.last.from === sq ? ' last from' : f.last.to === sq ? ' last to' : '');
    const pc = f.pos.board[sq];
    board += `<div class="sq${dark ? ' dark' : ''}${last || ''}">${pc ? pieceHtml(typeOf(pc), colorOf(pc), f.pos.t1[sq] ? ' charged' : '') + (f.pos.t1[sq] ? badgeHtml(f.pos.t1[sq]) : '') : ''}</div>`;
  }
  const o = rec.outcome ? OUT[rec.outcome][1] : (rec.result === 'draw' ? tr('нічия') : winnerText(rec.result).toLowerCase());
  let moves = '';
  for (let i = 1; i < frames.length; i += 2) {
    const a = frames[i], b = frames[i + 1];
    const cell = (k, fr) => `<span class="${fr.tk ? 't' : ''}${k === ply ? ' cur' : ''}" data-ply="${k}">${fr.san}</span>`;
    moves += `<li><span class="n">${(i + 1) / 2}.</span>${cell(i, a)}${b ? cell(i + 1, b) : ''}</li>`;
  }
  $('stats-body').innerHTML = `
    <div class="rhead"><b>${esc(opponentText(rec))}</b><span>${esc(o)} · ${esc(reasonText(rec.reason))}${rec.endedAt ? ' · ' + dateText(rec.endedAt) : ''}</span></div>
    <div class="mini" style="--sq:calc(min(100%, 460px) / 8)">${board}</div>
    <div class="rnav">
      <button type="button" class="btn" data-nav="first" aria-label="${tr('На початок')}">⏮︎</button>
      <button type="button" class="btn" data-nav="prev" aria-label="${tr('Попередній хід')}">◀︎</button>
      <span class="rply">${ply ? tr('хід {n}', { n: Math.ceil(ply / 2) }) + (ply % 2 ? '' : tr(' (чорні)')) : tr('початок')} ${tr('з')} ${Math.ceil((frames.length - 1) / 2)}</span>
      <button type="button" class="btn" data-nav="next" aria-label="${tr('Наступний хід')}">▶︎</button>
      <button type="button" class="btn" data-nav="last" aria-label="${tr('В кінець')}">⏭︎</button>
    </div>
    <ol class="moves">${moves}</ol>
    ${rec.mode === 'shared' ? `<p class="note">${tr('Сподобалося? Закрийте перегляд і зіграйте самі – з машиною, удвох або з другом онлайн.')}</p>` : ''}
    <div class="share2"><button type="button" class="btn" data-act="share-game">${tr('Поділитися в месенджерах')}</button><button type="button" class="btn" data-act="share-social">${tr('Поділитися в соцмережах')}</button></div>
    <div class="share-panel" id="share-game-panel" data-msg="share-game-msg" hidden></div>
    <div class="share-panel soc-panel" id="share-social-panel" data-msg="share-game-msg" hidden></div>
    <p class="note" id="share-game-msg" hidden></p>
    <div class="foot">${rec.mode === 'shared' ? '' : `<button type="button" class="btn" data-act="back">${tr('До статистики')}</button>`}<button type="button" class="btn primary" data-act="close">${rec.mode === 'shared' ? tr('Зіграти самому') : tr('Закрити')}</button></div>`;
  $('stats-body').querySelector('.moves .cur')?.scrollIntoView({ block: 'nearest' });
}
$('stats-body').addEventListener('change', (e) => { if (e.target.id === 'names-off') { store.set('names-off', e.target.checked); if (S.pos) renderPlayers(); } });
$('stats-body').addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act],[data-game],[data-nav],[data-ply]');
  if (!t) return;
  if (t.dataset.game) { openReplay(statsGames[Number(t.dataset.game)]); return; }
  if (t.dataset.ply) { VIEW.ply = Number(t.dataset.ply); renderReplay(); return; }
  if (t.dataset.nav) {
    const n = VIEW.frames.length - 1;
    VIEW.ply = { first: 0, prev: Math.max(0, VIEW.ply - 1), next: Math.min(n, VIEW.ply + 1), last: n }[t.dataset.nav];
    renderReplay(); return;
  }
  const act = t.dataset.act;
  const msg = (text) => { const m = $('acc-msg'); if (m) { m.textContent = text; m.hidden = false; } };
  const dataMsg = (text) => { const m = $('acc-data-msg'); if (m) { m.textContent = text; m.hidden = !text; } };
  if (act === 'reconnect') { location.replace(location.pathname); return; }
  if (act === 'google' || act === 'google-existing') {
    t.disabled = true;
    msg(tr('Відкриваємо сторінку Google…'));
    const r = await cloud.googleUrl({ existing: act === 'google-existing' });
    t.disabled = false;
    if (r.error) { msg(r.error); return; }
    location.assign(r.url);
    // у застосунку сторінка Google відкривається у вкладці Chrome, а після входу Android повертає в гру
    if (native.inApp) { msg(tr('Вхід відкрито у вкладці браузера. Після входу ви повернетеся в гру.')); return; }
    // якщо браузер не перейшов (буває на iPhone) - звичайне посилання, яке гравець натискає сам
    setTimeout(() => {
      const m = $('acc-msg');
      if (!m) return;
      m.innerHTML = tr('Якщо сторінка Google не відкрилася, <a href="{url}">натисніть тут, щоб відкрити її</a>.', { url: esc(r.url) }) + (cloud.iosStandalone() ? ' ' + tr('На iPhone вхід через Google найнадійніше працює в Safari: відкрийте гру в Safari або увійдіть кодом з пошти.') : '');
      m.hidden = false;
    }, 2500);
    return;
  }
  if (act === 'email') {
    t.disabled = true; msg(tr('Надсилаємо…'));
    const r = await cloud.signInEmail($('acc-email').value);
    // вікно могло вже перемалюватися (тоді поле для коду в ньому вже є) - беремо елементи заново
    msg(r.text);
    const b = document.querySelector('[data-act="email"]'); if (b) b.disabled = false;
    if (r.askCode && $('acc-code-row')) { $('acc-code-row').hidden = false; if (b) b.textContent = tr('Надіслати ще раз'); $('acc-code').focus(); }
    return;
  }
  if (act === 'code') { t.disabled = true; msg(tr('Перевіряємо код…')); const e2 = await cloud.verifyEmailCode($('acc-code').value); if (e2) { const b = document.querySelector('[data-act="code"]'); if (b) b.disabled = false; msg(e2); } return; }
  if (act === 'share-game' || act === 'share-social') {
    const say = (m) => { const el = $('share-game-msg'); if (el) { el.textContent = m; el.hidden = !m; } };
    t.disabled = true;
    if (act === 'share-game') await shareGame(VIEW.rec, say, 'share-game-panel', 'share-social-panel');
    else await shareSocial(VIEW.rec, say, 'share-social-panel', 'share-game-panel');
    t.disabled = false; return;
  }
  if (act === 'name-save') { const okName = await cloud.setName($('acc-name').value); t.textContent = okName ? tr('Збережено') : tr('Не вдалося'); return; }
  // вихід - з підтвердженням: він прибирає партії з пристрою (вони лишаються в акаунті й повернуться після входу)
  if (act === 'signout') {
    $('acc-actions').innerHTML = `<span class="confirm">${tr('Вийти з акаунта? Партії зникнуть з цього пристрою, але збережуться в акаунті й повернуться, щойно ви знову ввійдете.')}</span><button type="button" class="btn" data-act="keep">${tr('Ні')}</button><button type="button" class="btn primary" data-act="signout-yes">${tr('Вийти')}</button>`;
    return;
  }
  if (act === 'signout-yes' || act === 'signout-force') {
    const force = act === 'signout-force';
    if (!force) $('acc-actions').innerHTML = `<span class="confirm">${tr('Зберігаємо партії й прогрес тренування в акаунті…')}</span>`;
    const left = await cloud.signOut({ force, before: dropInvite });
    dropping = false;
    if (!left) { statsGames = []; dropOnlineGame(); renderStats(); return; }
    // щось на сервер не потрапило - нічого не стерто, вирішує гравець
    const n = left.games, games = `${n} ${plural(n, ['партію', 'партії', 'партій'], ['game', 'games'])}`;
    const text = !n ? tr('Немає зв’язку з сервером гри, тож прогрес тренування з цього пристрою міг не зберегтися в акаунті. Якщо вийти зараз, звідси він зникне.')
      : left.train ? tr('Немає зв’язку з сервером гри: в акаунті ще не збережено {games} і прогрес тренування. Якщо вийти зараз, повернути їх не вийде.', { games })
        : tr('Немає зв’язку з сервером гри: в акаунті ще не збережено {games}. Якщо вийти зараз, повернути їх не вийде.', { games });
    const box = $('acc-actions');
    if (box) box.innerHTML = `<span class="confirm">${text}</span><button type="button" class="btn primary" data-act="keep">${tr('Залишитися')}</button><button type="button" class="btn danger" data-act="signout-force">${tr('Вийти без збереження')}</button>`;
    return;
  }
  if (act === 'export') {
    t.disabled = true;
    const data = await cloud.exportData();
    t.disabled = false;
    if (!data) { dataMsg(tr('Немає зв’язку з сервером гри. Перевірте інтернет і спробуйте ще раз.')); return; }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    // у застосунку завантажень браузера немає - файл іде в системне меню «Поділитися» (зберегти, надіслати собі)
    const file = en ? 'trophy-chess-data.json' : 'trofeini-shahy-dani.json';
    if (native.inApp && await native.share({ text: '', blob, name: file })) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = file; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  if (act === 'delete') {
    const what = cloud.signedIn() ? tr('Видалити акаунт разом з усією історією, рейтингом і профілем? Повернути їх не вийде.')
      : tr('Видалити з цього пристрою всі партії, прогрес тренування та ім’я? Повернути їх не вийде.')
        + (cloud.me() ? ' ' + tr('Гостьовий акаунт на сервері теж буде видалено.') : '')
        + (cloud.lost() ? ' ' + tr('Ваш акаунт на сервері лишиться: щоб видалити і його, спершу ввійдіть.') : '');
    $('acc-actions').innerHTML = `<span class="confirm">${what}</span><button type="button" class="btn" data-act="keep">${tr('Ні')}</button><button type="button" class="btn danger" data-act="delete-yes">${tr('Видалити')}</button>`;
    return;
  }
  if (act === 'delete-yes') {
    t.disabled = true;
    const e2 = await cloud.deleteAccount({ before: dropInvite });
    dropping = false;
    if (!e2) { statsGames = []; dropOnlineGame(); }
    renderStats();
    if (e2) dataMsg(e2);
    return;
  }
  if (act === 'close') closeDialog('dlg-stats');
  else if (act === 'back') renderStats();
  else if (act === 'clear') {
    const n = statsGames.length, games = `${n} ${plural(n, ['партію', 'партії', 'партій'], ['game', 'games'])}`;
    const no = `<button type="button" class="btn" data-act="keep">${tr('Ні')}</button>`;
    // для того, хто ввійшов, партії лежать у двох місцях - питаємо, звідки стирати
    $('stats-foot').innerHTML = cloud.signedIn()
      ? `<span class="confirm">${tr('Видалити {games}? «Лише тут» – з цього пристрою, в акаунті вони лишаться. «І в акаунті» – назавжди; рейтинг не зміниться.', { games })}</span>${no}<button type="button" class="btn" data-act="wipe-here">${tr('Лише тут')}</button><button type="button" class="btn danger" data-act="wipe">${tr('І в акаунті')}</button>`
      : cloud.lost()?.reason === 'offline'
        ? `<span class="confirm">${tr('Немає зв’язку з вашим акаунтом, і частина партій могла туди ще не потрапити. Очистити історію можна буде, щойно зв’язок відновиться.')}</span><button type="button" class="btn primary" data-act="keep">${tr('Зрозуміло')}</button>`
        : `<span class="confirm">${tr('Видалити з цього пристрою {games}? Повернути їх не вийде.', { games })}</span>${no}<button type="button" class="btn danger" data-act="wipe">${tr('Видалити')}</button>`;
  } else if (act === 'keep') renderStats();
  else if (act === 'wipe' || act === 'wipe-here' || act === 'wipe-force') {
    t.disabled = true;
    const left = await cloud.clearHistory({ everywhere: act === 'wipe', force: act === 'wipe-force' });
    if (!left) { statsGames = []; renderStats(); return; }
    const box = $('stats-foot');
    if (!box) return;
    const n = left.games, games = `${n} ${plural(n, ['партію', 'партії', 'партій'], ['game', 'games'])}`;
    box.innerHTML = left.error ? `<span class="confirm">${esc(left.error)}</span><button type="button" class="btn primary" data-act="keep">${tr('Зрозуміло')}</button>`
      : `<span class="confirm">${tr('Немає зв’язку з сервером гри: в акаунті ще не збережено {games}. Якщо видалити зараз, повернути їх не вийде.', { games })}</span><button type="button" class="btn primary" data-act="keep">${tr('Залишити')}</button><button type="button" class="btn danger" data-act="wipe-force">${tr('Видалити')}</button>`;
  }
});
// у перегляді - стрілки клавіатури
$('dlg-stats').addEventListener('keydown', (e) => {
  if (!VIEW.rec || !$('stats-body').querySelector('.mini')) return;
  const n = VIEW.frames.length - 1;
  if (e.key === 'ArrowLeft') { VIEW.ply = Math.max(0, VIEW.ply - 1); renderReplay(); e.preventDefault(); }
  if (e.key === 'ArrowRight') { VIEW.ply = Math.min(n, VIEW.ply + 1); renderReplay(); e.preventDefault(); }
});
$('btn-stats').onclick = openStats;
$('end-stats').onclick = () => { closeDialog('dlg-end'); S.endBack = true; openStats(); };
$('end-save-btn').onclick = () => { closeDialog('dlg-end'); S.endBack = true; openStats(); };

// Хто з фігур узяв найбільше - без впливу на правила, лише для фінального екрана
function bestPiece() {
  const p = Position.start(S.pos.rules);
  const id = new Int16Array(64).fill(-1);
  for (let sq = 0; sq < 64; sq++) if (p.board[sq]) id[sq] = sq;
  const caps = {}, kind = {};
  for (const x of S.moves) {
    const m = p.generate().find((y) => sameMove(y, unpack(x)));
    if (!m) break;
    const pid = id[m.from];
    const isCap = !!p.board[m.to] || m.flag === 2;
    if (isCap) { caps[pid] = (caps[pid] || 0) + 1; kind[pid] = [typeOf(p.board[m.from]), colorOf(p.board[m.from])]; }
    if (m.flag === 2) id[p.side === WHITE ? m.to - 8 : m.to + 8] = -1;
    id[m.to] = pid; id[m.from] = -1;
    if (m.flag === 3 || m.flag === 4) {
      const rf = m.flag === 3 ? (p.side === WHITE ? 7 : 63) : (p.side === WHITE ? 0 : 56);
      const rt = m.flag === 3 ? (p.side === WHITE ? 5 : 61) : (p.side === WHITE ? 3 : 59);
      id[rt] = id[rf]; id[rf] = -1;
    }
    p.make(m);
  }
  let top = null;
  for (const k of Object.keys(caps)) if (!top || caps[k] > caps[top]) top = k;
  if (!top || caps[top] < 3) return null;
  const [t, c] = kind[top];
  return { type: t, color: c, captures: caps[top] };
}
function bestPieceText() {
  const b = bestPiece();
  if (!b) return '';
  const { type: t, color: c, captures: n } = b;
  if (en) return `Piece of the game: the ${c === WHITE ? 'white' : 'black'} ${NOM[t]} with ${n} captures.`;
  return `Фігура партії – ${c === WHITE ? (FEM[t] ? 'біла' : 'білий') : (FEM[t] ? 'чорна' : 'чорний')} ${NOM[t]}: ${n} ${plural(n, ['взяття', 'взяття', 'взять'], ['', ''])}.`;
}



// --- дотики -----------------------------------------------------------------
let promoResolve = null;
function onSquare(sq) {
  if (VIEW_LIVE.ply != null) { reviewAt(null); return; }
  if (!myTurn()) return;
  const p = S.pos;
  const pc = p.board[sq];
  if (S.sel >= 0) {
    const cands = p.generate().filter((m) => m.from === S.sel && m.to === sq);
    if (cands.length === 1) { applyMove(cands[0]); return; }
    if (cands.length > 1) { askPromo(cands).then((m) => m && applyMove(m)); return; }
  }
  if (pc && colorOf(pc) === p.side && (S.mode === 'local' || colorOf(pc) === S.me)) {
    S.sel = S.sel === sq ? -1 : sq;
  } else S.sel = -1;
  render();
}

function askPromo(cands) {
  const box = $('promo-opts');
  box.innerHTML = '';
  const color = S.pos.side === WHITE ? 'w' : 'b';
  for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) {
    const m = cands.find((x) => x.promo === pr);
    if (!m) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = pieceHtml(pr, color === 'w' ? WHITE : BLACK);
    b.setAttribute('aria-label', NOM[pr]);   // англійська сторінка - англійські назви (NOM)

    b.onclick = () => { closeDialog('dlg-promo'); promoResolve?.(m); promoResolve = null; };
    box.appendChild(b);
  }
  openDialog('dlg-promo');
  return new Promise((res) => { promoResolve = res; });
}

// --- перетягування -------------------------------------------------------------
// Крім двох дотиків (фігура, потім поле) фігуру можна перетягнути пальцем чи мишею.
// Натискання на свою фігуру одразу її вибирає; клік, що прийде після нього, уже оброблено тут.
const DRAG = { press: null, ghost: null, size: 0, over: -1, skipSq: -1, skipUntil: 0 };
function sqAt(x, y) {
  const r = boardEl.getBoundingClientRect();
  if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return -1;
  return cellToSq(Math.floor((y - r.top) / (r.height / 8)) * 8 + Math.floor((x - r.left) / (r.width / 8)));
}
function canPick(sq) {
  const pc = S.pos.board[sq];
  return myTurn() && !!pc && colorOf(pc) === S.pos.side && (S.mode === 'local' || colorOf(pc) === S.me);
}
function dragEnd() {
  DRAG.ghost?.remove();
  DRAG.ghost = null; DRAG.press = null; DRAG.over = -1;
}
boardEl.addEventListener('pointerdown', (e) => {
  if (e.button > 0 || !e.isPrimary || VIEW_LIVE.ply != null) return;
  const cell = e.target.closest('.sq');
  const i = cells.indexOf(cell);
  if (i < 0) return;
  const sq = cellToSq(i);
  if (!canPick(sq)) return;
  const wasSel = S.sel === sq;
  if (!wasSel) { S.sel = sq; render(); }
  DRAG.press = { sq, wasSel, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch' };
  DRAG.skipSq = sq; DRAG.skipUntil = Infinity;
});
addEventListener('pointermove', (e) => {
  const p = DRAG.press;
  if (!p || e.pointerId !== p.id) return;
  if (!DRAG.ghost) {
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    const cell = cells[sqToCell(p.sq)];
    const r = cell.getBoundingClientRect();
    const g = document.createElement('div');
    g.className = 'sq drag-ghost';
    g.style.cssText = `width:${r.width}px;height:${r.height}px;--sq:${r.width}px`;
    g.innerHTML = [...cell.querySelectorAll(':scope > .pc, :scope > .badge')].map((x) => x.outerHTML).join('');
    document.body.appendChild(g);
    DRAG.ghost = g; DRAG.size = r.width;
  }
  // на телефоні фігура трохи вище пальця, щоб її було видно
  const lift = p.touch ? DRAG.size * 0.45 : 0;
  DRAG.ghost.style.transform = `translate(${e.clientX - DRAG.size / 2}px, ${e.clientY - DRAG.size / 2 - lift}px) scale(${p.touch ? 1.25 : 1.08})`;
  const over = sqAt(e.clientX, e.clientY - lift);
  if (over !== DRAG.over) { DRAG.over = over; render(); }
});
addEventListener('pointerup', (e) => {
  const p = DRAG.press;
  if (!p || e.pointerId !== p.id) return;
  DRAG.skipUntil = performance.now() + 450;
  if (!DRAG.ghost) {                                   // просто дотик: повторний дотик до вибраної фігури знімає вибір
    DRAG.press = null;
    if (p.wasSel) { S.sel = -1; render(); }
    return;
  }
  const to = DRAG.over;
  dragEnd();
  if (to < 0 || to === p.sq || S.sel !== p.sq || !myTurn()) { render(); return; }
  const cands = S.pos.generate().filter((m) => m.from === p.sq && m.to === to);
  if (cands.length === 1) applyMove(cands[0], { dragged: true });
  else if (cands.length > 1) { render(); askPromo(cands).then((m) => m && applyMove(m, { dragged: true })); }
  else render();                                       // сюди не можна: фігура повертається і лишається вибраною
});
addEventListener('pointercancel', (e) => {
  if (!DRAG.press || e.pointerId !== DRAG.press.id) return;
  dragEnd(); render();
});

// --- екран не гасне, поки йде партія ---------------------------------------------------
// Поки партія не скінчилася і за останні 10 хвилин хтось ходив чи торкався екрана, екран тримаємо ввімкненим
// (Screen Wake Lock). Сховали вкладку - браузер сам відпускає, повернулися - беремо знову.
// Де цього API немає або сторінці його не дозволено (старі iPhone, деякі вбудовані браузери), - запасний
// шлях, як у NoSleep.js: беззвучне відео 16×16 по колу. Його можна запустити лише з дотику.
const AWAKE_IDLE_MS = 10 * 60 * 1000;
const AWAKE_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAXYbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAml0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHhbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABjG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUxzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZHsBEAAADAAQAAAMAEDxYuSABAAVoy4PEyAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAAqkAAAKpAAAABhzdHRzAAAAAAAAAAEAAAAEAAAgAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAACRzdHN6AAAAAAAAAAAAAAAEAAACiQAAAAsAAAALAAAACgAAACBzdGNvAAAAAAAAAAQAAAYdAAAItgAACNEAAAjsAAACmXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAIAAAAAAAAH0AAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAB9AAAAQAAAEAAAAAAhFtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAB9AAABCgFXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAG8bWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAGAc3RibAAAAH5zdHNkAAAAAAAAAAEAAABubXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAB9AAAAAAAA2ZXNkcwAAAAADgICAJQACAASAgIAXQBUAAAAAAB9AAAABPwWAgIAFFYhW5QAGgICAAQIAAAAUYnRydAAAAAAAAB9AAAABPwAAACBzdHRzAAAAAAAAAAIAAAAQAAAEAAAAAAEAAAKAAAAAKHN0c2MAAAAAAAAAAgAAAAEAAAABAAAAAQAAAAIAAAAEAAAAAQAAAFhzdHN6AAAAAAAAAAAAAAARAAAAFQAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAkc3RjbwAAAAAAAAAFAAAGCAAACKYAAAjBAAAI3AAACPYAAAAac2dwZAEAAAByb2xsAAAAAgAAAAH//wAAABxzYmdwAAAAAHJvbGwAAAABAAAAEQAAAAEAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAADBm1kYXTeAgBMYXZjNjAuMzEuMTAyAAIwQA4AAAJyBgX//27cRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MyBkZWJsb2NrPTE6LTM6LTMgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTIuMDA6MC43MCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTQgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1MCBrZXlpbnRfbWluPTIgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjIwAIAAAAAPZYiEBfOf//8PRQABV5+AARggBwEYIAcBGCAHARggBwAAAAdBmjgL5zqAARggBwEYIAcBGCAHARggBwAAAAdBmlQC+c6gARggBwEYIAcBGCAHARggBwAAAAZBmmAVznUBGCAHARggBwEYIAcBGCAH';
const AWAKE = { last: performance.now(), lock: null, busy: false, denied: false, video: null, native: null };
const wantAwake = () => !!S.pos && !S.over && document.visibilityState === 'visible' && performance.now() - AWAKE.last < AWAKE_IDLE_MS;
async function syncAwake(gesture = false) {
  const want = wantAwake();
  // у застосунку екран тримає рідна частина (FLAG_KEEP_SCREEN_ON)
  if (native.inApp && native.available()) {
    if (want !== AWAKE.native) { AWAKE.native = want; native.send({ t: 'awake', on: want }); }
    return;
  }
  if ('wakeLock' in navigator && !AWAKE.denied) {
    if (want && !AWAKE.lock && !AWAKE.busy) {
      AWAKE.busy = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        AWAKE.lock = lock;
        lock.addEventListener('release', () => { if (AWAKE.lock === lock) AWAKE.lock = null; });
      } catch (e) {
        // заборонено самій сторінці (політика вбудованої сторінки) - далі запасний шлях; інакше спробуємо згодом
        if (e?.name === 'NotAllowedError' && document.visibilityState === 'visible') AWAKE.denied = true;
      }
      AWAKE.busy = false;
      if (!wantAwake() || AWAKE.denied) syncAwake(gesture);       // поки чекали, партія скінчилася чи шлях змінився
    } else if (!want && AWAKE.lock) {
      const lock = AWAKE.lock; AWAKE.lock = null;
      lock.release().catch(() => {});
    }
    return;
  }
  if (want && gesture) {
    if (!AWAKE.video) {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true;
      v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
      v.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
      v.src = AWAKE_MP4;
      // деякі версії Safari зупиняються на кінці, попри loop
      v.addEventListener('timeupdate', () => { if (v.currentTime > 1.5) v.currentTime = 0.1; });
      document.body.appendChild(v);
      AWAKE.video = v;
    }
    if (AWAKE.video.paused) AWAKE.video.play().catch(() => {});
  } else if (!want && AWAKE.video && !AWAKE.video.paused) AWAKE.video.pause();
}
const awakeNow = () => { AWAKE.last = performance.now(); syncAwake(true); };
for (const ev of ['pointerup', 'keydown']) addEventListener(ev, awakeNow, { passive: true });
document.addEventListener('visibilitychange', () => syncAwake());
setInterval(() => syncAwake(), 30000);                              // відпустити після 10 хвилин тиші

// --- звук і вібрація ------------------------------------------------------------
// Звуки синтезуються на льоту (Web Audio), без файлів: стук ходу, глухіший подвійний - взяття, дзвіночок - заряд.
// Браузер дає грати звук лише після дотику до сторінки, тож контекст оживає з першим дотиком.
const soundOn = () => store.get('sound', true) !== false;
let actx = null;
function audio() {
  if (!actx) {
    const C = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!C) return null;
    try { actx = new C(); } catch { return null; }
  }
  if (actx.state === 'suspended' || actx.state === 'interrupted') actx.resume().catch(() => {});
  return actx;
}
// на телефоні жестом, що дозволяє звук, браузер вважає відпускання пальця, а не дотик
for (const ev of ['pointerdown', 'pointerup', 'keydown']) addEventListener(ev, () => { if (soundOn()) audio(); }, { passive: true });
function knock(c, t, freq = 1500, gain = 0.45) {
  const n = Math.ceil(c.sampleRate * 0.05);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
  const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.1; g.gain.value = gain;
  src.connect(bp); bp.connect(g); g.connect(c.destination); src.start(t);
  const o = c.createOscillator(), og = c.createGain();           // низький «удар» дерева об дерево
  o.frequency.setValueAtTime(freq / 7, t); o.frequency.exponentialRampToValueAtTime(freq / 12, t + 0.08);
  og.gain.setValueAtTime(gain * 0.5, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  o.connect(og); og.connect(c.destination); o.start(t); o.stop(t + 0.1);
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
  else if (kind === 'charge') { knock(c, t, 1100, 0.55); bell(c, t + 0.06, 1318.5); bell(c, t + 0.15, 1975.5, 0.07, 0.55); }
  else if (kind === 'check') { knock(c, t); bell(c, t + 0.03, 987.8, 0.07, 0.25); }
  else if (kind === 'notify') { bell(c, t, 880); bell(c, t + 0.14, 1174.7, 0.09, 0.5); }
  else if (kind === 'end') { bell(c, t, 659.3); bell(c, t + 0.15, 784); bell(c, t + 0.3, 1046.5, 0.09, 0.7); }
}
const buzz = (pattern) => {
  if (!soundOn()) return;
  if (native.inApp && native.send({ t: 'vibrate', ms: [].concat(pattern) })) return;
  try { navigator.vibrate?.(pattern); } catch { /* вібрації немає */ }
};
const SOUND_ICON = {
  on: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  off: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
};
function renderSoundBtn() {
  const b = $('btn-sound'), on = soundOn();
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? tr('Звук увімкнено') : tr('Звук вимкнено'));
  b.title = on ? tr('Звук і вібрація: увімкнено') : tr('Звук і вібрація: вимкнено');
  b.querySelector('svg').innerHTML = on ? SOUND_ICON.on : SOUND_ICON.off;
}
$('btn-sound').onclick = () => {
  store.set('sound', !soundOn());
  renderSoundBtn();
  if (soundOn()) { audio(); setTimeout(() => sound('move'), 30); }
};
renderSoundBtn();

// --- машина ---------------------------------------------------------------
let worker = null, workerBroken = false;
function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./worker.js?v=06b6c6b150a0', import.meta.url), { type: 'module' });
    worker.onerror = () => { workerBroken = true; worker = null; };
  } catch { workerBroken = true; worker = null; }
  return worker;
}
const fallbackEngine = new Engine({});
// воркер з книгою дебютів готуємо одразу після показу сторінки, щоб перший хід машини не чекав завантаження
addEventListener('load', () => setTimeout(() => { if (S.mode === 'ai') getWorker(); }, 0), { once: true });
let fallbackRules = null;

function maybeAI() {
  if (S.mode !== 'ai' || S.over || S.pos.side === S.me) return;
  S.thinking = true;
  const req = ++S.aiReq;
  const started = performance.now();
  render();
  const done = (mv) => {
    if (req !== S.aiReq) return;                         // хід скасовано, поки машина думала
    const wait = Math.max(0, 350 - (performance.now() - started));
    setTimeout(() => {
      if (req !== S.aiReq) return;
      S.thinking = false;
      if (mv) applyMove(mv); else render();
    }, wait);
  };
  const w = getWorker();
  const msg = { id: req, moves: S.moves.map(unpack), level: S.level, rules: S.rules, seed: (Math.random() * 2 ** 31) | 0 };
  if (w) {
    let settled = false;
    const settle = (fn) => {
      if (settled) return;
      settled = true;
      w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr);
      fn();
    };
    const onMsg = (e) => {
      if (e.data.id !== req) return;
      settle(() => { if (e.data.error) { workerBroken = true; runInline(); } else done(e.data.move); });
    };
    // файл рушія не завантажився у фоновий потік (буває у вбудованих переглядачах) - рахуємо тут же
    const onErr = () => settle(() => { workerBroken = true; worker = null; runInline(); });
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage(msg);
  } else runInline();
  function runInline() {
    setTimeout(() => {
      if (fallbackRules !== S.rules) { fallbackEngine.clearTT(); fallbackRules = S.rules; }   // оцінки інших правил тут хибні
      import('./levels.js?v=06b6c6b150a0').then(({ chooseMove }) => {
        if (req !== S.aiReq) return;
        const { move } = chooseMove(fallbackEngine, S.pos.clone(), LEVELS[S.level]);
        done(move && { from: move.from, to: move.to, promo: move.promo, tk: move.tk, flag: move.flag });
      }, () => done(null));
    }, 30);
  }
}

// --- панель дій -------------------------------------------------------------
function renderStatus(legal) {
  const el = $('status');
  const main = el.querySelector('.main'), ev = el.querySelector('.event');
  const p = S.pos;
  let text;
  el.classList.remove('check');
  if (S.over) {
    text = S.over.result === 'draw' ? tr('Нічия') : winnerText(S.over.result);
    text += ' · ' + reasonText(S.over.reason);
  } else if (S.mode === 'online' && S.gid && !net.opponentJoined()) {
    text = tr('Чекаємо на суперника');
  } else if (S.thinking) text = tr('Машина думає…');
  else {
    const turn = S.mode === 'local' ? (p.side === WHITE ? tr('Хід білих') : tr('Хід чорних')) : p.side === S.me ? tr('Ваш хід') : tr('Хід суперника');
    text = turn;
    if (p.inCheck()) {
      el.classList.add('check');
      const ks = p.kingSquare(p.side);
      const by = p.chargeAttackers(ks, p.side ^ 8);
      const classical = p.inCheckClassical(p.side);
      text = tr('Шах!') + ' ' + turn;
      if (by.length && !classical) text = tr('Шах зарядом {piece} з {sq}!', { piece: TRO_GEN[by[0].kind], sq: sqName(by[0].sq) }) + ' ' + turn;
    }
  }
  if (hasDrawOffer()) text += S.drawOffer === S.me ? tr(' · ви запропонували нічию') : tr(' · суперник пропонує нічию');
  // перегляд ходів: під час партії - після дотику до ходу; після кінця партії - завжди (◀ ▶ і «Результат»:
  // на сайті немає кнопки «Назад», якою застосунок повертає вікно результату)
  const rv = $('review');
  const ended = !!S.over && S.moves.length > 0;
  rv.hidden = VIEW_LIVE.ply == null && !ended;
  if (!rv.hidden) {
    const k = VIEW_LIVE.ply;
    if (k != null) text = k ? tr('Перегляд: {n}. {side} – {move}', { n: Math.ceil(k / 2), side: k % 2 ? tr('білі') : tr('чорні'), move: S.sans[k - 1] }) : tr('Перегляд: початкова позиція');
    rv.querySelector('.rtext').textContent = S.over ? '' : (S.control ? tr('Партія йде далі, годинник теж.') : tr('Партія йде далі.'));
    rv.querySelector('[data-rv="prev"]').disabled = (k ?? S.moves.length) <= 0;
    rv.querySelector('[data-rv="next"]').disabled = k == null;
    rv.querySelector('[data-rv="live"]').textContent = !ended ? tr('До партії') : k == null ? tr('Результат') : tr('До кінця');
  }
  main.textContent = text;
  el.querySelector('.conn').hidden = !(S.mode === 'online' && S.gid && S.connLost && !S.over);
  ev.className = 'event' + (S.event?.cls ? ' ' + S.event.cls : '');
  ev.innerHTML = S.event?.text ?? (S.moves.length ? '' : (classical() ? tr('Торкніться фігури, щоб побачити її ходи.') : tr('Торкніться фігури, щоб побачити її ходи. Ромбики – ходи зарядом.'))
    + (S.mode === 'ai' && S.undos > 0 ? ' ' + tr('Скасувати свій хід можна один раз за партію.') : ''));
  $('rules-tag').hidden = !classical();
}

function renderMoves() {
  const ol = $('moves');
  let html = '';
  const cell = (k) => `<span class="${S.tks[k] ? 't' : ''}" data-ply="${k + 1}" role="button" tabindex="-1">${S.sans[k]}</span>`;
  for (let i = 0; i < S.sans.length; i += 2) {
    html += `<li><span class="n">${i / 2 + 1}.</span>${cell(i)}${S.sans[i + 1] ? ' ' + cell(i + 1) : ''}</li>`;
  }
  if (ol.dataset.html !== html) { ol.innerHTML = html; ol.dataset.html = html; }
  const cur = VIEW_LIVE.ply ?? S.sans.length;
  let curEl = null;
  ol.querySelectorAll('li span:not(.n)').forEach((el) => { const on = Number(el.dataset.ply) === cur; el.classList.toggle('cur', on); if (on) curEl = el; });
  if (VIEW_LIVE.ply == null) ol.scrollTop = ol.scrollHeight;
  else curEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// --- перегляд ходів партії, що йде ----------------------------------------------
// Дотик до ходу в записі або стрілки ← → показують позицію після цього ходу; партія тим часом іде далі.
const VIEW_LIVE = { ply: null, pos: null, last: null };
function reviewAt(k) {
  if (k == null || k >= S.moves.length || !S.moves.length) { VIEW_LIVE.ply = null; VIEW_LIVE.pos = null; render(); return; }
  k = Math.max(0, k);
  const p = Position.start(S.pos.rules);
  let last = null;
  for (let i = 0; i < k; i++) {
    const m = p.generate().find((y) => sameMove(y, unpack(S.moves[i])));
    if (!m) break;
    p.make(m); last = { from: m.from, to: m.to };
  }
  VIEW_LIVE.ply = k; VIEW_LIVE.pos = p; VIEW_LIVE.last = last;
  S.sel = -1;
  render();
}
$('moves').addEventListener('click', (e) => {
  const t = e.target.closest('[data-ply]');
  if (t) reviewAt(Number(t.dataset.ply));
});
$('review').addEventListener('click', (e) => {
  const t = e.target.closest('[data-rv]');
  if (!t) return;
  if (t.dataset.rv === 'live' && S.over && VIEW_LIVE.ply == null) { showEnd({ quiet: true }); return; }
  const cur = VIEW_LIVE.ply ?? S.moves.length;
  reviewAt({ prev: cur - 1, next: cur + 1, live: null }[t.dataset.rv]);
});
document.addEventListener('keydown', (e) => {
  if (!S.pos || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select') || e.altKey || e.ctrlKey || e.metaKey) return;
  const cur = VIEW_LIVE.ply ?? S.moves.length;
  const go = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: null }[e.key];
  // Esc після кінця партії (поза переглядом ходу) - знову вікно результату, як «Назад» у застосунку
  if (e.key === 'Escape' && S.over && S.moves.length && VIEW_LIVE.ply == null) { e.preventDefault(); showEnd({ quiet: true }); return; }
  if (go === undefined && !(e.key === 'Escape' && VIEW_LIVE.ply != null)) return;
  e.preventDefault();
  if (document.activeElement?.closest?.('#board')) document.activeElement.blur();   // інакше на клітинці лишається рамка фокуса
  reviewAt(go === undefined ? null : go);
});

// панель: проти машини і вдвох - «Скасувати», онлайн - «Нічия» на тому самому місці.
// «Скасувати» хід - англійською Undo, а «Скасувати» у вікнах (відмова) - Cancel, тож підпис кнопки окремо від словника
const UNDO_LBL = en ? 'Undo' : 'Скасувати';
function renderButtons() {
  const undo = $('btn-undo');
  undo.hidden = S.mode === 'online';
  if (S.mode === 'local') {                           // удвох на одному пристрої скасовувати можна без обмежень
    undo.disabled = !!S.over || !S.moves.length;
    undo.querySelector('.lbl').textContent = UNDO_LBL;
  } else {
    undo.disabled = !!S.over || S.undos <= 0 || S.moves.length < (S.me === WHITE ? 1 : 2);
    undo.querySelector('.lbl').textContent = UNDO_LBL;     // уже використане - просто неактивна (про одне скасування сказано на початку партії)
  }
  undo.title = S.mode === 'ai' ? tr('Скасувати свій останній хід (раз за партію)') : tr('Скасувати останній хід');
  $('btn-resign').disabled = !!S.over || (S.mode === 'online' && !net.opponentJoined());
  $('btn-threats').hidden = classical();             // загрози зарядів у класичних шахах не буває
  $('btn-threats').setAttribute('aria-pressed', String(S.showThreats));
  // «Нічия»: онлайн - пропозиція суперникові, удвох на одному пристрої - одразу за згодою обох; проти машини її немає
  const draw = $('btn-draw');
  draw.hidden = S.mode === 'ai';
  const theirs = theirDrawOffer();
  draw.disabled = !!S.over || (S.mode === 'local' ? !S.moves.length : !net.opponentJoined() || (hasDrawOffer() && !theirs));
  draw.classList.toggle('offer', theirs);
  draw.querySelector('.lbl').textContent = theirs ? tr('Прийняти') : tr('Нічия');
  // п’ять кнопок (трофейна партія вдвох): ширина за написом, інакше українські написи не вміщуються на жодному телефоні
  draw.parentElement.classList.toggle('five', S.mode === 'local' && !classical());
  draw.title = S.mode === 'local' ? tr('Завершити партію внічию за згодою обох гравців') : theirs ? tr('Суперник пропонує нічию – прийняти') : hasDrawOffer() ? tr('Ви вже запропонували нічию') : tr('Запропонувати нічию');
}

$('btn-undo').onclick = () => {
  if (S.over || !S.moves.length) return;
  if (S.mode === 'ai' && S.undos <= 0) return;
  if (S.mode !== 'ai' && S.mode !== 'local') return;
  S.aiReq++;                                          // відкинути відповідь машини, якщо вона ще думає
  S.thinking = false;
  VIEW_LIVE.ply = null; VIEW_LIVE.pos = null;
  const back = S.mode === 'local' ? 1 : S.pos.side === S.me ? 2 : 1;
  for (let i = 0; i < back && S.moves.length; i++) {
    S.pos.unmake(); S.moves.pop(); S.sans.pop(); S.tks.pop(); S.durations.pop();
  }
  if (S.mode === 'ai') S.undos--;
  S.sel = -1; S.eventMine = null;
  S.event = { text: S.mode === 'ai' ? tr('Хід скасовано. У цій партії скасувань більше немає.') : tr('Хід скасовано.'), cls: '' };
  S.lastMove = S.moves.length ? lastMoveOf(S.moves[S.moves.length - 1]) : null;
  S.turnStart = performance.now();
  save(); render();
  maybeAI();
};
const lastMoveOf = (x) => { const m = unpack(x); return { from: m.from, to: m.to }; };
$('btn-threats').onclick = () => { S.showThreats = !S.showThreats; render(); };
$('btn-flip').onclick = () => { S.orient ^= 8; render(); };
// підтвердження дії - власне вікно (системне confirm() у вбудованих браузерах і артефакті не працює)
let confirmResolve = null;
function confirmAction({ title, text, yes, danger = false }) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  const y = $('confirm-yes');
  y.textContent = yes;
  y.className = 'btn ' + (danger ? 'danger' : 'primary');
  openDialog('dlg-confirm');
  return new Promise((res) => { confirmResolve = res; });
}
const answerConfirm = (v) => { closeDialog('dlg-confirm'); confirmResolve?.(v); confirmResolve = null; };
$('confirm-yes').onclick = () => answerConfirm(true);
$('confirm-no').onclick = () => answerConfirm(false);
$('dlg-confirm').addEventListener('cancel', () => { confirmResolve?.(false); confirmResolve = null; });

// --- ім’я суперника: приховати, показати, поскаржитися -----------------------------
function renderNameDialog(msg = '') {
  const shown = nameShown();
  $('name-who').textContent = shown ? oppName() : tr('Приховано');
  $('name-hide').textContent = shown ? tr('Приховати') : tr('Показати');
  $('name-msg').textContent = msg; $('name-msg').hidden = !msg;
}
$('name-more').onclick = () => { $('name-report').disabled = false; renderNameDialog(); openDialog('dlg-name'); };
$('name-close').onclick = () => closeDialog('dlg-name');
$('name-hide').onclick = () => {
  const ids = namesHidden().filter((x) => x !== S.oppId);
  store.set('names-hidden', nameShown() ? [...ids, S.oppId].slice(-200) : ids);
  renderNameDialog(); renderPlayers();
};
$('name-report').onclick = async () => {
  $('name-report').disabled = true;
  const e = await cloud.reportName(S.gid);
  if (e) $('name-report').disabled = false;
  renderNameDialog(e ?? tr('Дякуємо, скаргу надіслано. Суперник про неї не дізнається.'));
};

$('btn-resign').onclick = async () => {
  if (S.over) return;
  const loser = S.mode === 'local' ? S.pos.side : S.me;
  const okResign = await confirmAction(S.mode === 'local'
    ? { title: loser === WHITE ? tr('Здаються білі?') : tr('Здаються чорні?'), text: loser === WHITE ? tr('Партію буде завершено перемогою чорних.') : tr('Партію буде завершено перемогою білих.'), yes: tr('Здатися'), danger: true }
    : { title: tr('Здатися?'), text: tr('Партію буде зараховано як вашу поразку.'), yes: tr('Здатися'), danger: true });
  if (!okResign || S.over) return;
  finish({ result: loser === WHITE ? 'black' : 'white', reason: 'здача' });
  if (S.mode === 'online') net.writeResult(S.over);
};
$('btn-draw').onclick = async () => {
  if (S.mode === 'ai' || S.over) return;
  if (S.mode === 'local') {
    if (!S.moves.length) return;
    const agreed = await confirmAction({ title: tr('Обидва гравці згодні на нічию?'), text: tr('Партія завершиться внічию.'), yes: tr('Так, нічия') });
    if (agreed && !S.over) finish({ result: 'draw', reason: 'нічия за згодою' });
    return;
  }
  const accept = theirDrawOffer();
  const okDraw = await confirmAction(accept
    ? { title: tr('Прийняти нічию?'), text: tr('Партія завершиться внічию.'), yes: tr('Прийняти нічию') }
    : { title: tr('Запропонувати нічию?'), text: tr('Суперник побачить пропозицію і зможе її прийняти. Пропозиція зникне, щойно хтось зробить хід.'), yes: tr('Запропонувати') });
  if (!okDraw || S.over) return;
  if (theirDrawOffer()) { finish({ result: 'draw', reason: 'нічия за згодою' }); net.writeResult(S.over); }
  else { S.drawOffer = S.me; net.offerDraw(S.me); render(); }
};

// --- діалоги ------------------------------------------------------------------
function openDialog(id) { const d = $(id); if (!d.open) d.showModal(); scheduleBack(); }
function closeDialog(id) { const d = $(id); if (d.open) d.close(); }
// правила й статистика закриваються й кліком поза вікном (по затемненому тлу) - не треба гортати до «Закрити».
// Лише якщо і натиснули, і відпустили поза вікном: виділення тексту, що вийшло за край, вікна не закриває
const outsideOf = (d, e) => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
for (const id of ['dlg-rules', 'dlg-stats']) {
  const d = $(id);
  let downOutside = false;
  d.addEventListener('pointerdown', (e) => { downOutside = e.target === d && outsideOf(d, e); });
  d.addEventListener('click', (e) => {
    if (!downOutside || e.target !== d || !outsideOf(d, e)) return;
    downOutside = false;
    const ev = new Event('cancel', { cancelable: true });
    d.dispatchEvent(ev);
    if (!ev.defaultPrevented && d.open) d.close();
  });
}
$('btn-rules').onclick = () => { $('rules-classical').hidden = !classical(); openDialog('dlg-rules'); };
$('rules-close').onclick = () => closeDialog('dlg-rules');
// вікно результату закрили, щоб подивитися дошку чи статистику: «Назад» у застосунку потім поверне до нього
$('end-close').onclick = () => { closeDialog('dlg-end'); S.endBack = true; };
const endSay = (m) => { const el = $('end-share-msg'); el.textContent = m; el.hidden = !m; };
$('end-share').onclick = async (e) => {
  const b = e.currentTarget; b.disabled = true;
  await shareGame(currentRec(), endSay, 'end-share-panel', 'end-social-panel');
  b.disabled = false;
};
$('end-social').onclick = async (e) => {
  const b = e.currentTarget; b.disabled = true;
  await shareSocial(currentRec(), endSay, 'end-social-panel', 'end-share-panel');
  b.disabled = false;
};
$('end-again').onclick = () => { if (canRematch()) { rematch(); return; } closeDialog('dlg-end'); openNewDialog(); };
$('dlg-promo').addEventListener('cancel', () => { promoResolve?.(null); promoResolve = null; });
$('hint-close').onclick = () => { $('hint').hidden = true; store.set('hint', 1); };
// нова редакція політики й умов: показано раз, далі - ні (кому показувати, вирішує index.html)
const policySeen = () => { $('policy-note').hidden = true; try { localStorage.setItem('tsh:policy', $('policy-note').dataset.date); } catch { /* приватний режим */ } };
$('policy-close').onclick = policySeen;
$('policy-note').addEventListener('click', (e) => { if (e.target.closest('a')) policySeen(); });
$('btn-new').onclick = () => openNewDialog();

// останній вибір у діалозі пам’ятаємо між запусками
// колір в онлайн-партії щоразу «Випадково»: його не запам’ятовуємо, а ручний вибір іде в текст запрошення
const NEW = { rules: DEFAULT_RULES_ID, mode: 'ai', level: 4, color: 'w', tc: '10|2', ...store.get('new', {}), onlineColor: 'r' };
// «Тренування» в тому ж ряду, що й правила: окремий розділ (training.html); вкладку пропонуємо ту, де гравець був востаннє
const TRAIN_TABS = ['puzzles', 'coach', 'endgame'];
NEW.train = TRAIN_TABS.includes(store.get('train')?.tab) ? store.get('train').tab : 'puzzles';
const training = () => NEW.rules === 'training';
if (!RULESETS[NEW.rules]) NEW.rules = DEFAULT_RULES_ID;
if (NEW.min) $('tc-min').value = NEW.min;
if (NEW.inc != null) $('tc-inc').value = NEW.inc;
// поки хмара підключається, онлайн-партія ще недоступна - це не «немає зв’язку»
let cloudSettled = !cloud.enabled;
cloud.ready.then(() => { cloudSettled = true; if ($('dlg-new').open) syncNewDialog(); });
cloud.onChange(() => { if ($('dlg-new').open) syncNewDialog(); });
function chipGroup(id, key, onPick) {
  const box = $(id);
  box.querySelectorAll('.chip').forEach((c) => {
    c.onclick = () => {
      if (c.disabled) return;
      box.querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x === c)));
      NEW[typeof key === 'function' ? key() : key] = c.dataset.v;
      onPick?.();
    };
  });
}
function syncNewDialog() {
  const set = (id, v) => $(id).querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === String(v))));
  set('opt-rules', NEW.rules); set('opt-mode', NEW.mode); set('opt-level', NEW.level); set('opt-color', NEW.mode === 'online' ? NEW.onlineColor : NEW.color); set('opt-tc', NEW.tc);
  set('opt-train', NEW.train);
  // тренування: суперник, рівень, колір і годинник обираються вже там
  $('grp-train').hidden = !training();
  $('grp-mode').hidden = $('grp-tc').hidden = training();
  $('grp-level').hidden = training() || NEW.mode !== 'ai';
  $('grp-color').hidden = training() || NEW.mode === 'local';
  $('tc-custom').hidden = NEW.tc !== 'custom';
  const note = $('online-note');
  note.hidden = training() || NEW.mode !== 'online';
  if (training()) { $('new-start').disabled = false; return; }
  if (NEW.mode === 'online') {
    note.textContent = net.kind === 'cloud' && cloud.limited() ? ageNote()
      : net.kind === 'cloud'
      ? (net.available()
        ? tr('Після старту ви отримаєте посилання – надішліть його другу в будь-який месенджер. Він відкриє його на телефоні, і партія почнеться. Партія не загубиться, навіть якщо закрити застосунок.')
        : cloudSettled ? tr('Немає зв’язку з сервером гри. Перевірте інтернет і перезапустіть гру.') : tr('Підключаємося до сервера гри…'))
        + (net.available() && cloud.lost() ? ' ' + tr('Сеанс в акаунті завершився, тож у рейтинг партія не піде: щоб грати з рейтингом, увійдіть у вікні «Профіль».') : '')
      : net.kind === 'relay'
      ? tr('Після старту ви отримаєте посилання – надішліть його другу в будь-який месенджер. Він відкриє його на телефоні, і партія почнеться. Ходи пересилає безкоштовний сервіс ntfy.sh.')
      : net.available()
      ? tr('Після старту ви отримаєте посилання для суперника. Йому потрібен доступ до цієї сторінки з правом вносити зміни – його дає власник через меню «Поділитися».')
      : tr('Онлайн-партія недоступна в цьому перегляді: потрібен вхід у claude.ai і доступ до спільних даних сторінки.');
  }
  $('new-start').disabled = NEW.mode === 'online' && !net.available();
}
(function buildLevels() {
  const box = $('opt-level');
  for (let i = 1; i < LEVELS.length; i++) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.v = String(i);
    b.innerHTML = `${i}<small>${levelName(i)}</small>`;
    box.appendChild(b);
  }
})();
chipGroup('opt-rules', 'rules', syncNewDialog);
chipGroup('opt-mode', 'mode', syncNewDialog);
chipGroup('opt-level', 'level', syncNewDialog);
chipGroup('opt-color', () => (NEW.mode === 'online' ? 'onlineColor' : 'color'), syncNewDialog);
chipGroup('opt-tc', 'tc', syncNewDialog);
chipGroup('opt-train', 'train', syncNewDialog);
$('new-cancel').onclick = () => closeDialog('dlg-new');
function openNewDialog() {
  NEW.rules = S.rules; NEW.mode = S.mode; NEW.level = String(S.level); NEW.onlineColor = 'r';
  syncNewDialog();
  openDialog('dlg-new');
}
function parseTC() {
  if (NEW.tc === 'none') return null;
  if (NEW.tc === 'custom') {
    const mn = Math.min(180, Math.max(1, Number($('tc-min').value) || 5));
    const inc = Math.min(60, Math.max(0, Number($('tc-inc').value) || 0));
    return { base: mn * 60, inc };
  }
  const [mn, inc] = NEW.tc.split('|').map(Number);
  return { base: mn * 60, inc };
}
// до тренування: незавершена партія з машиною чи удвох збережена й відкриється, коли гравець повернеться в гру;
// онлайн-партія теж, але її годинник іде - про це питаємо
async function openTraining() {
  closeDialog('dlg-new');
  if (S.mode === 'online' && !S.over && S.gid && net.opponentJoined()) {
    const go = await confirmAction({ title: tr('Перейти до тренування?'), text: tr('Онлайн-партія триває: поки ви тренуєтеся, ваш годинник іде. Повернутися до неї можна будь-коли – вона відкриється в грі.'), yes: tr('Перейти') });
    if (!go) return;
  }
  // закрите вікно повертає свій запис історії (history.go у syncBack) - асинхронно; перехід, початий раніше,
  // це повернення скасувало б (на сайті сторінка вантажиться довше, ніж іде history.go), тож спершу чекаємо на нього
  await backSettled();
  location.href = (en ? 'en/' : '') + 'training.html#' + NEW.train;
}
$('new-start').onclick = async () => {
  if (training()) { openTraining(); return; }
  const control = parseTC();
  const pick = NEW.mode === 'online' ? NEW.onlineColor : NEW.color;
  const color = pick === 'r' ? (Math.random() < 0.5 ? WHITE : BLACK) : pick === 'b' ? BLACK : WHITE;
  store.set('new', { rules: NEW.rules, mode: NEW.mode, level: NEW.level, color: NEW.color, tc: NEW.tc, min: $('tc-min').value, inc: $('tc-inc').value });
  closeDialog('dlg-new');
  // партія ще йде: перепитати; онлайн-суперник не має лишитися з партією, яку ніхто не доведе до кінця
  const live = !S.over && (S.mode === 'online' ? !!S.gid && net.opponentJoined() : S.moves.length >= 2);
  if (live) {
    const okNew = await confirmAction(S.mode === 'online'
      ? { title: tr('Залишити онлайн-партію?'), text: tr('У поточній партії вам буде зараховано поразку, як за здачу. Суперник отримає перемогу.'), yes: tr('Здатися і почати'), danger: true }
      : { title: tr('Почати нову партію?'), text: tr('Поточну партію буде перервано, у статистику вона не потрапить.'), yes: tr('Почати нову') });
    if (!okNew) return;
    if (S.mode === 'online' && !S.over) {
      finish({ result: S.me === WHITE ? 'black' : 'white', reason: 'здача' }, { quiet: true });
      net.writeResult(S.over);
    }
  }
  if (S.mode === 'online') { if (!net.opponentJoined()) net.cancelWaiting(); net.leave(); }
  resume = null;
  if (NEW.mode === 'online') {
    S.event = { text: tr('Готуємо нову партію…'), cls: '' }; render();
    const gid = await net.createGame({ control, color, rules: NEW.rules });
    if (!gid) {
      S.event = { text: isClassical(NEW.rules) && net.kind === 'cloud'
        ? tr('Не вдалося створити онлайн-партію в класичні шахи: немає зв’язку або сервер гри ще не оновлено для класичних шахів. Спробуйте ще раз згодом.')
        : tr('Не вдалося створити онлайн-партію. Перевірте інтернет і спробуйте ще раз.'), cls: '' };
      render(); return;
    }
    startGame({ mode: 'online', control, me: color, gid, pick, rules: NEW.rules });
    showShare();
    return;
  }
  startGame({ mode: NEW.mode, level: Number(NEW.level), control, me: color, rules: NEW.rules });
};

// запрошення: Telegram, Viber і WhatsApp - посиланнями на їхнє «поділитися», плюс копіювання і системне меню телефона
// колір згадуємо, лише якщо господар обрав його сам (за «Випадково» другу досить знати, що партія чекає)
function inviteText() {
  const colors = S.pick === 'w' ? tr('Я граю білими, ти – чорними.') : S.pick === 'b' ? tr('Я граю чорними, ти – білими.') : '';
  return (classical() ? tr('Зіграймо в шахи за класичними правилами!') : tr('Зіграймо в трофейні шахи!')) + (colors ? ' ' + colors : '') + ' ' + tr('Відкрий посилання на телефоні:');
}
function shareBar() {
  const url = net.inviteUrl(S.gid);
  const tg = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(inviteText())}`;
  const vb = `viber://forward?text=${encodeURIComponent(inviteText() + ' ' + url)}`;
  const wa = `https://wa.me/?text=${encodeURIComponent(inviteText() + ' ' + url)}`;
  return `<span class="sharebar">
    <a class="btn tg" data-share="tg" href="${tg}" target="_blank" rel="noopener">Telegram</a>
    <a class="btn vb" data-share="viber" href="${vb}">Viber</a>
    <a class="btn wa" data-share="wa" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>
    <button type="button" class="btn" data-share="copy">${tr('Скопіювати')}</button>
    ${navigator.share || native.available() ? `<button type="button" class="btn" data-share="more">${tr('Інше…')}</button>` : ''}
  </span><span class="share-msg" id="share-msg">${tr('Обраний месенджер відкриється, якщо він встановлений на цьому пристрої.')}</span>`;
}
function showShare() {
  if (net.kind !== 'artifact') {
    S.event = { text: tr('Партію створено. Надішліть другу посилання – щойно він його відкриє, партія почнеться.') + shareBar(), cls: '' };
  } else {
    S.event = { text: tr('Партію створено. Суперник побачить її у списку «Відкриті партії», щойно відкриє цю сторінку.'), cls: '' };
  }
  render();
}
async function shareInvite(how) {
  const url = net.inviteUrl(S.gid);
  const msg = (t) => { const m = $('share-msg'); if (m) m.textContent = t; };
  if (how === 'more') {
    if (native.inApp && native.send({ t: 'share', text: inviteText() + ' ' + url })) return;
    try { await navigator.share({ title: tr('Трофейні шахи'), text: inviteText(), url }); } catch { /* гравець закрив меню */ }
    return;
  }
  if (native.inApp && native.send({ t: 'copy', text: inviteText() + ' ' + url })) {
    msg(tr('Запрошення скопійовано – вставте його в будь-який месенджер.'));
    return;
  }
  try {
    await navigator.clipboard.writeText(inviteText() + ' ' + url);
    msg(tr('Запрошення скопійовано – вставте його в будь-який месенджер.'));
  } catch {
    msg(tr('Скопіюйте посилання вручну: ') + url);
  }
}
$('status').addEventListener('click', (e) => {
  const t = e.target.closest('[data-share]');
  if (!t) return;
  if (t.dataset.share === 'copy' || t.dataset.share === 'more') shareInvite(t.dataset.share);
  // Telegram, Viber і WhatsApp - звичайні посилання, їх відкриває браузер або сам застосунок
});

// --- старт, збереження ------------------------------------------------------
function startGame({ mode, level = S.level, control, me = WHITE, gid = null, pick = null, rules = DEFAULT_RULES_ID, moves = [], durations = [], undos = 1, id = null, startedAt = null }) {
  S.aiReq++;
  VIEW_LIVE.ply = null; VIEW_LIVE.pos = null;
  S.mode = mode; S.level = Math.min(Math.max(level | 0, 1), LEVELS.length - 1); S.control = control; S.me = me;
  S.orient = mode === 'local' ? WHITE : me;
  S.rules = RULESETS[rules] ? rules : DEFAULT_RULES_ID;
  S.pos = Position.start(rulesOf(S.rules));
  if (classical()) S.showThreats = false;
  // підказка про заряд - лише в трофейних шахах і доки гравець її не сховав
  $('hint').hidden = classical() || !!store.get('hint');
  S.moves = []; S.sans = []; S.tks = []; S.durations = [];
  S.over = null; S.endRun = 0; S.sel = -1; S.thinking = false; S.undos = undos; S.event = null; S.eventMine = null; S.lastMove = null;
  S.gid = gid; S.pick = pick; S.drawOffer = null; S.players = null; S.playersFor = null; S.joinedSeen = false; S.connLost = false; S.endBack = false;
  S.oppId = null; S.rematchOffer = false;
  $('end-rating').hidden = true;
  // онлайн-партія має той самий запис на обох пристроях і після перезапусків
  S.gameId = id ?? (mode === 'online' && gid ? 'on-' + gid : archive.newId());
  S.startedAt = startedAt ?? new Date().toISOString();
  for (let i = 0; i < moves.length; i++) replayOne(moves[i], durations[i] ?? 0);
  S.turnStart = performance.now();
  if (S.moves.length) checkOutcome();
  save();
  render();
  maybeAI();
}

function replayOne(x, dur) {
  const p = S.pos;
  const legal = p.generate();
  const m = legal.find((y) => sameMove(y, unpack(x)));
  if (!m) return false;
  const san = sanOf(m, legal);
  p.make(m);
  S.moves.push(x); S.sans.push(san + (p.inCheck() ? (p.generate().length ? '+' : '#') : ''));
  S.tks.push(!!m.tk); S.durations.push(dur);
  S.lastMove = { from: m.from, to: m.to };
  return true;
}

function save() {
  if (S.mode === 'online') {                          // онлайн-партія живе в посередника; пам’ятаємо лише, яка
    store.set('online', S.over ? null : { gid: S.gid, pick: S.pick });
    return;
  }
  store.set('game', {
    mode: S.mode, level: S.level, control: S.control, me: S.me, moves: S.moves, durations: S.durations,
    undos: S.undos, over: S.over, id: S.gameId, startedAt: S.startedAt, rules: S.rules,
  });
}

// --- онлайн: вхідні події -----------------------------------------------------
net.onUpdate((doc) => {
  if (S.mode !== 'online' || doc.id !== S.gid || dropping) return;
  if (doc.white && doc.black) S.oppId = doc.white === net.myId() ? doc.black : doc.white;
  if (doc.white && doc.black && doc.white !== net.myId() && doc.black !== net.myId()) {
    S.event = { text: tr('У цій партії вже двоє гравців.'), cls: '' }; render(); return;
  }
  // нові ходи суперника
  const incoming = doc.moves || [];
  if (incoming.length < S.moves.length) return;       // наш хід ще не дійшов - чекаємо
  if (!S.joinedSeen && doc.white && doc.black) {
    S.joinedSeen = true;
    if (!incoming.length && !doc.over) {
      S.event = { text: tr('Суперник приєднався – партія почалася.') + ' ' + (S.me === WHITE ? tr('Ваш хід.') : tr('Перший хід за білими.')), cls: '' };
      sound('notify'); buzz([40, 60, 40]);
    }
  }
  for (let i = S.moves.length; i < incoming.length && !S.over; i++) {
    const ok = applyMove(unpack(incoming[i]), { duration: (doc.durations || [])[i] ?? 0, remote: true });
    if (!ok) { S.event = { text: tr('Отримано неможливий хід – партію зупинено.'), cls: '' }; render(); return; }
  }
  const offered = theirDrawOffer();
  S.drawOffer = doc.drawOffer ?? null;
  if (doc.over && !S.over) finish(doc.over);
  // пропозицію нічиєї легко проґавити: крім зеленої кнопки «Прийняти» - звук, вібрація й пояснення, що робити
  if (theirDrawOffer() && !offered) {
    S.event = { text: tr('Згодні – натисніть «Прийняти», ні – просто грайте далі.'), cls: '' };
    sound('notify'); buzz([40, 60, 40]);
  }
  // імена й рейтинг гравців - коли за столом обоє
  const seats = (doc.white || '') + (doc.black || '');
  if (net.players && doc.white && doc.black && S.playersFor !== seats) {
    S.playersFor = seats;
    net.players(doc).then((pl) => { if (S.gid === doc.id) { S.players = pl; render(); } }).catch(() => {});
  }
  if (doc.ratingChange) showRatingChange(doc);
  render();
});
function showRatingChange(doc) {
  const mine = doc.ratingChange?.[S.me === WHITE ? 'white' : 'black'];
  if (!mine) return;
  const d = mine.after - mine.before;
  const el = $('end-rating');
  el.textContent = `${tr('Рейтинг')} (${tr(cloud.POOL_NAME[doc.pool] ?? '')}): ${mine.before} → ${mine.after} (${d >= 0 ? '+' : '−'}${Math.abs(d)}).`;
  el.hidden = false;
}

// --- ще партія з тим самим другом (реванш) ----------------------------------------------
// Після онлайн-партії кнопка «Ще партія з другом» створює нову партію з тими самими правилами й годинником,
// де переможець грає білими (після нічиї кольори міняються). Адреса нової партії виводиться з адреси старої
// однаково на обох телефонах (net.rematchId): хто натиснув першим, створює партію, другий приєднується.
// Поки вікно результату відкрите, гра раз на кілька секунд перевіряє, чи друг уже запропонував реванш.
function canRematch() { return S.mode === 'online' && !!S.over && !!S.gid && typeof net.rematchId === 'function'; }
function rematchColor(over = S.over, me = S.me) {
  if (over.result === 'draw') return me === WHITE ? BLACK : WHITE;
  return (over.result === 'white') === (me === WHITE) ? WHITE : BLACK;
}
function renderRematch() {
  const b = $('end-again'), msg = $('end-rematch-msg');
  if (!canRematch()) { b.textContent = tr('Ще партію'); msg.hidden = true; return; }
  const white = rematchColor() === WHITE;
  b.textContent = S.rematchOffer ? tr('Прийняти: ще партія') : tr('Ще партія з другом');
  msg.textContent = S.rematchOffer
    ? tr('Друг пропонує ще партію на тих самих умовах.') + ' ' + (white ? tr('Ви граєте білими.') : tr('Ви граєте чорними.'))
    : (white ? tr('Ті самі правила й годинник; ви граєте білими.') : tr('Ті самі правила й годинник; ви граєте чорними.'));
  msg.hidden = false;
}
// таймер і прапорець - у S: finish() може викликати watchRematch() ще до цього місця модуля
async function watchRematch() {
  clearInterval(S.rmTimer); S.rmTimer = null;
  if (!canRematch() || typeof net.peek !== 'function') return;
  const gid = S.gid, rid = await net.rematchId(gid).catch(() => null);
  if (!rid) return;
  const started = Date.now();
  const tick = async () => {
    // перестаємо: почалася інша партія, пропозицію вже знайдено або минуло 15 хвилин
    if (S.gid !== gid || !S.over || S.rematchOffer || Date.now() - started > 15 * 60 * 1000) { clearInterval(S.rmTimer); S.rmTimer = null; return; }
    if (document.visibilityState !== 'visible') return;
    const g = await net.peek(rid);
    if (S.gid !== gid || !g || g.status !== 'waiting' || g.host === net.myId() || (S.oppId && g.host !== S.oppId)) return;
    S.rematchOffer = true;
    clearInterval(S.rmTimer); S.rmTimer = null;
    sound('notify'); buzz([40, 60, 40]);
    renderRematch();
    if (!$('dlg-end').open) {
      S.event = { text: `${tr('Друг пропонує ще партію на тих самих умовах.')} <button type="button" class="btn primary" data-rematch>${tr('Прийняти')}</button>`, cls: '' };
      render();
    }
  };
  S.rmTimer = setInterval(tick, 3000);
  tick();
}
async function rematch() {
  if (S.rmBusy || !canRematch()) return;
  S.rmBusy = true;
  try {
    const prev = { gid: S.gid, control: S.control, rules: S.rules, color: rematchColor() };
    closeDialog('dlg-end');
    clearInterval(S.rmTimer); S.rmTimer = null;
    S.event = { text: tr('Готуємо нову партію…'), cls: '' }; render();
    const rid = await net.rematchId(prev.gid);
    // друг уже створив реванш - просто приєднуємося
    if (await net.peek(rid)) { await joinOnline(rid); return; }
    net.leave();
    const gid = await net.createGame({ control: prev.control, color: prev.color, rules: prev.rules, id: rid });
    // не вийшло створити: найімовірніше, друг створив її секундою раніше - приєднуємося
    if (!gid) { await joinOnline(rid); return; }
    startGame({ mode: 'online', control: prev.control, me: prev.color, gid, pick: prev.color === WHITE ? 'w' : 'b', rules: prev.rules });
    S.event = { text: (prev.color === WHITE ? tr('Нову партію створено – ви граєте білими.') : tr('Нову партію створено – ви граєте чорними.')) + ' ' + tr('Щойно друг натисне «Ще партія з другом», партія почнеться. Якщо він уже вийшов із гри – надішліть йому посилання:') + shareBar(), cls: '' };
    render();
  } finally { S.rmBusy = false; }
}
$('status').addEventListener('click', (e) => { if (e.target.closest('[data-rematch]')) rematch(); });

// --- лобі онлайн-партій ------------------------------------------------------
const lobbyEl = $('lobby');
let lobbyGames = [];
const tcLabel = (c) => (c ? `${c.base / 60}|${c.inc}` : tr('без годинника'));
const gameLabel = (g) => tcLabel(g.control) + (isClassical(g.rules) ? tr(' · класичні') : '');
async function renderLobby() {
  const me = net.myId();
  if (!me) { lobbyEl.hidden = true; return; }
  const mine = lobbyGames.filter((g) => g.status === 'playing' && (g.white === me || g.black === me) && g.id !== S.gid);
  const open = lobbyGames.filter((g) => g.status === 'waiting' && g.host !== me);
  const myWaiting = lobbyGames.filter((g) => g.status === 'waiting' && g.host === me && g.id !== S.gid);
  if (!mine.length && !open.length && !myWaiting.length) { lobbyEl.hidden = true; return; }
  const nm = await net.names([...new Set(open.map((g) => g.host))]);
  const rows = [];
  for (const g of mine) rows.push(`<li><span>${tr('Ваша незавершена онлайн-партія')} · ${gameLabel(g)}</span><button class="btn" data-join="${g.id}" type="button">${tr('Продовжити')}</button></li>`);
  for (const g of open) {
    const youColor = g.white ? tr('ви граєте чорними') : tr('ви граєте білими');
    const who = nm[g.host] || tr('Суперник');
    rows.push(`<li><span><b class="who"></b> ${tr('чекає на суперника')} · ${gameLabel(g)} · ${youColor}</span><button class="btn primary" data-join="${g.id}" data-who="${encodeURIComponent(who)}" type="button">${tr('Приєднатися')}</button></li>`);
  }
  for (const g of myWaiting) rows.push(`<li><span>${tr('Ваша партія чекає на суперника')} · ${gameLabel(g)}</span><button class="btn" data-join="${g.id}" type="button">${tr('Відкрити')}</button></li>`);
  lobbyEl.innerHTML = `<h3>${tr('Відкриті партії')}</h3><ul>${rows.join('')}</ul>`;
  lobbyEl.querySelectorAll('[data-who]').forEach((b) => {
    b.closest('li').querySelector('.who').textContent = decodeURIComponent(b.dataset.who);
  });
  lobbyEl.querySelectorAll('[data-join]').forEach((b) => { b.onclick = () => joinOnline(b.dataset.join); });
  lobbyEl.hidden = false;
}
// онлайн-партія, до якої не вдалося під’єднатися без зв’язку або без акаунта: {gid, pick}. Повертаємося до неї самі,
// якщо гравець тим часом не почав іншої партії
let resume = null;
function tryResume() {
  if (!resume || cloud.lost() || S.mode === 'online' || (S.moves.length && !S.over)) return;
  const r = resume;
  resume = null;
  joinOnline(r.gid, r.pick);
}
if (net.kind === 'cloud') {
  cloud.onChange(tryResume);
  addEventListener('online', () => setTimeout(tryResume, 1500));
}
async function joinOnline(gid, pick = null) {
  if (S.mode === 'online') net.leave();
  const res = await net.joinGame(gid);
  if (!res && net.joinFailed?.() === 'net') {
    // партія на сервері нікуди не поділася - повернемося до неї, щойно з’явиться зв’язок
    resume = { gid, pick };
    S.event = { text: tr('Немає зв’язку з сервером гри. Партія нікуди не зникла – відкриємо її, щойно з’явиться інтернет.'), cls: '' };
    render(); return;
  }
  if (!res) {
    S.event = { text: net.kind !== 'artifact'
      ? tr('Не вдалося приєднатися: партію вже зайняли, вона завершилася або старша за 12 годин, або немає зв’язку.')
      : tr('Не вдалося приєднатися. Можливо, партію вже зайняли, або у вас немає права вносити зміни на цій сторінці.'), cls: '' };
    if (net.kind !== 'artifact') store.set('online', null);
    render(); return;
  }
  startGame({ mode: 'online', control: res.control, me: res.color, gid, pick, rules: res.rules, moves: res.moves, durations: res.durations });
  if (res.over) finish(res.over);
  else if (S.over) net.writeResult(S.over);          // партія скінчилася на дошці, а на сервер результат не дійшов
  S.joinedSeen = net.opponentJoined();
  if (!S.over && !net.opponentJoined()) showShare();  // своя партія ще чекає на суперника - посилання знову під рукою
  else if (!S.over && !res.moves.length) {
    S.event = { text: (res.color === WHITE ? tr('Ви в партії й граєте білими. Ваш хід.') : tr('Ви в партії й граєте чорними. Перший хід за білими.'))
      + (classical() ? ' ' + tr('Правила – класичні шахи, без зарядів.') : ''), cls: '' };

    render();
  }
  renderLobby();
}

// онлайн: зв’язок зник - кажемо про це, але не одразу (коротке перепідключення - не обрив)
let connTimer = null;
net.onConn?.((ok) => {
  clearTimeout(connTimer);
  if (ok) { if (S.connLost) { S.connLost = false; render(); } return; }
  connTimer = setTimeout(() => { S.connLost = true; render(); }, 1500);
});
net.onLobby((games) => { lobbyGames = games; renderLobby(); });

// помилку входу (вона приходить після повернення зі сторінки Google чи листа) показуємо на головному екрані
cloud.ready.then(() => {
  const e = cloud.error();
  // у застосунку «акаунт Google уже є» - одразу статистика з поясненням і кнопкою входу
  if (e?.ask) { openStats(); return; }
  if (e && !S.event) { S.event = { text: esc(e.text), cls: '' }; render(); }
});

// --- Android-застосунок: кнопка «Назад» і ярлики значка (web/native.js) -------------------------
// «Назад» закриває верхнє вікно гри так само, як Esc - подією cancel, на яку вікна вже відповідають
// (підтвердження - «ні», вибір перетворення - скасувати хід); у перегляді партії - назад до статистики.
// Без відкритих вікон: перегляд ходу на дошці - назад до поточної позиції; партія скінчилася, а вікно результату
// закрили «Подивитися дошку» чи через статистику - знову вікно результату. Інакше false, і застосунок спитає,
// чи вийти з гри.
const DIALOG_ORDER = ['dlg-confirm', 'dlg-promo', 'dlg-end', 'dlg-new', 'dlg-rules', 'dlg-stats'];
function backInGame(onlyDialogs = false) {
  const id = DIALOG_ORDER.find((d) => $(d).open);
  if (!id) {
    if (onlyDialogs) return false;
    if (VIEW_LIVE.ply != null) { reviewAt(null); return true; }
    if (S.over && S.endBack) { showEnd({ quiet: true }); return true; }
    return false;
  }
  if (id === 'dlg-end') S.endBack = false;
  if (id === 'dlg-stats' && VIEW.rec && VIEW.rec.mode !== 'shared' && $('stats-body').querySelector('.mini')) { renderStats(); return true; }
  const d = $(id);
  const ev = new Event('cancel', { cancelable: true });
  d.dispatchEvent(ev);
  if (!ev.defaultPrevented && d.open) d.close();
  return true;
}
// ярлики: «З машиною», «З другом онлайн» - вікно нової партії з потрібним режимом; «Статистика»
function runAction(what) {
  for (let i = 0; i < 8 && backInGame(true); i++) { /* закрити відкриті вікна */ }
  if (what === 'stats') { openStats(); return; }
  if (what === 'ai' || what === 'online') { openNewDialog(); NEW.mode = what; syncNewDialog(); }
}
native.handle({ back: () => backInGame(), run: runAction });

// --- сайт: кнопка «Назад» браузера (і жест «назад» на телефоні) ----------------------------------------
// Вікна гри - модальні діалоги на тій самій сторінці, тож раніше «Назад» виводив з гри на попередній сайт.
// Тепер на кожен крок, який «Назад» має скасувати (вікно, перегляд партії в статистиці, перегляд ходу на дошці,
// повернення до вікна результату), в історії лежить наш запис {tshBack: n}. «Назад» знімає запис, і гра робить те
// саме, що backInGame у застосунку. Вікно закрили кнопкою, Esc чи кліком поза ним - зайві записи знімаються самі
// (history.go), тож наступне «Назад» не спрацює вхолосту. «Вперед» на знятий запис нічого не відкриває.
// Наші записи мають ту саму адресу, що й сторінка; перехід на якір (#…) теж дає popstate, але міняє адресу після «#» -
// такий запис не наш і вікон не закриває.
// Скільки разів «Назад» ще має щось скасувати - рівно стільки, скільки разів backInGame поверне true
function backDepth() {
  let n = DIALOG_ORDER.filter((id) => $(id).open).length;
  if ($('dlg-stats').open && VIEW.rec && VIEW.rec.mode !== 'shared' && $('stats-body').querySelector('.mini')) n++;
  if (VIEW_LIVE.ply != null) n++;
  if (S.over && S.endBack) n += 2;                    // спершу знову вікно результату, потім його закриття
  return n;
}
function syncBack() {
  BACK.timer = 0;
  // чекаємо на власний history.go (до секунди: якщо popstate так і не прийшов, не застрягаємо)
  if (!BACK.on || Date.now() - BACK.busy < 1000) return;
  BACK.busy = 0;
  BACK.hash = location.hash;
  const want = backDepth();
  try {
    while (BACK.level < want) { history.pushState({ tshBack: BACK.level + 1 }, ''); BACK.level++; }
  } catch { /* браузер обмежує частоту pushState - лишаємося на досягнутому рівні */ }
  if (want < BACK.level) { BACK.busy = Date.now(); history.go(want - BACK.level); }
}
// стан міняється пачками (закрили одне вікно - відкрили інше), тож звіряємо один раз, коли все вляглося
function scheduleBack() { if (BACK.on && !BACK.timer) BACK.timer = setTimeout(syncBack); }
// записи «Назад» звірено: немає відкладеної звірки й власного history.go, рівень відповідає відкритим вікнам (не довше 1,5 с)
function backSettled() {
  if (!BACK.on) return Promise.resolve();
  const t0 = Date.now();
  return new Promise((resolve) => {
    const tick = () => ((!BACK.timer && !BACK.busy && BACK.level === backDepth()) || Date.now() - t0 > 1500 ? resolve() : setTimeout(tick, 30));
    setTimeout(tick, 0);
  });
}
if (BACK.on) {
  // сторінку перезавантажили на нашому записі: вікон уже немає, тож цей запис стає звичайним
  if (history.state?.tshBack) history.replaceState(null, '');
  // перехід на якір або повернення з нього: нічого не закриваємо, лише запам’ятовуємо, де ми, і звіряємо записи
  const foreign = () => {
    if (location.hash === BACK.hash) return false;
    BACK.hash = location.hash; BACK.busy = 0; BACK.level = history.state?.tshBack ?? 0;
    scheduleBack();
    return true;
  };
  addEventListener('hashchange', foreign);
  addEventListener('popstate', (e) => {
    if (foreign()) return;
    const lvl = e.state?.tshBack ?? 0;
    if (BACK.busy) BACK.busy = 0;                     // це наш власний history.go
    else for (let i = lvl; i < BACK.level; i++) if (!backInGame()) break;   // «Назад», можливо, на кілька кроків
    BACK.level = lvl;
    syncBack();                                       // «Вперед» на старий запис - назад; не все закрилося - дописати
  });
  for (const id of DIALOG_ORDER) $(id).addEventListener('close', scheduleBack);
}
// перемикач мови внизу сторінки: на сайті - звичайне посилання на сторінку іншою мовою; у застосунку рідна частина
// запам’ятовує вибір (і мову самого застосунку) та відкриває гру потрібною мовою
document.querySelector('.credit .lang')?.addEventListener('click', (e) => {
  if (!native.inApp || !native.available()) return;
  e.preventDefault();
  native.send({ t: 'lang', lang: en ? 'uk' : 'en' });
});

(async function boot() {
  const saved = store.get('game');
  if (saved && !saved.over && saved.mode !== 'online') {
    startGame({ ...saved });
  } else {
    startGame({ mode: 'ai', level: 4, control: { base: 600, inc: 2 }, me: WHITE });
  }
  try { sessionStorage.removeItem('tsh:reload'); } catch { /* немає сховища */ }   // гра запустилася (див. обробник error в index.html)
  // застосунок прибирає прелоад, щойно дошка намалювалася
  if (native.inApp) requestAnimationFrame(() => native.send({ t: 'ready' }));
  const url = new URL(location.href);
  // ярлик значка застосунку (?do=ai | online | stats)
  const action = url.searchParams.get('do');
  if (action) {
    url.searchParams.delete('do');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    runAction(action);
  }
  // партія, якою поділилися (?r=...)
  const shared = url.searchParams.get('r');
  if (shared) {
    url.searchParams.delete('r');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    const g = share.decodeGame(shared);
    if (g) openShared(g);
  }
  if (net.kind === 'artifact') return;
  // посилання-запрошення ?g=... або незавершена онлайн-партія після перезапуску
  const invited = url.searchParams.get('g');
  if (invited) {
    url.searchParams.delete('g');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  const gid = invited || store.get('online')?.gid;
  const pick = invited ? null : store.get('online')?.pick ?? null;   // чи господар сам обирав колір - для тексту запрошення
  if (!gid) return;
  await cloud.ready;
  if (cloud.limited()) { S.event = { text: esc(ageNote()), cls: '' }; render(); return; }
  // своя незакінчена партія, а акаунт недоступний: гостем у неї не повернутися
  if (!invited && cloud.lost()) {
    resume = { gid, pick };
    S.event = { text: cloud.lost().reason === 'offline' ? tr('Немає зв’язку з сервером гри. Партія нікуди не зникла – відкриємо її, щойно з’явиться інтернет.')
      : tr('Щоб повернутися до онлайн-партії, увійдіть знову у вікні «Профіль»: сеанс в акаунті завершився.'), cls: '' };
    render(); return;
  }
  S.event = { text: tr('Під’єднуємося до онлайн-партії…'), cls: '' }; render();
  await joinOnline(gid, pick);
})();
