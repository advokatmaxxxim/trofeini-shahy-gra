// Хмара (Supabase): вхід, профіль, синхронізація архіву, рейтинг, вивантаження і видалення даних.
//
// Без входу все лишається на пристрої: партії, прогрес тренування, ім’я. Гостьовий (анонімний) акаунт Supabase гра
// заводить лише тоді, коли без сервера не обійтися, - ensureUser(): гравець починає онлайн-партію, відкриває
// запрошення або вперше входить поштою. Партій і прогресу гостя на сервер не надсилаємо: гість, який потім увійшов
// в інший акаунт, лишав би там копії, яких «Видалити акаунт» уже не дістане.
// Після входу (Google або код з пошти) партії й прогрес із пристрою переходять в акаунт і далі синхронізуються.
//
// Акаунт із пристрою не зникає мовчки: якщо сервер входу не відповідає або сеанс закрито деінде, нового гостя
// замість нього не заводимо - lost() каже, що сталося, і гра пропонує спробувати ще раз або ввійти знову.
//
// Без налаштувань (web/cloud-config.js порожній) або без бібліотеки (артефакт claude.ai) модуль вимкнений:
// enabled = false, а гра працює як раніше.
import { SUPABASE_URL, SUPABASE_KEY } from './cloud-config.js?v=06b6c6b150a0';
import * as archive from './history.js?v=06b6c6b150a0';
import { inApp, SITE_URL, AUTH_REDIRECT, ageDecision, onAge } from './native.js?v=06b6c6b150a0';
import { tr, en } from './i18n.js?v=06b6c6b150a0';
import { mergeTrain, same, sameProgress, blankTrain } from './train-merge.js?v=06b6c6b150a0';

export const enabled = !!(SUPABASE_URL && SUPABASE_KEY && globalThis.supabase?.createClient);
export const sb = enabled
  ? globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  })
  : null;

// пошукові роботи й перевірки швидкості (Googlebot, Google-InspectionTool, bingbot, AhrefsBot, Applebot, Chrome-Lighthouse...)
// виконують JavaScript, і гра заводила кожному гостьовий акаунт: до 11.12.2026 їх набралося 116, усі порожні.
// Ознаки - «compatible; …bot/agent/…», «…Bot/1.0», «…-Google» (AdsBot-Google, Storebot-Google, Mediapartners-Google,
// DuplexWeb-Google...) і браузер під керуванням програми (navigator.webdriver: Puppeteer, Playwright, Selenium).
// Застосунок на тестових телефонах Google (позначка TrofeiniTestLab, Links.userAgent) гостя отримує, як і всі: інакше
// перевірка Google Play побачила б онлайн-гру «без зв’язку з сервером». Позначка - лише щоб знайти такі акаунти в базі.
// Телефони Cubot сюди не потрапляють (немає «compatible;» і «Bot/»). Наші автотести хмари вимикають ознаку webdriver
// (--disable-blink-features=AutomationControlled), щоб гра вважала їх звичайним гравцем.
export const isBot = (ua = globalThis.navigator?.userAgent ?? '', webdriver = globalThis.navigator?.webdriver) =>
  webdriver === true
  || /compatible;[^)]*(?:bot|crawl|spider|agent|indexer|inspection|google-)/i.test(ua)
  || /Chrome-Lighthouse|Applebot\/|[A-Za-z]Bot\/\d|\w-Google\b/.test(ua);

// куди повертатися після входу: на ту саму сторінку; з Android-застосунку - адреса, яку відкриє сам застосунок
// (ua.vn.trofeini://auth), а посилання в листах - на сайт (лист можуть відкрити й на комп’ютері)
const here = () => (inApp ? SITE_URL + (en ? 'en/' : '') : location.origin + location.pathname);
const back = () => (inApp ? AUTH_REDIRECT : here());
const listeners = [];
let user = null;              // {id, isGuest, email, name}
let lastError = null;         // повідомлення для гравця після невдалого входу
// акаунт на цьому пристрої є, але зараз ним не скористатися: 'offline' - сервер входу не відповідає (сеанс цілий),
// 'expired' - сеанс закрито, треба ввійти знову
let gone = null;              // {reason, email}
export function onChange(fn) { listeners.push(fn); }
const changed = () => listeners.forEach((f) => { try { f(); } catch { /* слухач зламався */ } });
export const me = () => user;
export const lost = () => gone;
export const signedIn = () => !!user && !user.isGuest;
export const error = () => lastError;

