/* Gera tests/e2e/fixtures/teste.pdf (precisa do pacote pdf-lib: npm i -D pdf-lib) */
const { PDFDocument, StandardFonts } = require('pdf-lib');
const fs = require('fs'), path = require('path');
(async () => {
  const dir = path.join(__dirname, 'fixtures'); fs.mkdirSync(dir, { recursive: true });
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const paginas = [
    ['Capítulo Um', ['Era uma tarde calma e o velho sentou-se na varanda com o seu guarda-', 'chuva velho ao lado, pensando em como a vida era inte-',
      'ressante para quem sabe ler com atenção as pequenas coisas.', 'Ninguém lembrava onde ficava a rua antiga.']],
    ['', ['No dia seguinte o guarda-chuva continuava ali. Um guarda-chuva grande e', 'azul, que o vento nunca conseguiu levar para longe da casa.',
      'A história seguia devagar, como seguem as histórias boas.']],
  ];
  for (let rep = 0; rep < 3; rep++) for (const [tit, linhas] of paginas) {
    const p = doc.addPage([420, 600]);
    p.drawText('REVISTA FATELESS - CABECALHO REPETIDO', { x: 40, y: 575, size: 8, font: f });
    let y = 520;
    if (tit) { p.drawText(tit, { x: 40, y, size: 22, font: fb }); y -= 50; }
    for (const l of linhas) { p.drawText(l, { x: 40, y, size: 11, font: f }); y -= 16; }
    p.drawText(String(doc.getPageCount()), { x: 205, y: 25, size: 9, font: f });
  }
  fs.writeFileSync(path.join(dir, 'teste.pdf'), await doc.save());
  console.log('pdf ok');
})();
