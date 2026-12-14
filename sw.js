// Service worker: кэширует «оболочку» сайта, чтобы он открывался без интернета.
// Список организаций и «Мои пробы» кэшируются отдельно в localStorage (см. js/api.js).
// При изменении файлов сайта увеличьте номер версии — старый кэш удалится.

const VERSION = 'bk-v7';
const SHELL = [
  '/', '/index.html', '/css/style.css', '/config.js', '/manifest.json',
  '/js/app.js', '/js/api.js', '/js/i18n.js', '/js/ui.js', '/js/passport-draw.js',
  '/js/store.js', '/js/auth.js', '/js/account-ui.js', '/js/social.js', '/js/community-ui.js', '/js/logic/social.js', '/js/calendar-ui.js', '/js/logic/calendar.js', '/js/logic/search.js', '/js/logic/account.js',
  '/js/logic/nick.js', '/js/logic/token.js', '/js/logic/pii.js', '/js/logic/ladder.js',
  '/js/logic/recommend.js', '/js/logic/money.js', '/js/logic/passport.js',
  '/i18n/kk.json', '/i18n/ru.json',
  '/icons/sprite.svg', '/icons/logo.svg', '/icons/ornament.svg', '/icons/icon-192.png'
];

// Установка: скачиваем оболочку в кэш.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Активация: удаляем кэши старых версий.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Запросы к своим файлам: «сначала кэш, потом обновить в фоне» (stale-while-revalidate).
// На медленной сети страница открывается мгновенно из кэша, а свежая версия
// скачивается в фоне и покажется при следующем открытии.
// Запросы к Supabase и аудио (Range-запросы) не трогаем.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/demo/') || request.headers.has('range')) return;
  event.respondWith(
    caches.open(VERSION).then((cache) =>
      cache.match(request, { ignoreSearch: true }).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached || cache.match('/index.html'));
        return cached || network;
      })
    )
  );
});