// --- що пам’ятає пристрій ------------------------------------------------------
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* немає сховища */ } },
  del(...ks) { try { ks.forEach((k) => localStorage.removeItem(k)); } catch { /* немає сховища */ } },
};
// PULL - «записи акаунта, оновлені до цього часу, уже на пристрої». Третя редакція (pull3): до неї час запису ставив
// пристрій, і партії з телефона, чий годинник відстає, сюди не доходили; нова назва змушує один раз довантажити всю
// історію (дублікатів немає: записи звіряються за id). FLOOR - «старіших за цей час записів сюди не повертати»:
// гравець очистив історію лише на цьому пристрої
const PULL = 'tsh:pull3:', FLOOR = 'tsh:floor:';
ls.del(...(() => { try { return Object.keys(localStorage).filter((k) => /^tsh:pull2?:/.test(k)); } catch { return []; } })());
// у якому акаунті гравець тут увійшов; стираємо, лише коли він сам вийшов чи видалив акаунт. За нею відрізняємо
// «сеанс закрито деінде» від «на цьому пристрої не входили»
const SIGNED = 'tsh:account';
// ім’я для суперників, введене до появи акаунта; переходить у профіль, щойно акаунт з’явиться
const NAME = 'tsh:name';
const TRAIN_KEY = 'tsh:train';
// сеанс, який зберігає бібліотека (та сама назва, що в неї типова). Читаємо самі, бо закритий сеанс вона стирає ще
// до того, як ми про нього дізнаємося, а недоступний сервер для неї виглядає так само, як «ніхто не входив»
const SESSION = enabled ? `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token` : '';
function storedUser() {
  try {
    const u = JSON.parse(ls.get(SESSION) || 'null')?.user;
    return u?.id ? { id: u.id, isGuest: !!u.is_anonymous, email: u.email || null } : null;
  } catch { return null; }
}
// вікова перевірка Google Play вимкнула вхід і онлайн ({reason}, див. native.js): гра не підключається
// до сервера взагалі - навіть гостем, бо й гостьовий ідентифікатор - це дані гравця
let limitedBy = null;
export const limited = () => limitedBy;
async function limit(d) {
  if (d?.mode !== 'local' || limitedBy) return;
  limitedBy = { reason: d.reason };
  lastError = null;
  await endSession();
  user = null;
  changed();
}
// Закрити сеанс лише на цьому пристрої: без scope бібліотека закриває його всюди. Без зв’язку прострочений ключ вона
// оновити не може й лишає сеанс у сховищі - тоді прибираємо самі
async function endSession() {
  await Promise.race([sb.auth.signOut({ scope: 'local' }).catch(() => {}), new Promise((res) => setTimeout(res, 5000))]);
  ls.del(SESSION);
}

function toUser(u) {
  if (!u) return null;
  return { id: u.id, isGuest: !!u.is_anonymous, email: u.email || null, name: user?.id === u.id ? user.name : null };
}

// помилка, з якою Supabase повертає гравця після входу (вона приходить в адресі)
function readUrlError() {
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = q.get('error_code') || h.get('error_code');
  const desc = q.get('error_description') || h.get('error_description');
  if (!code && !desc) return null;
  ['error', 'error_code', 'error_description'].forEach((k) => q.delete(k));
  history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));
  return { code, desc };
}

