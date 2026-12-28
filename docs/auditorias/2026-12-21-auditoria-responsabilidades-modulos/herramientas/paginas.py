"""Piezas comunes de las páginas de evidencia: código con números de línea, terminal, tablas y
matrices. Las usa `evidencia_contabilidad.py`; solo lee el repositorio (git show) y escribe HTML."""
import html
import os
import re
import subprocess

CSS = """
:root { --ink:#101828; --muted:#475467; --line:#eaecf0; --hl:#fee4e2; --bar:#d92d20; }
* { box-sizing: border-box; }
body { margin:0; padding:24px; background:#f4f5f8; font:14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; color:var(--ink); width:1440px; }
h1 { font-size:20px; margin:0 0 6px; }
.lead { margin:0 0 16px; color:var(--muted); max-width:1380px; }
.pane { background:#fff; border:1px solid #d0d5dd; border-radius:8px; margin-bottom:16px; overflow:hidden; }
.pane > h2 { font:600 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; margin:0; padding:8px 12px; background:#f9fafb; border-bottom:1px solid var(--line); }
.pane > .note { font:13px/1.45 system-ui, sans-serif; color:var(--muted); padding:6px 12px; border-bottom:1px solid var(--line); }
table.code { border-collapse:collapse; width:100%; font:12.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
table.code td { padding:0 10px; white-space:pre-wrap; vertical-align:top; }
table.code td.n { color:#667085; text-align:right; width:56px; border-right:1px solid var(--line); }
table.code td.tag { width:340px; font:600 11.5px/1.55 system-ui, sans-serif; color:#b42318; white-space:normal; }
table.code tr.hl td { background:var(--hl); }
table.code tr.hl td.n { color:#b42318; font-weight:700; box-shadow: inset 3px 0 0 var(--bar); }
table.code tr.ok td { background:#ecfdf3; } table.code tr.ok td.tag { color:#067647; }
table.code tr.ok td.n { color:#067647; font-weight:700; box-shadow: inset 3px 0 0 #067647; }
table.code tr.gap td { color:#667085; background:#f9fafb; text-align:center; }
.term { background:#101828; color:#e4e7ec; font:12.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding:12px; white-space:pre-wrap; margin:0; }
.term .cmd { color:#7cd4fd; } .term .bad { color:#fda29b; font-weight:700; } .term .good { color:#75e0a7; font-weight:700; }
table.data { border-collapse:collapse; width:100%; font-size:13px; }
table.data th, table.data td { border-bottom:1px solid var(--line); padding:6px 10px; text-align:left; vertical-align:top; }
table.data th { background:#f9fafb; font-weight:600; }
table.data td.num, table.data th.num { text-align:right; font-variant-numeric: tabular-nums; }
table.data tr.bad td { background:var(--hl); }
table.dsm { border-collapse:separate; border-spacing:2px; font-size:13px; margin:10px 12px 12px; }
table.dsm th { font-weight:600; padding:6px 8px; text-align:left; white-space:nowrap; }
table.dsm th.col { text-align:center; min-width:104px; font-size:12px; }
table.dsm td { text-align:center; height:34px; border-radius:4px; background:#f9fafb; font-variant-numeric: tabular-nums; }
table.dsm td.self { background:#d0d5dd; } table.dsm td.one { background:#e4e7ec; font-weight:600; }
table.dsm td.two { background:#fecdca; font-weight:700; outline:2px solid var(--bar); outline-offset:-2px; }
code { font:12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background:#f2f4f7; padding:1px 4px; border-radius:4px; }
footer { color:#667085; font-size:12px; margin-top:6px; }
"""

esc = lambda t: html.escape(str(t), quote=False)


class Raw(str):
    """HTML ya escapado para una celda."""


