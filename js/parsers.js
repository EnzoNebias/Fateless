/* Fateless — leitura de arquivos (TXT, EPUB, PDF) e utilitários de texto.
   Tudo aqui é independente da interface: recebe bytes e devolve blocos [['h'|'p', texto], ...]. */
import { inflateRaw } from './inflate.js';
import { reduzImagem, MIMES } from './imagens.js';

/* ---------- Encoding do .txt ---------- */
// Tenta UTF-8 estrito; se o arquivo não for UTF-8 (comum em livros antigos), cai para Windows-1252.
export function decodificaTexto(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
  catch { return new TextDecoder('windows-1252').decode(u8); }
}

/* ---------- Hifens de fim de linha ----------
   "guarda-" + "chuva": junta ("guardachuva") ou mantém o hífen ("guarda-chuva")?
   Olha o resto do próprio livro: se "guarda-chuva" aparece escrito inteiro e "guardachuva" não, o hífen é do idioma. */
const PALAVRA = /[a-zà-ÿ]+(?:-[a-zà-ÿ]+)*/gi;
export function criaVocab(textos) {
  const v = new Set();
  for (const tx of textos) for (const m of tx.matchAll(PALAVRA)) v.add(m[0].toLowerCase());
  return v;
}
export function mantemHifen(esq, dir, vocab) {
  if (!vocab) return false;
  const junto = (esq + dir).toLowerCase(), comHifen = (esq + '-' + dir).toLowerCase();
  return vocab.has(comHifen) && !vocab.has(junto);
}
// txt termina em "palavra-"; prox começa com letra minúscula
export function juntaHifen(txt, prox, vocab) {
  const e = /([a-zà-ÿ]+)-$/i.exec(txt), d = /^([a-zà-ÿ]+)/i.exec(prox);
  if (e && d && mantemHifen(e[1], d[1], vocab)) return txt + prox;
  return txt.slice(0, -1) + prox;
}

/* ---------- Texto simples (.txt) ---------- */
export function paragrafos(txt) {
  txt = txt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const vocab = criaVocab([txt]);
  const temBranco = (txt.match(/\n[ \t]*\n/g) || []).length >= 3;
  const blocos = temBranco ? txt.split(/\n[ \t]*\n+/) : txt.split('\n');
  return blocos.map(b => b
      .replace(/([a-zà-ÿ]+)-[ \t]*\n[ \t]*([a-zà-ÿ]+)/g, (_, a, c) => mantemHifen(a, c, vocab) ? a + '-' + c : a + c)
      .replace(/[ \t]*\n[ \t]*/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim())
    .filter(Boolean);
}

/* ---------- Idioma (para a hifenização automática do navegador) ---------- */
const PALAVRAS_IDIOMA = {
  'pt-BR': 'de que o a e do da em um para com não uma os no se na por mais as dos como mas foi ao ele das tem seu sua ou ser quando muito nos já está eu também só pelo pela até isso ela entre era depois sem mesmo aos ter seus quem nas me esse eles estão você tinha foram essa num nem suas meu minha',
  en: 'the of and to in is that it was for on are as with his they at be this from have or by one had not but what all were when we there can an your which their said if do will each about how up out them then she many some so these would other into has more her two like him see time could no make than first been its who now people my made over did',
  es: 'de la que el en y a los se del las un por con no una su para es al lo como más pero sus le ya o este sí porque esta entre cuando muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos',
  fr: 'de la le et les des en un du une que est pour qui dans a par plus pas au sur se ne ce il sont avec ses mais comme on ou si leur y dit elle nous cette aux tout fait être deux ont son bien sans peut même',
  de: 'der die und in den von zu das mit sich des auf für ist im dem nicht ein eine als auch es an werden aus er hat daß sie nach wird bei einer um am sind noch wie einem über einen so zum war haben nur oder aber vor zur bis mehr durch man sein wurde sei',
  it: 'di e il la che in a per un è del non con le si da una i come più ma al lo dei gli ha sono suo alla della nel anche ci questo tutto essere fra loro dal cui quando molto senza sua dopo'
};
const CONJ_IDIOMA = Object.fromEntries(Object.entries(PALAVRAS_IDIOMA).map(([k, v]) => [k, new Set(v.split(' '))]));

// Adivinha o idioma pelas palavras mais comuns. Devolve um código BCP-47 (padrão: pt-BR).
export function detectaLingua(blocos) {
  let amostra = '';
  for (const [, tx] of blocos) { amostra += ' ' + tx; if (amostra.length > 30000) break; }
  const pal = amostra.toLowerCase().match(/[a-zà-ÿ]+/g) || [];
  if (pal.length < 30) return 'pt-BR';
  let melhor = 'pt-BR', nota = 0;
  for (const [k, conj] of Object.entries(CONJ_IDIOMA)) {
    let n = 0; for (const w of pal) if (conj.has(w)) n++;
    if (n > nota) { nota = n; melhor = k; }
  }
  return nota / pal.length > 0.08 ? melhor : 'pt-BR';
}
export function linguaValida(s) { return typeof s === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(s) ? s : null; }

/* ---------- EPUB (um EPUB é um ZIP de arquivos XHTML) ---------- */
export async function lerZip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
  let e = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  }
  if (e < 0) throw new Error('ZIP inválido');
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const arq = new Map();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true), comp = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    arq.set(dec.decode(u8.subarray(p + 46, p + 46 + nl)), { metodo, comp, off });
    p += 46 + nl + el + cl;
  }
  return async nome => {
    const f = arq.get(nome); if (!f) return null;
    const ini = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    const dados = u8.subarray(ini, ini + f.comp);
    if (f.metodo === 0) return dados;
    if (f.metodo !== 8) throw new Error('Compressão não suportada');
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('deflate-raw');
        return new Uint8Array(await new Response(new Blob([dados]).stream().pipeThrough(ds)).arrayBuffer());
      } catch { /* navegador sem suporte a 'deflate-raw': usa o plano B abaixo */ }
    }
    return inflateRaw(dados);
  };
}

