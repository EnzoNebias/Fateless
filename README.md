# Fateless

Leitor de livros que roda no navegador. Abre **EPUB, PDF e TXT**, funciona **offline**, vira app no celular (PWA) e guarda tudo **só no seu aparelho**: sem conta, sem servidor, sem rastreamento.

**Usar agora:** https://enzonebias.github.io/Fateless/

---

## O que ele faz

**Leitura**
- Páginas no estilo Kindle (toque ou deslize), com a posição salva automaticamente. Trocar a fonte, o tamanho ou girar o aparelho **não faz você perder o lugar**.
- Tamanho da letra por botões **A- / A+** ou **pinça** com dois dedos.
- Quatro fontes (Gelasio, Times New Roman, Arial, Sans serif) e modo claro/escuro.
- Em telas largas a coluna de texto é limitada (~68 caracteres por linha) e centralizada.
- Hifenização automática no idioma do livro (detectado do EPUB ou do próprio texto).

**Navegação**
- Botão **☰** na barra: barra deslizante para pular para qualquer página e lista de **capítulos** (com o capítulo atual destacado).
- Teclado: `←` `→` `PageUp` `PageDown` `Espaço` viram a página; `Home` / `End` vão ao início / fim; `Esc` fecha painéis e janelas.

**Biblioteca**
- Capas (do próprio EPUB, da primeira página do PDF, ou buscadas na internet), progresso por livro, tempo lido e estimativa de tempo restante pelo seu ritmo.
- Edição de nome e capa, remoção de livros.
- **Backup**: exporta toda a biblioteca (textos, capas, progresso) para um `.json` e importa de volta. Serve para trocar de aparelho ou se proteger de limpeza de dados do navegador.

**Entrada de arquivos**
- Botão **Abrir livro** (aceita vários arquivos de uma vez).
- **Arrastar e soltar** na janela (computador).
- **Abrir com…** e **Compartilhar para o Fateless**, quando instalado como app (veja abaixo).

**Offline**
- Depois da primeira visita, o app inteiro (incluindo o leitor de PDF) funciona sem internet. Quando sai uma versão nova, o app **avisa** e só troca quando você toca em *Atualizar*.

---

## Privacidade

- Os livros **nunca saem do aparelho**. Ficam no IndexedDB do navegador.
- A **única** coisa que usa a internet é a busca de capas, e só quando você abre um arquivo como **"Livro"** (ou toca em *Buscar na web* na edição). Nesse caso, são enviados ao **Google Livros** e ao **Open Library** o título (lido do começo do livro ou do nome do arquivo) e **uma frase do início do texto**. Se não quiser isso, abra o arquivo como "Arquivo" ou "Outro".
- Não há cookies, analytics nem contas.

---

## Como funciona por dentro

```
index.html            estrutura da página (telas, painéis, janelas)
app.css               visual (temas claro/escuro, leitor, painéis)
sw.js                 service worker: offline, atualizações, "Compartilhar para o Fateless"
manifest.webmanifest  instalação como app, ícones, "Abrir com…", share target
js/
  app.js              interface e estado: biblioteca, leitor paginado, gestos, importação
  parsers.js          TXT / EPUB / PDF → blocos de texto; hifenização; detecção de idioma
  capas.js            busca e escolha de capas na internet
  db.js               armazenamento (IndexedDB) e pedido de armazenamento persistente
  backup.js           exportar / importar a biblioteca
  imagens.js          reduz capas para ocupar pouco espaço
  inflate.js          descompressão em JS puro (plano B quando o navegador não tem a nativa)
pdf.min.mjs, pdf.worker.min.mjs   pdf.js (Mozilla), carregado só ao abrir um PDF
Gelasio-Regular.ttf   fonte padrão de leitura (SIL OFL 1.1)
tests/                testes automatizados (veja "Desenvolvimento")
```

### O leitor paginado (a parte menos óbvia)

O texto de um livro é uma lista de **blocos** (`['h', título]` ou `['p', parágrafo]`). Para virar páginas, o texto corre em colunas CSS do tamanho da tela e a "página" é um deslocamento horizontal.

Colocar o livro **inteiro** numa coluna só ficava lento em livros grandes. Por isso o livro é dividido em **seções** (de ~12 mil a ~50 mil caracteres, começando de preferência em títulos):

1. Só a **seção aberta** fica no DOM (algumas dezenas de blocos).
2. As outras seções têm as páginas **contadas em segundo plano**, num elemento invisível, nos intervalos livres do navegador.
3. Até a contagem acabar, o total de páginas é uma estimativa e aparece com **≈** (ex.: `12 / ≈2300`). Depois fica exato.
4. O ponto de leitura é guardado como **índice de bloco**, não como número de página. Por isso sobrevive a qualquer mudança de layout.

### Ritmo e tempo de leitura

- O relógio só corre com o livro aberto, a aba visível e atividade nos últimos 2 minutos.
- Uma página só entra no cálculo de ritmo se você ficou nela um tempo plausível (teto de ~1000 palavras/min) e ainda não a tinha lido. Folhear rápido, ou voltar e avançar, **não infla** o ritmo nem a estimativa de "tempo restante".

