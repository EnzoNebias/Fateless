/* Fateless — interface e estado do app.
   Os módulos ao lado fazem o trabalho "puro": db.js (armazenamento), parsers.js (TXT/EPUB/PDF),
   capas.js (busca de capas), backup.js (exportar/importar), imagens.js, inflate.js. */
import { lojaLivros, kv, conteudo, capas, protegeArmazenamento, estadoArmazenamento } from './db.js';
import { reduzImagem } from './imagens.js';
import { decodificaTexto, paragrafos, epubParaBlocos, pdfParaBlocos, detectaLingua } from './parsers.js';
import { consultasDe, buscaCandidatas, baixaImagem, escolheCapa } from './capas.js';
import { exportaBiblioteca, importaBiblioteca } from './backup.js';

const $ = id => document.getElementById(id);
const leitor = $('leitor'), t = $('texto'), topo = $('topo'), medidor = $('medidor');

// localStorage pode estar bloqueado (modo privado, política do navegador): nunca deixa isso derrubar o app
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch {} }
};
let tam = Math.min(40, Math.max(12, +ls.get('tam') || 20));

/* ---------- Aviso rápido ---------- */
let avisoTm;
function avisa(msg, acao, ms = 6000) {
  clearTimeout(avisoTm);
  $('avisoTxt').textContent = msg;
  const b = $('avisoBt');
  if (acao) { b.hidden = false; b.textContent = acao.rotulo; b.onclick = () => { $('aviso').hidden = true; acao.fn(); }; }
  else { b.hidden = true; b.onclick = null; }
  $('aviso').hidden = false;
  if (ms) avisoTm = setTimeout(() => { $('aviso').hidden = true; }, ms);
}

