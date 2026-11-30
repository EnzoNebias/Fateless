const { chromium } = require('playwright');
const path = require('path'), os = require('os');
const FX = path.join(__dirname, 'fixtures'), RAIZ = path.join(__dirname, '..', '..'), TMP = os.tmpdir();

const fs = require('fs');
const BASE = process.env.FATELESS_URL || 'http://localhost:8080/';
let ok = 0, fail = 0;
const check = (nome, cond, extra='') => { (cond ? ok++ : fail++); console.log((cond ? '  ✔ ' : '  ✘ ') + nome + (extra ? '  → ' + extra : '')); };
const novo = async (b, opts = {}, init, url = 'index.html') => {
  const ctx = await b.newContext({ viewport: opts.vp || { width: 420, height: 800 }, acceptDownloads: true, serviceWorkers: opts.sw || 'allow' });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); page.erros = [];
  page.on('console', m => { if (m.type() === 'error') page.erros.push(m.text()); });
  page.on('pageerror', e => page.erros.push('PAGEERROR: ' + e.message));
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto(BASE + url); await page.waitForTimeout(500);
  return { ctx, page };
};
const importa = async (page, arq, tipo = 'arquivo') => {
  await page.setInputFiles('#arq', arq);
  await page.waitForSelector(`#dlgTipo .opcao[data-tipo="${tipo}"]`, { state: 'visible' });
  await page.click(`#dlgTipo .opcao[data-tipo="${tipo}"]`);
  await page.waitForSelector('#carregando', { state: 'hidden', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#texto').children.length > 0, null, { timeout: 60000 });
};
const pgN = async page => +(await page.locator('#pg').innerText()).split('/')[0];

(async () => {
  const b = await chromium.launch();

  console.log('\n[B] Acessibilidade e teclado na biblioteca');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'dificil.epub'));
    await page.click('#inicio'); await page.click('#btBiblioteca'); await page.waitForTimeout(400);
    const aninhado = await page.evaluate(() => [...document.querySelectorAll('[role=button] button, button button, button [role=button]')].length);
    check('nenhum botão dentro de botão / role=button', aninhado === 0, aninhado + ' encontrados');
    await page.locator('.item .editar').first().focus();
    await page.keyboard.press('Enter'); await page.waitForTimeout(400);
    check('Enter no lápis abre a EDIÇÃO', await page.locator('#dlgEdicao').isVisible());
    check('Enter no lápis NÃO abre o livro (biblioteca continua ali)', await page.locator('#biblioteca').isVisible());
    // foco preso no modal
    const dentro = async () => page.evaluate(() => !!document.activeElement.closest('#dlgEdicao'));
    let sempreDentro = await dentro();
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); sempreDentro = sempreDentro && await dentro(); }
    check('Tab (14x) nunca sai da janela de edição', sempreDentro);
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+Tab'); sempreDentro = sempreDentro && await dentro(); }
    check('Shift+Tab também fica dentro', sempreDentro);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check('Esc fecha a janela', await page.locator('#modal').isHidden());
    const foco = await page.evaluate(() => document.activeElement.className);
    check('foco volta ao lápis que abriu a janela', foco.includes('editar'), foco);
    const rotulos = await page.evaluate(() => ['#menos', '#mais', '#abreNav', '#abreConfig', '#btAbrirTopo'].map(s => !!document.querySelector(s).getAttribute('aria-label')));
    check('botões da barra têm aria-label', rotulos.every(Boolean));
    // abrir pelo teclado
    await page.locator('.item .abrir').first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(600);
    check('Enter no nome do livro abre o livro', await page.locator('#biblioteca').isHidden());
    await ctx.close();
  }

  console.log('\n[C] Backup: exportar → apagar tudo → importar');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'dificil.epub'));
    await importa(page, path.join(FX, 'utf8.txt'));
    await page.click('#abreConfig');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btExporta')]);
    const caminho = path.join(TMP, 'backup.json'); await dl.saveAs(caminho);
    const j = JSON.parse(fs.readFileSync(caminho, 'utf8'));
    check('arquivo de backup válido com 2 livros', j.fateless === 1 && j.livros.length === 2, dl.suggestedFilename());
    await ctx.close();
    // contexto novo (biblioteca vazia) + importar
    const n = await novo(b);
    await n.page.click('#abreConfig');
    await n.page.setInputFiles('#arqBackup', caminho); await n.page.waitForTimeout(800);
    const aviso = await n.page.locator('#avisoTxt').innerText();
    check('importou 2 livros novos', /2 novo/.test(aviso), aviso);
    await n.page.keyboard.press('Escape'); await n.page.click('#inicio'); await n.page.click('#btBiblioteca'); await n.page.waitForTimeout(400);
    check('biblioteca mostra os 2 livros', (await n.page.locator('.item .abrir').count()) === 2);
    await n.page.setInputFiles('#arqBackup', caminho); await n.page.waitForTimeout(100);
    await n.page.click('#inicio'); await n.page.click('#btConfig'); await n.page.setInputFiles('#arqBackup', caminho); await n.page.waitForTimeout(700);
    check('importar de novo não duplica', /0 novo/.test(await n.page.locator('#avisoTxt').innerText()), await n.page.locator('#avisoTxt').innerText());
    // arquivo inválido
    fs.writeFileSync(path.join(TMP, 'lixo.json'), '{"oi":1}');
    await n.page.setInputFiles('#arqBackup', path.join(TMP, 'lixo.json')); await n.page.waitForTimeout(500);
    check('backup inválido é recusado com mensagem', /não é um backup/.test(await n.page.locator('#avisoTxt').innerText()));
    await n.ctx.close();
  }

  console.log('\n[D] Robustez: localStorage bloqueado; navegador sem DecompressionStream');
  {
    const a = await novo(b, {}, () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('bloqueado'); } }); });
    check('app abre com localStorage bloqueado (antes quebrava tudo)', await a.page.locator('#vazio').isVisible() && a.page.erros.length === 0, a.page.erros.join('|'));
    await importa(a.page, path.join(FX, 'dificil.epub'));
    await a.page.click('#mais');
    check('ler e mudar fonte funcionam com localStorage bloqueado', (await a.page.locator('#texto').innerText()).length > 50 && a.page.erros.length === 0, a.page.erros.join('|'));
    await a.ctx.close();
    const c = await novo(b, {}, () => { delete window.DecompressionStream; });
    const tem = await c.page.evaluate(() => typeof DecompressionStream);
    await importa(c.page, path.join(FX, 'grande.epub'));
    check(`EPUB comprimido abre SEM DecompressionStream (typeof=${tem})`, (await c.page.locator('#texto').innerText()).includes('Capítulo 1:') && c.page.erros.length === 0, c.page.erros.join('|'));
    await c.ctx.close();
  }

  console.log('\n[E] Ritmo: folhear rápido não conta como leitura');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'grande.epub'));
    await page.waitForFunction(() => !document.querySelector('#pg').textContent.includes('≈'));
    // 200 viradas seguidas, sem parar
    for (let i = 0; i < 200; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    for (let i = 0; i < 200; i++) await page.keyboard.press('ArrowLeft');
    for (let i = 0; i < 200; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(1500);
    // lê o registro direto do IndexedDB
    const lidos = await page.evaluate(() => new Promise(res => {
      const r = indexedDB.open('fateless'); r.onsuccess = () => { const q = r.result.transaction('livros').objectStore('livros').getAll(); q.onsuccess = () => res(q.result[0]); };
    }));
    check('folhear 600 páginas em segundos contou ~0 caracteres lidos', (lidos.lidos || 0) < lidos.chars * 0.002, `lidos=${Math.round(lidos.lidos || 0)} de ${lidos.chars}`);
    await ctx.close();
  }

  console.log('\n[F] Pinça muda o tamanho; arrastar e soltar abre arquivo');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'dificil.epub'));
    const tam0 = await page.locator('#texto').evaluate(e => parseFloat(getComputedStyle(e).fontSize));
    await page.evaluate(() => {
      const el = document.getElementById('toque');
      const ev = (tipo, id, x, y) => el.dispatchEvent(new PointerEvent(tipo, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: 'touch' }));
      ev('pointerdown', 1, 150, 400); ev('pointerdown', 2, 250, 400);
      ev('pointermove', 1, 100, 400); ev('pointermove', 2, 300, 400);   // abre a pinça: 100px → 200px (2x)
      ev('pointerup', 1, 100, 400); ev('pointerup', 2, 300, 400);
    });
    await page.waitForTimeout(400);
    const tam1 = await page.locator('#texto').evaluate(e => parseFloat(getComputedStyle(e).fontSize));
    check('pinça de abertura aumenta a letra', tam1 > tam0, `${tam0}px → ${tam1}px`);
    await ctx.close();
    const d = await novo(b);
    await d.page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(['x'], 'foto.png', { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await d.page.waitForTimeout(300);
    check('soltar arquivo de formato errado mostra aviso', /Formato não suportado/.test(await d.page.locator('#avisoTxt').innerText()));
    await d.page.evaluate(async () => {
      const buf = await (await fetch('/utf8.txt')).arrayBuffer().catch(() => null);
    });
    await d.ctx.close();
  }

  console.log('\n[G] Offline (service worker) e tela inicial');
  {
    const { ctx, page } = await novo(b);
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated', null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    const guardados = await page.evaluate(async () => (await (await caches.open('fateless-v12')).keys()).map(r => new URL(r.url).pathname));
    check(`SW guardou ${guardados.length} arquivos (app, módulos, fonte, pdf.js)`, guardados.length >= 15, guardados.length + '');
    await ctx.setOffline(true);
    await page.reload(); await page.waitForTimeout(800);
    check('recarrega OFFLINE e a tela inicial aparece', await page.locator('#vazio').isVisible());
    await importa(page, path.join(FX, 'dificil.epub'));
    check('importa e lê OFFLINE', (await page.locator('#texto').innerText()).includes('Texto solto antes'));
    await ctx.setOffline(false);
    await ctx.close();
    const v = await novo(b);
    check('"Abrir livro" é o botão principal na tela inicial vazia', await v.page.locator('#btAbrir').evaluate(e => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)'));
    await v.page.screenshot({ path: path.join(TMP,'home2.png') });
    await v.ctx.close();
  }

  await b.close();
  console.log(`\nRESULTADO: ${ok} ok, ${fail} falhas`);
})().catch(e => { console.error('ERRO NA SUITE', e); process.exit(1); });
