// Ролик партії для соцмереж: який момент показати і як саме (сценарій, розклад за секундами).
// Тут - лише логіка, без браузера: на вході кадри партії, на виході - «план»: що стоїть на дошці, де камера,
// які тексти, ефекти й звуки в кожну мить. Малює план web/reel.js, озвучує web/reel-audio.js.
//
// Правила, за якими складено сценарії (джерела - у README, розділ «Ролики»):
//   1) гачок - у найпершому кадрі: рух і текст одразу, без вступу, логотипа й появи з темряви;
//   2) щось нове кожні 1-2 секунди; найдовша стала картинка - відлік у «Задачі»;
//   3) 11-20 секунд; кінець переходить у початок без шва (мережі рахують повторний перегляд);
//   4) звук є завжди (Instagram рідше показує ролики без звуку), події - на долю музики;
//   5) розповідь зрозуміла й без звуку: короткі тексти в зоні, яку не закривають кнопки мереж;
//   6) усе, що сказано в ролику, - факт цієї партії: «мат за 1 хід», «звичайного мату немає» перевіряє ядро правил.
import { WHITE, typeOf, colorOf, KNIGHT_MOVES, KING_MOVES } from './core.js?v=69a933afe881';
import { evaluate } from './eval.js?v=69a933afe881';

const VAL = [0, 1, 3, 3, 5, 9, 0];
const PAWN = 1, KNIGHT = 2, KING = 6;

// --- факти про ходи партії -----------------------------------------------------------------
// frames[i] = {pos, last: {from, to}, san, tk} - позиція ПІСЛЯ i-го півходу (frames[0] - початкова)
export function readMoves(frames) {
  const ev = [null];
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i - 1].pos, a = frames[i].pos, { from, to } = frames[i].last;
    const mp = b.board[from], mover = typeOf(mp), color = colorOf(mp), tk = frames[i].tk || 0, san = frames[i].san || '';
    let vsq = b.board[to] ? to : -1;
    const ep = vsq < 0 && mover === PAWN && !tk && (from & 7) !== (to & 7);
    if (ep) vsq = color === WHITE ? to - 8 : to + 8;
    const victim = vsq >= 0 ? typeOf(b.board[vsq]) : 0;
    const mate = san.endsWith('#'), check = mate || san.endsWith('+');
    const granted = !!victim && !!a.t1[to] && (!!tk || !b.t1[from]);
    const castle = mover === KING && !tk && Math.abs((from & 7) - (to & 7)) === 2;
    const became = typeOf(a.board[to]);
    ev.push({ i, from, to, mover, color, victim, vsq, tk, mate, check, granted, kind: granted ? a.t1[to] : 0, ep, castle, promo: became !== mover ? became : 0 });
  }
  return ev;
}

// де фігура, що ходить зарядом на півході k, цей заряд здобула (номер півходу) - і скількома ходами раніше
export function chargeOrigin(ev, k) {
  let s = ev[k].from;
  for (let i = k - 2; i >= 1; i -= 2) {
    const e = ev[i];
    if (e.castle && s === (e.from + e.to) >> 1) { s = e.to > e.from ? e.from + 3 : e.from - 4; continue; }   // тура після рокіровки
    if (e.to !== s) continue;
    if (e.granted && e.kind === ev[k].tk) return i;
    s = e.from;
  }
  return 0;
}

const material = (pos, color) => { let s = 0; for (let q = 0; q < 64; q++) { const pc = pos.board[q]; if (pc && colorOf(pc) === color) s += VAL[typeOf(pc)]; } return s; };
const balance = (pos, color) => material(pos, color) - material(pos, color ^ 8);
const kingOf = (pos, color) => { for (let q = 0; q < 64; q++) { const pc = pos.board[q]; if (pc && typeOf(pc) === KING && colorOf(pc) === color) return q; } return -1; };

// мати, які є в позиції pos на один хід: {all, normal} - усі й лише звичайними ходами (без зарядів)
export function matesIn1(pos) {
  const p = pos.clone();
  let all = 0, normal = 0;
  for (const m of p.generate()) {
    p.make(m);
    if (p.inCheck() && !p.generate().length) { all++; if (!m.tk) normal++; }
    p.unmake();
  }
  return { all, normal };
}

// чи веде зіграний хід до мату за 2 ходи: на кожну відповідь є мат; і мату за 1 хід перед ним не було
export function forcesMate2(before, after) {
  if (matesIn1(before).all) return false;
  const p = after.clone(), replies = p.generate();
  if (!replies.length) return false;
  for (const r of replies) {
    p.make(r);
    let found = false;
    for (const m of p.generate()) {
      p.make(m);
      found = p.inCheck() && !p.generate().length;
      p.unmake();
      if (found) break;
    }
    p.unmake();
    if (!found) return false;
  }
  return true;
}

// чому це мат: поля навколо короля, які б’є суперник (заставлені своїми фігурами сюди не входять)
export function guarded(pos) {
  const k = kingOf(pos, pos.side), p = pos.clone(), res = [];
  if (k < 0) return res;
  const king = p.board[k];
  p.board[k] = 0;                                      // король не затуляє собою поля за собою
  for (const s of KING_MOVES[k]) {
    const pc = p.board[s];
    if (pc && colorOf(pc) === pos.side) continue;
    p.board[s] = 0;
    if (p.isAttacked(s, pos.side ^ 8)) res.push(s);
    p.board[s] = pc;
  }
  p.board[k] = king;
  return res;
}
// скільки фігур дають шах
function checkers(pos) {
  const k = kingOf(pos, pos.side);
  let n = 0;
  for (let q = 0; q < 64; q++) {
    const pc = pos.board[q];
    if (!pc || colorOf(pc) === pos.side) continue;
    const p = pos.clone();
    for (let s = 0; s < 64; s++) if (s !== q && p.board[s] && colorOf(p.board[s]) !== pos.side) { p.t1[s] = 0; p.t2[s] = 0; if (typeOf(p.board[s]) !== KING) p.board[s] = (p.board[s] & 8) | 7; }   // 7 - порожня «глуха» фігура: затуляє лінії, але не б’є
    if (p.isAttacked(k, pos.side ^ 8)) n++;
  }
  return n;
}

