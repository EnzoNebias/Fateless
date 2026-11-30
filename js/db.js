/* Fateless — armazenamento no aparelho (IndexedDB)
   kv        : preferências antigas (só para migrar a versão anterior)
   livros    : um registro por livro/arquivo (nome, tipo, página onde parou...)
   conteudo  : o texto de cada livro
   capas     : a imagem da capa de cada livro                                    */

export const db = new Promise((ok, err) => {
  if (!('indexedDB' in globalThis)) { err(new Error('IndexedDB indisponível')); return; }
  const r = indexedDB.open('fateless', 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    for (const s of ['kv', 'conteudo', 'capas']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    if (!d.objectStoreNames.contains('livros')) d.createObjectStore('livros', { keyPath: 'id' });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => err(r.error);
});
db.catch(() => {});      // o erro é tratado em cada operação; isto só evita "unhandled rejection"

export function dbOp(loja, modo, fn) {
  return db.then(d => new Promise((ok, err) => {
    const tx = d.transaction(loja, modo);
    let res; const rq = fn(tx.objectStore(loja));
    if (rq) rq.onsuccess = () => { res = rq.result; };
    tx.oncomplete = () => ok(res);
    tx.onerror = tx.onabort = () => err(tx.error);
  }));
}
export const kv = { get: k => dbOp('kv', 'readonly', s => s.get(k)), del: k => dbOp('kv', 'readwrite', s => s.delete(k)) };
export const lojaLivros = {
  todos: () => dbOp('livros', 'readonly', s => s.getAll()),
  put: m => dbOp('livros', 'readwrite', s => s.put(m)),
  del: id => dbOp('livros', 'readwrite', s => s.delete(id))
};
export const conteudo = {
  get: id => dbOp('conteudo', 'readonly', s => s.get(id)),
  put: (id, v) => dbOp('conteudo', 'readwrite', s => s.put(v, id)),
  del: id => dbOp('conteudo', 'readwrite', s => s.delete(id))
};
export const capas = {
  get: id => dbOp('capas', 'readonly', s => s.get(id)),
  put: (id, v) => dbOp('capas', 'readwrite', s => s.put(v, id)),
  del: id => dbOp('capas', 'readwrite', s => s.delete(id)),
  todas: () => db.then(d => new Promise((ok, err) => {
    const mapa = new Map();
    const rq = d.transaction('capas').objectStore('capas').openCursor();
    rq.onsuccess = () => { const c = rq.result; if (c) { mapa.set(c.key, c.value); c.continue(); } else ok(mapa); };
    rq.onerror = () => err(rq.error);
  }))
};

/* ---------- Proteção contra despejo ---------- */
// Pede ao navegador para não apagar os dados do app quando faltar espaço. Devolve true/false/null (sem suporte).
export async function protegeArmazenamento() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}
export async function estadoArmazenamento() {
  const r = { protegido: null, usado: null, cota: null };
  try {
    if (navigator.storage && navigator.storage.persisted) r.protegido = await navigator.storage.persisted();
    if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); r.usado = e.usage; r.cota = e.quota; }
  } catch {}
  return r;
}