export const ready = (async () => {
  if (!enabled) return;
  onAge(limit);
  const age = await ageDecision();
  if (age.mode === 'local') { readUrlError(); await limit(age); return; }
  const urlErr = readUrlError();
  if (urlErr && /already|exists/i.test(urlErr.code + ' ' + urlErr.desc)) {
    // цей Google уже має акаунт (наприклад, створений на іншому пристрої): одразу входимо в нього;
    // партії гостя з цього пристрою потім синхронізуються туди. Позначка - щоб не зациклитися.
    let tried = false;
    try { tried = sessionStorage.getItem('tsh:google-retry') === '1'; sessionStorage.setItem('tsh:google-retry', '1'); } catch { /* немає сховища */ }
    // у застосунку сторінку Google не відкриваємо самі: вкладка Chrome, відкрита без дотику гравця, поводиться
    // ненадійно (вибір акаунта доводилося натискати двічі). Гра показує пояснення і кнопку - вхід за дотиком.
    if (!tried && !inApp) {
      const r = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back() } });
      if (!r.error) return;            // браузер іде на сторінку Google
    }
    lastError = inApp
      ? { text: tr('Цей акаунт Google уже має акаунт у грі. Натисніть кнопку і оберіть той самий акаунт ще раз – ви ввійдете в нього, а партії з цього пристрою перенесуться туди.'), retryGoogle: true, ask: true }
      : { text: tr('Цей акаунт Google уже використовується. Увійдіть у нього – партії з цього пристрою перенесуться туди.'), retryGoogle: true };
  } else if (urlErr) {
    lastError = { text: tr('Не вдалося увійти: {error}. Спробуйте ще раз або увійдіть кодом з пошти.', { error: urlErr.desc || urlErr.code }) };
  } else {
    try { sessionStorage.removeItem('tsh:google-retry'); } catch { /* немає сховища */ }
  }
  const was = storedUser();            // до getSession(): закритий сеанс бібліотека стирає сама
  try {
    const { data: { session } } = await sb.auth.getSession();
    user = toUser(session?.user);
    if (user) await loadProfile();
    noteAccount(was);
  } catch { noteAccount(was, true); }
  sb.auth.onAuthStateChange((_ev, session) => {
    if (limitedBy) { user = null; changed(); return; }
    const prev = user;
    user = toUser(session?.user);
    if (user && user.id !== prev?.id) loadProfile().then(changed).catch(() => {});
    // позначки SIGNED вже немає - гравець вийшов сам, тут чи в сусідній вкладці
    if (user || prev) noteAccount(ls.get(SIGNED) ? prev : null);
    if (user) sync().catch(() => {});
    changed();
  });
  changed();
  if (user) sync().catch(() => {});
})();

// Чи на місці акаунт, у якому гравець тут увійшов. was - що було на пристрої до цього; failed - сервер не відповів зовсім
function noteAccount(was, failed = false) {
  if (signedIn()) { ls.set(SIGNED, user.id); gone = null; return; }
  const had = (was && !was.isGuest) || !!ls.get(SIGNED);
  if (!had) { gone = null; return; }
  const kept = storedUser();
  const reason = !user && (failed || (kept && !kept.isGuest)) ? 'offline' : 'expired';
  if (reason === 'expired' && was && !was.isGuest) {
    ls.set(SIGNED, was.id);            // щоб і після перезапуску гра пам’ятала, що тут був акаунт
    lastError = { text: tr('Сеанс в акаунті завершився. Увійдіть знову у вікні «Профіль»: партії з цього пристрою перенесуться в акаунт.'), lost: true };
  }
  gone = { reason, email: was?.email ?? gone?.email ?? null };
}

// Акаунт для онлайн-партії: хто ввійшов - свій; решті заводимо гостьовий, і саме тут, а не під час кожного відкриття гри.
// null - зв’язку немає, вхід обмежено віком або це пошуковий робот
let making = null;
export async function ensureUser() {
  await ready;
  if (!enabled || limitedBy || user) return user;
  if (isBot()) return null;
  if (!making) {
    making = (async () => {
      // на пристрої лежить сеанс, який не вдалося оновити: пробуємо ще раз, а новим гостем його не затираємо
      const was = storedUser();
      if (was || gone?.reason === 'offline') {
        const r = await sb.auth.getSession().catch(() => null);
        user = toUser(r?.data?.session?.user);
        // гостьового сеансу вже немає на сервері - можна заводити новий; в усіх інших випадках - ні
        if (!user && !(was?.isGuest && r && !storedUser())) { noteAccount(was, !r); changed(); return null; }
      }
      if (!user) {
        const r = await sb.auth.signInAnonymously().catch(() => null);
        user = toUser(r?.data?.session?.user);
      }
      if (!user) return null;
      await loadProfile().catch(() => {});
      noteAccount(null);
      changed();
      return user;
    })().finally(() => { making = null; });
  }
  return making;
}
// чи може цей пристрій грати онлайн: акаунт є або його можна завести (без зв’язку це з’ясується вже під час спроби)
export const canPlayOnline = () => enabled && !limitedBy && (!!user || (gone?.reason !== 'offline' && !isBot()));