// --- моменти партії, варті ролика ------------------------------------------------------------
// Кожен момент: {ply - ключовий півхід, theme, score, ...факти}. Перший у списку - найефектніший.
// Хід зарядом - найсильніший гачок: для кожного, хто знає шахи, він «неможливий», а мат ним - удвічі.
export function findMoments(frames, ev = readMoves(frames)) {
  const N = frames.length - 1, out = [];
  const add = (ply, theme, score, facts = {}) => out.push({ ply, theme, score, ...facts });
  const last = ev[N];
  for (let i = 1; i <= N; i++) {
    const e = ev[i];
    if (e.tk) {
      const origin = chargeOrigin(ev, i), next = ev[i + 2], reply = ev[i + 1];
      const wins = e.victim ? VAL[e.victim] - (reply?.victim && reply.to === e.to ? VAL[e.mover] : 0) : 0;
      if (e.mate) add(i, 'charge-mate', 200, { origin });
      else if (e.victim && wins >= 2) add(i, 'charge-win', 84 + wins * 4 + (e.check ? 8 : 0), { origin });
      else if (e.check && next && next.from === e.to && VAL[next.victim] >= 5) add(i, 'charge-fork', 118 + VAL[next.victim], { origin, prize: next.victim });
      else if (e.check || e.victim) add(i, 'charge-move', 52 + VAL[e.victim] + (e.check ? 6 : 0), { origin });
      continue;
    }
    // фігура дешевша за ферзя забирає ферзя
    if (e.victim === 5 && e.mover !== 5 && !e.mate && !(ev[i - 1]?.victim === 5 && ev[i - 1].to === e.to)) add(i, 'queen-hunt', e.mover === PAWN ? 82 : 70);
  }
  if (last?.mate) {
    const pos = frames[N].pos, kSq = kingOf(pos, pos.side), win = last.color;
    if (!last.tk) {
      const near = KING_MOVES[kSq], boxed = near.every((s) => pos.board[s] && colorOf(pos.board[s]) === pos.side);
      const n = Math.ceil(N / 2);
      if (last.ep) add(N, 'mate-ep', 170);
      else if (last.castle) add(N, 'mate-castle', 165);
      else if (last.mover === KNIGHT && boxed) add(N, 'mate-smothered', 158);
      else if (last.promo) add(N, 'mate-promo', last.promo === 5 ? 132 : 152, { became: last.promo });
      else if (last.mover === KING) add(N, 'mate-king', 150);
      else if (last.mover === PAWN) add(N, 'mate-pawn', 140);
      else if (n <= 10) add(N, 'mate-quick', 130 - n, { n });
      else if (checkers(pos) > 1) add(N, 'mate-double', 122);
      else add(N, 'mate', 100, { n });
    }
    // останні два ходи - «мат за 2 ходи»: найпоширеніша шахова задача
    const two = N >= 4 && forcesMate2(frames[N - 3].pos, frames[N - 2].pos);
    if (two) add(N - 2, 'mate2', 112 + (ev[N - 2].tk ? 14 : 0) + (ev[N - 2].check ? 0 : 6), { end: N });
    // жертва: переможець віддав матеріал і до мату його не повернув
    for (let i = N - 1; i >= Math.max(2, N - 11); i--) {
      const e = ev[i];                                 // взяття суперника
      if (e.color === win || !e.victim || VAL[e.victim] < 3) continue;
      const own = ev[i - 1], before = balance(frames[i - 2].pos, win);
      let worst = Infinity, best = -Infinity;
      for (let q = i; q < N; q++) { const d = balance(frames[q].pos, win) - before; worst = Math.min(worst, d); best = Math.max(best, d); }
      if (best > -2 || worst > -2 || own.color !== win) continue;
      add(i - 1, 'sacrifice', (e.victim === 5 ? 176 : e.victim === 4 ? 148 : 138) + (last.tk ? 12 : 0), { taken: e.victim, left: own.to !== e.vsq, moves: Math.ceil((N - i) / 2), end: N, two: two && i - 1 === N - 2 });
      if (two && i - 1 === N - 2) out.splice(out.findIndex((x) => x.theme === 'mate2'), 1);          // та сама позиція
      break;
    }
  }
  return out.sort((a, b) => b.score - a.score).filter((m) => m.score >= 50);
}

// --- сценарії ---------------------------------------------------------------------------------
// impossible - «неможливий» хід: хід зарядом у першому кадрі, перемотка, звідки заряд, розв’язка;
// moment - ключовий хід у першому кадрі, перемотка на кілька ходів, розв’язка (без зарядів);
// sacrifice - жертва й усе, що було після неї, до мату;
// puzzle - позиція перед ходом, відлік, відповідь;  game - уся партія в ритмі музики
export function scenariosFor(frames, m) {
  const N = frames.length - 1, res = [];
  if (m) {
    if (m.theme.startsWith('charge') && m.origin) res.push('impossible');
    else if (m.theme === 'sacrifice') res.push('sacrifice');
    else if (m.ply > 1 && m.theme !== 'mate2') res.push('moment');
    if (m.ply > 1 && (m.theme !== 'sacrifice' || m.two)) res.push('puzzle');      // жертва без вимушеного мату - не задача: відповідь не одна
  }
  if (N >= 2) res.push('game');
  return res;
}

const beatsUp = (n, step) => Math.ceil(n / step - 1e-9) * step;
const movesOf = (g, n) => g.plural(n, ['хід', 'ходи', 'ходів'], ['move', 'moves']);