/* ---------- Ícones ---------- */
const ICONES = {
  lapis: '<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>',
  livro: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  arquivo: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  mais: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  voltar: '<polyline points="15 18 9 12 15 6"/>'
};
const icone = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[n]}</svg>`;
$('bibVoltar').innerHTML = icone('voltar', 20);

/* ---------- Preferências: tema e fonte ---------- */
const FONTES = {
  gelasio: "'Gelasio',Georgia,'Times New Roman',serif",
  times: "'Times New Roman',Times,'Liberation Serif',serif",
  arial: "Arial,Helvetica,'Liberation Sans',sans-serif",
  sans: "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif"
};
let tema = ls.get('tema') === 'escuro' ? 'escuro' : 'claro';
let fonte = FONTES[ls.get('fonte')] ? ls.get('fonte') : 'gelasio';     // quem usava 'bookerly' passa para a Gelasio

const metas = new Map();         // id → registro do livro (cópia em memória)
let atualId = null;              // livro aberto agora
let ultimoId = null;             // livro lido por último ("Continuar leitura")
const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
function recalculaUltimo() {
  let melhor = null;
  for (const m of metas.values()) if (!melhor || (m.ultimo || 0) > (melhor.ultimo || 0)) melhor = m;
  ultimoId = melhor ? melhor.id : null;
}

/* ---------- Capa pela internet (parte que mexe nos livros) ---------- */
async function buscaCapaAuto(id) {
  const m0 = metas.get(id); if (!m0 || !m0.consultas || !m0.consultas.length) return;
  const cands = await buscaCandidatas(m0.consultas, { parar: true });
  if (!cands.length) return;
  // o livro pode ter sido apagado, ou você pode ter escolhido uma capa enquanto isso
  const r = await escolheCapa(cands, { aindaVale: () => { const m = metas.get(id); return !!m && !m.origemCapa; } });
  const m = metas.get(id);
  if (!r || !m || m.origemCapa) return;
  if (r.blob) { await capas.put(id, r.blob); m.capaUrl = null; m.capaSoOnline = false; }
  else { m.capaUrl = r.url; m.capaSoOnline = true; }
  m.origemCapa = 'web';
  await lojaLivros.put(m);
  if (!$('biblioteca').hidden) renderBiblioteca();
}

/* ---------- Capas na tela ---------- */
const urlsBib = [], urlsEd = [];
function blobUrl(b, lista) { const u = URL.createObjectURL(b); lista.push(u); return u; }
function limpaUrls(lista) { lista.forEach(u => URL.revokeObjectURL(u)); lista.length = 0; }
const hash = s => [...(s || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function pintaSemCapa(arte, m) {
  const h = hash(m.nome) % 360;
  const d = document.createElement('div');
  d.className = 'semcapa';
  d.style.background = `linear-gradient(145deg,hsl(${h} 32% 38%),hsl(${(h + 35) % 360} 30% 26%))`;
  d.innerHTML = icone(m.tipo === 'arquivo' ? 'arquivo' : m.tipo === 'outro' ? 'doc' : 'livro', 40);
  arte.replaceChildren(d);
}
// capa: { blob } | { url } | null
function pintaCapa(arte, capa, m, lista) {
  const src = capa && capa.blob ? blobUrl(capa.blob, lista) : capa && capa.url ? capa.url : null;
  if (!src) { pintaSemCapa(arte, m); return; }
  const fundo = new Image(), frente = new Image();
  fundo.className = 'fundo'; frente.className = 'frente';
  for (const im of [fundo, frente]) { im.alt = ''; im.referrerPolicy = 'no-referrer'; im.src = src; }
  frente.onerror = () => pintaSemCapa(arte, m);    // sem internet e sem cópia guardada: mostra o quadrado padrão
  arte.replaceChildren(fundo, frente);
}

/* ---------- Biblioteca ---------- */
function cartaoNovo() {
  const it = document.createElement('div');
  it.className = 'item';
  const q = document.createElement('button'); q.type = 'button'; q.className = 'quad novo';
  q.setAttribute('aria-label', 'Abrir arquivo'); q.innerHTML = icone('mais', 40);
  const n = document.createElement('div'); n.className = 'nome'; n.textContent = 'Abrir arquivo';
  const abrir = () => $('arq').click();
  q.onclick = abrir; n.onclick = abrir;
  it.append(q, n);
  return it;
}
function fmtDur(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'menos de 1 min';
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
// Ritmo médio de leitura (caracteres por minuto) somando todos os livros
function ritmoGeral() {
  let ch = 0, ms = 0;
  for (const m of metas.values()) if (m.lidos > 0 && m.tempo > 0) { ch += m.lidos; ms += m.tempo; }
  return ms >= 120000 && ch > 0 ? ch / (ms / 60000) : 0;
}
function textoTempo(m, ritmo) {
  let x = 'Lido: ' + (m.tempo >= 1000 ? fmtDur(m.tempo) : '0 min');
  if (ritmo && m.chars && (m.pct || 0) < 100 && m.pag) {
    x += ' · ≈ ' + fmtDur(m.chars * (1 - (m.pct || 0) / 100) / ritmo * 60000) + ' restantes';
  }
  return x;
}
function textoProgresso(m) {
  return m.pag ? `Pág. ${m.pag} de ${m.total} · ${m.pct || 0}%` : 'Não iniciado';
}
// O cartão é uma <div>; quem abre o livro é o botão com o nome (acessível por teclado) e a capa (conveniência do mouse/toque).
// O lápis é um botão separado: assim não há botão dentro de botão e o Enter no lápis não abre o livro.
function cartao(m, blob, ritmo) {
  const it = document.createElement('div');
  it.className = 'item'; it.dataset.id = m.id;
  const quad = document.createElement('div'); quad.className = 'quad';
  const arte = document.createElement('div'); arte.className = 'arte';
  pintaCapa(arte, blob ? { blob } : m.capaUrl ? { url: m.capaUrl } : null, m, urlsBib);
  const bt = document.createElement('button');
  bt.type = 'button'; bt.className = 'editar'; bt.setAttribute('aria-label', 'Editar ' + m.nome); bt.title = 'Editar'; bt.innerHTML = icone('lapis', 17);
  bt.onclick = e => { e.stopPropagation(); editaLivro(m.id); };
  quad.append(arte, bt);
  quad.onclick = () => abreLivro(m.id);
  const ab = document.createElement('button'); ab.type = 'button'; ab.className = 'abrir';
  ab.setAttribute('aria-label', `Abrir ${m.nome}. ${textoProgresso(m)}`);
  const nome = document.createElement('div'); nome.className = 'nome'; nome.textContent = m.nome;
  const prog = document.createElement('div'); prog.className = 'prog'; prog.textContent = textoProgresso(m);
  const tp = document.createElement('div'); tp.className = 'tempo'; tp.textContent = textoTempo(m, ritmo);
  ab.append(nome, prog, tp);
  ab.onclick = () => abreLivro(m.id);
  it.append(quad, ab);
  return it;
}
async function renderBiblioteca() {
  limpaUrls(urlsBib);
  let mapa = new Map();
  try { mapa = await capas.todas(); } catch {}
  const lista = [...metas.values()].sort((a, b) => (b.ultimo || 0) - (a.ultimo || 0));
  const frag = document.createDocumentFragment();
  frag.append(cartaoNovo());
  const ritmo = ritmoGeral();
  for (const m of lista) frag.append(cartao(m, mapa.get(m.id), ritmo));
  let tot = 0; for (const m of lista) tot += m.tempo || 0;
  const rs = $('resumo');
  rs.hidden = !tot;
  rs.textContent = `Tempo total de leitura: ${fmtDur(tot)}` + (ritmo ? ` · ritmo médio ≈ ${Math.round(ritmo / 6)} palavras/min` : '');
  $('grade').replaceChildren(frag);
  $('bibVazia').hidden = lista.length > 0;
}

/* ---------- Janelas (tipo do arquivo e edição) ---------- */
let modalCancela = null, modalFundo = false, focoAntes = null;
const FOCAVEIS = 'button:not([disabled]),input:not([type=file]):not([disabled]),[tabindex]:not([tabindex="-1"])';
const visivel = el => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
function abreModal(qual) {
  focoAntes = document.activeElement;
  $('modal').hidden = false;
  for (const c of document.querySelectorAll('#modal .cartao')) c.hidden = c.id !== qual;
  const primeiro = [...$(qual).querySelectorAll(FOCAVEIS)].find(visivel);
  if (primeiro) primeiro.focus();
}
function fechaModal() {
  $('modal').hidden = true; modalCancela = null; modalFundo = false; limpaUrls(urlsEd);
  if (focoAntes && document.contains(focoAntes) && focoAntes.focus) { try { focoAntes.focus(); } catch {} }
  focoAntes = null;
}
// Mantém o Tab dentro da janela aberta
function prendeFoco(e) {
  if (e.key !== 'Tab' || $('modal').hidden) return;
  const cartaoAberto = [...document.querySelectorAll('#modal .cartao')].find(c => !c.hidden);
  if (!cartaoAberto) return;
  const itens = [...cartaoAberto.querySelectorAll(FOCAVEIS)].filter(visivel);
  if (!itens.length) return;
  const a = itens[0], z = itens[itens.length - 1];
  if (!cartaoAberto.contains(document.activeElement)) { a.focus(); e.preventDefault(); }
  else if (e.shiftKey && document.activeElement === a) { z.focus(); e.preventDefault(); }
  else if (!e.shiftKey && document.activeElement === z) { a.focus(); e.preventDefault(); }
}
$('modal').addEventListener('click', e => { if (e.target === $('modal') && modalFundo && modalCancela) modalCancela(); });

function perguntaTipo(nomeArq) {
  return new Promise(res => {
    $('tipoNome').textContent = nomeArq;
    const fim = v => { fechaModal(); res(v); };
    document.querySelectorAll('#dlgTipo .opcao').forEach(b => { b.onclick = () => fim(b.dataset.tipo); });
    $('tipoCancelar').onclick = () => fim(null);
    abreModal('dlgTipo');
    modalCancela = () => fim(null); modalFundo = true;
  });
}

let ed = null;       // edição em andamento: { id, nova: undefined (sem mudança) | null (remover) | {blob} | {url} }
async function editaLivro(id) {
  const m = metas.get(id); if (!m) return;
  ed = { id, nova: undefined, cands: [] };
  $('edNome').value = m.nome;
  $('edMsg').textContent = m.capaSoOnline && m.capaUrl ? 'Esta capa só aparece com internet (o site dela não permite guardar uma cópia).' : '';
  $('edCands').hidden = true; $('edCands').replaceChildren();
  let blob = null; try { blob = await capas.get(id); } catch {}
  ed.atual = blob ? { blob } : m.capaUrl ? { url: m.capaUrl } : null;
  pintaCapa($('edPrev'), ed.atual, m, urlsEd);
  abreModal('dlgEdicao');
  modalCancela = fechaModal;
  setTimeout(() => $('edNome').focus(), 50);
}
function previaEdicao() {
  const m = metas.get(ed.id);
  limpaUrls(urlsEd);
  const c = ed.nova === undefined ? ed.atual : ed.nova;
  pintaCapa($('edPrev'), c, { ...m, nome: $('edNome').value || m.nome }, urlsEd);
}
$('edEscolher').onclick = () => $('edImg').click();
$('edImg').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !ed) return;
  $('edMsg').textContent = 'Preparando a imagem…';
  const blob = await reduzImagem(f);
  ed.nova = { blob, origem: 'manual' };
  $('edMsg').textContent = '';
  previaEdicao();
};
$('edRemover').onclick = () => { if (!ed) return; ed.nova = null; $('edMsg').textContent = ''; previaEdicao(); };
$('edBuscar').onclick = async () => {
  if (!ed) return;
  const m = metas.get(ed.id);
  const nome = $('edNome').value.trim() || m.nome;
  $('edMsg').textContent = 'Buscando…';
  $('edCands').hidden = true;
  let cands = [];
  try { cands = await buscaCandidatas([{ q: nome, tipo: 'titulo' }, ...(m.consultas || [])], { max: 8 }); } catch {}
  if (!cands.length) { $('edMsg').textContent = 'Não achei nenhuma capa. Confira o nome ou a conexão com a internet.'; return; }
  $('edMsg').textContent = 'Toque na capa que você quer usar:';
  const box = $('edCands'); box.replaceChildren();
  for (const c of cands) {
    const im = new Image(); im.src = c.url; im.alt = c.titulo; im.referrerPolicy = 'no-referrer'; im.title = c.titulo;
    im.tabIndex = 0;
    im.onerror = () => im.remove();
    const escolhe = async () => {
      box.querySelectorAll('img').forEach(x => x.classList.remove('sel')); im.classList.add('sel');
      $('edMsg').textContent = 'Carregando a capa…';
      const blob = await baixaImagem(c.url);
      ed.nova = blob ? { blob, origem: 'web' } : { url: c.url, origem: 'web' };
      $('edMsg').textContent = blob ? '' : 'Esta capa só aparece com internet (o site dela não permite guardar uma cópia).';
      previaEdicao();
    };
    im.onclick = escolhe;
    im.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); escolhe(); } };
    box.append(im);
  }
  box.hidden = false;
};
$('edNome').addEventListener('input', () => { if (ed && ed.atual === null && ed.nova === undefined) previaEdicao(); });
$('edNome').addEventListener('keydown', e => { if (e.key === 'Enter') $('edSalvar').click(); });
$('edCancelar').onclick = () => { ed = null; fechaModal(); };
$('edSalvar').onclick = async () => {
  if (!ed) return;
  const id = ed.id, m = metas.get(id); if (!m) { fechaModal(); return; }
  m.nome = $('edNome').value.trim() || m.nome;
  try {
    if (ed.nova === null) { await capas.del(id); m.capaUrl = null; m.capaSoOnline = false; m.origemCapa = 'removida'; }
    else if (ed.nova && ed.nova.blob) { await capas.put(id, ed.nova.blob); m.capaUrl = null; m.capaSoOnline = false; m.origemCapa = ed.nova.origem; }
    else if (ed.nova && ed.nova.url) { await capas.del(id); m.capaUrl = ed.nova.url; m.capaSoOnline = true; m.origemCapa = ed.nova.origem; }
    await lojaLivros.put(m);
  } catch (e) { console.error(e); alert('Não consegui salvar as alterações.'); }
  ed = null; fechaModal();
  renderBiblioteca();
};
$('edExcluir').onclick = async () => {
  if (!ed) return;
  const id = ed.id, m = metas.get(id);
  if (!confirm(`Remover "${m.nome}" da biblioteca? O livro salvo no aparelho e o ponto onde você parou serão apagados.`)) return;
  ed = null; fechaModal();
  try { await conteudo.del(id); await capas.del(id); await lojaLivros.del(id); } catch (e) { console.error(e); }
  metas.delete(id);
  if (atualId === id) { atualId = null; limpaLeitor(); }
  recalculaUltimo();
  renderBiblioteca();
};

/* ---------- Páginas (estilo Kindle) ----------
   O texto corre em colunas do tamanho da tela; virar a página = deslocar uma coluna.
   Para aguentar livros grandes, o livro é dividido em SEÇÕES (de ~12 mil a ~50 mil caracteres, de preferência
   começando em títulos). Só a seção aberta está na tela; as outras têm as páginas contadas em segundo plano
   (num "medidor" fora da tela). Até a contagem terminar, o total de páginas é uma estimativa ("≈"). */
const SEC_MIN = 12000, SEC_MAX = 50000;
let blocos = [], secoes = [], capitulos = [];
let sec = 0, loc = 0, locTotal = 1;     // seção aberta, página dentro dela, páginas dela
let starts = [], ends = [];             // por bloco da seção aberta (relativos ao início dela): página onde começa / termina
let W = 0, G = 0, step = 1;
let total = 1, pag = 0, exato = true;   // total de páginas e página atual (globais, 0-based)
let ancoraAtual = 0;                    // bloco onde o leitor está; só muda quando você vira a página
let emInicio = false;                   // true enquanto a tela inicial ou a biblioteca estão à frente do livro
let lingua = 'pt-BR';
let cpp = 900, medido = { chars: 0, pags: 0 };   // caracteres por página (estimativa)
let medindo = 0;                        // "ficha" da medição em andamento (para cancelar quando o layout muda)
let ultTam = '';

function dividirSecoes(bl) {
  const out = []; let ini = 0, acc = 0;
  for (let i = 0; i < bl.length; i++) {
    const n = bl[i][1].length;
    if (i > ini && ((bl[i][0] === 'h' && acc >= SEC_MIN) || acc + n > SEC_MAX)) {
      out.push({ ini, fim: i, chars: acc, pags: null }); ini = i; acc = 0;
    }
    acc += n;
  }
  if (bl.length) out.push({ ini, fim: bl.length, chars: acc, pags: null });
  return out;
}
function secaoDoBloco(i) {
  let lo = 0, hi = secoes.length - 1, r = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (secoes[m].ini <= i) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}
const paginasDe = s => secoes[s].pags != null ? secoes[s].pags : Math.max(1, Math.ceil(secoes[s].chars / cpp));
function prefixo(s) { let a = 0; for (let i = 0; i < s; i++) a += paginasDe(i); return a; }
function atualizaGlobais() {
  total = 0; for (let i = 0; i < secoes.length; i++) total += paginasDe(i);
  total = Math.max(1, total);
  pag = Math.max(0, Math.min(total - 1, secoes.length ? prefixo(sec) + loc : 0));
}
const estimaCpp = () => Math.max(200, (W / (tam * 0.5)) * Math.floor(leitor.clientHeight / (tam * 1.65)) * 0.85);

function elementos(s) {
  const { ini, fim } = secoes[s];
  const frag = document.createDocumentFragment();
  for (let i = ini; i < fim; i++) {
    const [tipo, txt] = blocos[i];
    const el = document.createElement(tipo === 'h' ? 'h2' : 'p');
    el.textContent = txt;
    frag.appendChild(el);
  }
  return frag;
}
function contaPaginas(box) {
  const kids = box.children;
  if (!kids.length) return 1;
  const tr = box.getBoundingClientRect();
  const ult = [...kids[kids.length - 1].getClientRects()].pop();
  return ult ? Math.max(1, Math.floor((ult.right - tr.left - 1) / step) + 1) : 1;
}
function registraMedida(S, n) {
  if (S.pags == null) {
    medido.chars += S.chars; medido.pags += n;
    if (medido.pags >= 3) cpp = Math.max(100, medido.chars / medido.pags);
  }
  S.pags = n;
}

// Coloca a seção s na tela e descobre em que página cada bloco começa e termina
function renderSecao(s) {
  sec = s;
  t.style.transition = 'none'; t.style.transform = 'none';
  t.replaceChildren(elementos(s));
  const kids = [...t.children], tr = t.getBoundingClientRect();
  starts = []; ends = [];
  for (const el of kids) {
    const rs = el.getClientRects(), a = rs[0], z = rs[rs.length - 1];
    starts.push(a ? Math.max(0, Math.floor((a.left - tr.left + 2) / step)) : 0);
    ends.push(z ? Math.max(0, Math.floor((z.right - tr.left - 1) / step)) : 0);
  }
  locTotal = contaPaginas(t);
  registraMedida(secoes[s], locTotal);
}
function ancoraDe(p) {           // 1º bloco que aparece na página p da seção aberta (para não perder o lugar ao mudar a fonte/tela)
  let lo = 0, hi = ends.length - 1, r = Math.max(0, ends.length - 1);
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ends[m] >= p) { r = m; hi = m - 1; } else lo = m + 1; }
  return secoes.length ? secoes[sec].ini + r : 0;
}

function aplicaEstilos() {
  const est = { fontSize: tam + 'px', fontFamily: FONTES[fonte], width: W + 'px', height: leitor.clientHeight + 'px', columnWidth: W + 'px', columnGap: G + 'px' };
  Object.assign(t.style, est, { transition: 'none', transform: 'none' });
  Object.assign(medidor.style, est);
  t.lang = medidor.lang = lingua;
}

function paginar(ancora = 0) {
  ancoraAtual = ancora;
  ajustaTopo();
  // Margens: laterais proporcionais à tela; em telas largas a coluna de texto tem largura máxima (~68 caracteres por linha)
  const base = Math.round(Math.max(16, Math.min(64, innerWidth * 0.045)));
  const maxL = Math.max(480, Math.round(tam * 34));
  const lado = innerWidth - 2 * base > maxL ? Math.round((innerWidth - maxL) / 2) : base;
  document.documentElement.style.setProperty('--margem', lado + 'px');
  W = Math.max(120, leitor.clientWidth); G = 2 * base; step = W + G;
  aplicaEstilos();
  medindo++;                                   // cancela qualquer medição em andamento
  for (const s of secoes) s.pags = null;
  medido = { chars: 0, pags: 0 }; cpp = estimaCpp(); exato = false;
  if (!secoes.length) {
    t.replaceChildren(); starts = []; ends = []; sec = 0; loc = 0; locTotal = 1; exato = true;
    posiciona(false, false);
  } else {
    const s = secaoDoBloco(ancora);
    renderSecao(s);
    loc = Math.min(locTotal - 1, starts[ancora - secoes[s].ini] || 0);
    posiciona(false, false);
    iniciaMedicao();
  }
  ultTam = leitor.clientWidth + 'x' + leitor.clientHeight;
}

/* Medição em segundo plano das seções que ainda não foram abertas */
const agenda = fn => ('requestIdleCallback' in window) ? requestIdleCallback(fn, { timeout: 400 }) : setTimeout(fn, 30);
function medeSecao(i) {
  medidor.replaceChildren(elementos(i));
  registraMedida(secoes[i], contaPaginas(medidor));
  medidor.replaceChildren();
}
function iniciaMedicao() {
  const ficha = ++medindo; let i = 0;
  const passo = () => {
    if (ficha !== medindo) return;
    const t0 = performance.now();
    while (i < secoes.length && performance.now() - t0 < 12) { if (secoes[i].pags == null) medeSecao(i); i++; }
    if (i < secoes.length) { atualizaGlobais(); atualizaUI(); agenda(passo); }
    else { exato = true; atualizaGlobais(); atualizaUI(); }
  };
  agenda(passo);
}

/* ---------- Progresso, tempo e estimativas ---------- */
// Grava a página onde você parou
async function salvaProgresso() {
  const m = atualId && metas.get(atualId); if (!m) return;
  Object.assign(m, { pos: ancoraAtual, pag: pag + 1, total, pct: total > 1 ? Math.round(pag / (total - 1) * 100) : 100, ultimo: Date.now() });
  ultimoId = m.id;
  try { await lojaLivros.put(m); } catch {}
}
let salvaT;
let sessaoMs = 0, ultAtiv = Date.now(), ultTick = Date.now(), ultSalva = 0;
const marcaAtiv = () => { ultAtiv = Date.now(); };
['pointerdown', 'keydown', 'pointerup'].forEach(ev => addEventListener(ev, marcaAtiv, true));
function atualizaSessao() { $('sessao').textContent = '⏱ ' + (sessaoMs < 60000 ? '<1 min' : fmtDur(sessaoMs)); }
function atualizaEstimativa() {       // porcentagem + quanto falta para terminar (pelo seu ritmo médio)
  const m = atualId && metas.get(atualId), ritmo = ritmoGeral();
  const f = total > 1 ? pag / (total - 1) : 1;
  let x = Math.round(f * 100) + '%';
  if (m && m.chars && ritmo && f < 1) x += ' · ⏳ ' + fmtDur(m.chars * (1 - f) / ritmo * 60000);
  $('pct').textContent = x;
}
function atualizaRelogio() { $('relogio').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
setInterval(() => {                 // conta só enquanto o livro está aberto na tela, a página visível e há atividade recente
  const agora = Date.now(), d = Math.min(agora - ultTick, 2000); ultTick = agora;
  atualizaRelogio();
  const m = atualId && metas.get(atualId);
  if (m && !emInicio && blocos.length && !document.hidden && agora - ultAtiv < 120000) {
    sessaoMs += d; m.tempo = (m.tempo || 0) + d;
    atualizaSessao();
    if (agora - ultSalva > 15000) { ultSalva = agora; salvaProgresso(); atualizaEstimativa(); }
  }
}, 1000);
atualizaRelogio(); atualizaSessao();

let navArrasta = false, anunciaT;
function atualizaUI() {
  $('pg').textContent = (pag + 1) + ' / ' + (exato ? '' : '≈') + total;
  atualizaEstimativa();
  const sl = $('navSlider');
  sl.max = total;
  if (!navArrasta) {
    sl.value = pag + 1;
    $('navPg').textContent = `Página ${pag + 1} de ${exato ? '' : '≈'}${total}`;
    $('navPct').textContent = Math.round(total > 1 ? pag / (total - 1) * 100 : 100) + '%';
  }
}
function posiciona(anima = true, ancorar = anima) {
  t.style.transition = anima ? 'transform .12s ease-out' : 'none';
  t.style.transform = `translateX(${-loc * step}px)`;
  if (ancorar && secoes.length) ancoraAtual = ancoraDe(loc);
  atualizaGlobais(); atualizaUI();
  clearTimeout(salvaT); salvaT = setTimeout(salvaProgresso, 400);
  clearTimeout(anunciaT);       // leitores de tela: avisa a página (sem falar a cada toque rápido)
  anunciaT = setTimeout(() => { if (!emInicio && blocos.length) $('anuncio').textContent = `Página ${pag + 1} de ${total}`; }, 700);
}
function mudaSecao(s, onde) {
  renderSecao(s);
  loc = onde === 'fim' ? locTotal - 1 : Math.min(onde, locTotal - 1);
  posiciona(false, true);
}
function irParaGlobal(g) {        // g: página global (0-based). Para páginas de seções ainda não medidas, é aproximado.
  g = Math.max(0, Math.min(total - 1, g));
  let s = 0, acc = 0;
  for (; s < secoes.length - 1; s++) { const n = paginasDe(s); if (g < acc + n) break; acc += n; }
  if (s !== sec) renderSecao(s);
  loc = Math.max(0, Math.min(locTotal - 1, g - acc));
  posiciona(false, true);
}
function irParaBloco(i) {
  if (!secoes.length) return;
  const s = secaoDoBloco(i);
  if (s !== sec) renderSecao(s);
  loc = Math.min(locTotal - 1, starts[i - secoes[s].ini] || 0);
  posiciona(false, true);
  ancoraAtual = i;
  fechaPaineis();
}

/* Ritmo de leitura: só conta a página como "lida" se você ficou nela um tempo plausível e ainda não a tinha lido.
   Folhear rápido ou voltar e avançar não infla o ritmo nem a estimativa de tempo restante. */
let maxFrac = 0, ultVirada = Date.now();
function contaLida(agora) {
  const m = atualId && metas.get(atualId);
  if (!m || emInicio || !m.chars) return;
  const porPagina = m.chars / total;
  const minMs = Math.max(2000, porPagina / 100 * 1000);      // ~6000 caracteres/min (≈1000 palavras/min) é o teto de leitura plausível
  if (pag / total >= maxFrac - 1e-9 && agora - ultVirada >= minMs) {
    m.lidos = (m.lidos || 0) + porPagina;
    maxFrac = (pag + 1) / total;
  }
}
function prox() {
  const agora = Date.now();
  if (loc < locTotal - 1) { contaLida(agora); loc++; posiciona(true); ultVirada = agora; }
  else if (sec < secoes.length - 1) { contaLida(agora); mudaSecao(sec + 1, 0); ultVirada = agora; }
}
function ant() {
  if (loc > 0) { loc--; posiciona(true); }
  else if (sec > 0) mudaSecao(sec - 1, 'fim');
  ultVirada = Date.now();
}
addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(salvaT); salvaProgresso(); } else atualizaServiceWorker(); });
addEventListener('pagehide', () => { clearTimeout(salvaT); salvaProgresso(); });

const proximoQuadro = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
function carrega(ligado, fracao) {
  $('carregando').hidden = !ligado;
  const on = ligado && typeof fracao === 'number';
  $('prog').classList.toggle('on', on);
  $('progBarra').style.width = on ? Math.round(Math.min(1, fracao) * 100) + '%' : '0';
}

async function mostra(bl, ancora = 0, lg = 'pt-BR') {
  blocos = bl; secoes = dividirSecoes(bl); lingua = lg;
  capitulos = [];
  bl.forEach((b, i) => { if (b[0] === 'h') capitulos.push({ i, txt: b[1] }); });
  carrega(true);
  await proximoQuadro();
  try { await document.fonts.load(tam + 'px Gelasio'); } catch {}
  paginar(ancora);
  if (bl.length) sairInicio(); else { atualId = null; irInicio(); }
  carrega(false);
}
function limpaLeitor() { blocos = []; secoes = []; capitulos = []; paginar(0); }

// Abre um livro da biblioteca no ponto onde você parou
async function abreLivro(id) {
  const m = metas.get(id); if (!m) return;
  carrega(true);
  if (atualId && atualId !== id) { clearTimeout(salvaT); await salvaProgresso(); }
  let bl = null;
  try { bl = await conteudo.get(id); } catch {}
  if (!bl || !bl.length) { carrega(false); alert('Não encontrei o texto deste livro no aparelho. Abra o arquivo de novo.'); return; }
  if (!m.chars) m.chars = bl.reduce((a, b) => a + b[1].length, 0);
  if (!m.lingua) m.lingua = detectaLingua(bl);
  sessaoMs = 0; atualizaSessao(); marcaAtiv();
  atualId = id; ultimoId = id; m.ultimo = Date.now();
  lojaLivros.put(m).catch(() => {});
  await mostra(bl, m.pos || 0, m.lingua);
  atualId = id;
  maxFrac = pag / total; ultVirada = Date.now();
}

/* ---------- Telas: início, biblioteca, leitura ---------- */
function ajustaBotoes() { $('abreNav').hidden = emInicio || !blocos.length; }
function irInicio() {           // mostra a tela inicial (o livro continua salvo)
  fechaPaineis();
  emInicio = true;
  $('biblioteca').hidden = true;
  const v = $('vazio');
  v.hidden = false;
  v.classList.toggle('tem-livro', !!ultimoId);
  $('rodape').style.visibility = 'hidden';
  ajustaBotoes();
}
function sairInicio() {         // volta para a leitura
  emInicio = false;
  $('vazio').hidden = true;
  $('biblioteca').hidden = true;
  $('rodape').style.visibility = 'visible';
  ajustaBotoes();
}
function abreBiblioteca() {
  fechaPaineis();
  emInicio = true;
  $('vazio').hidden = true;
  $('biblioteca').hidden = false;
  $('rodape').style.visibility = 'hidden';
  $('biblioteca').scrollTop = 0;
  ajustaBotoes();
  renderBiblioteca();
}

/* ---------- Barra superior e painéis ---------- */
/* Barra superior: sempre visível por padrão; pode ser recolhida temporariamente */
let barraOculta = false;
function ajustaTopo() {          // a página de leitura começa logo abaixo da barra (ou perto do topo, se ela estiver oculta)
  const rs = document.documentElement.style;
  rs.setProperty('--topo', barraOculta ? 'calc(env(safe-area-inset-top,0px) + 22px)' : (topo.offsetHeight + 10) + 'px');
  rs.setProperty('--barraH', barraOculta ? '0px' : topo.offsetHeight + 'px');
}
const mostraBarra = () => {
  barraOculta = false; topo.classList.remove('oculta'); document.body.classList.remove('sem-barra'); ajustaTopo();
};
const ocultaBarra = () => {
  fechaPaineis(); barraOculta = true; topo.classList.add('oculta'); document.body.classList.add('sem-barra'); ajustaTopo();
};
$('oculta').onclick = ocultaBarra;
ajustaTopo();

const fechaConfig = () => { $('config').hidden = true; $('abreConfig').setAttribute('aria-expanded', 'false'); };
const fechaNav = () => { $('nav').hidden = true; $('abreNav').setAttribute('aria-expanded', 'false'); };
const fechaPaineis = () => { fechaConfig(); fechaNav(); };
const painelAberto = () => !$('config').hidden || !$('nav').hidden;

/* Configurações */
function aplicaTema() {
  document.documentElement.dataset.tema = tema;
  $('metaTema').content = tema === 'escuro' ? '#121416' : '#faf6ee';
  $('tgEscuro').setAttribute('aria-checked', String(tema === 'escuro'));
}
function marcaFonte() {
  document.querySelectorAll('#fontes .op').forEach(b => {
    const sel = b.dataset.fonte === fonte;
    b.classList.toggle('sel', sel);
    b.setAttribute('aria-checked', String(sel));
  });
}
async function atualizaEstoque() {
  const e = await estadoArmazenamento();
  const mb = x => (x / 1048576).toFixed(1) + ' MB';
  let x = e.usado != null ? `Usando ${mb(e.usado)} neste aparelho. ` : '';
  if (e.protegido === true) x += 'Armazenamento protegido contra limpeza automática.';
  else if (e.protegido === false) x += 'O navegador pode apagar estes dados se faltar espaço: faça backups de vez em quando.';
  $('estoque').textContent = x;
}
function abrePainelConfig() {
  if (barraOculta) mostraBarra();                 // o painel abre debaixo da barra
  fechaNav();
  $('config').hidden = false;
  $('abreConfig').setAttribute('aria-expanded', 'true');
  atualizaEstoque();
}
$('abreConfig').onclick = () => { $('config').hidden ? abrePainelConfig() : fechaConfig(); };
$('tgEscuro').onclick = () => {
  tema = tema === 'escuro' ? 'claro' : 'escuro';
  ls.set('tema', tema);
  aplicaTema();
};
document.querySelectorAll('#fontes .op').forEach(b => b.onclick = () => {
  if (b.dataset.fonte === fonte) return;
  fonte = b.dataset.fonte;               // o ponto de leitura (ancoraAtual) é mantido
  ls.set('fonte', fonte);
  marcaFonte();
  paginar(ancoraAtual);
});
aplicaTema(); marcaFonte();

/* Backup */
function baixa(blob, nome) {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = nome; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 10000);
}
$('btExporta').onclick = async () => {
  if (!metas.size) { avisa('A biblioteca está vazia: não há o que salvar.'); return; }
  avisa('Preparando o backup…', null, 0);
  try {
    baixa(await exportaBiblioteca(metas), `fateless-backup-${new Date().toISOString().slice(0, 10)}.json`);
    avisa('Backup gerado. Guarde o arquivo em um lugar seguro.');
  } catch (e) { console.error(e); avisa('Não consegui gerar o backup.'); }
};
$('btImporta').onclick = () => $('arqBackup').click();
$('arqBackup').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  avisa('Importando…', null, 0);
  try {
    const r = await importaBiblioteca(f, metas);
    recalculaUltimo();
    if (!$('biblioteca').hidden) renderBiblioteca();
    if (r.novos + r.atualizados) protegeArmazenamento();
    avisa(`Backup importado: ${r.novos} novo(s), ${r.atualizados} atualizado(s), ${r.ignorados} já existente(s) ou inválido(s).`);
  } catch (err) { console.error(err); avisa(err.message || 'Não consegui importar o backup.'); }
};

/* Navegação: página (barra deslizante) e capítulos */
function capituloAtual() {
  let r = -1;
  for (let k = 0; k < capitulos.length; k++) { if (capitulos[k].i <= ancoraAtual) r = k; else break; }
  return r;
}
function montaNav() {
  const caps = $('navCaps'), atual = capituloAtual(), frag = document.createDocumentFragment();
  capitulos.forEach((c, k) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = c.txt; b.title = c.txt;
    if (k === atual) { b.className = 'atual'; b.setAttribute('aria-current', 'true'); }
    b.onclick = () => irParaBloco(c.i);
    frag.append(b);
  });
  caps.replaceChildren(frag);
  const tem = capitulos.length > 0;
  $('navCapTit').hidden = !tem; caps.hidden = !tem; $('navVazio').hidden = tem;
  navArrasta = false; atualizaUI();
}
function abrePainelNav() {
  if (emInicio || !blocos.length) return;
  if (barraOculta) mostraBarra();
  fechaConfig(); montaNav();
  $('nav').hidden = false;
  $('abreNav').setAttribute('aria-expanded', 'true');
  const a = $('navCaps').querySelector('.atual'); if (a) a.scrollIntoView({ block: 'nearest' });
}
$('abreNav').onclick = () => { $('nav').hidden ? abrePainelNav() : fechaNav(); };
$('navSlider').addEventListener('input', e => {
  navArrasta = true;
  const v = +e.target.value;
  $('navPg').textContent = `Página ${v} de ${exato ? '' : '≈'}${total}`;
  $('navPct').textContent = Math.round(total > 1 ? (v - 1) / (total - 1) * 100 : 100) + '%';
});
$('navSlider').addEventListener('change', e => { navArrasta = false; irParaGlobal(+e.target.value - 1); });

/* ---------- Toques e gestos ----------
   Um dedo: toque (esquerda volta, resto avança) ou deslize. Dois dedos: pinça para mudar o tamanho da letra. */
let x0 = 0, y0 = 0, gesto = false, pinca = null;
const ptrs = new Map();
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
$('toque').addEventListener('pointerdown', e => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) { x0 = e.clientX; y0 = e.clientY; gesto = false; pinca = null; }
  else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinca = { d0: dist(a, b) || 1, tam0: tam }; gesto = true; }
  else gesto = true;
});
$('toque').addEventListener('pointermove', e => { if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
$('toque').addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); if (!ptrs.size) { gesto = false; pinca = null; } });
$('toque').addEventListener('pointerup', e => {
  if (pinca && ptrs.size === 2) {                       // 1º dedo levantado: aplica a pinça
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...ptrs.values()], r = dist(a, b) / pinca.d0, t0 = pinca.tam0;
    ptrs.delete(e.pointerId); pinca = null;
    if (!emInicio && Math.abs(r - 1) > 0.08) defineTam(Math.round(t0 * r));
    return;
  }
  ptrs.delete(e.pointerId);
  if (gesto) { if (!ptrs.size) gesto = false; return; }
  if (painelAberto()) { fechaPaineis(); return; }       // painel aberto: qualquer toque só o fecha
  const dx = e.clientX - x0, dy = e.clientY - y0;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (!emInicio) dx < 0 ? prox() : ant(); return; }
  if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
  if (barraOculta && e.clientY < innerHeight * 0.14) { mostraBarra(); return; }   // toque no topo: traz a barra de volta
  if (emInicio) return;                                             // na tela inicial não vira página
  e.clientX < innerWidth * 0.3 ? ant() : prox();                    // esquerda volta, o resto avança
});
addEventListener('keydown', e => {
  prendeFoco(e);
  if (e.key === 'Escape') {
    if (!$('modal').hidden) { if (modalCancela) modalCancela(); }
    else if (painelAberto()) { const volta = !$('nav').hidden ? $('abreNav') : $('abreConfig'); fechaPaineis(); volta.focus(); }
    return;
  }
  if (!$('modal').hidden || emInicio) return;
  const alvo = e.target && e.target.tagName;
  if (alvo === 'INPUT' || alvo === 'TEXTAREA' || alvo === 'SELECT') return;        // campos e a barra de páginas usam as próprias teclas
  if (alvo === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;           // botão focado: Espaço/Enter ativam o botão
  if (alvo === 'BUTTON' && painelAberto()) return;                                 // navegando num painel com o teclado
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) { prox(); e.preventDefault(); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) { ant(); e.preventDefault(); }
  else if (e.key === 'Home') irParaGlobal(0);
  else if (e.key === 'End') { if (secoes.length) mudaSecao(secoes.length - 1, 'fim'); }
});

function defineTam(v) {
  tam = Math.min(40, Math.max(12, v));
  ls.set('tam', tam);
  paginar(ancoraAtual);
}
$('inicio').onclick = irInicio;
$('continuar').onclick = () => { if (atualId && blocos.length) sairInicio(); else if (ultimoId) abreLivro(ultimoId); };
$('btAbrir').onclick = () => $('arq').click();
$('btAbrirTopo').onclick = () => $('arq').click();
$('btBiblioteca').onclick = abreBiblioteca;
$('btConfig').onclick = abrePainelConfig;
$('bibVoltar').onclick = irInicio;
$('mais').onclick = () => defineTam(tam + 2);
$('menos').onclick = () => defineTam(tam - 2);

// Girou o aparelho ou mudou o tamanho da janela: refaz as páginas mantendo o lugar
let rt;
new ResizeObserver(() => {
  const k = leitor.clientWidth + 'x' + leitor.clientHeight;
  if (k === ultTam) return;
  const primeira = ultTam === ''; ultTam = k;
  if (primeira) return;
  clearTimeout(rt);
  rt = setTimeout(() => paginar(ancoraAtual), 150);
}).observe(leitor);

/* ---------- Abrir arquivos ---------- */
function nomeDoArquivo(n) {
  return n.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || n;
}
async function lerArquivo(f, tipo, prog) {
  const querCapa = tipo !== 'arquivo';
  const nome = f.name.toLowerCase();
  if (nome.endsWith('.pdf') || f.type === 'application/pdf')
    return { formato: 'pdf', ...(await pdfParaBlocos(await f.arrayBuffer(), prog, querCapa)) };
  if (nome.endsWith('.epub') || f.type === 'application/epub+zip')
    return { formato: 'epub', ...(await epubParaBlocos(await f.arrayBuffer(), prog, querCapa)) };
  return { formato: 'txt', blocos: paragrafos(decodificaTexto(await f.arrayBuffer())).map(x => ['p', x]), capa: null };
}

async function importaArquivo(f) {
  const chave = `${f.name}|${f.size}|${f.lastModified}`;
  const igual = [...metas.values()].find(m => m.chave === chave);
  if (igual) { await abreLivro(igual.id); return; }              // já está na biblioteca: abre onde você parou

  const tipo = await perguntaTipo(f.name);                       // livro, arquivo ou outro?
  if (!tipo) return;

  carrega(true, 0);
  let r;
  try {
    r = await lerArquivo(f, tipo, (n, tot) => carrega(true, n / tot));
  } catch (err) {
    console.error(err);
    carrega(false);
    alert(err && err.name === 'PasswordException'
      ? 'Este PDF é protegido por senha.'
      : 'Não consegui abrir este arquivo. Arquivos com proteção (DRM) não são suportados.');
    return;
  }
  if (!r.blocos.length) {
    carrega(false);
    alert('Não encontrei texto neste arquivo. PDFs escaneados (só imagens) não são suportados.');
    return;
  }

  const id = novoId(), agora = Date.now(), nome = nomeDoArquivo(f.name);
  const m = {
    id, nome, tipo, formato: r.formato, chave, tamanho: f.size, criado: agora, ultimo: agora,
    pos: 0, pag: 1, total: 1, pct: 0, capaUrl: null, capaSoOnline: false, origemCapa: r.capa ? 'arquivo' : null,
    lingua: r.lingua || detectaLingua(r.blocos),
    consultas: tipo === 'arquivo' ? [] : consultasDe(r.blocos, f.name)
  };
  try {
    await conteudo.put(id, r.blocos);
    if (r.capa) await capas.put(id, r.capa);
    await lojaLivros.put(m);
  } catch (err) {
    console.error(err);
    carrega(false);
    alert('Não consegui salvar o livro no aparelho (falta de espaço?).');
    return;
  }
  metas.set(id, m); ultimoId = id;
  protegeArmazenamento();                                        // pede ao navegador para não apagar a biblioteca sozinho
  await abreLivro(id);
  // "Livro" sem imagem própria: procura a capa na internet, sem travar a leitura
  if (tipo === 'livro' && !r.capa) buscaCapaAuto(id).catch(err => console.warn('capa na web', err));
}
const EXT_OK = /\.(txt|epub|pdf)$/i, MIME_OK = /^(application\/pdf|application\/epub\+zip|text\/plain)$/;
async function importaArquivos(arquivos) {
  const lista = [...arquivos];
  const ok = lista.filter(f => EXT_OK.test(f.name) || MIME_OK.test(f.type));
  if (!ok.length) { if (lista.length) avisa('Formato não suportado. Use arquivos EPUB, PDF ou TXT.'); return; }
  if (ok.length < lista.length) avisa(`${lista.length - ok.length} arquivo(s) ignorado(s): só EPUB, PDF e TXT.`);
  for (const f of ok) await importaArquivo(f);
}
$('arq').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importaArquivos(fs); };

/* Arrastar e soltar (computador) */
const temArquivos = e => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
let arrasta = 0;
addEventListener('dragenter', e => { if (temArquivos(e)) { arrasta++; $('soltar').hidden = false; } });
addEventListener('dragleave', e => { if (temArquivos(e) && --arrasta <= 0) { arrasta = 0; $('soltar').hidden = true; } });
addEventListener('dragover', e => { if (temArquivos(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!temArquivos(e)) return;
  e.preventDefault(); arrasta = 0; $('soltar').hidden = true;
  importaArquivos(e.dataTransfer.files);
});

/* Receber arquivos do sistema: "Abrir com o Fateless" (file_handlers) e "Compartilhar para o Fateless" (share_target) */
async function recebeCompartilhados() {
  try {
    const c = await caches.open('fateless-compartilhado'), reqs = await c.keys(), fs = [];
    for (const rq of reqs) {
      const r = await c.match(rq), b = await r.blob();
      fs.push(new File([b], decodeURIComponent(r.headers.get('X-Nome') || 'arquivo'), { type: b.type, lastModified: +r.headers.get('X-Mod') || Date.now() }));
    }
    for (const rq of reqs) await c.delete(rq);
    if (fs.length) await importaArquivos(fs);
  } catch (e) { console.warn('compartilhados', e); }
}

/* ---------- Início ---------- */
async function migraLivroAntigo() {              // versão anterior guardava um único livro
  if (metas.size) return;
  let velho = null, pos = 0;
  try { velho = await kv.get('livro'); pos = (await kv.get('pos')) || 0; } catch {}
  if (!velho || !velho.length) return;
  const id = novoId(), agora = Date.now();
  const m = { id, nome: 'Livro salvo', tipo: 'livro', formato: 'txt', chave: 'migrado-' + id, criado: agora, ultimo: agora,
              pos, pag: 1, total: 1, pct: 0, capaUrl: null, origemCapa: null, consultas: consultasDe(velho, '') };
  await conteudo.put(id, velho);
  await lojaLivros.put(m);
  metas.set(id, m);
  try { await kv.del('livro'); await kv.del('pos'); } catch {}
}

(async () => {
  try { (await lojaLivros.todos()).forEach(m => metas.set(m.id, m)); await migraLivroAntigo(); } catch (e) { console.error(e); }
  recalculaUltimo();
  if (ultimoId) await abreLivro(ultimoId); else await mostra([]);
  if (metas.size) protegeArmazenamento();
  if (location.search.includes('compartilhado')) {            // chegou pelo "Compartilhar" do sistema
    history.replaceState(null, '', location.pathname);
    await recebeCompartilhados();
  }
  if ('launchQueue' in window) {                              // chegou pelo "Abrir com" do sistema
    launchQueue.setConsumer(async p => {
      if (!p.files || !p.files.length) return;
      const fs = [];
      for (const h of p.files) { try { fs.push(await h.getFile()); } catch {} }
      importaArquivos(fs);
    });
  }
})();

/* ---------- Service worker e atualizações ---------- */
let regSW = null, atualizandoSW = false;
function atualizaServiceWorker() { if (regSW) regSW.update().catch(() => {}); }
if ('serviceWorker' in navigator) {
  const pronto = w => {
    if (!navigator.serviceWorker.controller) return;           // primeira instalação: nada a avisar
    avisa('Há uma nova versão do Fateless.', { rotulo: 'Atualizar', fn: () => { atualizandoSW = true; w.postMessage('pular'); } }, 0);
  };
  navigator.serviceWorker.register('sw.js').then(reg => {
    regSW = reg;
    if (reg.waiting) pronto(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') pronto(w); });
    });
  }).catch(err => console.warn('service worker', err));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (atualizandoSW) location.reload(); });
}