class Paginas:
    def __init__(self, repo, salida, rev, solo=()):
        self.repo, self.salida, self.rev, self.solo = repo, salida, rev, set(solo)
        os.makedirs(salida, exist_ok=True)

    def lineas(self, rel):
        r = subprocess.run(['git', '-C', self.repo, 'show', f'{self.rev}:{rel}'], capture_output=True, text=True, check=True)
        return r.stdout.split('\n')

    def linea(self, rel, texto, desde=1):
        """Número de la primera línea que contiene `texto`, a partir de `desde`."""
        for i, l in enumerate(self.lineas(rel), 1):
            if i >= desde and texto in l:
                return i
        raise SystemExit(f'{rel}: no aparece «{texto}»')

    def codigo(self, rel, rangos, mal=None, bien=None, nota=None):
        """`mal` y `bien`: {línea: etiqueta}; una etiqueta vacía solo resalta la línea."""
        lineas, mal, bien, filas = self.lineas(rel), mal or {}, bien or {}, []
        for i, (a, b) in enumerate(rangos):
            if i:
                filas.append('<tr class="gap"><td class="n">⋯</td><td></td><td class="tag"></td></tr>')
            for n in range(a, min(b, len(lineas)) + 1):
                clase = 'hl' if n in mal else 'ok' if n in bien else ''
                etiqueta = mal.get(n) or bien.get(n) or ''
                filas.append(f'<tr class="{clase}"><td class="n">{n}</td><td>{esc(lineas[n - 1]) or " "}</td><td class="tag">{esc(etiqueta)}</td></tr>')
        for n in list(mal) + list(bien):
            assert any(a <= n <= b for a, b in rangos), f'{rel}: la línea {n} está fuera de los rangos'
        return f'<div class="pane"><h2>{esc(rel)}:{rangos[0][0]}–{rangos[-1][1]}</h2>{self.nota(nota)}<table class="code">{"".join(filas)}</table></div>'

    @staticmethod
    def nota(texto):
        return f'<div class="note">{texto}</div>' if texto else ''

    def terminal(self, titulo, orden, salida, marcas=(), nota=None):
        cuerpo = esc(salida)
        for patron, clase in marcas:
            cuerpo = re.sub(patron, lambda m: f'<span class="{clase}">{m.group(0)}</span>', cuerpo)
        return f'<div class="pane"><h2>{esc(titulo)}</h2>{self.nota(nota)}<pre class="term"><span class="cmd">$ {esc(orden)}</span>\n{cuerpo}</pre></div>'

    def tabla(self, titulo, cabeceras, filas, nota=None, mal=lambda f: False, numericas=()):
        cab = ''.join(f'<th class="{"num" if i in numericas else ""}">{esc(h)}</th>' for i, h in enumerate(cabeceras))
        cuerpo = []
        for f in filas:
            celdas = ''.join(f'<td class="{"num" if i in numericas else ""}">{c if isinstance(c, Raw) else esc(c)}</td>' for i, c in enumerate(f))
            cuerpo.append(f'<tr class="{"bad" if mal(f) else ""}">{celdas}</tr>')
        return f'<div class="pane"><h2>{esc(titulo)}</h2>{self.nota(nota)}<table class="data"><thead><tr>{cab}</tr></thead><tbody>{"".join(cuerpo)}</tbody></table></div>'

    def pagina(self, nombre, titulo, entrada, paneles):
        if self.solo and nombre.split('-')[0] not in self.solo:
            return
        pie = f'Código en {self.rev} · auditoría del módulo de Contabilidad (2026-12-22) · generado con herramientas/evidencia_contabilidad.py'
        doc = (f'<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{esc(titulo)}</title><style>{CSS}</style></head>'
               f'<body><h1>{esc(titulo)}</h1><p class="lead">{entrada}</p>{"".join(paneles)}<footer>{esc(pie)}</footer></body></html>')
        with open(os.path.join(self.salida, nombre + '.html'), 'w', encoding='utf-8') as f:
            f.write(doc)
        print(nombre)
