// Вибір ходу машиною за рівнем складності (chooseMove). Таблиця рівнів і опис її параметрів -
// у src/level-table.js; звідси вона реекспортується для воркера, тестів і стенда.
import { typeOf } from './core.js?v=69a933afe881';
import { MATERIAL } from './eval.js?v=69a933afe881';
import { humanContext, naturalness, bookMoves } from './human.js?v=69a933afe881';
import { LEVELS } from './level-table.js?v=69a933afe881';

export { LEVELS };
const BOOK_PICK = 100, BOOK_OTHER = 35;

const pick = (weights, rng) => {
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return i; }
  return weights.length - 1;
};

export function chooseMove(engine, pos, level, rng = Math.random) {
  engine.budget = level.budget;
  const ctx = humanContext(pos);
  // книга: один хід майстрів обрано наперед за частотою, він і решта книжкових отримують надбавку
  const bonusBook = new Map();
  let chosen = null;
  if (level.book && pos.ply < level.book) {
    const bm = bookMoves(pos);
    if (bm.length) {
      chosen = bm[pick(bm.map((x) => x.n ** level.bookPow), rng)];
      for (const x of bm) bonusBook.set(x.from * 64 + x.to, x === chosen ? BOOK_PICK : BOOK_OTHER);
    }
  }
  // вибір серед кількох ходів і перевірка книжкового ходу потребують точних оцінок кожного
  engine.exactRoot = level.temp > 0 || !!chosen;
  const bonus = (m) => level.lambda * naturalness(pos, m, ctx) + (m.tk || m.promo ? 0 : bonusBook.get(m.from * 64 + m.to) ?? 0);
  const res = engine.bestMove(pos, bonus);
  if (!res.move) return { move: null, res };
  // дебют «як учили»: обраний книжковий хід, якщо пошук не бачить, що він помітно гірший
  if (chosen && rng() < level.bookFollow) {
    const bk = res.rootScores.find((x) => x.m.from === chosen.from && x.m.to === chosen.to && !x.m.tk && !x.m.promo);
    const bestS = Math.max(...res.rootScores.map((x) => x.s));
    if (bk && bk.s >= bestS - level.bookTol) return { move: bk.m, res };
  }
  if (!level.temp || !res.rootScores.length) return { move: res.move, res };
  // «не подивився, що відповість суперник»: лише безпосередній виграш матеріалу і природність
  if (level.blind && rng() < level.blind) {
    const naive = res.rootScores.map((x) => ({
      m: x.m,
      u: (pos.board[x.m.to] ? MATERIAL[typeOf(pos.board[x.m.to])] : x.m.flag === 2 ? MATERIAL[1] : 0)
        + (x.m.promo ? MATERIAL[x.m.promo] - MATERIAL[1] : 0) + x.u - x.s,     // x.u - x.s - уся надбавка ходу
    })).sort((a, b) => b.u - a.u).slice(0, level.cands);
    return { move: naive[pick(naive.map((x) => Math.exp((x.u - naive[0].u) / level.temp)), rng)].m, res };
  }
  // кілька правдоподібних кандидатів і вибір серед них
  const ranked = res.rootScores.slice().sort((a, b) => b.u - a.u).slice(0, level.cands);
  const u = ranked.map((x) => Math.max(-3000, Math.min(3000, x.u)));
  return { move: ranked[pick(u.map((x) => Math.exp((x - u[0]) / level.temp)), rng)].m, res };
}