### Leitura de arquivos

| Formato | Como é lido |
|---|---|
| **TXT** | UTF-8; se não for UTF-8 válido, cai para Windows-1252 (livros antigos). Parágrafos por linha em branco (ou por linha, se houver poucas). |
| **EPUB** | ZIP lido à mão (diretório central + `DecompressionStream`, com `inflate.js` de reserva). Segue `container.xml` → OPF → *spine*. Texto solto dentro de `<div>`, `<br>` e parágrafos marcados como título (por classe ou `epub:type`) são tratados. O `nav` não vira texto. |
| **PDF** | pdf.js. Remove números de página e cabeçalhos/rodapés repetidos (só nas margens), detecta títulos pelo tamanho da fonte e remonta parágrafos. PDF escaneado (só imagem) não é suportado. |

**Hifens de fim de linha** (`guarda-` / `chuva`): o app olha o resto do livro. Se `guarda-chuva` aparece escrito com hífen e `guardachuva` não, mantém o hífen; senão junta a palavra (`inte-` + `ressante` → `interessante`).

---

## Instalar como app

- **Android / Chrome / Edge:** menu → *Instalar app*.
- **iPhone / iPad (Safari):** Compartilhar → *Adicionar à Tela de Início*.

Quando instalado no **Chrome/Edge**, o Fateless também aparece em:
- **Abrir com…** para arquivos `.epub`, `.pdf` e `.txt`;
- o menu **Compartilhar** do Android.

> *Abrir com…* e *Compartilhar* dependem do navegador (Chromium) e do app estar instalado. No iOS/Safari ainda não existem; use o botão *Abrir livro*.

---

## Limitações conhecidas

- O texto é exibido **sem formatação**: itálico, negrito, imagens, notas de rodapé e tabelas do EPUB/PDF não são preservados.
- Não há seleção de texto, destaques, anotações nem busca no livro.
- PDF com várias colunas, tabelas ou muitas notas pode sair com a ordem do texto bagunçada.
- EPUB com DRM e PDF escaneado (sem texto) não abrem.
- Livros em idiomas com alfabeto não latino usam a fonte do sistema, pois a Gelasio incluída cobre só caracteres latinos.
- O **armazenamento** pode ser apagado pelo navegador (ex.: pouco espaço, ou Safari sem o app instalado). O app pede armazenamento persistente, mas **nenhum navegador garante**. Faça backups de vez em quando.
- *Abrir com…* e *Compartilhar* só em PWA instalado no Chromium.
- A cor da barra de status (`theme-color`) segue o modo claro/escuro **dentro do app**, mas o manifesto só aceita uma cor; a tela de abertura (*splash*) do Android usa sempre a clara.

---

## Desenvolvimento

Não há *build*: é HTML + CSS + JavaScript (módulos ES). Basta servir a pasta:

```bash
npm run serve          # http://localhost:8080  (python3 -m http.server)
```

> Abrir o `index.html` direto do disco (`file://`) não funciona: módulos ES e service worker exigem `http://`.

### Testes

```bash
npm test               # unitários (Node 18+, sem dependências): inflate, ZIP, hifens,
                       # idioma, PDF (montagem de parágrafos), capas e validação do backup

# testes de navegador (Chromium headless via Playwright):
npm install
npx playwright install chromium
npm run fixtures       # gera EPUBs/TXT/PDF de exemplo em tests/e2e/fixtures/
npm run serve &        # em outro terminal, se preferir
FATELESS_URL=http://localhost:8080/ npm run test:e2e
```

Os testes de navegador cobrem: abrir EPUB/PDF/TXT, livro grande (60 capítulos), capítulos e barra de páginas, 400 viradas atravessando seções, troca de fonte mantendo o lugar, largura no desktop, teclado e foco nas janelas, backup (ida e volta), `localStorage` bloqueado, navegador sem `DecompressionStream`, ritmo, pinça, arrastar e soltar, offline, capas (com e sem CORS), *Compartilhar* e aviso de nova versão.

### Ao mexer no código

- **Novo arquivo do app?** Inclua em `OPCIONAIS` no `sw.js` para funcionar offline e suba o número de `CACHE` (o que muda a *lista* de arquivos precisa de versão nova do cache).
- Arquivos de código e páginas usam **rede primeiro** (você vê as mudanças ao recarregar); fonte, ícones e pdf.js usam **cache primeiro e se atualizam sozinhos**.
- Mudou o modelo de dados do IndexedDB? Suba a versão em `db.js` (`indexedDB.open('fateless', N)`) e trate a migração em `onupgradeneeded`.

---

## Licenças

- O Fateless é **software proprietário**: veja [`LICENSE`](LICENSE).
- **pdf.js** (Mozilla): Apache 2.0 — [`LICENSE-pdfjs.txt`](LICENSE-pdfjs.txt).
- **Gelasio** (The Gelasio Project Authors): SIL OFL 1.1 — [`LICENSE-Gelasio-OFL.txt`](LICENSE-Gelasio-OFL.txt).
- Detalhes e histórico em [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
