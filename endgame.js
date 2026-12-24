// Точні таблиці трифігурних закінчень для тренувань: король і ферзь, король і тура, король і пішак проти
// самотнього короля. Для кожної позиції (черга ходу, білий король, чорний король, біла фігура) відомо,
// чи виграють білі і за скільки півходів ставлять мат (з пішаком - мат після перетворення, через таблиці
// ферзя й тури). Будується прямим перебором «від мату назад» за частку секунди - секунду, у воркері.
// Сильна сторона в таблиці завжди біла; позиції з чорною фігурою віддзеркалюються (probe нижче).
import { KING_MOVES, RAYS, WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, typeOf, colorOf } from './core.js?v=69a933afe881';

const N = 1 << 18;                    // 64 * 64 * 64 позицій на одну чергу ходу
export const UNK = -1, DRAW = -2, ILL = -3;

// --- геометрія ------------------------------------------------------------------------
const ADJ = new Uint8Array(4096);     // поля однакові або сусідні (королі так стояти не можуть)
const ALQ = new Uint8Array(4096), ALR = new Uint8Array(4096);   // на одній лінії для ферзя / тури
const BLO = new Uint32Array(4096), BHI = new Uint32Array(4096); // поля між двома полями (маска 64 біти)
for (let a = 0; a < 64; a++) for (let b = 0; b < 64; b++) {
  const df = (b & 7) - (a & 7), dr = (b >> 3) - (a >> 3), k = a * 64 + b;
  ADJ[k] = Math.max(Math.abs(df), Math.abs(dr)) <= 1 ? 1 : 0;
  if (a === b) continue;
  const rook = df === 0 || dr === 0, diag = Math.abs(df) === Math.abs(dr);
  ALR[k] = rook ? 1 : 0; ALQ[k] = rook || diag ? 1 : 0;
  if (!rook && !diag) continue;
  const sf = Math.sign(df), sr = Math.sign(dr);
  for (let f = (a & 7) + sf, r = (a >> 3) + sr; f !== (b & 7) || r !== (b >> 3); f += sf, r += sr) {
    const s = r * 8 + f;
    if (s < 32) BLO[k] |= 1 << s; else BHI[k] |= 1 << (s - 32);
  }
}
const blocked = (k, s) => (s < 32 ? (BLO[k] >>> s) & 1 : (BHI[k] >>> (s - 32)) & 1);
// чи б’є біла фігура (тип type на полі x) поле t; заступити може лише білий король wk
function hits(type, x, t, wk) {
  if (x === t) return false;
  if (type === PAWN) return (t === x + 7 && (x & 7) > 0) || (t === x + 9 && (x & 7) < 7);
  const k = x * 64 + t;
  if (!(type === QUEEN ? ALQ[k] : ALR[k])) return false;
  return !blocked(k, wk);
}
const DIRS = { [QUEEN]: [0, 1, 2, 3, 4, 5, 6, 7], [ROOK]: [0, 2, 4, 6] };
const idx = (stm, wk, bk, x) => (stm << 18) | (wk << 12) | (bk << 6) | x;

function legalIndex(type, stm, wk, bk, x) {
  if (wk === bk || ADJ[wk * 64 + bk] || x === wk || x === bk) return false;
  if (type === PAWN && (x < 8 || x >= 56)) return false;
  if (stm === 0 && hits(type, x, bk, wk)) return false;      // білі ходять, а чорний король під шахом
  return true;
}

// --- побудова ---------------------------------------------------------------------------
const TABLES = {};
const DEPS = { [PAWN]: [QUEEN, ROOK] };

