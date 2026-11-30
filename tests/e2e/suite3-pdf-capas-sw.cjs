const { chromium } = require('playwright');
const path = require('path'), os = require('os');
const FX = path.join(__dirname, 'fixtures'), RAIZ = path.join(__dirname, '..', '..'), TMP = os.tmpdir();

const fs = require('fs');
const BASE = process.env.FATELESS_URL || 'http://localhost:8080/';
let ok = 0, fail = 0;
const check = (nome, cond, extra='') => { (cond ? ok++ : fail++); console.log((cond ? '  ✔ ' : '  ✘ ') + nome + (extra ? '  → ' + extra : '')); };
const novo = async (b, opts = {}) => {
  const ctx = await b.newContext({ viewport: opts.vp || { width: 420, height: 800 }, acceptDownloads: true });
  const page = await ctx.newPage(); page.erros = [];
  page.on('console', m => { if (m.type() === 'error') page.erros.push(m.text()); });
  page.on('pageerror', e => page.erros.push('PAGEERROR: ' + e.message));
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto(BASE + 'index.html'); await page.waitForTimeout(500);
  return { ctx, page };
};
const importa = async (page, arq, tipo = 'arquivo') => {
  await page.setInputFiles('#arq', arq);
  await page.waitForSelector(`#dlgTipo .opcao[data-tipo="${tipo}"]`, { state: 'visible' });
  await page.click(`#dlgTipo .opcao[data-tipo="${tipo}"]`);
  await page.waitForSelector('#carregando', { state: 'hidden', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#texto').children.length > 0, null, { timeout: 60000 });
};
const lerMeta = page => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open('fateless'); r.onsuccess = () => {
    const d = r.result, q = d.transaction('livros').objectStore('livros').getAll();
    q.onsuccess = () => { const c = d.transaction('capas').objectStore('capas').count(); c.onsuccess = () => res({ metas: q.result, nCapas: c.result }); };
  };
}));

