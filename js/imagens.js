/* Fateless — utilitários de imagem */

export const MIMES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

// Reduz a capa para ocupar pouco espaço
export async function reduzImagem(b, max = 480) {
  try {
    const bmp = await createImageBitmap(b);
    const e = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * e)); c.height = Math.max(1, Math.round(bmp.height * e));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return await new Promise(r => c.toBlob(x => r(x || b), 'image/jpeg', 0.85));
  } catch { return b; }
}