export function table(type) {
  if (TABLES[type]) return TABLES[type];
  for (const d of DEPS[type] ?? []) table(d);
  const V = new Int8Array(2 * N).fill(ILL);
  const white = [], black = [];
  for (let wk = 0; wk < 64; wk++) for (let bk = 0; bk < 64; bk++) for (let x = 0; x < 64; x++) {
    for (const stm of [0, 1]) {
      if (!legalIndex(type, stm, wk, bk, x)) continue;
      const i = idx(stm, wk, bk, x);
      V[i] = UNK;
      (stm ? black : white).push(i);
    }
  }
  // чорні: мат, пат, взяття фігури (нічия - король проти короля)
  let blackLeft = [];
  for (const i of black) {
    const wk = (i >> 12) & 63, bk = (i >> 6) & 63, x = i & 63;
    let moves = 0, capture = false;
    for (const t of KING_MOVES[bk]) {
      if (ADJ[wk * 64 + t]) continue;
      if (t === x) { if (!ADJ[wk * 64 + x]) { capture = true; moves++; } continue; }
      if (hits(type, x, t, wk)) continue;
      moves++;
    }
    if (capture) V[i] = DRAW;
    else if (!moves) V[i] = hits(type, x, bk, wk) ? 0 : DRAW;
    else blackLeft.push(i);
  }
  // білі: пат (лише з пішаком) і перетворення - позиції таблиць ферзя й тури з ходом чорних
  const promo = new Int16Array(white.length).fill(-1);       // найкоротший мат через перетворення
  let whiteLeft = [], maxPromo = 0;
  white.forEach((i, n) => {
    const wk = (i >> 12) & 63, bk = (i >> 6) & 63, x = i & 63;
    if (type !== PAWN) { whiteLeft.push(i); return; }
    let moves = 0;
    for (const t of KING_MOVES[wk]) if (t !== x && !ADJ[bk * 64 + t]) moves++;
    const one = x + 8;
    if (one !== wk && one !== bk) {
      moves++;
      if (one >= 56) {
        for (const pt of [QUEEN, ROOK]) {
          const v = TABLES[pt][idx(1, wk, bk, one)];
          if (v >= 0 && (promo[n] < 0 || v + 1 < promo[n])) promo[n] = v + 1;
        }
        if (promo[n] > maxPromo) maxPromo = promo[n];
      }
    }
    if (!moves) V[i] = DRAW;
    else whiteLeft.push(i);
  });
  const promoOf = new Map();
  white.forEach((i, n) => { if (promo[n] > 0) promoOf.set(i, promo[n]); });

  for (let ply = 1, idle = 0; ply < 127; ply++) {
    let changed = 0;
    if (ply & 1) {
      const next = [];
      for (const i of whiteLeft) {
        if (V[i] !== UNK) continue;
        if (whiteWinsIn(type, V, i, ply - 1) || promoOf.get(i) === ply) { V[i] = ply; changed++; } else next.push(i);
      }
      whiteLeft = next;
    } else {
      const next = [];
      for (const i of blackLeft) {
        const r = blackResult(type, V, i);
        if (r === ply - 1) { V[i] = ply; changed++; } else if (r !== DRAW) next.push(i);
      }
      blackLeft = next;
    }
    idle = changed ? 0 : idle + 1;
    if (idle >= 2 && ply > maxPromo + 1) break;
  }
  for (let i = 0; i < V.length; i++) if (V[i] === UNK) V[i] = DRAW;
  TABLES[type] = V;
  return V;
}

// чи є в білих хід у позицію з ходом чорних, яка програна рівно за d півходів
function whiteWinsIn(type, V, i, d) {
  const wk = (i >> 12) & 63, bk = (i >> 6) & 63, x = i & 63;
  for (const t of KING_MOVES[wk]) {
    if (t === x || ADJ[bk * 64 + t]) continue;
    if (V[idx(1, t, bk, x)] === d) return true;
  }
  if (type === PAWN) {
    const one = x + 8;
    if (one === wk || one === bk || one >= 56) return false;
    if (V[idx(1, wk, bk, one)] === d) return true;
    const two = x + 16;
    if (x < 16 && two !== wk && two !== bk && V[idx(1, wk, bk, two)] === d) return true;
    return false;
  }
  for (const dir of DIRS[type]) {
    for (const s of RAYS[x][dir]) {
      if (s === wk || s === bk) break;
      if (V[idx(1, wk, bk, s)] === d) return true;
    }
  }
  return false;
}
// для ходу чорних: DRAW - є хід у нічию, UNK - ще не все відомо, інакше найдовший мат серед ходів
function blackResult(type, V, i) {
  const wk = (i >> 12) & 63, bk = (i >> 6) & 63, x = i & 63;
  let worst = -1;
  for (const t of KING_MOVES[bk]) {
    if (ADJ[wk * 64 + t] || t === x || hits(type, x, t, wk)) continue;
    const v = V[idx(0, wk, t, x)];
    if (v === DRAW) return DRAW;
    if (v === UNK) return UNK;
    if (v > worst) worst = v;
  }
  return worst;
}

