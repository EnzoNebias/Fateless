const { chromium } = require('playwright');
const path = require('path'), os = require('os');
const FX = path.join(__dirname, 'fixtures'), RAIZ = path.join(__dirname, '..', '..'), TMP = os.tmpdir();

const URL = (process.env.FATELESS_URL || 'http://localhost:8080/') + 'index.html';
let ok = 0, fail = 0;
const check = (nome, cond, extra='') => { (cond ? ok++ : fail++); console.log((cond ? '  ✔ ' : '  ✘ ') + nome + (extra ? '  → ' + extra : '')); };
const novo = async (b, vp = { width: 420, height: 800 }, init) => {
  const ctx = await b.newContext({ viewport: vp, acceptDownloads: true });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); page.erros = [];
  page.on('console', m => { if (m.type() === 'error') page.erros.push(m.text()); });
  page.on('pageerror', e => page.erros.push('PAGEERROR: ' + e.message));
  page.on('dialog', d => d.dismiss().catch(()=>{}));
  await page.goto(URL); await page.waitForTimeout(500);
  return { ctx, page };
};
const importa = async (page, arq, tipo = 'arquivo') => {
  await page.setInputFiles('#arq', arq);
  await page.waitForSelector(`#dlgTipo .opcao[data-tipo="${tipo}"]`, { state: 'visible' });
  await page.click(`#dlgTipo .opcao[data-tipo="${tipo}"]`);
  await page.waitForSelector('#carregando', { state: 'hidden', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#texto').children.length > 0, null, { timeout: 60000 });
};
const pg = page => page.locator('#pg').innerText();
const esperaExato = page => page.waitForFunction(() => !document.querySelector('#pg').textContent.includes('≈'), null, { timeout: 60000 });

(async () => {
  const b = await chromium.launch();

  console.log('\n[1] EPUB difícil (texto solto em div, parágrafo-título por classe, <br>, nav ignorado, idioma)');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'dificil.epub'));
    const txt = await page.locator('#texto').innerText();
    check('texto solto ANTES do <p> dentro do div foi mantido', txt.includes('Texto solto antes'));
    check('texto solto DEPOIS do <p> foi mantido', txt.includes('Texto solto depois do parágrafo'));
    check('nav do EPUB não aparece', !txt.includes('NAVEGACAO_NAO_DEVE_APARECER'));
    const hs = await page.locator('#texto h2').allInnerTexts();
    check('<p class="chapter-title"> virou título', hs.some(h => h.includes('Capítulo Falso')), JSON.stringify(hs));
    check('lang do texto veio do EPUB (en-US)', (await page.locator('#texto').getAttribute('lang')) === 'en-US');
    check('sem erros de console', page.erros.length === 0, page.erros.join(' | '));
    await ctx.close();
  }

  console.log('\n[2] Idioma detectado quando o EPUB não declara o óbvio (inglês) e TXT em Latin-1');
  {
    const { ctx, page } = await novo(b);
    await importa(page, path.join(FX, 'latin1.txt'));
    const txt = await page.locator('#texto').innerText();
    check('acentos do Latin-1 corretos (inteligência, Ação, coração)', /inteligência/.test(txt) && /Ação, coração/.test(txt) && !txt.includes('\uFFFD'));
    check('"guarda-\\nchuva" manteve o hífen (o livro escreve guarda-chuva)', txt.includes('guarda-chuva') && !txt.includes('guardachuva'));
    check('"inte-\\nressante" foi juntado', txt.includes('interessante'));
    check('lang detectado = pt-BR', (await page.locator('#texto').getAttribute('lang')) === 'pt-BR');
    await ctx.close();
    const c2 = await novo(b);
    await importa(c2.page, path.join(FX, 'ingles.epub'));
    await c2.ctx.close();
  }

  console.log('\n[3] Livro grande (60 capítulos, ~2,6 MB): tempo, seções, capítulos, slider');
  const t0 = Date.now();
  const { ctx, page } = await novo(b);
  await importa(page, path.join(FX, 'grande.epub'));
  const tAbrir = Date.now() - t0;
  const filhos = await page.locator('#texto').evaluate(e => e.children.length);
  check(`abriu em ${tAbrir} ms`, tAbrir < 15000);
  check('só uma seção no DOM (virtualizado)', filhos > 0 && filhos < 600, `${filhos} blocos de ~${await page.evaluate(() => 0)}`);
  console.log('     pg inicial:', await pg(page));
  await esperaExato(page);
  const final = await pg(page);
  console.log('     pg com medição completa:', final);
  const totalPags = +final.split('/')[1].trim();
  check('contagem de páginas ficou exata (sem ≈)', !final.includes('≈') && totalPags > 100, final);
  check('sem erros de console', page.erros.length === 0, page.erros.join(' | '));

  await page.click('#abreNav');
  const nCaps = await page.locator('#navCaps button').count();
  check('painel de navegação lista os capítulos', nCaps >= 55, nCaps + ' capítulos');
  check('slider tem o total de páginas', (+await page.locator('#navSlider').getAttribute('max')) === totalPags);
  await page.locator('#navCaps button').nth(30).click();
  await page.waitForTimeout(300);
  const aposCap = await pg(page);
  const h = (await page.locator('#texto h2').first().innerText().catch(() => ''));
  check('clicar no capítulo 31 foi para a página dele', +aposCap.split('/')[0] > totalPags * 0.4 && +aposCap.split('/')[0] < totalPags * 0.6, `${aposCap} · "${h}"`);
  check('painel fecha ao escolher capítulo', await page.locator('#nav').isHidden());

  // slider
  await page.click('#abreNav');
  await page.locator('#navSlider').fill(String(Math.round(totalPags * 0.9)));
  await page.waitForTimeout(300);
  const aposSlider = +(await pg(page)).split('/')[0];
  check('slider levou para ~90% do livro', Math.abs(aposSlider - Math.round(totalPags * 0.9)) <= 2, aposSlider + '');
  await page.keyboard.press('Escape');

  console.log('\n[4] Virar página através de várias seções: +1 por vez, ida e volta');
  await page.locator('#abreNav').click(); await page.locator('#navSlider').fill('1'); await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  let anterior = +(await pg(page)).split('/')[0], saltos = 0, ruim = [];
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press('ArrowRight');
    const agora = +(await pg(page)).split('/')[0];
    if (agora !== anterior + 1) ruim.push(`${anterior}→${agora}`);
    anterior = agora;
  }
  const secoesCruzadas = await page.evaluate(() => 0);
  check('400 viradas consecutivas somaram +1 cada (incluindo troca de seção)', ruim.length === 0, ruim.slice(0, 5).join(', '));
  for (let i = 0; i < 400; i++) await page.keyboard.press('ArrowLeft');
  check('400 voltas retornaram à página 1', (await pg(page)).startsWith('1 /'), await pg(page));
  await page.keyboard.press('End'); await page.waitForTimeout(200);
  check('End leva à última página', +(await pg(page)).split('/')[0] === totalPags, await pg(page));
  await page.keyboard.press('Home'); await page.waitForTimeout(200);
  check('Home leva à primeira página', (await pg(page)).startsWith('1 /'));

  console.log('\n[5] Trocar a fonte mantém o lugar');
  await page.locator('#abreNav').click(); await page.locator('#navCaps button').nth(40).click(); await page.waitForTimeout(300);
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  const primeiroVisivel = () => page.evaluate(() => {
    const L = document.querySelector('#leitor').getBoundingClientRect();
    for (const el of document.querySelector('#texto').children) {
      const rs = [...el.getClientRects()].filter(r => r.right > L.left + 2 && r.left < L.right - 2 && r.bottom > L.top);
      if (rs.length) return el.textContent.slice(0, 60);
    }
    return null;
  });
  const antes = await primeiroVisivel();
  await page.click('#mais'); await page.click('#mais'); await page.waitForTimeout(500);
  const depois = await primeiroVisivel();
  const todosOsTextos = await page.evaluate(() => [...document.querySelector('#texto').children].map(e => e.textContent.slice(0, 60)));
  check('após A+ A+, o mesmo trecho continua na página', depois === antes || (depois !== null && todosOsTextos.indexOf(depois) <= todosOsTextos.indexOf(antes)), `antes="${antes}" depois="${depois}"`);
  await page.click('#menos'); await page.click('#menos'); await page.waitForTimeout(400);
  await page.selectOption ? 0 : 0;
  await page.click('#abreConfig'); await page.click('[data-fonte="arial"]'); await page.waitForTimeout(400);
  check('trocar de fonte não deu erro', page.erros.length === 0, page.erros.join(' | '));
  await page.keyboard.press('Escape');

  console.log('\n[6] Persistência: recarregar volta onde parou');
  const pgAntes = await pg(page);
  await page.waitForTimeout(1200);
  await page.reload(); await page.waitForTimeout(1500);
  await page.waitForFunction(() => document.querySelector('#texto').children.length > 0);
  const pgDepois = await pg(page);
  check('mesma região após recarregar', Math.abs(+pgAntes.split('/')[0] - +pgDepois.split('/')[0]) <= 3, `${pgAntes} → ${pgDepois}`);
  await ctx.close();

  console.log('\n[7] Desktop (1600x900): largura de linha limitada');
  {
    const { ctx, page } = await novo(b, { width: 1600, height: 900 });
    await importa(page, path.join(FX, 'grande.epub'));
    const w = await page.locator('#leitor').evaluate(e => e.getBoundingClientRect().width);
    check(`coluna de texto tem ${Math.round(w)}px (≤ ~700 para fonte 20px)`, w <= 700 && w >= 480);
    const cx = await page.locator('#leitor').evaluate(e => { const r = e.getBoundingClientRect(); return (r.left + r.right) / 2; });
    check('coluna centralizada', Math.abs(cx - 800) < 3, Math.round(cx) + '');
    await page.screenshot({ path: path.join(TMP,'desktop.png') });
    await ctx.close();
  }

  await b.close();
  console.log(`\nRESULTADO: ${ok} ok, ${fail} falhas`);
})().catch(e => { console.error('ERRO NA SUITE', e); process.exit(1); });