(async () => {
  const b = await chromium.launch();

  console.log('\n[1] PDF: módulo pdf.js carregado por caminho relativo, margens removidas, hífen inteligente');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'teste.pdf'));
    const txt = await page.locator('#texto').innerText();
    check('PDF abriu (texto extraído)', txt.includes('Era uma tarde calma'), txt.slice(0, 60).replace(/\n/g, ' '));
    check('título "Capítulo Um" virou título', (await page.locator('#texto h2').allInnerTexts()).some(h => /Capítulo Um/.test(h)));
    check('cabeçalho repetido e número de página foram removidos', !txt.includes('CABECALHO REPETIDO'));
    check('"guarda-" + "chuva" manteve o hífen (o livro usa "guarda-chuva")', txt.includes('guarda-chuva') && !txt.includes('guardachuva'));
    check('"inte-" + "ressante" foi juntado', txt.includes('interessante'));
    check('sem erros de console', page.erros.length === 0, page.erros.join(' | '));
    await ctx.close();
  }

  console.log('\n[2] Capa: prefere a que dá para guardar OFFLINE; senão guarda só a URL e avisa');
  const icone = fs.readFileSync(path.join(RAIZ, 'icon-512.png'));
  const mock = async (ctx, { olCors, glCors }) => {
    await ctx.route('https://www.googleapis.com/books/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ items: [{ volumeInfo: { title: 'Dom Casmurro', authors: ['Machado de Assis'], imageLinks: { thumbnail: 'https://books.fake-google.test/capa.jpg' } } }] }) }));
    await ctx.route('https://openlibrary.org/search.json**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ docs: [{ title: 'Dom Casmurro', author_name: ['Machado de Assis'], cover_i: 123 }] }) }));
    // Sem CORS = o fetch() é barrado, mas a <img> carrega normalmente (é o que um servidor sem CORS faz)
    const img = cors => r => (!cors && r.request().resourceType() === 'fetch') ? r.abort('failed') : r.fulfill({ contentType: 'image/png', body: icone });
    await ctx.route('https://books.fake-google.test/**', img(glCors));
    await ctx.route('https://covers.openlibrary.org/**', img(olCors));
  };
  const livroTxt = path.join(TMP, 'dom.txt');
  fs.writeFileSync(livroTxt, 'Dom Casmurro\nMachado de Assis\n' + 'Uma tarde qualquer de muito tempo atrás e de muita saudade guardada. '.repeat(30) + '\n');
  {
    // Google SEM CORS (não dá para baixar), Open Library COM CORS → deve guardar o arquivo (offline)
    const { ctx, page } = await novo(b);
    await mock(ctx, { olCors: true, glCors: false });
    await importa(page, livroTxt, 'livro');
    await page.waitForTimeout(2500);
    const r = await lerMeta(page);
    check('capa foi baixada e guardada no aparelho (nCapas=1)', r.nCapas === 1 && !r.metas[0].capaUrl && r.metas[0].capaSoOnline === false, JSON.stringify({ n: r.nCapas, url: r.metas[0].capaUrl, so: r.metas[0].capaSoOnline }));
    await ctx.close();
  }
  {
    // NENHUMA com CORS → guarda só a URL e marca "só online"
    const { ctx, page } = await novo(b);
    await mock(ctx, { olCors: false, glCors: false });
    await importa(page, livroTxt, 'livro');
    await page.waitForTimeout(3000);
    const r = await lerMeta(page);
    check('sem CORS: guarda só a URL e marca capaSoOnline', r.nCapas === 0 && !!r.metas[0].capaUrl && r.metas[0].capaSoOnline === true, JSON.stringify({ n: r.nCapas, so: r.metas[0].capaSoOnline }));
    await page.click('#inicio'); await page.click('#btBiblioteca'); await page.waitForTimeout(400);
    await page.locator('.item .editar').first().click(); await page.waitForTimeout(400);
    check('janela de edição explica que a capa só aparece com internet', /só aparece com internet/.test(await page.locator('#edMsg').innerText()));
    await ctx.close();
  }

  console.log('\n[3] Compartilhar para o Fateless (share_target) e aviso de nova versão');
  {
    const { ctx, page } = await novo(b);
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated', null, { timeout: 15000 });
    await page.reload(); await page.waitForTimeout(800);       // agora a página é controlada pelo SW
    const st = await page.evaluate(async () => {
      const fd = new FormData(); fd.append('livros', new File(['Primeira linha\n\nSegunda linha do arquivo compartilhado.'], 'compartilhado.txt', { type: 'text/plain' }));
      const r = await fetch('compartilhar', { method: 'POST', body: fd, redirect: 'manual' });
      const c = await caches.open('fateless-compartilhado');
      return { tipo: r.type, guardados: (await c.keys()).length };
    });
    check('SW recebeu o POST e guardou o arquivo', st.guardados === 1, JSON.stringify(st));
    await page.goto(BASE + 'index.html?compartilhado=1'); await page.waitForTimeout(800);
    await page.waitForSelector('#dlgTipo .opcao[data-tipo="arquivo"]', { state: 'visible' });
    await page.click('#dlgTipo .opcao[data-tipo="arquivo"]');
    await page.waitForFunction(() => document.querySelector('#texto').textContent.includes('Segunda linha'), null, { timeout: 15000 });
    check('app abre e importa o arquivo compartilhado', true);
    check('URL ficou limpa (sem ?compartilhado)', !page.url().includes('compartilhado'), page.url());
    check('cache de compartilhados foi esvaziado', (await page.evaluate(async () => (await (await caches.open('fateless-compartilhado')).keys()).length)) === 0);

    // nova versão: altera o sw.js no servidor e pede update
    const swPath = path.join(RAIZ, 'sw.js'), original = fs.readFileSync(swPath, 'utf8');
    fs.writeFileSync(swPath, original + '\n// versão de teste ' + Date.now() + '\n');
    try {
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
      await page.waitForSelector('#aviso:not([hidden])', { timeout: 10000 });
      check('aparece o aviso "nova versão" com botão Atualizar', /nova versão/i.test(await page.locator('#avisoTxt').innerText()) && await page.locator('#avisoBt').isVisible());
      const navPromise = page.waitForEvent('framenavigated', { timeout: 10000 }).catch(() => null);
      await page.click('#avisoBt');
      await page.waitForFunction(async () => { const r = await navigator.serviceWorker.getRegistration(); return !r.waiting; }, null, { timeout: 10000 });
      check('Atualizar ativa a versão nova (sem waiting)', true);
    } finally { fs.writeFileSync(swPath, original); }
    await ctx.close();
  }

  await b.close();
  console.log(`\nRESULTADO: ${ok} ok, ${fail} falhas`);
})().catch(e => { console.error('ERRO NA SUITE', e); process.exit(1); });
