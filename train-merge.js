// Злиття прогресу «Тренування» з двох місць: пристрою (localStorage tsh:train) і акаунта (таблиця
// training_progress, supabase/migrations/0004_training.sql). Пристрій тягне стан акаунта, зливає зі своїм
// і записує результат в обидва місця; злиття не залежить від порядку синхронізацій і повторів.
//
//   - скидання прогресу (epoch - час скидання): новіший епох перемагає повністю, старий стан відкидається;
//   - рейтинг у задачах і його історія - з боку, де розв’язано більше рейтингових задач (n);
//   - лічильники (n, розв’язано, спроб) - більше значення; статистика тем - запис з більшою кількістю спроб;
//   - переглянуті задачі, дні з балами, вправи на ендшпіль, партії з тренером, задачі на повторення - об’єднання;
//   - та сама задача на повторення - запис, змінений пізніше (at): помилка повертає її на початок розкладу, а
//     засвоєна лишає короткий слід (done) - інакше копія з акаунта повертала б її в «Мої помилки»;
//   - та сама партія з тренером - один запис (з точністю, якщо її вже розібрано);
//   - налаштування (ціль дня, складність, рівень і колір тренера, підказки) - з боку, де їх змінили пізніше (st);
//   - партія з тренером - та, яку змінили пізніше (gameAt: хід, нова партія, розбір);
//   - за рівного часу (зокрема коли його ще немає) - з акаунта: так два пристрої сходяться до одного стану
//     і не переписують акаунт один за одним;
//   - відкрита вкладка - завжди з пристрою.
const SEEN_MAX = 6000, HIST_MAX = 365, DAYS_MAX = 120, REVIEW_MAX = 300, GAMES_MAX = 60;
// задачі на повторення: не більше 300 чинних і 300 слідів засвоєних (порядок зберігається, відкидаються найдавніші)
export function trimReview(list) {
  const drop = new Set();
  for (const part of [list.filter((r) => !r.done), list.filter((r) => r.done)]) for (const r of part.slice(0, Math.max(0, part.length - REVIEW_MAX))) drop.add(r);
  return drop.size ? list.filter((r) => !drop.has(r)) : list;
}
const SETTINGS = ['goal', 'diff', 'level', 'color'];

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const arr = (x) => (Array.isArray(x) ? x : []);
const num = (x) => (Number.isFinite(x) ? x : 0);
// копія стану: він і так зберігається як JSON; structuredClone є лише з Chrome 98, а застосунок працює з WebView 85
export const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
// позначка часу: більша з двох, а якщо її не було ніде - поля немає (злиття однакових станів нічого не змінює)
const stamp = (out, k, a, b) => { const v = Math.max(num(a[k]), num(b[k])); if (v) out[k] = v; else delete out[k]; };

// з ключами в однаковому порядку - щоб порівнювати стани як текст
export function canon(x) {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])]));
  return x;
}
export const same = (a, b) => JSON.stringify(canon(a ?? null)) === JSON.stringify(canon(b ?? null));
// чи є що записувати в акаунт: відкрита вкладка - справа пристрою, через неї акаунт не переписуємо
export const sameProgress = (a, b) => same(a && { ...a, tab: 0 }, b && { ...b, tab: 0 });
// прогресу ще немає: нічого не розв’язано, не зіграно, не змінено й не скинуто - такий стан в акаунт не записуємо
export function blankTrain(s) {
  s = obj(s);
  const empty = (x) => !Object.keys(obj(x)).length;
  return s.rating == null && !num(s.n) && !num(s.solved) && !num(s.tried) && !num(s.st) && !num(s.epoch) && s.game == null
    && empty(s.seen) && empty(s.days) && empty(s.eg) && empty(s.themes) && !arr(s.review).length && !arr(obj(s.coach).games).length;
}

