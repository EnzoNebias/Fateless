/* Testes das partes "puras" do Fateless (sem navegador). Rode com:  node --test tests/ */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { inflateRaw } from '../js/inflate.js';
import {
  decodificaTexto, paragrafos, criaVocab, mantemHifen, juntaHifen, detectaLingua, linguaValida,
  lerZip, resolve, limpaMargens, montaParagrafos
} from '../js/parsers.js';
import { norm, pontua, consultaValida, consultasDe, nomeParaBusca } from '../js/capas.js';
import { limpaMeta, limpaBlocos } from '../js/backup.js';

/* ---------- inflate (plano B da descompressão do EPUB) ---------- */
test('inflate: igual ao zlib em dados variados e em todos os níveis', () => {
  const casos = [
    Buffer.alloc(0), Buffer.from('abc'), Buffer.from('a'.repeat(100000)),
    Buffer.from('Era uma vez um livro que ninguém lia. '.repeat(5000)),
    crypto.randomBytes(100000),
    Buffer.concat([crypto.randomBytes(3000), Buffer.from('xyz'.repeat(20000)), crypto.randomBytes(3000)])
  ];
  for (const b of casos) for (const nivel of [0, 1, 6, 9]) {
    const z = zlib.deflateRawSync(b, { level: nivel });
    assert.ok(Buffer.from(inflateRaw(new Uint8Array(z))).equals(b), `falhou: ${b.length} bytes, nível ${nivel}`);
  }
});
test('inflate: Huffman fixo e dados truncados', () => {
  const z = zlib.deflateRawSync(Buffer.from('oi oi oi'), { strategy: zlib.constants.Z_FIXED });
  assert.equal(Buffer.from(inflateRaw(new Uint8Array(z))).toString(), 'oi oi oi');
  assert.throws(() => inflateRaw(new Uint8Array(zlib.deflateRawSync(Buffer.from('x'.repeat(5000)))).subarray(0, 4)));
});

