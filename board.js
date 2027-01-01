// Дошка для сторінки «Тренування»: та сама розмітка і стилі, що в грі (клітинки-кнопки .sq, фігури .pc),
// той самий ввід (дотик фігури, потім поля, або перетягування) і озвучення клітинок для читачів екрана.
// Понад це - стрілки (підказка, помилка, загроза), позначки на полях (✓ / ✗) і анімація ходу.
import { WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, typeOf, colorOf } from './core.js?v=06b6c6b150a0';
import { tr, en } from './i18n.js?v=06b6c6b150a0';
import { boardKeys, moveWords, say } from './a11y.js?v=06b6c6b150a0';

const FILES = 'abcdefgh';
export const sqName = (s) => FILES[s & 7] + ((s >> 3) + 1);
const PIECE_LETTER = { 1: 'fp', 2: 'fn', 3: 'fb', 4: 'fr', 5: 'fq', 6: 'fk' };
export const pieceHtml = (type, color, extra = '') => `<span class="pc ${color === WHITE ? 'w' : 'b'} ${PIECE_LETTER[type]}${extra}"></span>`;
export const NOM = en ? { 1: 'pawn', 2: 'knight', 3: 'bishop', 4: 'rook', 5: 'queen', 6: 'king' } : { 1: 'пішак', 2: 'кінь', 3: 'слон', 4: 'тура', 5: 'ферзь', 6: 'король' };
const FEM = { 4: true };
const colorWord = (pc) => (en ? (colorOf(pc) === WHITE ? 'white' : 'black')
  : (colorOf(pc) === WHITE ? (FEM[typeOf(pc)] ? 'біла' : 'білий') : (FEM[typeOf(pc)] ? 'чорна' : 'чорний')));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.22,.8,.26,1)';