// g: {frames, flip, title, result, classical, words: {NOM, ACC, TRO_GEN, INS, FEM}, tr, plural, cap, odds (gameOdds; необов’язково)}
// opts: {scenario, hook (свій заголовок), variant (номер варіанта заголовка), bpm}
export function buildPlan(g, m, { scenario, hook = '', variant = 0, bpm = 126 } = {}) {
  const { frames, tr } = g, N = frames.length - 1, ev = readMoves(frames), B = 60 / bpm;
  const sc = scenario && scenariosFor(frames, m).includes(scenario) ? scenario : scenariosFor(frames, m)[0];
  const P = {
    scenario: sc, moment: m, bpm, beat: B, loop: 0.34 * B, total: 0, seg: [], cam: [], texts: [], fx: [], sfx: [], sections: [],
    evals: sc === 'game' ? g.odds ?? frames.map((f) => odds(f, evaluate(f.pos))) : null,
  };
  let t = 0;                                            // курсор, секунди
  const at = (beats) => t + beats * B;
  const seg = (k, beats, o = {}) => { const s = { k, t0: t, t1: at(beats), ...o }; P.seg.push(s); t = s.t1; return s; };
  const fx = (k, t0, d, o = {}) => P.fx.push({ k, t0, t1: t0 + d, ...o });
  const sfx = (k, tt, o = {}) => P.sfx.push({ k, t: tt, ...o });
  const text = (area, t0, t1, s, o = {}) => { if (s) P.texts.push({ area, t0, t1, s, ...o }); };
  const section = (k) => { const p = P.sections[P.sections.length - 1]; if (p) p.t1 = t; P.sections.push({ k, t0: t, t1: t }); };
  // камера: стан у мить tt; e - як доїжджаємо від попереднього: cut | out | io | in | lin
  const cam = (tt, f, e = 'io') => {
    const p = P.cam[P.cam.length - 1];
    if (e !== 'cut' && p && tt > t + 1e-6 && p.t < t - 1e-6) P.cam.push({ ...p, t, e: 'lin' });   // рух починається зараз, а не від попереднього кадру
    P.cam.push({ t: tt, x: f.x, y: f.y, z: f.z, e });
  };
  const xy = (s) => { const f = s & 7, r = s >> 3; return g.flip ? [7.5 - f, r + 0.5] : [f + 0.5, 7.5 - r]; };
  // кадр, у який влазять поля sqs; near - наскільки близько
  const focus = (sqs, near = 1, max = 2) => {
    const p = sqs.map(xy), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const z = Math.min(max, Math.max(1, (8 / (Math.max(x1 - x0, (y1 - y0) * 0.9) + 2.7)) * near));
    return hold({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z });
  };
  // дошка заповнює кадр по ширині: камера не виїжджає за її край
  const hold = (f) => {
    const hw = 540 / (115 * f.z), lim = (v) => (hw >= 4.2 ? 4 : Math.min(8.25 - hw, Math.max(hw - 0.25, v)));
    return { x: lim(f.x), y: Math.min(8 - hw * 0.72, Math.max(hw * 0.72, f.y)), z: f.z };
  };
  const FULL = { x: 4, y: 4, z: 1 };
  const QUIZ0 = { x: 4, y: 4.12, z: 0.925 }, QUIZ1 = { x: 4, y: 4.12, z: 0.955 };       // уся дошка над відліком
  const w = g.words, up = g.cap;
  const nom = (x) => up(w.NOM[x]), moveNo = (i) => Math.ceil(i / 2);
  const sideText = (color) => (color === WHITE ? tr('Хід білих') : tr('Хід чорних'));
  const kingSq = (i) => kingOf(frames[i].pos, frames[i].pos.side);
  const movesWord = (n) => movesOf(g, n);

  // поля, куди фігура з поля s могла б піти зарядом у позиції i (хто б не ходив)
  const chargeTargets = (i, s) => {
    const p = frames[i].pos.clone();
    p.side = colorOf(p.board[s]); p.ep = -1;
    return [...new Set(p.generatePseudo().filter((x) => x.from === s && x.tk).map((x) => x.to))];
  };
  // шлях «чужим» ходом: кінь - літерою Г, решта - прямою
  const route = (e) => {
    if (KNIGHT_MOVES[e.from].includes(e.to)) {
      const df = (e.to & 7) - (e.from & 7), dr = (e.to >> 3) - (e.from >> 3);
      const corner = Math.abs(dr) === 2 ? e.from + dr * 8 : e.from + df;
      return [e.from, corner, e.to];
    }
    return [e.from, e.to];
  };

  // --- спільні епізоди ------------------------------------------------------------------------
  // удар: фігура стала на поле - спалах, тряска, кільце, уламки взятої
  const impact = (i, tt, { power = 1, badge = '', gold = false, shards = true } = {}) => {
    const e = ev[i];
    fx('shake', tt, 0.5, { a: 15 * power });
    fx('ring', tt, 0.55, { sq: e.to, gold });
    fx('burst', tt, 0.7, { sq: e.to, n: Math.round(16 * power), gold });
    if (e.victim && shards) fx('shards', tt, 0.8, { sq: e.vsq, pc: frames[i - 1].pos.board[e.vsq], from: e.from });
    if (badge) fx('badge', tt + 0.04, 60, { sq: e.to, s: badge, until: true });
  };
  const closeBadges = () => { for (const f of P.fx) if (f.until && f.t1 > t) f.t1 = t; };
  const knock = (i, tt, g2 = 1) => { const e = ev[i]; sfx(e.victim ? 'capture' : 'move', tt, { g: g2 }); if (e.check && !e.mate) sfx('check', tt + 0.03, { g: g2 }); };

  // «холодний початок»: ключовий хід уже летить у першому кадрі
  const coldOpen = (i, title, sub, { badge = '?!', gold = false } = {}) => {
    const e = ev[i], path = gold ? route(e) : [e.from, e.to];
    section('hook');
    P.seg.push({ k: 'move', t0: -P.loop, t1: 1.5 * B, i, mode: 'glide', route: gold ? route(e) : null, trail: gold ? 'gold' : 'white', noCheck: true });
    t = 1.5 * B;
    let f = focus(e.mate ? [...path, kingSq(i)] : path, 1.06);
    if (e.mate && f.z < 1.2) f = FULL;                 // мат - це ще й король: якщо він далеко, показуємо всю дошку, а не ховаємо його під заголовком
    cam(-P.loop, { ...f, z: f.z * 0.97 }, 'cut');
    cam(t, { ...f, z: f.z * 1.04 }, 'lin');
    if (gold) fx('route', -P.loop, t + P.loop + 0.35, { path: route(e) });
    sfx('whoosh', 0, { d: 1.4 * B });
    impact(i, t, { power: 1.15, badge, gold });
    sfx('impact', t, { g: 0.9 });
    fx('flash', t, 0.3, { a: 0.55 });
    text('top', -9, 4 * B, title, { solid: true });
    text('low', 2 * B, 4 * B, sub);
    seg('still', 2.5, { i, noCheck: true });
    cam(t, hold({ ...focus([e.to], 1), z: Math.min(2.05, f.z * 1.18) }), 'lin');
    closeBadges();
  };
  // перемотка назад від позиції a до позиції b
  const rewind = (a, b, beats, label) => {
    section('rewind');
    const n = a - b, d = beats * B, t0 = t;
    fx('vhs', t0, d);
    sfx('rewind', t0, { d });
    text('top', t0, t0 + d, label, { solid: true });
    if (n <= 14) for (let i = a; i > b; i--) seg('back', beats / n, { i });
    else { const steps = 14; for (let q = 0; q < steps; q++) seg('still', beats / steps, { i: Math.round(a - (n * (q + 1)) / steps), noLast: true }); }
    cam(t0 + d * 0.3, FULL, 'out');
    fx('flash', t, 0.22, { a: 0.35 });
  };
  // ходи від a до b включно; per - долей на півхід (число чи список): i-та фігура стає на поле рівно в кінці своєї
  // частки, тож удари лягають у ритм. Дуже швидкі ходи (понад 10 за секунду) показуємо без руху
  const run = (a, b, per, { labels = false, bar: ev2 = false } = {}) => {
    const land = [], lead = [];
    let c = t, lastKnock = -1;
    for (let i = a; i <= b; i++) { const d = (Array.isArray(per) ? per[i - a] : per) * B; c += d; land[i] = c; lead[i] = d < 0.1 ? 0 : Math.min(0.17, d * 0.62); }
    const till = (tt, k, o) => { if (tt > t + 1e-6) seg(k, (tt - t) / B, o); };
    till(land[a] - lead[a], 'still', { i: a - 1 });
    for (let i = a; i <= b; i++) {
      const e = ev[i], L = land[i], fast = !lead[i], end = i < b ? land[i + 1] - lead[i + 1] : L;
      // останній підпис лишається ще на 0,2 с: інакше він зникав би тієї миті, коли хід стає на дошку. Довше не можна -
      // камера наближається, і плашка лягає на фігури
      if (labels) text(ev2 ? 'bar' : 'low', t, i < b ? end : end + (ev2 ? 0.12 : 0.2), plyLabel(i), { solid: true, plain: true });
      till(end, fast ? 'still' : 'move', fast ? { i } : { i, mode: 'snap', land: lead[i] });
      if (L - lastKnock > 0.1) { knock(i, L, fast ? 0.5 : 0.85); lastKnock = L; }
      if (e.victim && !fast) { fx('ring', L, 0.3, { sq: e.to, gold: !!e.tk }); if (VAL[e.victim] >= 3) fx('shards', L, 0.5, { sq: e.vsq, pc: frames[i - 1].pos.board[e.vsq], from: e.from }); }
      if (e.tk && !fast) sfx('ding', L + 0.03, { g: 0.6 });
    }
  };
  // темп для довгого шматка партії: взяття, шахи й ходи зарядом - довше, маневри без подій - швидше
  const weigh = (a, b) => {
    const w = [];
    let calm = 0;
    for (let i = a; i <= b; i++) {
      const e = ev[i], hot = e.tk ? 3 : e.check || VAL[e.victim] >= 3 ? 2 : 0;
      calm = hot || e.victim || e.mover === PAWN ? 0 : calm + 1;
      w.push(hot || (calm > 24 ? 0.12 : calm > 12 ? 0.4 : 1));
    }
    return w;
  };
  // ...розкладений на beats долей: події - рівно на шістнадцяті, решта - рівномірно між ними
  const pace = (a, b, beats) => {
    const w = weigh(a, b), W = w.reduce((s, x) => s + x, 0), cum = [];
    let c = 0;
    for (const x of w) cum.push((c += (x * beats) / W));
    const marks = [[-1, 0, 0]];                         // [номер, де був би, де стоїть]
    cum.forEach((x, q) => {
      const pin = q === cum.length - 1 ? beats : w[q] >= 2 ? Math.round(x * 4) / 4 : 0;
      if (pin > marks[marks.length - 1][2] + 1e-6 && (pin < beats - 1e-6 || q === cum.length - 1)) marks.push([q, x, pin]);
    });
    const at0 = [];
    for (let m0 = 1; m0 < marks.length; m0++) { const [p, x0, y0] = marks[m0 - 1], [q, x1, y1] = marks[m0]; for (let i = p + 1; i <= q; i++) at0[i] = y0 + ((cum[i] - x0) / (x1 - x0)) * (y1 - y0); }
    return at0.map((x, i) => x - (i ? at0[i - 1] : 0));
  };
  const heroPath = (k, a) => {
    const where = [];
    let q = ev[k].from;
    for (let i = k - 1; i >= a; i--) {
      where[i] = q;
      const x = ev[i];
      if (!x || x.color !== ev[k].color) continue;
      if (x.castle && q === (x.from + x.to) >> 1) q = x.to > x.from ? x.from + 3 : x.from - 4;
      else if (x.to === q) q = x.from;
    }
    return where;
  };
  const plyLabel = (i) => `${moveNo(i)}${i % 2 ? '.' : '…'} ${frames[i].san}`;

  // напруга перед ключовим ходом: питання, серцебиття, світло на героя; разом із ударом добиває до парної долі
  // (музика після удару починає новий такт - reel-audio.js)
  const tension = (i, question, { min = 4, marks = true } = {}) => {
    const e = ev[i], beats = beatsUp(t / B + min + 2, 2) - t / B - 2, t0 = t;
    section('tension');
    const goal = e.mate ? kingSq(i) : e.to;
    cam(t0 + 0.25 * B, focus([e.from, goal, e.to], 0.92, 1.45), 'out');
    seg('still', beats, { i: i - 1 });
    cam(t, focus([e.from, goal, e.to], 1.12, 1.7), 'lin');
    fx('spot', t0 + 0.3 * B, beats * B + 1.7 * B, { sqs: [e.from, goal], cut: true });
    fx('halo', t0 + 0.5 * B, beats * B - 0.5 * B, { sq: e.from });
    if (marks && e.tk) chargeTargets(i - 1, e.from).forEach((s, q) => fx('mark', t0 + (0.8 + q * 0.12) * B, t - t0 - (0.8 + q * 0.12) * B, { sq: s, cap: !!frames[i - 1].pos.board[s] }));
    text('top', t0, t + 0.6 * B, question);
    sfx('riser', t0, { d: t - t0 + 1.4 * B });
    for (let q = 0; q < beats; q++) sfx('heart', t0 + q * B, { g: 0.6 + (0.4 * q) / beats });
  };
  // вирішальний хід: завмирання, уповільнений рух, удар рівно на початку такту
  const strike = (i) => {
    const e = ev[i], gold = !!e.tk;
    section('strike');
    const f = focus(gold ? route(e) : [e.from, e.to], 1.1, 1.95);
    cam(at(0.5), f, 'out');
    seg('still', 0.5, { i: i - 1 });
    if (gold) fx('route', t, 1.5 * B, { path: route(e) });
    seg('move', 1.5, { i, mode: 'strike', route: gold ? route(e) : null, trail: gold ? 'gold' : 'white' });
    cam(t, { ...f, z: f.z * 1.1 }, 'in');
  };
  // розв’язка: рівно 4 долі. Пояснення (верх кадру вільний) - майже разом із «Мат!»: це головна думка ролика, а після
  // напису на неї лишалося 0,7 с - прочитати неможливо (зручно - до 20 знаків за секунду)
  const hit = (i, top) => {
    const e = ev[i], t0 = t;
    section('drop');
    P.hitAt = t0;
    impact(i, t0, { power: e.mate ? 1.9 : 1.4, badge: e.mate ? '!!' : '!', gold: !!e.tk });
    fx('flash', t0, 0.4, { a: 0.85 });
    sfx(e.mate ? 'mate' : 'boom', t0);
    if (e.victim) sfx('shatter', t0);
    if (e.mate) {
      const k = kingSq(i);
      seg('still', 4, { i });
      fx('big', t0, 2.6 * B, { s: tr('Мат!') });
      fx('fall', t0 + 0.9 * B, 60, { sq: k });
      sfx('thud', t0 + 1.35 * B);
      fx('confetti', t0 + 0.05, 7 * B);
      guarded(frames[i].pos).forEach((s, q) => fx('guard', t0 + (1.1 + q * 0.14) * B, (2.6 - q * 0.14) * B, { sq: s }));
      cam(t0, hold({ ...focus([k], 1), z: 1.7 }), 'cut');
      cam(t0 + 2.4 * B, { ...FULL, z: 1.04 }, 'io');
      cam(t0 + 4 * B, FULL, 'lin');
      text('top', t0 + 0.8 * B, t0 + 4 * B, top);
    } else {
      seg('still', 4, { i });
      fx('big', t0, 2.4 * B, { s: e.victim && !(e.check && e.victim === PAWN) ? tr('Мінус {piece}!', { piece: w.NOM[e.victim] }) : tr('Шах!'), small: true });
      cam(t0, focus([e.to], 1, 1.8), 'cut');
      cam(t0 + 2.6 * B, { ...FULL, z: 1.05 }, 'io');
      cam(t0 + 4 * B, FULL, 'lin');
      text('top', t0 + 0.8 * B, t0 + 4 * B, top);
    }
  };
  // заклик: дошка лишається в кадрі; наприкінці - стрибок у перший кадр (кінець і початок сходяться)
  const cta = (i, beats = 4) => {
    const t0 = t;
    section('outro');
    for (const f of P.fx) if (f.k === 'fall' && f.t1 > t0) f.t1 = t0;
    if (ev[i].mate) fx('fall', t0, 60, { sq: kingSq(i), done: true });
    seg('still', beats, { i });
    closeBadges();
    cam(t0 + 0.8 * B, { x: 4, y: 4.45, z: 0.86 }, 'io');
    cam(t - P.loop, { x: 4, y: 4.4, z: 0.9 }, 'lin');
    text('top', t0, t - P.loop, g.classical ? tr('Грайте *безкоштовно*') : tr('Фігура, що бере, отримує *хід узятої*'));
    fx('brand', t0 + 0.25 * B, beats * B - 0.25 * B - P.loop);
    sfx('pop', t0 + 0.3 * B);
    sfx('whoosh', t - P.loop - 0.22, { d: 0.22 + P.loop, g: 0.7 });
  };

  // --- заголовки ----------------------------------------------------------------------------------
  const hooks = hooksFor(g, ev, m, sc);
  const title = hook.trim() || hooks[variant % hooks.length];
  P.hooks = hooks; P.hook = title;

  // --- складання ----------------------------------------------------------------------------------
  if (sc === 'impossible') {
    const k = m.ply, j = m.origin, e = ev[k], o = ev[j];
    coldOpen(k, title, tr('І це *за правилами*'), { gold: true });
    const n = (k - j) / 2;
    rewind(k, j - 1, 2, tr('{n} {moves} тому', { n: '*' + n + '*', moves: movesWord(n) }));
    // звідки заряд: фігура бере іншу й отримує її хід
    section('story');
    const t0 = t, f = focus([o.from, o.to], 1.05, 1.9);
    cam(t0 + 0.7 * B, f, 'out');
    text('top', t0, t0 + 2 * B, tr('{piece} бере *{victim}*…', { piece: nom(o.mover), victim: w.ACC[o.victim] }));
    seg('still', 0.8, { i: j - 1 });
    seg('move', 1.2, { i: j, mode: 'strike', trail: 'white' });
    const land = t;
    impact(j, land, { power: 0.9 });
    sfx('capture', land); sfx('shatter', land, { g: 0.6 });
    const got = land + 1.5 * B;
    seg('still', 4, { i: j, bare: { sq: o.to, till: got } });
    fx('gain', land + 0.15 * B, got - land - 0.15 * B, { from: o.vsq, to: o.to, kind: o.kind });
    fx('ring', got, 0.6, { sq: o.to, gold: true });
    fx('burst', got, 0.6, { sq: o.to, n: 14, gold: true });
    sfx('ding', got);
    text('top', land + 0.25 * B, t, tr('…і отримує *хід {piece}*', { piece: w.TRO_GEN[o.kind] }));
    chargeTargets(j, o.to).slice(0, 14).forEach((s, q) => fx('mark', got + (0.35 + q * 0.09) * B, t - got - (0.35 + q * 0.09) * B, { sq: s, cap: false }));
    cam(land, { ...f, z: f.z * 1.06 }, 'lin');
    cam(got + 0.6 * B, focus([o.to, ...chargeTargets(j, o.to).slice(0, 8)], 1, 1.6), 'io');
    cam(t, focus([o.to, ...chargeTargets(j, o.to).slice(0, 8)], 1.06, 1.7), 'lin');
    const mid = k - 1 - j;
    if (mid > 0) {
      section('build');
      const beats = mid <= 2 ? mid : mid <= 8 ? beatsUp(mid / 2, 1) : mid <= 24 ? 5 : 6;
      cam(t + 0.6 * B, { ...FULL, z: 1.05 }, 'out');
      if (beats >= 2) text('top', t, at(beats), tr('Заряд *чекає*…'));
      const h0 = t;
      run(j + 1, k - 1, pace(j + 1, k - 1, beats));
      fx('hero', h0, t - h0, { at: heroPath(k, j) });
    }
    tension(k, e.mate ? tr('{side}. Бачите *мат*?', { side: sideText(e.color) }) : tr('{side}. Бачите *удар*?', { side: sideText(e.color) }));
    strike(k);
    hit(k, factOf(g, e, m.theme));
    if (m.theme === 'charge-fork') {                  // шах-вилка: показати, що далі гине
      section('groove');
      closeBadges();
      const r = ev[k + 1], z = ev[k + 2], f = focus([r.from, r.to, z.from, z.to], 0.95, 1.6);
      text('top', t, at(2), tr('І *тепер*…'));
      cam(at(0.4), f, 'out');
      run(k + 1, k + 1, 1);                            // король відходить...
      seg('move', 1, { i: k + 2, mode: 'strike', trail: 'white' });
      impact(k + 2, t, { power: 1.2 });                // ...і друга фігура гине: удар і напис - разом
      sfx('capture', t); sfx('shatter', t); sfx('boom', t, { g: 0.6 });
      fx('big', t, 1.8 * B, { s: tr('Мінус {piece}!', { piece: w.NOM[m.prize] }), small: true });
      seg('still', 2, { i: k + 2 });
      cam(t, { ...f, z: f.z * 1.05 }, 'lin');
      cta(k + 2);
    } else cta(k);
  } else if (sc === 'moment') {
    const k = m.ply, e = ev[k], back = Math.min(k - 1, k <= 9 ? k - 1 : 6), a = k - back;
    coldOpen(k, title, e.mate ? tr('Як до цього *дійшло*?') : tr('Дивіться, *як це було*'), { badge: e.mate ? '#' : '!' });
    rewind(k, a - 1, 2, tr('{n} {moves} тому', { n: '*' + Math.ceil(back / 2) + '*', moves: movesWord(Math.ceil(back / 2)) }));
    section('build');
    cam(t + 0.5 * B, { ...FULL, z: 1.06 }, 'out');
    if (back > 0) {
      const h0 = t;
      run(a, k - 1, back <= 4 ? 1.5 : 1, { labels: true });
      text('top', h0, t, tr('Стежте за *{piece}*', { piece: w.INS[e.mover] }));
      fx('hero', h0, t - h0, { at: heroPath(k, a - 1) });
    }
    tension(k, e.mate ? tr('{side}. Бачите *мат*?', { side: sideText(e.color) }) : tr('{side}. Бачите *удар*?', { side: sideText(e.color) }));
    strike(k);
    hit(k, factOf(g, e, m.theme));
    cta(k);
  } else if (sc === 'sacrifice') {
    const i = m.ply, end = m.end, e = ev[i], last = ev[end];
    if (m.left) {                                      // фігуру не поставили, а лишили під ударом: гачок - саме взяття
      coldOpen(i + 1, title, tr('А тепер *дивіться*'), { badge: '' });
    } else {
      coldOpen(i, title, tr('А тепер *дивіться*'), { badge: '?!' });
      section('story');
      const c1 = ev[i + 1], f = focus([c1.from, c1.to], 1, 1.8);
      cam(t + 0.6 * B, f, 'out');
      text('top', t, at(4), tr('{piece} *бере*…', { piece: nom(c1.mover) }));
      seg('still', 0.6, { i });
      seg('move', 1.4, { i: i + 1, mode: 'strike', trail: 'white' });
      impact(i + 1, t, { power: 1.2 });
      sfx('capture', t); sfx('shatter', t);
      seg('still', 2, { i: i + 1 });
      cam(t, { ...f, z: f.z * 1.05 }, 'lin');
    }
    const mid = end - 1 - (i + 1);
    if (mid > 0) {
      section('build');
      cam(t + 0.6 * B, { ...FULL, z: 1.06 }, 'out');
      const h0 = t;
      run(i + 2, end - 1, mid <= 6 ? 1.5 : 1, { labels: true });
      text('top', h0, t, tr('Стежте за *{piece}*', { piece: w.INS[last.mover] }));
      fx('hero', h0, t - h0, { at: heroPath(end, i + 1) });
    }
    tension(end, tr('{side}. Бачите *мат*?', { side: sideText(last.color) }));
    strike(end);
    hit(end, m.moves ? tr('{piece} віддано не дарма', { piece: up(w.ACC[m.taken]) }) : factOf(g, last));
    cta(end);
  } else if (sc === 'puzzle') {
    const k = m.ply, e = ev[k], q = 5;                 // п’ять секунд відліку: по дві долі на цифру
    section('hook');
    P.seg.push({ k: 'move', t0: -P.loop, t1: 0.7 * B, i: k - 1, mode: 'glide', trail: 'white' });
    t = 0.7 * B;
    knock(k - 1, t);
    cam(-P.loop, QUIZ0, 'cut');
    seg('still', 1.3, { i: k - 1 });
    const t0 = t, h0 = t0 + 6 * B, two = m.theme === 'mate2' || m.two;
    text('top', -9, h0, title, { solid: true });
    section('tension');
    P.fx.push({ k: 'timer', t0: -9, start: t0, t1: at(2 * q), n: q, label: sideText(e.color), side: e.color });
    for (let s = 0; s < 2 * q; s++) sfx('tick', t0 + s * B, { g: s % 2 ? 0.5 : 1, last: s >= 2 * q - 2 });
    sfx('riser', t0 + 4 * B, { d: (2 * q - 4) * B + 2.6 * B });
    seg('still', 2 * q, { i: k - 1 });
    cam(t, QUIZ1, 'lin');
    // підказка на останніх двох цифрах: хто ходить (а в трофейних - який у фігури заряд)
    fx('halo', h0, 4 * B, { sq: e.from });
    text('top', h0, t, e.tk ? tr('Підказка: *заряд {piece}*', { piece: w.TRO_GEN[e.tk] }) : tr('Підказка: ходить *{piece}*', { piece: w.NOM[e.mover] }));
    text('top', t, at(3.4), tr('*Час!*'));
    seg('still', 1.4, { i: k - 1 });
    cam(t, focus([e.from, e.to], 1, 1.7), 'io');
    section('strike');
    seg('move', 2.6, { i: k, mode: 'strike', route: e.tk ? route(e) : null, trail: e.tk ? 'gold' : 'white' });
    if (e.tk) fx('route', t - 2.2 * B, 2.2 * B, { path: route(e) });
    cam(t, focus(e.tk ? route(e) : [e.from, e.to], 1.12, 1.9), 'in');
    if (two) {
      // перший хід: удар, відповідь суперника - і мат
      const r = ev[k + 1], z = ev[m.end];
      section('story');
      impact(k, t, { power: 1.3, badge: '!!', gold: !!e.tk });
      fx('flash', t, 0.3, { a: 0.6 });
      sfx('impact', t);
      text('top', t, at(3), m.two && !m.left ? tr('{piece} – *у жертву*!', { piece: up(w.ACC[m.taken]) }) : tr('*Перший* хід'));
      seg('still', 2.4, { i: k });
      cam(at(0.6), focus([r.from, r.to], 1, 1.7), 'io');
      closeBadges();
      seg('move', 1.6, { i: k + 1, mode: 'strike', trail: 'white' });
      knock(k + 1, t);
      if (r.victim) { impact(k + 1, t, { power: 0.8 }); sfx('shatter', t, { g: 0.6 }); }
      text('top', t - B, at(2), tr('*Другий* хід…'));
      sfx('riser', t, { d: 3.4 * B });
      const f2 = focus(z.tk ? route(z) : [z.from, z.to], 1.05, 1.9);
      seg('still', 2, { i: k + 1 });
      cam(t, f2, 'io');
      strike(m.end);
      hit(m.end, tr('Мат за *2 ходи*'));
    } else hit(k, factOf(g, e, m.theme));
    if (e.tk && !two) {                                // чому це можливо: заряд
      section('groove');
      const j = m.origin, o = ev[j];
      if (o) {
        const v = { piece: nom(o.mover), victim: w.ACC[o.victim] };
        text('top', t, at(4), w.FEM[o.mover] ? tr('{piece} раніше взяла *{victim}* – і мала цей хід', v) : tr('{piece} раніше взяв *{victim}* – і мав цей хід', v));
        cam(at(0.6), focus([o.from, o.to], 1, 1.6), 'out');
        seg('still', 0.8, { i: j - 1 });
        seg('move', 1, { i: j, mode: 'strike', trail: 'white' });
        impact(j, t, { power: 0.8 });
        sfx('capture', t);
        const got = at(0.9);
        fx('gain', at(0.1), 0.8 * B, { from: o.vsq, to: o.to, kind: o.kind });
        sfx('ding', got);
        fx('ring', got, 0.5, { sq: o.to, gold: true });
        for (const f of P.fx) if ((f.k === 'confetti' || f.k === 'fall' || f.until) && f.t1 > t - 1.8 * B) f.t1 = Math.min(f.t1, t - 1.8 * B);
        seg('still', 2.2, { i: j, bare: { sq: o.to, till: got } });
        fx('flash', t, 0.2, { a: 0.3 });
      }
    }
    cta(two ? m.end : k);
  } else {                                             // game: уся партія
    const last = ev[N], mate = !!last?.mate && N > 3;
    const lead = mate ? N - 1 : N;
    const beats = Math.min(20, Math.max(6, beatsUp(weigh(1, lead).reduce((s, x) => s + x, 0) * 0.3, 2)));
    if (mate) {
      coldOpen(N, title, '', { badge: '#', gold: !!last.tk });
      rewind(N, 0, 2, tr('Від *першого* ходу'));
    } else {
      section('hook');
      text('top', -9, 5 * B, title, { solid: true });
      cam(-P.loop, FULL, 'cut');
      P.seg.push({ k: 'still', t0: -P.loop, t1: 0, i: 0 });
    }
    section('groove');
    const t0 = t;
    fx('evalbar', t0, 60, { until2: true });
    if (mate) text('top', t0, at(beats), tr('*{n}* {moves}', { n: moveNo(N), moves: movesWord(moveNo(N)) }));
    run(1, lead, pace(1, lead, beats), { labels: true, bar: true });
    const played = t;
    if (mate) cam(t0 + 0.5 * B, { ...FULL, z: 1.02 }, 'out');
    cam(t, { ...FULL, z: 1.07 }, 'lin');
    if (mate) { tension(N, tr('{side}. Бачите *мат*?', { side: sideText(last.color) })); strike(N); hit(N, factOf(g, last, findMoments(frames, ev).find((x) => x.ply === N)?.theme)); cta(N); }
    else {
      const pad = 4;
      section('drop');
      P.hitAt = t;
      if (g.result) P.evalEnd = { t, v: g.result === 'white' ? 1 : g.result === 'black' ? 0 : 0.5 };      // партію скінчено: смуга - на рахунок
      sfx('boom', t, { g: 0.7 });
      fx('flash', t, 0.3, { a: 0.4 });
      text('top', t, at(pad), g.title);
      cam(at(pad), FULL, 'io');
      seg('still', pad, { i: N });
      cta(N);
    }
    // далі камера наближається, і смуга лягла б на дошку
    for (const f of P.fx) if (f.until2) f.t1 = mate ? played + 0.12 : t - 4 * B;
  }
  const tail = P.sections[P.sections.length - 1];
  tail.t1 = t;
  P.total = t;
  const sec = Math.round(t), secs = g.plural(sec, ['секунду', 'секунди', 'секунд'], ['second', 'seconds']);
  const timed = (s) => s.replace('{sec}', sec).replace('{secs}', secs);
  P.hooks = P.hooks.map(timed); P.hook = timed(P.hook);
  for (const x of P.texts) x.s = timed(x.s);
  for (const f of P.fx) f.t1 = Math.min(f.t1, t);
  P.cam.sort((a, b) => a.t - b.t);
  return P;
}