const limpa = s => s.replace(/\s+/g, ' ').trim();
const SELETOR_BLOCO = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,div,section,pre,table';
const IGNORADOS = new Set(['SCRIPT', 'STYLE', 'SVG', 'IMG', 'NAV', 'HEAD', 'NOSCRIPT']);
const BLOCOS = new Set(['P', 'LI', 'BLOCKQUOTE', 'DIV', 'SECTION', 'PRE', 'TABLE', 'ARTICLE', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'DD', 'DT', 'TR']);
const CLASSE_TITULO = /(^|[\s_-])(chapter|chapitre|cap[ií]tulo|capitulo|title|titulo|t[ií]tulo|heading|part|parte)([\s_-]|$|\d)/i;

// Um parágrafo "de título": marcado como título pela classe ou por epub:type, e curto
function pareceTitulo(el, texto) {
  if (texto.length > 120) return false;
  const cls = el.getAttribute('class') || '', et = el.getAttribute('epub:type') || '';
  return CLASSE_TITULO.test(cls) || /\b(title|chapter|part|subtitle|ordinal)\b/.test(et);
}

// Percorre o HTML do capítulo e junta o texto em blocos. Texto solto dentro de um <div> que também
// tem filhos de bloco vira parágrafo (antes era descartado).
export function colhe(no, saida) {
  let solto = '';
  const descarrega = () => { const x = limpa(solto); if (x) saida.push(['p', x]); solto = ''; };
  for (const c of no.childNodes) {
    if (c.nodeType === 3) { solto += c.nodeValue; continue; }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName.toUpperCase();
    if (IGNORADOS.has(tag)) continue;
    if (/^H[1-6]$/.test(tag)) {
      descarrega();
      const x = limpa(c.textContent); if (x) saida.push(['h', x]);
    } else if (c.querySelector(SELETOR_BLOCO)) {
      descarrega(); colhe(c, saida);
    } else if (BLOCOS.has(tag)) {
      descarrega();
      const x = limpa(c.textContent);
      if (x) saida.push([pareceTitulo(c, x) ? 'h' : 'p', x]);
    } else solto += c.textContent;          // texto em linha (span, em, a...)
  }
  descarrega();
}

