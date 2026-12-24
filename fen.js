// Позиція з FEN і ходи в нотації UCI (e2e4, e7e8q) - для тренувань: задачі Lichess подано саме так.
// Ядро гри (core.js) вміє лише записати позицію (toFenPlus), а розбір потрібен тільки тут.
import { Position, CLASSICAL_RULES, WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, typeOf } from './core.js?v=69a933afe881';

const PIECES = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };
const LETTERS = { [PAWN]: 'p', [KNIGHT]: 'n', [BISHOP]: 'b', [ROOK]: 'r', [QUEEN]: 'q', [KING]: 'k' };
const FILES = 'abcdefgh';

export const sqName = (s) => FILES[s & 7] + ((s >> 3) + 1);
export const sqOf = (name) => (name && /^[a-h][1-8]$/.test(name) ? FILES.indexOf(name[0]) + 8 * (Number(name[1]) - 1) : -1);

// FEN → Position (класичні правила за замовчуванням). Невірний FEN - виняток.
export function fromFen(fen, rules = CLASSICAL_RULES) {
  const parts = String(fen).trim().split(/\s+/);
  if (parts.length < 2) throw new Error('FEN: замало полів');
  const [placement, side, castle = '-', ep = '-', half = '0', full = '1'] = parts;
  const rows = placement.split('/');
  if (rows.length !== 8) throw new Error('FEN: має бути 8 рядів');
  const p = new Position(rules);
  for (let i = 0; i < 8; i++) {
    const r = 7 - i;
    let f = 0;
    for (const ch of rows[i]) {
      if (/[1-8]/.test(ch)) { f += Number(ch); continue; }
      const t = PIECES[ch.toLowerCase()];
      if (!t || f > 7) throw new Error('FEN: незрозумілий знак ' + ch);
      p.board[r * 8 + f] = t | (ch === ch.toUpperCase() ? WHITE : BLACK);
      f++;
    }
    if (f !== 8) throw new Error('FEN: у ряду не 8 полів');
  }
  if (side !== 'w' && side !== 'b') throw new Error('FEN: черга ходу');
  p.side = side === 'w' ? WHITE : BLACK;
  // права рокіровки - лише ті, для яких король і тура справді на місцях (інакше генератор ходів спіткнувся б)
  let c = 0;
  if (castle.includes('K') && p.board[4] === (KING | WHITE) && p.board[7] === (ROOK | WHITE)) c |= 1;
  if (castle.includes('Q') && p.board[4] === (KING | WHITE) && p.board[0] === (ROOK | WHITE)) c |= 2;
  if (castle.includes('k') && p.board[60] === (KING | BLACK) && p.board[63] === (ROOK | BLACK)) c |= 4;
  if (castle.includes('q') && p.board[60] === (KING | BLACK) && p.board[56] === (ROOK | BLACK)) c |= 8;
  p.castle = c;
  p.ep = ep === '-' ? -1 : sqOf(ep);
  p.half = Number(half) || 0;
  p.ply = Math.max(0, (Number(full) || 1) - 1) * 2 + (p.side === BLACK ? 1 : 0);
  if (p.kingSquare(WHITE) < 0 || p.kingSquare(BLACK) < 0) throw new Error('FEN: немає короля');
  p.key = p.computeKey();
  p.hist = [p.key];
  return p;
}

// FEN без лічильників ходів - для порівняння позицій
export function toFen(p, counters = true) {
  let s = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const pc = p.board[r * 8 + f];
      if (!pc) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      const ch = LETTERS[typeOf(pc)];
      s += (pc & 8) ? ch : ch.toUpperCase();
    }
    if (empty) s += empty;
    if (r) s += '/';
  }
  let c = '';
  if (p.castle & 1) c += 'K'; if (p.castle & 2) c += 'Q'; if (p.castle & 4) c += 'k'; if (p.castle & 8) c += 'q';
  s += (p.side === WHITE ? ' w ' : ' b ') + (c || '-') + ' ' + (p.ep < 0 ? '-' : sqName(p.ep));
  return counters ? s + ' ' + p.half + ' ' + (1 + (p.ply >> 1)) : s;
}

export const toUci = (m) => sqName(m.from) + sqName(m.to) + (m.promo ? LETTERS[m.promo] : '');

// законний хід позиції за записом UCI або null
export function fromUci(p, uci, legal = p.generate()) {
  const from = sqOf(uci.slice(0, 2)), to = sqOf(uci.slice(2, 4));
  const promo = uci.length > 4 ? PIECES[uci[4].toLowerCase()] ?? 0 : 0;
  return legal.find((m) => m.from === from && m.to === to && (m.promo || 0) === promo) ?? null;
}

export const sameMove = (a, b) => !!a && !!b && a.from === b.from && a.to === b.to && (a.promo || 0) === (b.promo || 0);