// самі королі або ще один кінь чи слон, і жодного заряду: мату вже не поставити - шанси рівні, хоч би що казала оцінка
function dead(p) {
  let minor = 0;
  for (let s = 0; s < 64; s++) {
    const k = typeOf(p.board[s]);
    if (p.t1[s] || (k && k !== KING && (k === PAWN || k > 3 || ++minor > 1))) return false;
  }
  return true;
}
// шанси білих (0..1) - для шкали переваги; score - сантипішаки з погляду сторони, що ходить
function odds(f, score) {
  if (dead(f.pos)) return 0.5;
  if ((f.san || '').endsWith('#')) return f.pos.side === WHITE ? 0 : 1;
  return Math.max(0.03, Math.min(0.97, 1 / (1 + 10 ** ((f.pos.side === WHITE ? -score : score) / 420))));
}
// те саме, але з коротким пошуком рушія: лише за матеріалом перед матом «вигравав» би той, хто зараз програє.
// pause() - перепочинок для сторінки між позиціями; signal - скасування
export async function gameOdds(frames, { nodes = 1200, pause = null, signal = null } = {}) {
  const { Engine } = await import('./engine.js?v=69a933afe881');
  const eng = new Engine({ budget: nodes, maxDepth: 6 }), res = [];
  for (const f of frames) {
    if (signal?.aborted) throw new DOMException('скасовано', 'AbortError');
    res.push(odds(f, eng.bestMove(f.pos.clone()).score));
    if (pause) await pause();
  }
  return res;
}

