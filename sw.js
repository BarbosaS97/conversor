// Service worker: deixa o app instalável e abrir mais rápido.
// - Arquivos do próprio app: rede primeiro (sempre pega a versão nova), cache se estiver sem internet.
// - Bibliotecas de CDN (supabase-js, pdf.js, fontes): cache primeiro.
// - Banco (Supabase) e qualquer outra coisa: nunca passa pelo cache.
const VERSAO = 'v43';
const CACHE = 'folhas-' + VERSAO;
const CDNS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const BASICO = ['./', 'index.html', 'css/style.css?v=43', 'js/config.js?v=43', 'js/parser.js?v=43', 'js/txt.js?v=43', 'js/folha.js?v=43', 'js/planilha.js?v=43', 'js/recesso.js?v=43', 'js/app.js?v=43',
  'manifest.webmanifest', 'img/sede-1.jpg', 'img/sede-2.jpg', 'img/sede-3.webp', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon.ico'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICO)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('folhas-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(fetch(req.url, { cache: 'no-cache' }).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((ch) => ch.put(req, c)); } return r; })
      .catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
  } else if (CDNS.includes(url.hostname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(CACHE).then((ch) => ch.put(req, c)); } return r; })));
  }
});