// local - стан цього пристрою, remote - стан з акаунта (або null, якщо його там ще немає)
export function mergeTrain(local, remote) {
  local = obj(local);
  if (!remote || typeof remote !== 'object') return clone(local);
  remote = obj(remote);
  const el = num(local.epoch), er = num(remote.epoch);
  if (el !== er) {
    // прогрес скинули: на пристрої новіший епох - лишаємо пристрій, інакше беремо акаунт (вкладку - свою)
    if (el > er) return clone(local);
    return { ...clone(remote), tab: local.tab ?? remote.tab, game: remote.game ?? null };
  }
  const out = { ...clone(remote), ...clone(local) };
  // рейтинг: де більше рейтингових задач; порівну - де рейтинг уже є (рівень обрано), далі - пізніші налаштування, далі - акаунт
  const ln = num(local.n), rn = num(remote.n);
  const pickR = ln !== rn ? (ln > rn ? local : remote)
    : (local.rating == null) !== (remote.rating == null) ? (local.rating == null ? remote : local)
      : num(local.st) > num(remote.st) ? local : remote;
  out.rating = pickR.rating ?? null;
  out.rh = clone(arr(pickR.rh));
  out.n = Math.max(ln, rn);
  out.solved = Math.max(num(local.solved), num(remote.solved));
  out.tried = Math.max(num(local.tried), num(remote.tried));
  // історія рейтингу по днях: той самий день - значення з боку з рейтингом
  const hist = new Map();
  for (const side of pickR === local ? [remote, local] : [local, remote]) for (const h of arr(side.hist)) if (Array.isArray(h) && h.length === 2) hist.set(h[0], h[1]);
  out.hist = [...hist.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(-HIST_MAX).map(([d, r]) => [d, r]);
  // теми: [спроб, вдалих] - запис з більшою кількістю спроб
  out.themes = {};
  for (const side of [remote, local]) for (const [k, v] of Object.entries(obj(side.themes))) {
    if (!Array.isArray(v)) continue;
    if (!out.themes[k] || num(v[0]) > num(out.themes[k][0])) out.themes[k] = [num(v[0]), num(v[1])];
  }
  // переглянуті задачі: об’єднання, найстаріші відкидаються першими (порядок - як на пристрої, потім нові з акаунта)
  const seen = { ...obj(local.seen) };
  for (const id of Object.keys(obj(remote.seen))) seen[id] = 1;
  const ids = Object.keys(seen);
  out.seen = ids.length > SEEN_MAX ? Object.fromEntries(ids.slice(ids.length - SEEN_MAX).map((id) => [id, 1])) : seen;
  // бали за днями: більше з двох
  const days = { ...obj(remote.days) };
  for (const [d, v] of Object.entries(obj(local.days))) days[d] = Math.max(num(days[d]), num(v));
  const dk = Object.keys(days).sort();
  out.days = Object.fromEntries(dk.slice(-DAYS_MAX).map((d) => [d, days[d]]));
  // задачі на повторення: об’єднання за id; та сама задача - запис, змінений пізніше; без позначок часу (давніші
  // записи) або порівну - де просунулася далі (коробка), потім пізніший термін
  const rev = new Map();
  for (const side of [remote, local]) for (const r of arr(side.review)) {
    if (!r || r.id == null) continue;
    const o = rev.get(r.id);
    const at = o ? num(r.at) - num(o.at) : 1;
    if (at > 0 || (at === 0 && (num(r.box) > num(o.box) || (num(r.box) === num(o.box) && num(r.due) > num(o.due))))) rev.set(r.id, clone(r));
  }
  out.review = trimReview([...rev.values()]);
  // вправи: найкращі зірки, більше спроб, останній день
  const eg = clone(obj(remote.eg));
  for (const [id, s] of Object.entries(obj(local.eg))) {
    const o = eg[id];
    if (!o) { eg[id] = clone(s); continue; }
    eg[id] = { ...o, ...s, stars: Math.max(num(o.stars), num(s.stars)), tries: Math.max(num(o.tries), num(s.tries)) };
    const day = [o.day, s.day].filter(Boolean).sort().pop();
    if (day) eg[id].day = day; else delete eg[id].day;
  }
  out.eg = eg;
  // налаштування - де змінили пізніше (порівну - акаунт)
  const setBy = num(local.st) > num(remote.st) ? local : remote;
  for (const k of SETTINGS) if (k in setBy) out[k] = clone(setBy[k]);
  stamp(out, 'st', local, remote);
  // тренер: налаштування - як вище; партії - об’єднання, за датою. Після розбору запис партії отримує точність (acc),
  // тож ту саму партію впізнаємо без неї і лишаємо запис із точністю
  const lc = obj(local.coach), rc = obj(remote.coach), cs = setBy === local ? lc : rc;
  const games = new Map();
  for (const g of [...arr(rc.games), ...arr(lc.games)]) {
    if (!g || typeof g !== 'object') continue;
    const { acc, ...id } = g, key = JSON.stringify(canon(id));
    if (!games.has(key) || (games.get(key).acc == null && acc != null)) games.set(key, g);
  }
  const list = [...games.values()].sort((a, b) => (String(a.d) < String(b.d) ? -1 : String(a.d) > String(b.d) ? 1 : num(a.t) - num(b.t)));
  out.coach = { ...rc, ...lc, warn: cs.warn ?? lc.warn ?? rc.warn, book: cs.book ?? lc.book ?? rc.book, games: clone(list.slice(-GAMES_MAX)) };
  // партія з тренером - яку змінили пізніше (null - гравець почав вибір нової партії; порівну - акаунт)
  const gameBy = num(local.gameAt) > num(remote.gameAt) ? local : remote;
  out.game = clone(gameBy.game ?? null);
  stamp(out, 'gameAt', local, remote);
  out.tab = local.tab ?? remote.tab;
  if (el) out.epoch = el; else delete out.epoch;
  return out;
}