// факт про хід одним реченням: «Слон дав мат ходом коня!»
export function factOf(g, e, theme = '') {
  const { tr } = g, w = g.words, fem = !!w.FEM[e.mover];
  switch (theme) {
    case 'mate-ep': return tr('Мат *взяттям на проході*');
    case 'mate-castle': return tr('Мат *рокіровкою*');
    case 'mate-smothered': return tr('*Спертий мат* конем');
    case 'mate-pawn': return tr('Мат ставить *пішак*');
    case 'mate-king': return tr('Мат *ходом короля*');
    case 'mate-double': return tr('*Подвійний шах* – і мат');
    case 'mate-promo': return tr('Пішак став *{piece}* – і мат', { piece: w.INS[e.promo] });
    default:
  }
  const v = { mover: g.cap(w.NOM[e.mover]), victim: w.ACC[e.victim], tk: w.TRO_GEN[e.tk], n: Math.ceil(e.i / 2) };
  if (e.mate && e.tk) return fem ? tr('{mover} дала мат *ходом {tk}*', v) : tr('{mover} дав мат *ходом {tk}*', v);
  if (e.mate) return tr('Мат на *{n}-му* ході', v);
  if (e.victim && e.tk) return fem ? tr('{mover} взяла {victim} *ходом {tk}*', v) : tr('{mover} узяв {victim} *ходом {tk}*', v);
  if (e.check && e.tk) return fem ? tr('{mover} дала шах *ходом {tk}*', v) : tr('{mover} дав шах *ходом {tk}*', v);
  if (e.victim) return fem ? tr('{mover} взяла *{victim}*', v) : tr('{mover} узяв *{victim}*', v);
  return g.title;
}