// --- профіль ------------------------------------------------------------------
async function loadProfile() {
  const id = user.id;
  const { data, error: e } = await sb.from('profiles').select('name').eq('id', id).maybeSingle();
  if (user?.id !== id) return;
  user.name = data?.name ?? user.name ?? null;
  // ім’я, введене ще без акаунта, - у профіль; якщо в акаунті своє ім’я вже є, лишається воно
  const early = ls.get(NAME);
  if (e || !early) return;
  if (user.name) ls.del(NAME); else await setName(early);
}
export const myName = () => user?.name || ls.get(NAME) || '';
export async function setName(name) {
  name = String(name || '').trim().slice(0, 24);
  if (!name) return false;
  if (!user) { ls.set(NAME, name); return ls.get(NAME) === name; }
  const id = user.id;
  const { error: e } = await sb.from('profiles').upsert({ id, name, updated_at: new Date().toISOString() });
  if (e) return false;
  ls.del(NAME);
  if (user?.id === id) user.name = name;   // без changed(): вікно статистики не перемальовується, напис «Збережено» лишається
  return true;
}

// «Поскаржитися на ім’я» суперника в цій партії: кого саме - визначає сервер за номером партії. null - записано
export async function reportName(gid) {
  if (!user) return tr('Немає зв’язку з сервером гри. Перевірте інтернет і спробуйте ще раз.');
  let e;
  try { ({ error: e } = await sb.rpc('report_name', { p_game: gid })); } catch (x) { e = x; }
  if (!e) return null;
  return /too_many/.test(e.message || '') ? tr('Скарг за сьогодні вже багато. Спробуйте завтра.')
    : tr('Не вдалося надіслати скаргу. Перевірте інтернет і спробуйте ще раз.');
}

// Знеособлений лічильник: скільки партій і вправ почато й дограно за день. Ні номера гравця чи пристрою, ні ходів -
// лише вид гри (таблиця play_counts). Роботи, тестові телефони й гравці з обмеженням за віком не рахуються
export function countPlay(mode, { rules = 'classical', level = 0, event = 'start' } = {}) {
  if (!enabled || limitedBy || isBot() || /TrofeiniTestLab/.test(navigator.userAgent) || navigator.onLine === false) return;
  ready.then(() => { if (!limitedBy) return sb.rpc('count_play', { p_place: inApp ? 'app' : 'site', p_mode: mode, p_rules: rules, p_level: level, p_event: event }); })
    .then(() => {}, () => {});                 // не дійшло - то й не дійшло
}

// --- вхід ------------------------------------------------------------------------
// Повертає {url} сторінки входу Google або {error}. Переходить туди сама гра (app.js), а якщо браузер
// перехід не виконав (так буває на iPhone), гравець бачить звичайне посилання на ту саму сторінку.
export async function googleUrl({ existing = false } = {}) {
  lastError = null;
  const opts = { provider: 'google', options: { redirectTo: back(), skipBrowserRedirect: true } };
  // Прив’язка Google до гостя зберігає все, що є лише на сервері (ім’я, незакінчена онлайн-партія). Але якщо цей
  // Google уже має акаунт у грі, прив’язка не вдається, і потрібен другий захід на сторінку Google (вибір акаунта
  // двічі). Тож той, у кого на сервері нічого свого немає, одразу входить: новий Google - новий акаунт,
  // наявний - вхід у нього; партії з пристрою синхронізуються туди.
  let link = user?.isGuest && !existing;
  if (link && !user.name && !/"gid"/.test(ls.get('tsh:online') || '')) {
    const mine = await ratingsOf([user.id]).catch(() => ({}));
    if (!Object.keys(mine[user.id]?.ratings ?? {}).length) link = false;
  }
  let r;
  try {
    r = link ? await sb.auth.linkIdentity(opts) : await sb.auth.signInWithOAuth(opts);
    // прив’язка до гостя не вдалася ще до переходу - тоді звичайний вхід
    if (r.error && user?.isGuest && !existing) r = await sb.auth.signInWithOAuth(opts);
  } catch (e) { r = { error: e }; }
  if (r.error || !r.data?.url) return { error: tr('Не вдалося почати вхід через Google: {error}.', { error: r.error?.message || tr('немає адреси сторінки входу') }) };
  return { url: r.data.url };
}
// iPhone чи iPad, гра відкрита як встановлений застосунок (а не в Safari)
export const iosStandalone = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches);

