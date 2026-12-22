#!/usr/bin/env python3
"""Comprueba que toda cita textual en inglés de un documento existe en una fuente guardada.

Extrae lo que va entre «comillas angulares», se queda con lo que está en inglés y lo busca en `evidencias/fuentes/`, en
la guía de diseño archivada en `docs/fluent2/`, en el registro de búsquedas y en el código del repositorio. Ignora
etiquetas, saltos de línea y espacios repetidos.

No encontrarla no siempre es un error: ERPNext es GPL-3.0 y se cita por archivo y línea, sin copiarlo.

    python3 -I citas_en_fuentes.py <raíz del repositorio> <documento.md> [más documentos] [--ver]
"""
import html
import pathlib
import re
import sys

INGLES = re.compile(
    r"\b(the|of|and|to|for|with|when|you|your|is|are|that|this|from|not|or|an|by|on|at|user|must|a)\b", re.I
)
ESPANOL = re.compile(r"[ñáéíóú¿¡]|\b(el|la|los|las|de|que|para|una?|con|del|se|en|y|ve|no)\b", re.I)


def plano(texto):
    texto = re.sub(r"<[^>]+>", " ", texto)
    texto = html.unescape(texto)
    texto = re.sub(r":[a-z]+:(?=`)", "", texto)  # papeles de reStructuredText: :guilabel:`Texto`
    for a, b in (("’", "'"), ("“", '"'), ("”", '"'), ("*", ""), ("`", ""), ("_", " ")):
        texto = texto.replace(a, b)
    texto = re.sub(r"\s+", " ", texto).strip()
    return re.sub(r" (?=[.,;:)])", "", texto)


def partes(cita):
    """Una cita con «[…]» son dos trozos: cada uno tiene que estar en la misma fuente."""
    return [p.strip().rstrip(".") for p in re.split(r"\[…\]|\[\.\.\.\]", cita) if p.strip()]


def en_ingles(cita):
    palabras = re.findall(r"[A-Za-z']+", cita)
    return len(palabras) >= 5 and len(INGLES.findall(cita)) >= 2 and not ESPANOL.search(cita)


def fuentes(raiz, carpeta):
    for base in (carpeta / "evidencias" / "fuentes", raiz / "docs" / "fluent2"):
        for ruta in sorted(base.rglob("*")):
            if ruta.is_file() and ruta.suffix in {".md", ".mdx", ".rst", ".html", ".adoc", ".json"}:
                yield ruta
    yield carpeta / "evidencias" / "busquedas-web.md"


def codigo(raiz):
    for base in ("apps/backend/api/src/app", "apps/core/client-web/src/app"):
        for ruta in sorted((raiz / base).rglob("*")):
            if ruta.is_file() and ruta.suffix in {".ts", ".html", ".scss"}:
                yield ruta


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    ver = "--ver" in sys.argv
    if len(args) < 2:
        sys.exit(__doc__)
    raiz = pathlib.Path(args[0]).resolve()
    total = malas = 0
    textos = None
    for nombre in args[1:]:
        documento = pathlib.Path(nombre).resolve()
        citas = sorted({plano(c) for c in re.findall(r"«([^»]+)»", documento.read_text(encoding="utf-8"))})
        citas = [c for c in citas if en_ingles(c)]
        if textos is None:
            textos = [(r, plano(r.read_text(encoding="utf-8", errors="replace"))) for r in fuentes(raiz, documento.parent)]
        # Los comentarios del código empiezan cada línea con « * » o «//»: se quitan antes de comparar.
        pendientes = [c for c in citas if not any(all(p in t for p in partes(c)) for _, t in textos)]
        en_codigo = {}
        if pendientes:
            for ruta in codigo(raiz):
                t = plano(re.sub(r"^\s*(//|\*)\s?", "", ruta.read_text(encoding="utf-8", errors="replace"), flags=re.M))
                for c in pendientes:
                    if c not in en_codigo and all(p in t for p in partes(c)):
                        en_codigo[c] = ruta
        for c in citas:
            total += 1
            donde = next((r for r, t in textos if all(p in t for p in partes(c))), None) or en_codigo.get(c)
            if donde is None:
                malas += 1
                print(f"NO ESTÁ  {documento.name}: «{c}»")
            elif ver:
                print(f"{donde.relative_to(raiz)}: «{c[:90]}»")
    print(f"{total} citas en inglés, {malas} sin fuente guardada")
    sys.exit(1 if malas else 0)


if __name__ == "__main__":
    main()
