/* Fateless — backup da biblioteca (exportar / importar)
   Formato: um JSON { fateless: 1, exportado, livros: [{ meta, conteudo, capa(dataURL|null) }] }.
   Um backup serve para trocar de aparelho ou se proteger de o navegador apagar os dados. */
import { lojaLivros, conteudo, capas } from './db.js';

const CAMPOS_NUM = ['tamanho', 'criado', 'ultimo', 'pos', 'pag', 'total', 'pct', 'tempo', 'lidos', 'chars'];
const CAMPOS_TXT = ['id', 'nome', 'tipo', 'formato', 'chave', 'origemCapa', 'lingua'];

const blobParaDataUrl = b => new Promise((ok, err) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => err(r.error); r.readAsDataURL(b); });

// Copia só os campos conhecidos (um backup editado à mão não pode injetar campos estranhos)
export function limpaMeta(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || typeof x.nome !== 'string') return null;
  const m = {};
  for (const c of CAMPOS_TXT) if (typeof x[c] === 'string') m[c] = x[c].slice(0, 300);
  for (const c of CAMPOS_NUM) if (Number.isFinite(x[c])) m[c] = x[c];
  m.tipo = ['livro', 'arquivo', 'outro'].includes(m.tipo) ? m.tipo : 'livro';
  m.capaUrl = typeof x.capaUrl === 'string' && /^https:\/\//.test(x.capaUrl) ? x.capaUrl.slice(0, 1000) : null;
  m.capaSoOnline = !!m.capaUrl;
  m.consultas = Array.isArray(x.consultas)
    ? x.consultas.filter(q => q && typeof q.q === 'string').slice(0, 4).map(q => ({ q: q.q.slice(0, 160), tipo: q.tipo === 'frase' ? 'frase' : 'titulo' }))
    : [];
  return m;
}
export function limpaBlocos(b) {
  if (!Array.isArray(b)) return null;
  const r = [];
  for (const x of b) if (Array.isArray(x) && typeof x[1] === 'string') r.push([x[0] === 'h' ? 'h' : 'p', x[1]]);
  return r.length ? r : null;
}

export async function exportaBiblioteca(metas) {
  const partes = [`{"fateless":1,"exportado":${JSON.stringify(new Date().toISOString())},"livros":[`];
  let primeiro = true;
  for (const m of metas.values()) {
    const bl = await conteudo.get(m.id);
    if (!bl || !bl.length) continue;               // sem texto guardado não há o que salvar
    let capa = null;
    try { const b = await capas.get(m.id); if (b) capa = await blobParaDataUrl(b); } catch {}
    partes.push((primeiro ? '' : ',') + JSON.stringify({ meta: m, conteudo: bl, capa }));
    primeiro = false;
  }
  partes.push(']}');
  return new Blob(partes, { type: 'application/json' });
}

// Junta o backup à biblioteca atual. Se o livro já existe, vale o registro mais recente.
// Devolve { novos, atualizados, ignorados }.
export async function importaBiblioteca(arquivo, metas) {
  let dados;
  try { dados = JSON.parse(await arquivo.text()); } catch { throw new Error('Este arquivo não é um backup do Fateless.'); }
  if (!dados || dados.fateless !== 1 || !Array.isArray(dados.livros)) throw new Error('Este arquivo não é um backup do Fateless.');
  const r = { novos: 0, atualizados: 0, ignorados: 0 };
  for (const it of dados.livros) {
    const m = limpaMeta(it && it.meta), bl = limpaBlocos(it && it.conteudo);
    if (!m || !bl) { r.ignorados++; continue; }
    const mesmoArquivo = [...metas.values()].find(x => x.chave && x.chave === m.chave && x.id !== m.id);
    if (mesmoArquivo) { r.ignorados++; continue; }
    const atual = metas.get(m.id);
    if (atual && (atual.ultimo || 0) >= (m.ultimo || 0)) { r.ignorados++; continue; }
    await conteudo.put(m.id, bl);
    if (typeof it.capa === 'string' && it.capa.startsWith('data:image/')) {
      try { await capas.put(m.id, await (await fetch(it.capa)).blob()); } catch {}
    }
    await lojaLivros.put(m);
    metas.set(m.id, m);
    atual ? r.atualizados++ : r.novos++;
  }
  return r;
}