// Вхід поштою - шестизначним кодом з листа (у листі є й посилання). Код вводиться в тій самій грі, тож
// працює і там, де посилання відкрилося б не в грі, а в браузері (встановлена гра на iPhone).
// Повертає {text, askCode}: що сказати гравцеві і чи показати поле для коду.
let pending = null;            // {email, type} - на яку пошту і яким способом надіслано код
// куди надіслано код: вікно акаунта перемальовується (Supabase повідомляє про зміну акаунта одразу після
// запиту коду), і поле для коду має лишитися на місці
export const pendingEmail = () => pending?.email ?? null;
export async function signInEmail(email) {
  lastError = null;
  email = String(email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { text: tr('Перевірте адресу пошти.') };
  if (!user) {
    // пошта вже має акаунт - одразу код для входу в нього, без нового акаунта
    let r;
    try { r = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: here(), shouldCreateUser: false } }); } catch (e) { r = { error: e }; }
    if (!r.error) return codeSent(email);
    // 422 «Signups not allowed for otp» - такого акаунта ще немає; решта (немає зв’язку, забагато листів) - справжній збій
    if (r.error.status !== 422 && !/signups? not allowed|otp_disabled/i.test(`${r.error.code} ${r.error.message}`)) return { text: tr('Не вдалося надіслати лист: ') + (r.error.message || r.error) };
    if (!await ensureUser()) return { text: tr('Немає зв’язку з сервером гри. Перевірте інтернет і спробуйте ще раз.') };
  }
  if (user.isGuest) {
    // прив’язати пошту до гостьового акаунта: прийде лист із кодом підтвердження
    const r = await sb.auth.updateUser({ email }, { emailRedirectTo: here() });
    if (!r.error) { pending = { email, type: 'email_change' }; return { text: tr('Ми надіслали код на {email}. Введіть його нижче – і ви ввійдете, зі збереженою історією.', { email }), askCode: true }; }
    if (!/already|exists|registered/i.test(r.error.message)) return { text: tr('Не вдалося надіслати лист: ') + r.error.message };
  }
  // пошта вже має акаунт - вхід у нього кодом
  const r = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: here(), shouldCreateUser: true } });
  if (r.error) return { text: tr('Не вдалося надіслати лист: ') + r.error.message };
  return codeSent(email);
}
function codeSent(email) {
  pending = { email, type: 'email' };
  return { text: tr('Ми надіслали код на {email}. Введіть його нижче, щоб увійти. Партії з цього пристрою перенесуться в акаунт.', { email }), askCode: true };
}
// код з листа; повертає текст помилки або null, якщо вхід вдався (тоді гра оновиться сама)
export async function verifyEmailCode(code) {
  code = String(code || '').replace(/\s+/g, '');
  if (!pending) return tr('Спершу введіть пошту і отримайте код.');
  if (!/^\d{6,10}$/.test(code)) return tr('Код – це цифри з листа.');
  let r;
  try { r = await sb.auth.verifyOtp({ email: pending.email, token: code, type: pending.type }); } catch (e) { r = { error: e }; }
  if (r.error) return /expired|invalid/i.test(r.error.message || '') ? tr('Код неправильний або застарів. Перевірте його або надішліть новий.') : tr('Не вдалося увійти: {error}.', { error: r.error.message || r.error });
  pending = null;
  return null;
}

