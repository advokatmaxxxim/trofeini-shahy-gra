// Дошка без миші й без зору - спільне для гри (app.js) і тренування (board.js):
//   boardKeys(дошка, клітинки) - Tab заходить на дошку один раз, далі стрілки ходять полями (раніше до e2 було 58 натискань);
//   say(текст) - прочитати вголос програмою читання екрана; moveWords(хід) - хід словами, а не нотацією.
import { typeOf } from './core.js?v=06b6c6b150a0';
import { tr, en } from './i18n.js?v=06b6c6b150a0';

const NOM = en ? { 1: 'pawn', 2: 'knight', 3: 'bishop', 4: 'rook', 5: 'queen', 6: 'king' } : { 1: 'пішак', 2: 'кінь', 3: 'слон', 4: 'тура', 5: 'ферзь', 6: 'король' };
const ACC = en ? NOM : { 1: 'пішака', 2: 'коня', 3: 'слона', 4: 'туру', 5: 'ферзя' };
const GEN = en ? NOM : { 1: 'пішака', 2: 'коня', 3: 'слона', 4: 'тури', 5: 'ферзя' };
const INS = en ? NOM : { 2: 'конем', 3: 'слоном', 4: 'турою', 5: 'ферзем' };
const name = (s) => 'abcdefgh'[s & 7] + ((s >> 3) + 1);

// m - хід рушія; mover, victim - фігури до ходу (коди дошки; victim - 0, якщо нікого не взято); after - позиція після ходу
export function moveWords(m, mover, victim, after) {
  let s;
  if (m.flag === 3) s = tr('коротка рокіровка');
  else if (m.flag === 4) s = tr('довга рокіровка');
  else {
    s = NOM[typeOf(mover)];
    if (m.tk) s += en ? `, using its ${GEN[m.tk]} charge,` : ` зарядом ${GEN[m.tk]}`;
    if (victim) s += en ? ` takes ${ACC[typeOf(victim)]} on ${name(m.to)}` : ` бере ${ACC[typeOf(victim)]} на ${name(m.to)}`;
    else s += (en ? ' to ' : ' на ') + name(m.to);
    if (m.promo) s += en ? ` and becomes a ${INS[m.promo]}` : ` і стає ${INS[m.promo]}`;
  }
  if (after.inCheck()) s += after.generate().length ? tr(', шах') : tr(', мат');
  return s;
}

let live = null, timer = 0;
export function say(text) {
  if (!live) {
    live = document.createElement('div');
    live.className = 'sr'; live.setAttribute('aria-live', 'polite');
    live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
    document.body.appendChild(live);
  }
  live.textContent = '';                                    // той самий текст двічі поспіль інакше не прочитається
  clearTimeout(timer);
  timer = setTimeout(() => { live.textContent = text; }, 80);
}

export function boardKeys(board, cells) {
  let cur = 52, mouse = false;                              // e2 внизу - звідки зручно почати; mouse - фокус від дотику чи миші
  const stop = (i) => { cells[cur].tabIndex = -1; cur = i; cells[cur].tabIndex = 0; };
  cells.forEach((c) => { c.tabIndex = -1; });
  cells[cur].tabIndex = 0;
  addEventListener('pointerdown', () => { mouse = true; }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Tab') mouse = false; }, true);
  board.addEventListener('focusin', (e) => { const i = cells.indexOf(e.target); if (i >= 0) stop(i); });
  board.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    // після дотику до поля мишею ← → і далі гортають ходи партії, як звикли; рух полями - коли на дошку зайшли клавіатурою
    if (!d || mouse || e.altKey || e.ctrlKey || e.metaKey || !cells.includes(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    const x = (cur & 7) + d[0], y = (cur >> 3) + d[1];
    if (x < 0 || x > 7 || y < 0 || y > 7) return;
    stop(y * 8 + x);
    cells[cur].focus();
  });
}
