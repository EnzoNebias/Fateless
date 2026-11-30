/* Fateless — descompressão "deflate" (RFC 1951) em JavaScript puro.
   Serve de plano B para navegadores sem DecompressionStream('deflate-raw'),
   que é o que o leitor de EPUB usa normalmente. Baseado no algoritmo do "puff" (zlib). */

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDEM = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// Tabela de Huffman canônica: quantos códigos há de cada tamanho + os símbolos em ordem
function constroi(comp, n) {
  const cont = new Uint16Array(16), simb = new Uint16Array(n);
  for (let i = 0; i < n; i++) cont[comp[i]]++;
  cont[0] = 0;
  const desl = new Uint16Array(16);
  for (let i = 1; i < 16; i++) desl[i] = desl[i - 1] + cont[i - 1];
  for (let i = 0; i < n; i++) if (comp[i]) simb[desl[comp[i]]++] = i;
  return { cont, simb };
}

let fixas = null;
function tabelasFixas() {
  if (fixas) return fixas;
  const l = new Uint8Array(288);
  l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
  const d = new Uint8Array(30).fill(5);
  return (fixas = { lit: constroi(l, 288), dist: constroi(d, 30) });
}

export function inflateRaw(src) {
  let pos = 0, buf = 0, cnt = 0;
  let out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0;

  const bits = n => {
    while (cnt < n) {
      if (pos >= src.length) throw new Error('inflate: dados truncados');
      buf |= src[pos++] << cnt; cnt += 8;
    }
    const v = buf & ((1 << n) - 1);
    buf >>>= n; cnt -= n;
    return v;
  };
  const decod = h => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.cont[len];
      if (code - count < first) return h.simb[index + (code - first)];
      index += count; first += count; first <<= 1; code <<= 1;
    }
    throw new Error('inflate: código inválido');
  };
  const garante = k => {
    if (op + k <= out.length) return;
    let m = out.length * 2; while (m < op + k) m *= 2;
    const o = new Uint8Array(m); o.set(out.subarray(0, op)); out = o;
  };

  let ultimo;
  do {
    ultimo = bits(1);
    const tipo = bits(2);
    if (tipo === 0) {                                   // bloco sem compressão
      buf = 0; cnt = 0;
      if (pos + 4 > src.length) throw new Error('inflate: dados truncados');
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      if (pos + len > src.length) throw new Error('inflate: dados truncados');
      garante(len); out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
      continue;
    }
    let lit, dist;
    if (tipo === 1) ({ lit, dist } = tabelasFixas());
    else if (tipo === 2) {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncod = bits(4) + 4;
      const comp = new Uint8Array(320);
      for (let i = 0; i < ncod; i++) comp[ORDEM[i]] = bits(3);
      const hc = constroi(comp.subarray(0, 19), 19);
      const lens = new Uint8Array(nlen + ndist);
      let i = 0;
      while (i < nlen + ndist) {
        const s = decod(hc);
        if (s < 16) lens[i++] = s;
        else {
          let rep, val = 0;
          if (s === 16) { if (!i) throw new Error('inflate: repetição inválida'); val = lens[i - 1]; rep = 3 + bits(2); }
          else if (s === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          if (i + rep > nlen + ndist) throw new Error('inflate: repetição inválida');
          while (rep--) lens[i++] = val;
        }
      }
      lit = constroi(lens.subarray(0, nlen), nlen);
      dist = constroi(lens.subarray(nlen), ndist);
    } else throw new Error('inflate: tipo de bloco inválido');

    for (;;) {
      let s = decod(lit);
      if (s < 256) { garante(1); out[op++] = s; }
      else if (s === 256) break;
      else {
        s -= 257;
        if (s >= 29) throw new Error('inflate: símbolo inválido');
        const len = LBASE[s] + bits(LEXT[s]);
        const ds = decod(dist);
        if (ds >= 30) throw new Error('inflate: distância inválida');
        const d = DBASE[ds] + bits(DEXT[ds]);
        if (d > op) throw new Error('inflate: distância além do início');
        garante(len);
        for (let k = 0; k < len; k++, op++) out[op] = out[op - d];
      }
    }
  } while (!ultimo);
  return out.subarray(0, op);
}