// --- вихід, видалення, вивантаження ------------------------------------------------
const within = (p, ms) => Promise.race([p.then((x) => x !== false, () => false), new Promise((res) => setTimeout(res, ms, false))]);
// Донести все на сервер. Повертає, чого там іще немає ({games, train}), або null, якщо збережено все
async function saveAll(uid) {
  const left = async () => (await archive.listGames().catch(() => [])).filter((r) => r.syncedUser !== uid).length;
  let ok = await within(sync(), 10000);
  let games = await left();
  // запис міг з’явитися, поки йшла попередня синхронізація
  if (ok && games) { ok = await within(sync(), 10000); games = await left(); }
  const train = await within((async () => { await trainSync; return syncTrainStored(); })(), 10000);
  return games || !train ? { games, train: !train } : null;
}
// усе, що гра зберегла на пристрої про гравця: щоб на спільному пристрої наступний не бачив чужої історії
async function wipeDevice() {
  await archive.clearGames().catch(() => {});
  let keys = [];
  try { keys = Object.keys(localStorage).filter((k) => k.startsWith(PULL) || k.startsWith(FLOOR)); } catch { /* немає сховища */ }
  ls.del(TRAIN_KEY, NAME, 'tsh:online', 'tsh:names-hidden', ...keys);
}

// Вийти. Спершу все синхронізується; якщо щось на сервер не потрапило, нічого не стираємо й повертаємо, що саме
// ({games, train}), - вирішує гравець. force - вийти попри це. before - що зробити, поки сеанс ще діє (скасувати
// запрошення). null - вийшли.
export async function signOut({ force = false, before = null } = {}) {
  const uid = user?.id;
  if (signedIn() && !force) {
    const left = await saveAll(uid);
    if (left) return left;
  }
  await before?.();
  ls.del(SIGNED);                        // до виходу: інша вкладка побачить, що це не «сеанс закрито деінде»
  await endSession();
  await wipeDevice();
  user = null; gone = null; lastError = null; changed();
  return null;
}

// Видалити все: акаунт на сервері (і гостьовий теж) та дані на пристрої. Повертає текст помилки або null
export async function deleteAccount({ before = null } = {}) {
  if (!user && storedUser()) return tr('Немає зв’язку з сервером гри. Перевірте інтернет і спробуйте ще раз.');
  if (user) {
    await trainSync;
    await before?.();
    const { error: e } = await sb.rpc('delete_my_account');
    if (e) return tr('Не вдалося видалити акаунт: ') + e.message;
  }
  const had = !!user;
  ls.del(SIGNED);
  if (had) await endSession();
  await wipeDevice();
  user = null; gone = null; lastError = null; changed();
  return null;
}

// Стерти історію партій. Для того, хто ввійшов: everywhere - і в акаунті; інакше лише на цьому пристрої, а партії
// лишаються в акаунті (і сюди вже не повертаються). Повертає {games} - скільки партій ще не збережено в акаунті
// (тоді нічого не стерто), {error} або null
export async function clearHistory({ everywhere = false, force = false } = {}) {
  if (!signedIn()) { await archive.clearGames(); return null; }
  const uid = user.id;
  if (everywhere) {
    await syncing?.catch(() => {});
    const { error: e } = await sb.from('game_records').delete().eq('user_id', uid);
    if (e) return { error: tr('Не вдалося видалити партії з акаунта: немає зв’язку. Нічого не стерто.') };
    ls.del(PULL + uid, FLOOR + uid);
  } else {
    const left = force ? null : await saveAll(uid);
    if (left?.games) return { games: left.games };
    const seen = ls.get(PULL + uid);
    if (seen) ls.set(FLOOR + uid, seen);
  }
  await archive.clearGames();
  return null;
}

