# Componentes de terceiros / Third-party components

O Fateless usa os componentes abaixo. Eles **não** fazem parte da licença
proprietária do arquivo `LICENSE` e seguem os termos de seus próprios donos.

## pdf.js

- Arquivos: `pdf.min.mjs`, `pdf.worker.min.mjs`
- Autor: Mozilla Foundation e colaboradores
- Licença: Apache License 2.0 (texto completo em `LICENSE-pdfjs.txt`)
- Projeto: https://github.com/mozilla/pdf.js

Os arquivos são distribuídos sem modificação, a partir do pacote
`pdfjs-dist` (build "legacy"), e mantêm o aviso de licença original no
cabeçalho.

## Gelasio

- Arquivo: `Gelasio-Regular.ttf`
- Autores: The Gelasio Project Authors (Eben Sorkin) — https://github.com/SorkinType/Gelasio
- Licença: SIL Open Font License 1.1 (texto completo em `LICENSE-Gelasio-OFL.txt`)

O arquivo foi **modificado** em relação ao original: instância estática do peso
400 (Regular) e subconjunto apenas com caracteres latinos, para ficar menor
(~50 KB). A fonte não declara "Reserved Font Name", então o nome original foi
mantido. Pela OFL, ela pode ser usada, copiada e redistribuída junto com o app
(inclusive este), desde que o aviso de copyright e a licença acompanhem o arquivo.

## Histórico

Versões anteriores do repositório distribuíam a fonte **Bookerly** (Amazon,
proprietária). Ela foi removida; a licença dela não permitia redistribuição.
Quem usou o Fateless com a Bookerly passa automaticamente para a Gelasio.
