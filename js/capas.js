/* Fateless — capa pela internet
   1) tira do começo do livro o que parece título/autor, mais o nome do arquivo e uma frase do texto;
   2) pergunta ao Google Livros e ao Open Library;
   3) dá nota a cada resultado (quanto o título se parece com o que foi lido) e fica com o melhor.
   PRIVACIDADE: as consultas (título e a primeira frase do texto) saem do aparelho. Só acontece quando o
   arquivo é aberto como "Livro" ou quando você toca em "Buscar na web". */
import { reduzImagem } from './imagens.js';

export const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
export const tokens = s => new Set(norm(s).split(' ').filter(w => w.length > 2));

export function nomeParaBusca(n) {
  return n.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\[(][^\])]*[\])]/g, ' ').replace(/[_.]+/g, ' ').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim();
}
export function consultaValida(q) {                       // evita buscar coisas como "sla" e acabar com o livro errado
  return !/^[\d\s\W]+$/.test(q) && (tokens(q).size >= 2 || norm(q).length >= 6);
}
export function consultasDe(bl, nome) {
  const lixo = /^(cap[ií]tulo|chapter|sum[aá]rio|conte[uú]do|copyright|isbn|pref[aá]cio|[ií]ndice|dedicat|agradecimentos|todos os direitos|all rights|©)/i;
  const curtos = [];
  for (const [, tx] of bl.slice(0, 16)) {
    if (tx.length >= 3 && tx.length <= 90 && !/^[\d\s\W]+$/.test(tx) && !/[.!?…]$/.test(tx) && !lixo.test(tx)) curtos.push(tx);
    if (curtos.length >= 3) break;
  }
  const q = [];
  const add = (s, tipo = 'titulo') => {
    s = s.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (s.length >= 3 && !q.some(x => x.q.toLowerCase() === s.toLowerCase())) q.push({ q: s, tipo });
  };
  if (curtos.length >= 2) add(curtos[0] + ' ' + curtos[1]);      // título + autor (página de rosto)
  if (curtos[0]) add(curtos[0]);
  add(nomeParaBusca(nome));
  const longo = bl.find(([, tx]) => tx.length >= 80 && /[.!?]/.test(tx));
  if (longo) add('"' + longo[1].split(/\s+/).slice(0, 10).join(' ') + '"', 'frase');   // primeiras palavras do texto
  return q.slice(0, 4);
}

async function jfetch(url, ms = 8000) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(tm); }
}
async function buscaGoogle(q) {
  const d = await jfetch('https://www.googleapis.com/books/v1/volumes?maxResults=10&printType=books&q=' + encodeURIComponent(q));
  return (d.items || []).map(it => {
    const v = it.volumeInfo || {}, im = v.imageLinks || {}, u = im.thumbnail || im.smallThumbnail;
    return u ? { url: u.replace(/^http:/, 'https:').replace('&edge=curl', ''), titulo: [v.title, v.subtitle].filter(Boolean).join(' '), autores: (v.authors || []).join(' ') } : null;
  }).filter(Boolean);
}
async function buscaOpenLibrary(q) {
  const d = await jfetch('https://openlibrary.org/search.json?limit=10&fields=title,author_name,cover_i&q=' + encodeURIComponent(q));
  return (d.docs || []).filter(x => x.cover_i).map(x => ({
    url: `https://covers.openlibrary.org/b/id/${x.cover_i}-L.jpg`, titulo: x.title || '', autores: (x.author_name || []).join(' ')
  }));
}
export function pontua(consulta, c) {
  const C = tokens(consulta), T = tokens(c.titulo), A = tokens(c.autores);
  if (!T.size || !C.size) return 0;
  let dentroT = 0; for (const w of T) if (C.has(w)) dentroT++;
  let dentroC = 0; for (const w of C) if (T.has(w) || A.has(w)) dentroC++;
  return 0.65 * (dentroT / T.size) + 0.35 * (dentroC / C.size);
}
export const LIMIAR = 0.6;

// Devolve candidatas ordenadas da melhor para a pior. Com parar=true, para na primeira consulta que der um bom resultado.
export async function buscaCandidatas(consultas, { parar = false, max = 8 } = {}) {
  const vistos = new Set(), todos = [];
  for (const { q, tipo } of consultas) {
    if (tipo === 'titulo' && !consultaValida(q)) continue;
    const [g, o] = await Promise.allSettled([buscaGoogle(q), buscaOpenLibrary(q)]);
    const achados = [];
    for (const r of [g, o]) {
      (r.status === 'fulfilled' ? r.value : []).forEach((c, i) => {
        if (vistos.has(c.url)) return;
        vistos.add(c.url);
        c.nota = tipo === 'frase' ? (i === 0 ? 0.62 : 0.3) : pontua(q, c);   // busca por frase: só confia no 1º resultado
        achados.push(c);
      });
    }
    todos.push(...achados);
    if (parar && achados.some(c => c.nota >= LIMIAR)) break;
  }
  todos.sort((a, b) => b.nota - a.nota);
  return parar ? todos.filter(c => c.nota >= LIMIAR).slice(0, max) : todos.slice(0, max);
}

// Baixa a imagem para guardar no aparelho (funciona offline). Se o site não permitir (CORS), devolve null.
export async function baixaImagem(url) {
  try {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(url, { signal: ctl.signal }); clearTimeout(tm);
    if (!r.ok) return null;
    const b = await r.blob();
    if (!/^image\//.test(b.type) || b.size < 1500) return null;
    return await reduzImagem(b);
  } catch { return null; }
}
// Confere se a imagem realmente abre (e não é um quadradinho vazio)
export function imagemCarrega(url) {
  return new Promise(ok => {
    const im = new Image(); im.referrerPolicy = 'no-referrer';
    const tm = setTimeout(() => ok(false), 8000);
    im.onload = () => { clearTimeout(tm); ok(im.naturalWidth >= 60 && im.naturalHeight >= 60); };
    im.onerror = () => { clearTimeout(tm); ok(false); };
    im.src = url;
  });
}

// Escolhe a melhor capa entre as candidatas, preferindo as que dá para guardar no aparelho:
// 1) a primeira (na ordem de nota) que pode ser baixada → { blob }
// 2) senão, a primeira que ao menos abre na tela → { url } (só aparece com internet)
export async function escolheCapa(cands, { max = 6, aindaVale = () => true } = {}) {
  const lista = cands.slice(0, max);
  for (const c of lista) {
    const blob = await baixaImagem(c.url);
    if (!aindaVale()) return null;
    if (blob) return { blob };
  }
  for (const c of lista.slice(0, 3)) {
    if (await imagemCarrega(c.url)) return aindaVale() ? { url: c.url } : null;
  }
  return null;
}