/* ---------- ZIP ---------- */
function zipDe(arquivos) {          // monta um ZIP mínimo: { nome: [Buffer, 'store'|'deflate'] }
  const partes = [], central = []; let off = 0;
  for (const [nome, [dados, metodo]] of Object.entries(arquivos)) {
    const nb = Buffer.from(nome), comp = metodo === 'deflate' ? zlib.deflateRawSync(dados) : dados;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(metodo === 'deflate' ? 8 : 0, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(dados.length, 22); lh.writeUInt16LE(nb.length, 26);
    partes.push(lh, nb, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(metodo === 'deflate' ? 8 : 0, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(dados.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(central.length / 2, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(off, 16);
  const b = Buffer.concat([...partes, cd, fim]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
test('lerZip: arquivo guardado, comprimido, ausente — com e sem DecompressionStream', async () => {
  const texto = Buffer.from('Olá, mundo! '.repeat(500));
  const zip = zipDe({ 'a.txt': [Buffer.from('oi'), 'store'], 'pasta/b.txt': [texto, 'deflate'] });
  for (const semNativo of [false, true]) {
    const guardado = globalThis.DecompressionStream;
    if (semNativo) globalThis.DecompressionStream = undefined;
    try {
      const ler = await lerZip(zip);
      assert.equal(Buffer.from(await ler('a.txt')).toString(), 'oi');
      assert.ok(Buffer.from(await ler('pasta/b.txt')).equals(texto), `semNativo=${semNativo}`);
      assert.equal(await ler('nao-existe'), null);
    } finally { globalThis.DecompressionStream = guardado; }
  }
  await assert.rejects(() => lerZip(new ArrayBuffer(100)), /ZIP/);
});
test('resolve: caminhos relativos dentro do EPUB', () => {
  assert.equal(resolve('OEBPS/', 'text/c1.xhtml#ancora'), 'OEBPS/text/c1.xhtml');
  assert.equal(resolve('OEBPS/text/', '../img/capa.jpg'), 'OEBPS/img/capa.jpg');
  assert.equal(resolve('', './x.html'), 'x.html');
});

/* ---------- Texto: encoding, hifens, idioma ---------- */
test('decodificaTexto: UTF-8 e Latin-1', () => {
  assert.equal(decodificaTexto(new TextEncoder().encode('coração ação')), 'coração ação');
  assert.equal(decodificaTexto(Buffer.from('coração ação', 'latin1')), 'coração ação');
});
test('hífen de fim de linha: junta, exceto quando o livro escreve a palavra com hífen', () => {
  const txt = 'Um guarda-\nchuva grande e inte-\nressante.\n\nO guarda-chuva é útil.\n\nOutro parágrafo qualquer.\n\nE mais um.';   // 3+ linhas em branco: parágrafos separados por linha em branco
  const out = paragrafos(txt).join(' | ');
  assert.match(out, /guarda-chuva grande/);
  assert.match(out, /interessante/);
  assert.doesNotMatch(out, /guardachuva/);
  const v = criaVocab(['guarda-chuva é útil']);
  assert.equal(mantemHifen('guarda', 'chuva', v), true);
  assert.equal(mantemHifen('inte', 'ressante', v), false);
  assert.equal(juntaHifen('um guarda-', 'chuva velho', v), 'um guarda-chuva velho');
  assert.equal(juntaHifen('algo inte-', 'ressante', v), 'algo interessante');
  assert.equal(juntaHifen('algo inte-', 'ressante', null), 'algo interessante');
});
test('paragrafos: BOM, quebras de linha do Windows, linhas em branco', () => {
  assert.deepEqual(paragrafos('\uFEFFum\r\ndois\r\n\r\n\r\ntrês\r\n\r\nquatro\r\n\r\ncinco'), ['um dois', 'três', 'quatro', 'cinco']);
});
test('detectaLingua', () => {
  const pt = [['p', 'O homem que não sabia que a vida era uma coisa para ser vivida com muito mais calma do que ele tinha feito até então, e que por isso ficou como estava. '.repeat(3)]];
  const en = [['p', 'The man who was not sure that the time was right for him to go out with his friends said that they would be there when it was over. '.repeat(3)]];
  const es = [['p', 'El hombre que no sabía que la vida era una cosa para vivir con mucha calma desde el principio y que por eso se quedó en su casa con los otros. '.repeat(3)]];
  assert.equal(detectaLingua(pt), 'pt-BR');
  assert.equal(detectaLingua(en), 'en');
  assert.equal(detectaLingua(es), 'es');
  assert.equal(detectaLingua([['p', 'curto']]), 'pt-BR');
  assert.equal(linguaValida('en-US'), 'en-US');
  assert.equal(linguaValida('<script>'), null);
});

/* ---------- PDF (a parte de montar parágrafos, sem o pdf.js) ---------- */
const lin = (y, txt, extra = {}) => ({ y, x0: 40, fim: 40 + txt.length * 5, txt, h: 11, faixa: false, ...extra });
test('PDF: remove números de página e cabeçalho repetido; junta hífen com o vocabulário do livro', () => {
  const pagina = (n, linhas) => [lin(580, 'REVISTA - CABEÇALHO', { faixa: true }), ...linhas, lin(20, String(n), { faixa: true })];
  const paginas = [1, 2, 3, 4].map(n => pagina(n, [
    lin(500, 'O velho sentou com o seu guarda-'), lin(484, 'chuva ao lado e achou inte-'), lin(468, 'ressante o dia. Um guarda-chuva azul.')
  ]));
  const out = montaParagrafos(limpaMargens(paginas)).map(b => b[1]).join(' ');
  assert.doesNotMatch(out, /CABEÇALHO/);
  assert.match(out, /guarda-chuva ao lado/);
  assert.match(out, /interessante o dia/);
});

/* ---------- Capas ---------- */
test('capas: nota de similaridade, consultas e nomes de arquivo', () => {
  assert.ok(pontua('Dom Casmurro Machado de Assis', { titulo: 'Dom Casmurro', autores: 'Machado de Assis' }) > 0.9);
  assert.ok(pontua('Dom Casmurro', { titulo: 'Guia de Cozinha Francesa', autores: 'Outro' }) < 0.3);
  assert.equal(norm('  Ação  &  Coração!! '), 'acao coracao');
  assert.equal(consultaValida('sla'), false);
  assert.equal(consultaValida('Dom Casmurro'), true);
  assert.equal(nomeParaBusca('Dom_Casmurro (2ª ed) [1].epub'), 'Dom Casmurro');
  const q = consultasDe([['p', 'Dom Casmurro'], ['p', 'Machado de Assis'], ['p', 'Uma frase longa o bastante para virar consulta por frase, com várias palavras do começo do livro.']], 'dom.epub');
  assert.equal(q[0].q, 'Dom Casmurro Machado de Assis');
  assert.ok(q.some(x => x.tipo === 'frase'));
});

/* ---------- Backup: um arquivo editado à mão não injeta nada ---------- */
test('backup: limpaMeta e limpaBlocos descartam o que não é esperado', () => {
  assert.equal(limpaMeta({ nome: 'sem id' }), null);
  const m = limpaMeta({ id: 'x', nome: 'Livro', tipo: 'hack', pct: 'cem', pag: 3, capaUrl: 'javascript:alert(1)', extra: '<img onerror=1>', consultas: [{ q: 'a b', tipo: 'frase' }, 5] });
  assert.equal(m.tipo, 'livro'); assert.equal(m.pag, 3); assert.equal(m.pct, undefined);
  assert.equal(m.capaUrl, null); assert.equal(m.extra, undefined); assert.equal(m.consultas.length, 1);
  assert.equal(limpaMeta({ id: 'x', nome: 'L', capaUrl: 'https://exemplo.com/c.jpg' }).capaSoOnline, true);
  assert.deepEqual(limpaBlocos([['h', 'T'], ['p', 'x'], ['q', 'y'], 5, ['p', 7]]), [['h', 'T'], ['p', 'x'], ['p', 'y']]);
  assert.equal(limpaBlocos('nada'), null);
  assert.equal(limpaBlocos([]), null);
});