// сервер віддає щонайбільше тисячу рядків за раз - читаємо сторінками
const PAGE = 1000;
async function allRows(make, key) {
  const out = [];
  for (;;) {
    let q = make();
    if (out.length) q = q.gt(key, out[out.length - 1][key]);
    const { data, error: e } = await q.order(key, { ascending: true }).limit(PAGE);
    if (e) throw e;
    out.push(...(data || []));
    if ((data || []).length < PAGE) return out;
  }
}
const one = async (q) => { const { data, error: e } = await q; if (e) throw e; return data ?? null; };
// Усе, що гра знає про гравця, одним файлом: з сервера (якщо акаунт є) і з цього пристрою. null - сервер не відповів
export async function exportData() {
  const local = await archive.listGames().catch(() => []);
  let training = null;
  try { training = JSON.parse(ls.get(TRAIN_KEY) || 'null'); } catch { /* зіпсований запис */ }
  const device = { name: ls.get(NAME), archive: local, training };
  if (!user) return storedUser() ? null : { exportedAt: new Date().toISOString(), account: null, device };
  const id = user.id;
  try {
    const [profile, records, ratings, games, progress] = await Promise.all([
      one(sb.from('profiles').select('*').eq('id', id).maybeSingle()),
      allRows(() => sb.from('game_records').select('*').eq('user_id', id), 'id'),
      one(sb.from('ratings').select('*').eq('user_id', id)),
      allRows(() => sb.from('games').select('*').or(`white.eq.${id},black.eq.${id}`), 'id'),
      one(sb.from('training_progress').select('*').eq('user_id', id).maybeSingle()),
    ]);
    // з пристрою - лише те, чого на сервері немає
    const have = new Set(records.map((r) => r.id));
    device.archive = local.filter((r) => !have.has(r.id));
    if (progress) device.training = null;
    return {
      exportedAt: new Date().toISOString(),
      account: { id, email: user?.email ?? null, guest: !!user?.isGuest },
      profile, ratings, onlineGames: games, archive: records, training: progress, device,
    };
  } catch { return null; }
}

// --- рейтинг --------------------------------------------------------------------
export const POOL_NAME = {
  bullet: 'Куля', blitz: 'Бліц', rapid: 'Рапід',
  // класичні шахи мають окремий рейтинг (supabase/migrations/0002_classical.sql)
  'classical-bullet': 'Класика · куля', 'classical-blitz': 'Класика · бліц', 'classical-rapid': 'Класика · рапід',
};
export const TROPHY_POOLS = ['bullet', 'blitz', 'rapid'];
export const START_RATING = 500;        // так само, як типове значення в базі (0003_rating_start.sql)
export const CLASSICAL_POOLS = ['classical-bullet', 'classical-blitz', 'classical-rapid'];
export async function ratingsOf(ids) {
  ids = [...new Set(ids.filter(Boolean))];
  if (!enabled || !ids.length) return {};
  const [{ data: rs }, { data: ps }] = await Promise.all([
    sb.from('ratings').select('user_id,pool,rating,rd,games').in('user_id', ids),
    sb.from('profiles').select('id,name').in('id', ids),
  ]);
  const out = Object.fromEntries(ids.map((id) => [id, { name: '', ratings: {} }]));
  for (const p of ps || []) out[p.id].name = p.name;
  for (const r of rs || []) out[r.user_id].ratings[r.pool] = r;
  return out;
}

