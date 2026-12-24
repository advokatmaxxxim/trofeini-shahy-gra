// Тренер розділу «Тренування» у фоновому потоці: хід машини за рівнем, аналіз позиції, найкраща відповідь,
// загроза суперника, ходи майстрів, розбір партії і точні таблиці закінчень. Лише класичні шахи.
// Позиція - стартовий FEN і ходи UCI; відповідь - з тим самим id. Рушій той самий, що в грі (src/engine.js).
import { Position, CLASSICAL_RULES, WHITE, BLACK, KING, PAWN, QUEEN, ROOK, typeOf, colorOf } from './core.js?v=69a933afe881';
import { Engine } from './engine.js?v=69a933afe881';
import { evaluate, TROPHY_VALUE } from './eval.js?v=69a933afe881';
import { LEVELS, chooseMove } from './levels.js?v=69a933afe881';
import { bookMoves } from './human.js?v=69a933afe881';
import { fromFen, toFen, fromUci, toUci } from './fen.js?v=69a933afe881';
import { rankMoves, probe, randomWin } from './endgame.js?v=69a933afe881';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MATE = 30000;

// «Добивання» самотнього короля для вправ на ендшпіль, де грає рушій (лінійний мат): сильна сторона отримує
// надбавку за чужого короля біля краю і за своїх королів поруч (Mop-up evaluation, chessprogramming.org).
// Звичайна оцінка такого не знає, і без цього рушій водив би тури без плану. Для гри - звичайна оцінка.
const CMD = Array.from({ length: 64 }, (_, s) => {
  const f = s & 7, r = s >> 3;
  return Math.max(3 - f, f - 4) + Math.max(3 - r, r - 4);
});
function evalMop(p) {
  let s = evaluate(p, TROPHY_VALUE);
  const lone = [true, true];
  for (let sq = 0; sq < 64; sq++) {
    const pc = p.board[sq];
    if (pc && typeOf(pc) !== KING) lone[colorOf(pc) === WHITE ? 0 : 1] = false;
  }
  if (lone[0] === lone[1]) return s;
  const weak = lone[0] ? WHITE : BLACK, strong = weak ^ 8;
  const wk = p.kingSquare(strong), lk = p.kingSquare(weak);
  const md = Math.abs((wk & 7) - (lk & 7)) + Math.abs((wk >> 3) - (lk >> 3));
  const bonus = 47 * CMD[lk] + 16 * (14 - md);
  return s + (p.side === strong ? bonus : -bonus);
}
class MopEngine extends Engine {
  quiesce(p, alpha, beta, ply) {
    if (++this.nodes > this.budget) { this.abort = true; return alpha; }
    const check = p.inCheck();
    if (!check) {
      const stand = evalMop(p);
      if (stand >= beta) return beta;
      if (stand > alpha) alpha = stand;
    }
    const moves = check ? p.generate() : p.generate(true);
    if (check && moves.length === 0) return -MATE + ply;
    for (const m of this.order(p, moves, ply, 0)) {
      p.make(m);
      const s = -this.quiesce(p, -beta, -alpha, ply + 1);
      p.unmake();
      if (this.abort) return alpha;
      if (s >= beta) return beta;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }
}

const engine = new Engine({});
let mop = null;

function position(fen, moves) {
  const p = fromFen(fen || START, CLASSICAL_RULES);
  for (const u of moves ?? []) {
    const m = fromUci(p, u);
    if (!m) throw new Error('replay');
    p.make(m);
  }
  return p;
}
const rngOf = (seed) => {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
};
// ходи майстрів у цій позиції: [[uci, скільки партій], ...], найчастіші - спочатку
const masters = (p) => (p.ply < 40 ? bookMoves(p).map((x) => [toUci(x), x.n]).sort((a, b) => b[1] - a[1]) : []);
// точні оцінки всіх ходів: {best, score, depth, scores: [[uci, оцінка], ...], book} - оцінки для того, хто ходить.
// Пошук тут неглибокий (3-4 півходи) і теорії не знає: приблизно кожен сьомий хід майстрів він назвав би неточністю
// чи помилкою. Тому в дебюті еталон - ходи майстрів: усі вони однаково добрі (за оцінкою найкращого з них), і жоден
// інший хід не кращий. Виняток - пошук бачить явний виграш (від 2,5 пішака): тоді оцінки лишаються, як є
function analyse(p, budget, eng = engine) {
  eng.budget = budget; eng.exactRoot = true;
  const r = eng.bestMove(p);
  eng.exactRoot = false;
  const scores = r.rootScores.map((x) => [toUci(x.m), x.s]).sort((a, b) => b[1] - a[1]);
  const book = masters(p).map((x) => x[0]).filter((u) => scores.some((x) => x[0] === u));
  const top = Math.max(...scores.filter((x) => book.includes(x[0])).map((x) => x[1]));
  if (!book.length || scores[0][1] - top >= 250) return { best: r.move && toUci(r.move), score: r.score, depth: r.depth, scores, book: [] };
  const rest = scores.filter((x) => !book.includes(x[0])).map(([u, s]) => [u, Math.min(s, top)]);
  return { best: book[0], score: top, depth: r.depth, scores: [...book.map((u) => [u, top]), ...rest], book };
}
function reply(p, budget, eng = engine) {
  eng.budget = budget; eng.exactRoot = false;
  const r = eng.bestMove(p);
  return { move: r.move && toUci(r.move), score: r.score, depth: r.depth };
}
// загроза: що зробив би суперник, якби зараз був його хід (нульовий хід). Під шахом так не можна.
function threat(p, budget) {
  if (p.inCheck()) return { inCheck: true };
  const base = reply(p, budget).score;            // оцінка для того, хто ходить
  const q = p.clone();
  q.side ^= 8; q.ep = -1; q.key = q.computeKey(); q.hist = [q.key];
  const r = reply(q, budget);                      // для суперника
  if (!r.move) return { none: true };
  const m = fromUci(q, r.move);
  const capture = q.board[m.to] ? typeOf(q.board[m.to]) : 0;
  return { move: r.move, gain: r.score + base, mate: r.score > MATE - 200 ? Math.ceil((MATE - r.score) / 2) : 0, capture };
}

// хід за таблицею: найкращий для сторони, що ходить; tricky - у нічийній позиції хід, після якого суперник
// має найменше рятівних відповідей (так тренер перевіряє захист, а не просто ходить туди-сюди)
function egMove(p, policy, rng) {
  const ranked = rankMoves(p);
  if (!ranked.length) return null;
  const top = ranked[0];
  let pool;
  if (top.result === 'win') pool = ranked.filter((x) => x.result === 'win' && x.plies === top.plies);
  else if (top.result === 'draw') {
    pool = ranked.filter((x) => x.result === 'draw');
    if (policy === 'tricky') {
      const saves = pool.map((x) => {
        p.make(x.m);
        const n = rankMoves(p).filter((y) => y.result !== 'loss').length;
        p.unmake();
        return n;
      });
      const min = Math.min(...saves);
      pool = pool.filter((_, i) => saves[i] === min);
    }
  } else pool = ranked.filter((x) => x.plies === top.plies);
  return toUci(pool[Math.floor(rng() * pool.length)].m);
}
function egRandom(piece, min, max, rng) {
  const type = { Q: QUEEN, R: ROOK, P: PAWN }[piece];
  // чорний король не в куті й не притиснутий: так вправа починається з «пустої» дошки, а не з майже мату
  const w = randomWin(type, min, max, rng, (wk, bk) => (bk & 7) > 0 && (bk & 7) < 7 && (bk >> 3) > 0 && (bk >> 3) < 7);
  const p = new Position(CLASSICAL_RULES);
  p.board[w.wk] = KING | WHITE; p.board[w.bk] = KING | BLACK; p.board[w.x] = type | WHITE;
  p.side = WHITE; p.castle = 0; p.ep = -1;
  return toFen(p);
}

self.onmessage = (e) => {
  const { id, op } = e.data;
  try {
    const d = e.data;
    if (op === 'egrandom') { self.postMessage({ id, fen: egRandom(d.piece, d.min, d.max, rngOf(d.seed)) }); return; }
    const p = position(d.fen, d.moves);
    let out;
    if (op === 'play') {
      if (d.mop) { mop ??= new MopEngine({}); out = { move: reply(p, d.budget ?? 60000, mop).move }; }
      else { const { move } = chooseMove(engine, p, LEVELS[d.level], rngOf(d.seed)); out = { move: move && toUci(move) }; }
    } else if (op === 'analyse') out = analyse(p, d.budget ?? 60000, d.mop ? (mop ??= new MopEngine({})) : engine);
    else if (op === 'reply') out = reply(p, d.budget ?? 30000, d.mop ? (mop ??= new MopEngine({})) : engine);
    else if (op === 'threat') out = threat(p, d.budget ?? 30000);
    else if (op === 'book') out = { moves: masters(p) };
    else if (op === 'review') {
      // розбір: для кожного півходу зі списку - оцінки всіх ходів у позиції перед ним і відповідь на зіграний
      const items = [];
      const q = position(d.fen, []);
      const all = d.moves;
      let k = 0;
      for (let i = 0; i < all.length; i++) {
        if (d.plies.includes(i)) {
          const a = d.known?.[i] ?? analyse(q, d.budget ?? 30000);     // known - оцінки, що вже були під час партії
          const played = all[i];
          const ps = a.scores.find((x) => x[0] === played);
          const item = { ply: i, played, best: a.best, bestScore: a.score, playedScore: ps ? ps[1] : null, good: a.scores.filter((x) => x[1] >= a.score - 30).map((x) => x[0]), book: !!a.book?.includes(played) };
          const m = fromUci(q, played);
          q.make(m);
          if (ps && a.score - ps[1] >= 90 && !q.outcome()) item.reply = reply(q, Math.round((d.budget ?? 30000) / 2)).move;
          q.unmake();
          items.push(item);
          self.postMessage({ id, progress: ++k, total: d.plies.length });
        }
        const m = fromUci(q, all[i]);
        if (!m) throw new Error('replay');
        q.make(m);
      }
      out = { items };
    } else if (op === 'eg') {
      out = { probe: probe(p), ranked: rankMoves(p).map((x) => ({ move: toUci(x.m), result: x.result, plies: x.plies })) };
    } else if (op === 'egmove') out = { move: egMove(p, d.policy, rngOf(d.seed)) };
    else throw new Error('op');
    self.postMessage({ id, ...out });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
