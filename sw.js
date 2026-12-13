// Сервіс-воркер: гра відкривається й без мережі.
// Свої файли - спершу з мережі (щоб оновлення приходили одразу), без мережі - з кешу.
// Шрифти Google - з кешу, бо вони не змінюються. Запити до посередника ntfy.sh не чіпаємо.
const CACHE = 'trofei-e2e3a8e34226';
const FONTS = 'fonts-trofei';
const FILES = ["./","./index.html","./en/index.html","./app.js?v=e2e3a8e34226","./worker.js?v=e2e3a8e34226","./online.js?v=e2e3a8e34226","./cloud.js?v=e2e3a8e34226","./share.js?v=e2e3a8e34226","./social.js?v=e2e3a8e34226","./mp4-muxer.js?v=e2e3a8e34226","./mp4-muxer-LICENSE.txt","./native.js?v=e2e3a8e34226","./cloud-config.js?v=e2e3a8e34226","./privacy.html","./terms.html","./delete-account.html","./licenses.html","./i18n.js?v=e2e3a8e34226","./lang-en.js?v=e2e3a8e34226","./en/privacy.html","./en/terms.html","./en/delete-account.html","./en/licenses.html","./faq.html","./en/faq.html","./OFL.txt","./LICENSE-APACHE-2.0.txt","./supabase.js?v=e2e3a8e34226","./supabase-LICENSE.txt","./core.js?v=e2e3a8e34226","./eval.js?v=e2e3a8e34226","./engine.js?v=e2e3a8e34226","./levels.js?v=e2e3a8e34226","./level-table.js?v=e2e3a8e34226","./history.js?v=e2e3a8e34226","./human.js?v=e2e3a8e34226","./bookkey.js?v=e2e3a8e34226","./book.js?v=e2e3a8e34226","./archivo-latin.woff2","./install.js?v=e2e3a8e34226","./manifest.webmanifest","./google-play-badge.png","./google-play-badge-en.png","./favicon.ico","./favicon-48.png","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./apple-touch-icon.png"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('trofei-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // саму сторінку завжди перепитуємо в сервера (повз кеш браузера) - так оновлення приходять одразу
    const page = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
    e.respondWith((page ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req))
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      // без мережі - зі сховища; сторінки, якої там немає, - головна сторінка тією ж мовою
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match(url.pathname.startsWith('/en/') ? './en/index.html' : './index.html'))));
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      c.put(req, res.clone());
      return res;
    }));
  }
});