// --- синхронізація архіву -----------------------------------------------------
// Лише для тих, хто ввійшов: нові записи пристрою (ще не надіслані цьому акаунту) - на сервер; записи акаунта, яких
// немає на пристрої, - сюди.
let syncing = null;
// записи іншого пристрою могли з’явитися на сервері трохи пізніше за свій час - перечитуємо з запасом
const OVERLAP = 5 * 60000;
export function sync() {
  if (!enabled || !signedIn()) return Promise.resolve();
  if (!syncing) syncing = doSync().finally(() => { syncing = null; });
  return syncing;
}
async function doSync() {
  const uid = user.id;
  const local = await archive.listGames();
  const toPush = local.filter((r) => r.syncedUser !== uid);
  for (let i = 0; i < toPush.length; i += 50) {
    const chunk = toPush.slice(i, i + 50);
    const rows = chunk.map((r) => ({ user_id: uid, id: r.id, ended_at: r.endedAt, updated_at: new Date().toISOString(), record: { ...r, syncedAt: null, syncedUser: null } }));
    const { error: e } = await sb.from('game_records').upsert(rows);
    if (e) throw e;
    if (user?.id !== uid) return;
    const now = new Date().toISOString();
    for (const r of chunk) await archive.putGame({ ...r, syncedAt: now, syncedUser: uid }, { quiet: true });
  }
  if (user?.id !== uid) return;           // тим часом вийшли - чужих партій на пристрій не пишемо
  const key = PULL + uid, floor = ls.get(FLOOR + uid);
  let since = ls.get(key);
  let from = since ? new Date(Date.parse(since) - OVERLAP).toISOString() : null;
  if (floor && !(Date.parse(from) > Date.parse(floor))) from = floor;
  const have = new Set(local.map((r) => r.id));
  const now = new Date().toISOString();
  let added = 0;
  for (let first = true; ; first = false) {
    let q = sb.from('game_records').select('id,record,updated_at').eq('user_id', uid);
    // наступні сторінки - включно з межею: записи з однаковим часом могли розділитися між сторінками
    if (from) q = first ? q.gt('updated_at', from) : q.gte('updated_at', from);
    const { data, error: e } = await q.order('updated_at', { ascending: true }).limit(PAGE);
    if (e) throw e;
    if (user?.id !== uid) return;
    for (const row of data || []) {
      if (have.has(row.id)) continue;
      have.add(row.id); added++;
      await archive.putGame({ ...row.record, syncedAt: now, syncedUser: uid }, { quiet: true });
    }
    const last = data?.length ? data[data.length - 1].updated_at : null;
    if (last && !(Date.parse(last) < Date.parse(since))) since = last;
    if (!last || data.length < PAGE || last === from) break;
    from = last;
  }
  if (since) ls.set(key, since);
  if (added || toPush.length) archive.notify();
  // прогрес «Тренування» - окремо, не затримуючи архіву (статистика чекає саме на нього)
  if (!trainOwned && !trainSync) trainSync = syncTrainStored().catch(() => {}).finally(() => { trainSync = null; });
}

// --- прогрес «Тренування» ------------------------------------------------------
// Один рядок на гравця (training_progress, supabase/migrations/0004_training.sql), лише для тих, хто ввійшов. Сторінка тренування зливає
// свій стан у пам’яті (pullTrain → mergeTrain → pushTrain), сторінка гри - збережений на пристрої (syncTrainStored):
// після входу в інший акаунт прогрес з пристрою переходить туди, а при виході синхронізується і стирається.
// сторінка тренування синхронізує свій стан сама (він у неї в пам’яті), тож збережений тоді не чіпаємо
let trainOwned = false, trainSync = null;
export const ownTrain = () => { trainOwned = true; };
// стан з акаунта: об’єкт, null - його там ще немає; undefined - хмари немає або немає зв’язку
export async function pullTrain() {
  if (!enabled || !signedIn() || limitedBy) return undefined;
  const { data, error: e } = await sb.from('training_progress').select('state').eq('user_id', user.id).maybeSingle();
  if (e) return undefined;
  return data?.state ?? null;
}
export async function pushTrain(state) {
  if (!enabled || !signedIn() || limitedBy || !state) return false;
  const { error: e } = await sb.from('training_progress').upsert({ user_id: user.id, state, updated_at: new Date().toISOString() });
  return !e;
}
// повертає, чи прогрес із пристрою вже в акаунті (нічого зберігати - теж так)
async function syncTrainStored() {
  const uid = user?.id;
  let local = null;
  try { local = JSON.parse(ls.get(TRAIN_KEY) || 'null'); } catch { /* зіпсований запис */ }
  const remote = await pullTrain();
  if (remote === undefined) return blankTrain(local);
  if (remote === null && blankTrain(local)) return true;
  const merged = mergeTrain(local, remote);
  if (user?.id !== uid) return false;      // тим часом вийшли чи ввійшли в інший акаунт - чужого прогресу на пристрій не пишемо
  if (!same(merged, local)) ls.set(TRAIN_KEY, JSON.stringify(merged));
  return sameProgress(merged, remote) || pushTrain(merged);
}

// новий запис в архіві - невдовзі на сервер; з’явився зв’язок - дослати те, що не дійшло
let syncTimer = null;
archive.onChange(() => {
  if (!enabled || !signedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync().catch(() => {}), 1500);
});
if (enabled) globalThis.addEventListener?.('online', () => sync().catch(() => {}));