export class Board {
  // opts.onMove(m, {dragged}) - гравець зробив законний хід; opts.mover() - колір, яким зараз можна ходити (або null);
  // opts.askPromo(кандидати) → Promise(хід або null) - вибір фігури для перетворення
  constructor(el, opts) {
    this.el = el; this.opts = opts;
    this.pos = null; this.orient = WHITE; this.sel = -1; this.last = null;
    this.marks = new Map(); this.arrows = []; this.focus = new Set();
    this.cells = []; this.html = new Array(64).fill(null);
    this.drag = { press: null, ghost: null, size: 0, over: -1, skipSq: -1, skipUntil: 0 };
    for (let i = 0; i < 64; i++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sq';
      b.addEventListener('click', () => {
        const sq = this.cellToSq(i);
        if (sq === this.drag.skipSq && performance.now() < this.drag.skipUntil) { this.drag.skipSq = -1; return; }
        this.onSquare(sq);
      });
      el.appendChild(b); this.cells.push(b);
    }
    boardKeys(el, this.cells);
    this.coords = document.createElement('div');
    this.coords.className = 'coords'; this.coords.setAttribute('aria-hidden', 'true');
    el.appendChild(this.coords);
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'arrows'); this.svg.setAttribute('viewBox', '0 0 8 8'); this.svg.setAttribute('aria-hidden', 'true');
    el.appendChild(this.svg);
    this.coordsFor = null;
    this.bindDrag();
  }

  cellToSq(i) { const r = i >> 3, c = i & 7; return this.orient === WHITE ? (7 - r) * 8 + c : r * 8 + (7 - c); }
  sqToCell(sq) { const r = sq >> 3, f = sq & 7; return this.orient === WHITE ? (7 - r) * 8 + f : r * 8 + (7 - f); }
  mover() { return this.pos ? this.opts.mover?.() ?? null : null; }
  canPick(sq) {
    const pc = this.pos?.board[sq], m = this.mover();
    return m != null && !!pc && colorOf(pc) === m && this.pos.side === m;
  }

  set(p, { last = null, keepSel = false } = {}) {
    this.pos = p; this.last = last;
    if (!keepSel) this.sel = -1;
    this.render();
  }
  clearMarks() { this.marks.clear(); this.arrows = []; this.focus.clear(); }

  onSquare(sq) {
    if (!this.pos) return;
    const m = this.mover();
    if (m == null) { this.opts.onIdleTap?.(sq); return; }
    if (this.sel >= 0) {
      const cands = this.pos.generate().filter((x) => x.from === this.sel && x.to === sq);
      if (cands.length) { this.choose(cands, false); return; }
    }
    this.sel = this.canPick(sq) && this.sel !== sq ? sq : -1;
    this.render();
  }
  async choose(cands, dragged) {
    let mv = cands[0];
    if (cands.length > 1) { this.render(); mv = await this.opts.askPromo(cands); if (!mv) return; }
    this.sel = -1;
    this.opts.onMove(mv, { dragged });
  }

  render() {
    const p = this.pos;
    if (!p) return;
    const legal = this.sel >= 0 && this.mover() != null ? p.generate().filter((x) => x.from === this.sel) : [];
    const checkSq = p.inCheck() ? p.kingSquare(p.side) : -1;
    for (let i = 0; i < 64; i++) {
      const sq = this.cellToSq(i), el = this.cells[i];
      const cls = ['sq'];
      if (((sq >> 3) + (sq & 7)) % 2 === 0) cls.push('dark');
      if (this.last && this.last.from === sq) cls.push('last', 'from');
      if (this.last && this.last.to === sq) cls.push('last', 'to');
      if (sq === this.sel) cls.push('sel');
      if (sq === checkSq) cls.push('check');
      if (this.focus.has(sq)) cls.push('focus');
      if (this.drag.ghost && this.drag.press?.sq === sq) cls.push('drag-src');
      if (this.drag.ghost && this.drag.over === sq) cls.push('drag-over');
      el.className = cls.join(' ');
      const pc = p.board[sq];
      let html = pc ? pieceHtml(typeOf(pc), colorOf(pc)) : '';
      const tgt = legal.find((x) => x.to === sq);
      if (tgt) html += `<span class="mk n${pc || tgt.flag === 2 ? ' cap' : ''}"></span>`;
      const mark = this.marks.get(sq);
      if (mark) html += `<span class="tmark ${mark}" aria-hidden="true">${mark === 'ok' ? '✓' : mark === 'bad' ? '✗' : mark === 'best' ? '★' : '!'}</span>`;
      if (this.html[i] !== html) { el.innerHTML = html; this.html[i] = html; }
      el.setAttribute('aria-label', sqName(sq) + (pc ? ' ' + colorWord(pc) + ' ' + NOM[typeOf(pc)] : '')
        + (sq === this.sel ? tr(', вибрано') : tgt ? tr(', сюди можна') : ''));
    }
    this.renderCoords();
    this.renderArrows();
  }
  renderCoords() {
    if (this.coordsFor === this.orient) return;
    this.coordsFor = this.orient;
    let h = '';
    for (let i = 0; i < 64; i++) {
      const row = i >> 3, col = i & 7;
      if (row !== 7 && col !== 0) continue;
      const sq = this.cellToSq(i), dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
      h += `<span class="cc${dark ? ' dark' : ''}" style="left:${col * 12.5}%;top:${row * 12.5}%">`
        + (row === 7 ? `<span class="coord f">${FILES[sq & 7]}</span>` : '')
        + (col === 0 ? `<span class="coord r">${(sq >> 3) + 1}</span>` : '') + '</span>';
    }
    this.coords.innerHTML = h;
  }
  renderArrows() {
    const xy = (sq) => { const c = this.sqToCell(sq); return [(c & 7) + 0.5, (c >> 3) + 0.5]; };
    let h = '<defs>' + ['hint', 'bad', 'threat', 'best', 'info'].map((k) => `<marker id="ah-${k}" class="ah ${k}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker>`).join('') + '</defs>';
    for (const a of this.arrows) {
      const [x1, y1] = xy(a.from), [x2, y2] = xy(a.to);
      const len = Math.hypot(x2 - x1, y2 - y1), k = (len - 0.32) / len;
      h += `<line class="ar ${a.kind}" x1="${x1}" y1="${y1}" x2="${x1 + (x2 - x1) * k}" y2="${y1 + (y2 - y1) * k}" marker-end="url(#ah-${a.kind})"/>`;
    }
    this.svg.innerHTML = h;
  }

  // фігура їде з поля на поле, узята гасне під нею; who: 'opp' - хід суперника (повільніше, зі спалахом рамки)
  animate(a) {
    if (a?.who === 'opp') say(`${tr('Суперник')}: ${moveWords(a.move, a.piece, a.victim, this.pos)}.`);
    if (reduceMotion.matches || !this.cells[0].isConnected || !a || document.hidden) return;
    const dur = a.who === 'opp' ? 340 : 190;
    const cellOf = (sq) => this.cells[this.sqToCell(sq)];
    const slide = (fromSq, toSq) => {
      const toEl = cellOf(toSq);
      const f = cellOf(fromSq).getBoundingClientRect(), t = toEl.getBoundingClientRect();
      toEl.classList.add('lift');
      for (const el of toEl.querySelectorAll(':scope > .pc')) el.animate([{ transform: `translate(${f.left - t.left}px, ${f.top - t.top}px)` }, { transform: 'none' }], { duration: dur, easing: EASE });
      setTimeout(() => toEl.classList.remove('lift'), dur + 30);
    };
    if (a.victim) {
      const g = document.createElement('span');
      g.className = `pc ghost ${colorOf(a.victim) === WHITE ? 'w' : 'b'} ${PIECE_LETTER[typeOf(a.victim)]}`;
      cellOf(a.vsq).prepend(g);
      // прибрати напевно: якщо браузер не домалює анімацію (фонова вкладка, знімки без кадрів), узята фігура
      // не має лишатися під тією, що її взяла
      const kill = () => g.remove();
      g.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0, transform: 'scale(.6)' }], { duration: dur + 160, easing: 'ease-in', fill: 'forwards' }).finished.then(kill, kill);
      setTimeout(kill, dur + 400);
    }
    if (!a.dragged) slide(a.from, a.to);
    if (a.rook) slide(a.rook[0], a.rook[1]);
    if (a.who === 'opp') {
      const ring = document.createElement('span');
      ring.className = 'land';
      cellOf(a.to).appendChild(ring);
      ring.animate([{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'scale(1)', offset: 0.35 }, { opacity: 0, transform: 'scale(1.06)' }],
        { duration: 650, delay: dur * 0.75, easing: 'ease-out', fill: 'both' }).finished.then(() => ring.remove(), () => ring.remove());
      setTimeout(() => ring.remove(), dur + 1000);
    }
  }

  bindDrag() {
    const D = this.drag, boardEl = this.el;
    const sqAt = (x, y) => {
      const r = boardEl.getBoundingClientRect();
      if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return -1;
      return this.cellToSq(Math.floor((y - r.top) / (r.height / 8)) * 8 + Math.floor((x - r.left) / (r.width / 8)));
    };
    const end = () => { D.ghost?.remove(); D.ghost = null; D.press = null; D.over = -1; };
    boardEl.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || !e.isPrimary) return;
      const i = this.cells.indexOf(e.target.closest('.sq'));
      if (i < 0) return;
      const sq = this.cellToSq(i);
      if (!this.canPick(sq)) return;
      const wasSel = this.sel === sq;
      if (!wasSel) { this.sel = sq; this.render(); }
      D.press = { sq, wasSel, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch' };
      D.skipSq = sq; D.skipUntil = Infinity;
    });
    addEventListener('pointermove', (e) => {
      const p = D.press;
      if (!p || e.pointerId !== p.id) return;
      if (!D.ghost) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
        const cell = this.cells[this.sqToCell(p.sq)], r = cell.getBoundingClientRect();
        const g = document.createElement('div');
        g.className = 'sq drag-ghost';
        g.style.cssText = `width:${r.width}px;height:${r.height}px;--sq:${r.width}px`;
        g.innerHTML = [...cell.querySelectorAll(':scope > .pc')].map((x) => x.outerHTML).join('');
        document.body.appendChild(g);
        D.ghost = g; D.size = r.width;
      }
      const lift = p.touch ? D.size * 0.45 : 0;
      D.ghost.style.transform = `translate(${e.clientX - D.size / 2}px, ${e.clientY - D.size / 2 - lift}px) scale(${p.touch ? 1.25 : 1.08})`;
      const over = sqAt(e.clientX, e.clientY - lift);
      if (over !== D.over) { D.over = over; this.render(); }
    });
    addEventListener('pointerup', (e) => {
      const p = D.press;
      if (!p || e.pointerId !== p.id) return;
      D.skipUntil = performance.now() + 450;
      if (!D.ghost) { D.press = null; if (p.wasSel) { this.sel = -1; this.render(); } return; }
      const to = D.over;
      end();
      if (to < 0 || to === p.sq || this.sel !== p.sq || this.mover() == null) { this.render(); return; }
      const cands = this.pos.generate().filter((m) => m.from === p.sq && m.to === to);
      if (cands.length) this.choose(cands, true); else this.render();
    });
    addEventListener('pointercancel', (e) => { if (D.press && e.pointerId === D.press.id) { end(); this.render(); } });
  }
}

// хід для анімації: що узято і де, тура в рокіровці
export function animOf(p, m, who, dragged = false) {
  const victimSq = m.flag === 2 ? (p.side === WHITE ? m.to - 8 : m.to + 8) : m.to;
  const victim = p.board[victimSq] || 0;
  const rook = m.flag === 3 ? (p.side === WHITE ? [7, 5] : [63, 61]) : m.flag === 4 ? (p.side === WHITE ? [0, 3] : [56, 59]) : null;
  return { from: m.from, to: m.to, victim, vsq: victimSq, rook, who, dragged, move: m, piece: p.board[m.from] };
}
export { WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING };
