#!/usr/bin/env python3
"""Gera os arquivos de teste (EPUBs, TXTs) em tests/e2e/fixtures/. Uso: python3 tests/e2e/gerar-fixtures.py"""
import zipfile, random, os
random.seed(7)
AQUI = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures'); os.makedirs(AQUI, exist_ok=True)
P = lambda n: os.path.join(AQUI, n)
palavras = "o a de que e do da em um para com não uma os no se na por mais as dos como mas foi ao ele das tem seu sua ou ser quando muito nos já está eu também só pelo pela até isso ela entre era depois sem mesmo aos ter seus quem nas me esse eles estão você tinha foram essa casa tempo vida homem mulher caminho noite dia rio montanha silêncio memória caderno janela estrada cidade amigo sombra luz palavra história".split()
def frase():
    n = random.randint(8, 22); w = [random.choice(palavras) for _ in range(n)]; w[0] = w[0].capitalize(); return ' '.join(w) + '.'
def para(): return ' '.join(frase() for _ in range(random.randint(3, 9)))

def epub(nome, caps, lang='pt-BR', titulo='Livro Teste'):
    z = zipfile.ZipFile(P(nome), 'w')
    z.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
    z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    items = ''; spine = ''
    for i, (tit, corpo) in enumerate(caps):
        z.writestr(f'OEBPS/c{i}.xhtml', f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>{tit}</title></head><body>{corpo}</body></html>', compress_type=zipfile.ZIP_DEFLATED)
        items += f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>'; spine += f'<itemref idref="c{i}"/>'
    z.writestr('OEBPS/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><ol><li>NAVEGACAO_NAO_DEVE_APARECER</li></ol></nav></body></html>')
    items += '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    z.writestr('OEBPS/content.opf', f'<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{titulo}</dc:title><dc:language>{lang}</dc:language></metadata><manifest>{items}</manifest><spine>{spine}</spine></package>')
    z.close()

# livro grande: 60 capítulos (~1,6 milhão de caracteres)
caps = []
for c in range(60):
    corpo = f'<h1>Capítulo {c+1}: {" ".join(random.choice(palavras) for _ in range(3)).title()}</h1>'
    for _ in range(60): corpo += f'<p>{para()}</p>'
    caps.append((f'Cap {c+1}', corpo))
epub('grande.epub', caps)

# casos difíceis: texto solto em div, título por classe, <br>, nav, idioma
epub('dificil.epub', [
 ('A', '<div>Texto solto antes. <p>Parágrafo dentro do div.</p> Texto solto depois do parágrafo.</div>'
       '<p class="chapter-title">Capítulo Falso Em Parágrafo</p><p>Corpo normal do capítulo com bastante texto para ser um parágrafo de verdade, passando de cem caracteres para não parecer título nenhum mesmo.</p>'
       '<p>Linha um<br/>linha dois<br/>linha três.</p><p>Uma <em>palavra em itálico</em> e <b>negrito</b> no meio.</p>'),
 ('B', '<h2>Segundo capítulo</h2><p>The quick brown fox jumps over the lazy dog and the other people were there when it was said.</p>'),
], lang='en-US', titulo='Hard Book')

w = ["the","of","and","to","in","that","it","was","for","on","are","as","with","his","they"]
epub('ingles.epub', [('E1', '<h1>Chapter One</h1>' + ''.join(f'<p>{" ".join(random.choice(w) for _ in range(40))}.</p>' for _ in range(40)))], lang='en')

# TXT em Latin-1 e em UTF-8, com hífens de fim de linha
txt = ("A inteligência artificial não é guarda-\nchuva de todas as soluções, mas é uma ferramenta inte-\nressante para quem lê.\n\n"
       "Ação, coração, não, você, vovó e maçã.\nO guarda-chuva é útil. Um guarda-chuva grande.\n\n" * 5)
open(P('latin1.txt'), 'wb').write(txt.encode('latin-1'))
open(P('utf8.txt'), 'wb').write(txt.encode('utf-8'))
print('fixtures em', AQUI)