// заголовки ролика: перший - найсильніший, далі - варіанти. *так* позначено слова, виділені кольором
export function hooksFor(g, ev, m, sc) {
  const { tr, frames } = g, w = g.words, N = frames.length - 1;
  const n = Math.ceil(N / 2);
  const moves = (x) => movesOf(g, x);
  if (sc === 'game' || !m) {
    // {sec} і {secs} - тривалість ролика: її підставляє buildPlan, коли розклад готовий
    return [tr('Уся партія за *{sec}* {secs}'), tr('*{n}* {moves} за {sec} {secs}', { n, moves: moves(n) }), tr('Хто тут *виграє*?')];
  }
  const e = ev[m.ply], nm = (x) => g.cap(w.NOM[x]);
  if (sc === 'puzzle') {
    if (m.theme === 'mate2' || m.two) return [tr('Мат за *2 ходи*. Бачите?'), tr('*5 секунд*, щоб знайти мат'), ...(m.two ? [tr('Чим *пожертвувати*, щоб дати мат?')] : [])];
    if (!e.mate) return [tr('Який хід тут *зіграли*?'), tr('*5 секунд*: ваш хід?')];
    const c = matesIn1(frames[m.ply - 1].pos), res = [];
    if (e.tk && !c.normal) res.push(tr('Звичайного мату *немає*. А який є?'));
    res.push(tr('Мат за *1 хід*. Бачите?'), tr('*5 секунд*, щоб знайти мат'));
    return res;
  }
  if (e.tk && sc === 'impossible') {
    return [tr('{piece} ходить як *{as}*?!', { piece: nm(e.mover), as: w.NOM[e.tk] }), tr('Стривайте, так *можна*?!'), tr('Цей хід – *за правилами*. Чому?')];
  }
  switch (m.theme) {
    case 'sacrifice': return [tr('{piece} віддано. *Навіщо?*', { piece: g.cap(w.ACC[m.taken]) }), tr('Віддати {piece}, щоб *виграти*?', { piece: w.ACC[m.taken] })];
    case 'mate-ep': return [tr('Мат *на проході*?!'), tr('Взяття на проході – і *мат*')];
    case 'mate-castle': return [tr('Мат *рокіровкою*?!'), tr('Рокіровка – і *мат*')];
    case 'mate-smothered': return [tr('Королю *нікуди тікати*'), tr('Кінь ставить *спертий мат*')];
    case 'mate-promo': return [tr('Пішак дійшов до краю. *Мат!*'), tr('Останній крок *пішака*')];
    case 'mate-pawn': return [tr('Мат *пішаком*?!'), tr('Найменша фігура ставить *мат*')];
    case 'mate-king': return [tr('Король ставить *мат*?!'), tr('Король відходить – і *мат*')];
    case 'mate-quick': return [tr('Мат уже на *{n}-му* ході', { n: m.n }), tr('Партія на *{n}* {moves}', { n: m.n, moves: moves(m.n) })];
    case 'mate-double': return [tr('Подвійний шах – і *мат*'), tr('Один хід – *два шахи*')];
    case 'queen-hunt': return [tr('{piece} забирає *ферзя*', { piece: nm(e.mover) }), tr('Ферзя *більше немає*')];
    default: return [tr('Один хід – і *мат*'), tr('Де тут *мат*?')];
  }
}