export function resolve(base, href) {
  const out = [];
  for (const s of (base + href.split('#')[0]).split('/')) {
    if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
}

// Devolve { blocos, capa, lingua } — capa é a imagem de capa do próprio EPUB (ou a primeira imagem do livro)
export async function epubParaBlocos(buf, prog, querCapa) {
  const ler = await lerZip(buf);
  const dec = new TextDecoder();
  const texto = async n => { const d = await ler(n); return d ? dec.decode(d) : null; };
  const bytes = async n => { let d = await ler(n); if (!d) { try { d = await ler(decodeURIComponent(n)); } catch {} } return d; };
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');

  const cont = await texto('META-INF/container.xml');
  if (!cont) throw new Error('EPUB sem container.xml');
  const opfPath = xml(cont).querySelector('rootfile').getAttribute('full-path');
  const opf = xml(await texto(opfPath));
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const lg = opf.getElementsByTagNameNS('*', 'language')[0];
  const lingua = linguaValida(lg && lg.textContent.trim());

  const itens = {};
  opf.querySelectorAll('manifest > item').forEach(i => {
    itens[i.getAttribute('id')] = { href: i.getAttribute('href'), props: i.getAttribute('properties') || '', tipo: i.getAttribute('media-type') || '' };
  });

  // Capa declarada pelo próprio livro
  let capaItem = null;
  if (querCapa) {
    const metaCapa = [...opf.querySelectorAll('meta')].find(m => m.getAttribute('name') === 'cover');
    if (metaCapa) capaItem = itens[metaCapa.getAttribute('content')];
    if (!capaItem || !/^image\//.test(capaItem.tipo)) capaItem = Object.values(itens).find(i => /\bcover-image\b/.test(i.props));
    if (capaItem && !/^image\//.test(capaItem.tipo)) capaItem = null;
  }
  let primeiraImg = null;        // senão: a primeira imagem que aparece no livro

  const saida = [];
  const refs = [...opf.querySelectorAll('spine > itemref')];
  let k = 0;
  for (const ref of refs) {
    prog && prog(++k, refs.length);
    const it = itens[ref.getAttribute('idref')];
    if (!it || /\bnav\b/.test(it.props)) continue;
    const caminho = resolve(base, it.href);
    let html = await texto(caminho);
    if (html == null) { try { html = await texto(decodeURIComponent(caminho)); } catch {} }
    if (html == null) continue;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (querCapa && !capaItem && !primeiraImg) {
      const el = doc.querySelector('img, image');
      const src = el && (el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href'));
      if (src && !/^(data:|https?:)/i.test(src)) primeiraImg = resolve(caminho.slice(0, caminho.lastIndexOf('/') + 1), src);
    }
    doc.querySelectorAll('br').forEach(b => b.replaceWith(' '));
    if (doc.body) colhe(doc.body, saida);
  }

  let capa = null;
  if (querCapa && (capaItem || primeiraImg)) {
    try {
      const caminho = capaItem ? resolve(base, capaItem.href) : primeiraImg;
      const dados = await bytes(caminho);
      if (dados && dados.length > 500) {
        const ext = (caminho.split('.').pop() || '').toLowerCase();
        const mime = (capaItem && capaItem.tipo) || MIMES[ext] || 'image/jpeg';
        capa = await reduzImagem(new Blob([dados], { type: mime }));
      }
    } catch (e) { console.warn('capa do EPUB', e); }
  }
  return { blocos: saida, capa, lingua };
}

/* ---------- PDF (usa pdf.js, que está junto do app e funciona offline) ---------- */
const FIM_FRASE = /[.!?…:;"”»’)\]]$/;
const LIGADURAS = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl' };
const mediana = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// Junta os pedaços de texto da página em linhas
export function linhasDaPagina(items) {
  const linhas = []; let at = null;
  for (const it of items) {
    if (!('str' in it) || it.str === '') continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    if (at && Math.abs(y - at.y) < h * 0.4) {
      if (!at.txt.endsWith(' ') && !it.str.startsWith(' ') && x - at.fim > h * 0.12) at.txt += ' ';
      at.txt += it.str; at.fim = x + it.width; at.h = Math.max(at.h, h);
    } else {
      if (at) linhas.push(at);
      at = { y, x0: x, fim: x + it.width, txt: it.str, h };
    }
  }
  if (at) linhas.push(at);
  for (const l of linhas) {
    l.txt = l.txt.replace(/[ﬁﬂﬀﬃﬄ]/g, c => LIGADURAS[c]).replace(/\s+/g, ' ').trim();
  }
  return linhas.filter(l => l.txt);
}

// Se a primeira página do PDF tem imagem, usa a página inteira (reduzida) como capa
async function capaDoPdf(pdfjs, pg) {
  const ol = await pg.getOperatorList(), O = pdfjs.OPS;
  const opsImg = [O.paintImageXObject, O.paintInlineImageXObject, O.paintImageXObjectRepeat, O.paintInlineImageXObjectGroup, O.paintJpegXObject]
    .filter(x => x !== undefined);
  if (!ol.fnArray.some(f => opsImg.includes(f))) return null;
  const v1 = pg.getViewport({ scale: 1 });
  const vp = pg.getViewport({ scale: 520 / Math.max(v1.width, v1.height) });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  await pg.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
  return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
}

// Remove números de página e cabeçalhos/rodapés que se repetem (só nas margens da página)
export function limpaMargens(paginasPdf) {
  const norm = l => l.txt.replace(/\d+/g, '#').toLowerCase();
  const soNumero = l => /^(p[áa]g(ina)?\.?\s*)?[-–—\s]*\d{1,4}[-–—\s]*$/i.test(l.txt);
  const cont = new Map();
  for (const ls of paginasPdf) {
    for (const l of ls) if (l.faixa) cont.set(norm(l), (cont.get(norm(l)) || 0) + 1);
  }
  const limite = Math.max(3, paginasPdf.length * 0.3);
  return paginasPdf.map(ls => ls.filter(l => !(l.faixa && (soNumero(l) || cont.get(norm(l)) >= limite))));
}

// Monta parágrafos a partir das linhas de cada página
export function montaParagrafos(paginasPdf) {
  const vocab = criaVocab(paginasPdf.flat().map(l => l.txt));
  const saida = []; let atual = null;
  const fecha = () => { if (atual && atual.txt.trim()) saida.push([atual.tipo, atual.txt.trim()]); atual = null; };
  for (const linhas of paginasPdf) {
    if (!linhas.length) continue;
    const medH = mediana(linhas.map(l => l.h));
    const dys = [];
    for (let i = 1; i < linhas.length; i++) {
      const d = linhas[i - 1].y - linhas[i].y;
      if (d > 0 && d < medH * 4) dys.push(d);
    }
    const lead = mediana(dys) || medH * 1.3;
    const xs = linhas.map(l => l.x0).sort((a, b) => a - b);
    const base = xs[Math.floor(xs.length * 0.25)];
    const maxW = Math.max(...linhas.map(l => l.fim - l.x0));

    linhas.forEach((l, i) => {
      const prev = i ? linhas[i - 1] : null;
      if (l.h >= medH * 1.25 && l.txt.length < 140) {            // título
        if (atual && atual.tipo === 'h' && prev && prev.h >= medH * 1.25) atual.txt += ' ' + l.txt;
        else { fecha(); atual = { tipo: 'h', txt: l.txt }; }
        return;
      }
      let novo;
      if (!atual || atual.tipo === 'h') novo = true;
      else {
        const recuo = l.x0 - base > l.h * 0.9;
        const trav = /^[—–]/.test(l.txt);
        const fimPrev = FIM_FRASE.test(atual.txt);
        if (!prev) novo = fimPrev || recuo || trav;               // 1ª linha da página: continua o parágrafo anterior?
        else novo = (prev.y - l.y) > lead * 1.45 ||
                    (fimPrev && ((prev.fim - prev.x0) < maxW * 0.85 || recuo || trav));
      }
      if (novo) { fecha(); atual = { tipo: 'p', txt: l.txt }; }
      else if (/[a-zà-ÿ]-$/i.test(atual.txt) && /^[a-zà-ÿ]/.test(l.txt)) atual.txt = juntaHifen(atual.txt, l.txt, vocab);
      else atual.txt += ' ' + l.txt;
    });
  }
  fecha();
  return saida;
}

// Devolve { blocos, capa }
export async function pdfParaBlocos(buf, prog, querCapa) {
  const pdfjs = await import(new URL('../pdf.min.mjs', import.meta.url).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../pdf.worker.min.mjs', import.meta.url).href;
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false });
  const pdf = await tarefa.promise;
  let paginasPdf = [];
  let capa = null;
  for (let n = 1; n <= pdf.numPages; n++) {
    prog && prog(n, pdf.numPages);
    const pg = await pdf.getPage(n);
    const [, vy0, , vy1] = pg.view, alt = (vy1 - vy0) || 1;
    const ls = linhasDaPagina((await pg.getTextContent()).items);
    for (const l of ls) {                      // margem superior (topo) ou inferior (base) da página?
      const r = (l.y - vy0) / alt;
      l.faixa = r > 0.9 || r < 0.1;
    }
    paginasPdf.push(ls);
    if (n === 1 && querCapa) { try { capa = await capaDoPdf(pdfjs, pg); } catch (e) { console.warn('capa do PDF', e); } }
    pg.cleanup();
  }
  await tarefa.destroy();
  paginasPdf = limpaMargens(paginasPdf);
  return { blocos: montaParagrafos(paginasPdf), capa };
}
