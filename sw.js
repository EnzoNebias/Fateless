const CACHE = 'fateless-v11';
const ARQUIVOS = [
  './', './index.html', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './Bookerly-Regular.ttf',
  './pdf.min.mjs', './pdf.worker.min.mjs'
];
const PESADOS = /\.(ttf|mjs|png)$/;   // arquivos grandes que quase nunca mudam: vêm direto do cache

self.addEventListener('install', e => {
  // cache:'reload' ignora o cache do navegador e baixa a versão mais recente de cada arquivo
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  if (PESADOS.test(new URL(req.url).pathname)) {                       // fonte, pdf.js, ícones: cache primeiro
    e.respondWith(caches.match(req).then(r => r || fetch(req)));
    return;
  }

  // Páginas e configurações: rede primeiro (atualizações chegam sem trocar a versão do cache);
  // sem internet ou rede lenta (>4 s), usa a cópia guardada.
  e.respondWith((async () => {
    const guardada = () => caches.match(req).then(r => r || caches.match('./index.html'));
    try {
      const resp = await Promise.race([
        fetch(req),
        new Promise((_, rej) => setTimeout(() => rej(new Error('lento')), 4000))
      ]);
      if (resp && resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
      return resp;
    } catch {
      return (await guardada()) || Response.error();
    }
  })());
});
