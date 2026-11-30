/* Fateless — service worker (uso offline)
   • Arquivos do app são guardados na instalação. Se um arquivo OPCIONAL falhar, o app continua instalando;
     só o index.html é obrigatório.
   • Fonte, ícones e pdf.js: servidos do cache na hora e conferidos na rede em segundo plano
     (se mudarem no servidor, a cópia é atualizada sozinha — não precisa trocar a versão do cache).
   • Páginas, CSS e JS: rede primeiro; sem internet ou rede lenta (> 4 s), usa a cópia guardada.
   • Nova versão: o app avisa e só troca quando você tocar em "Atualizar".
   • "Compartilhar para o Fateless" (share_target): guarda o arquivo recebido e abre o app.
   Suba o número em CACHE ao mudar a LISTA de arquivos (para apagar o cache antigo). */
const CACHE = 'fateless-v12';
const CACHE_COMPARTILHADO = 'fateless-compartilhado';
const OBRIGATORIOS = ['./', './index.html'];
const OPCIONAIS = [
  './app.css', './manifest.webmanifest',
  './js/app.js', './js/parsers.js', './js/capas.js', './js/db.js', './js/backup.js', './js/imagens.js', './js/inflate.js',
  './icon-192.png', './icon-512.png', './Gelasio-Regular.ttf', './pdf.min.mjs', './pdf.worker.min.mjs'
];
const PESADOS = /\.(ttf|mjs|png)$/;   // arquivos grandes que quase nunca mudam

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const baixa = u => c.add(new Request(u, { cache: 'reload' }));   // 'reload' ignora o cache HTTP do navegador
    await Promise.all(OBRIGATORIOS.map(baixa));                      // se falhar, a instalação falha (e tenta de novo depois)
    const r = await Promise.allSettled(OPCIONAIS.map(baixa));
    r.forEach((x, i) => { if (x.status === 'rejected') console.warn('[sw] não guardei', OPCIONAIS[i], x.reason); });
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_COMPARTILHADO).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// O app pede a troca de versão quando você toca em "Atualizar"
self.addEventListener('message', e => { if (e.data === 'pular') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);

  // Arquivos enviados pelo "Compartilhar" do sistema
  if (req.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartilhar')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData();
        const c = await caches.open(CACHE_COMPARTILHADO);
        let i = 0;
        for (const f of fd.getAll('livros')) {
          if (!(f instanceof File)) continue;
          await c.put(`./compartilhado/${i++}/${encodeURIComponent(f.name)}`, new Response(f, {
            headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nome': encodeURIComponent(f.name), 'X-Mod': String(f.lastModified) }
          }));
        }
      } catch (err) { console.warn('[sw] compartilhar', err); }
      return Response.redirect(new URL('./?compartilhado=1', self.registration.scope).href, 303);
    })());
    return;
  }

  if (req.method !== 'GET' || url.origin !== location.origin) return;

  if (PESADOS.test(url.pathname)) {                                  // cache primeiro + confere na rede por trás
    e.respondWith((async () => {
      const guardado = await caches.match(req);
      const atualiza = fetch(req, { cache: 'no-cache' }).then(async r => {
        if (r && r.ok) { const c = await caches.open(CACHE); await c.put(req, r.clone()); }
        return r;
      }).catch(() => null);
      if (guardado) { e.waitUntil(atualiza); return guardado; }
      return (await atualiza) || Response.error();
    })());
    return;
  }

  // Páginas, CSS e JS: rede primeiro; sem internet ou rede lenta (> 4 s), usa a cópia guardada.
  e.respondWith((async () => {
    const guardada = () => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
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