// --- доступ із позиції гри ------------------------------------------------------------------
// Матеріал позиції: {type, strong, wk, bk, x} - сильна сторона, її король, слабкий король, фігура;
// для «лише королі» або коня/слона проти короля - {draw: true}; інакше null (таблиці не підходять).
export function material(p) {
  const pcs = [];
  for (let sq = 0; sq < 64; sq++) if (p.board[sq]) pcs.push(sq);
  if (pcs.length > 3) return null;
  const extra = pcs.filter((sq) => typeOf(p.board[sq]) !== KING);
  if (!extra.length) return { draw: true };
  const sq = extra[0], pc = p.board[sq], t = typeOf(pc);
  if (t === KNIGHT || t === BISHOP) return { draw: true };
  const strong = colorOf(pc);
  return { type: t, strong, wk: p.kingSquare(strong), bk: p.kingSquare(strong ^ 8), x: sq };
}
// значення з таблиці для позиції гри: {result: 'win'|'draw'|'loss' - для сторони, що ходить, plies - до мату}
export function probe(p) {
  const mat = material(p);
  if (!mat) return null;
  if (mat.draw) return { result: 'draw', plies: 0 };
  // чорна фігура - дзеркало: ряди навпаки, кольори навпаки
  const flip = mat.strong === BLACK ? 56 : 0;
  const wk = mat.wk ^ flip, bk = mat.bk ^ flip, x = mat.x ^ flip;
  const strongToMove = p.side === mat.strong;
  const v = table(mat.type)[idx(strongToMove ? 0 : 1, wk, bk, x)];
  if (v === ILL) return null;
  if (v === DRAW || v === UNK) return { result: 'draw', plies: 0 };
  return { result: strongToMove ? 'win' : 'loss', plies: v };
}
// усі ходи позиції з оцінкою таблиці (з погляду того, хто ходить): кращі - першими.
// Для сильної сторони найкращий - найшвидший мат, для слабкої - нічия або найдовший опір.
export function rankMoves(p) {
  const out = [];
  for (const m of p.generate()) {
    p.make(m, true);
    const r = probe(p);
    p.unmake();
    if (!r) continue;
    // r - для суперника після ходу; для того, хто ходить, - навпаки
    const result = r.result === 'win' ? 'loss' : r.result === 'loss' ? 'win' : 'draw';
    out.push({ m, result, plies: r.plies });
  }
  const rank = (x) => (x.result === 'win' ? 100000 - x.plies : x.result === 'draw' ? 0 : -100000 + x.plies);
  out.sort((a, b) => rank(b) - rank(a));
  return out;
}

// --- випадкові позиції для вправ --------------------------------------------------------------
// білі ходять і виграють; мат за minMoves..maxMoves ходів (повних). check(i) - додаткова умова.
export function randomWin(type, minMoves, maxMoves, rng = Math.random, check = null) {
  const V = table(type);
  const pool = [];
  for (let i = 0; i < N; i++) {
    const v = V[i];
    if (v < 0) continue;
    const moves = (v + 1) >> 1;
    if (moves >= minMoves && moves <= maxMoves && (!check || check((i >> 12) & 63, (i >> 6) & 63, i & 63))) pool.push(i);
  }
  if (!pool.length) return null;
  const i = pool[Math.floor(rng() * pool.length)];
  return { wk: (i >> 12) & 63, bk: (i >> 6) & 63, x: i & 63, plies: V[i] };
}
export const DIMS = { N, idx };
export { WHITE };
