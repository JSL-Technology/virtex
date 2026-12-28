#!/usr/bin/env python3
"""Claves de traducción que se componen al vuelo (composeKey) y a las que les falta un valor en el catálogo.

Uso: python3 -I claves_dinamicas.py <repo> <salida.json>

Para cada prefijo busca las uniones de literales y los enum cuyos valores coinciden con los del catálogo, y lista los
valores declarados que el catálogo no tiene. Es una lista de candidatas: cada una se confirma leyendo el tipo.
"""
import json
import os
import re
import sys

repo, salida = sys.argv[1:3]
APP = os.path.join(repo, 'apps/core/client-web/src/app')
cat = {}
for f in ('es.json', 'es.core.json'):
    cat.update(json.load(open(os.path.join(repo, 'apps/core/client-web/src/assets/i18n', f), encoding='utf-8')))
usos, uniones = {}, []
VACIAS = ('node_modules', 'dist', '.spec.ts')


def archivos(raiz, exts):
    for d, _, fs in os.walk(raiz):
        if any(v in d for v in VACIAS):
            continue
        for f in fs:
            if f.endswith(exts) and '.spec.' not in f:
                yield os.path.join(d, f)


for p in archivos(APP, ('.ts', '.html')):
    t = open(p, encoding='utf-8').read()
    for m in re.finditer(r"\b(?:k|composeKey|key|labelKey)\(\s*'([a-z][\w.]+)'\s*,\s*([^)\n]+)\)", t):
        usos.setdefault(m.group(1).rstrip('.'), []).append((os.path.relpath(p, repo), t[:m.start()].count('\n') + 1, m.group(2).strip()))
for raiz in (APP, os.path.join(repo, 'libs'), os.path.join(repo, 'apps/backend/api/src/app')):
    for p in archivos(raiz, ('.ts',)):
        t = open(p, encoding='utf-8').read()
        rel = os.path.relpath(p, repo)
        for m in re.finditer(r"((?:\|?\s*'[\w-]+'\s*)(?:\|\s*'[\w-]+'\s*)+)", t):
            uniones.append((frozenset(re.findall(r"'([\w-]+)'", m.group(1))), rel, t[:m.start()].count('\n') + 1))
        for m in re.finditer(r"enum\s+\w+\s*\{([^}]*)\}", t):
            v = frozenset(re.findall(r"=\s*'([\w-]+)'", m.group(1)))
            if len(v) > 1:
                uniones.append((v, rel, t[:m.start()].count('\n') + 1))
        for m in re.finditer(r"=\s*\[((?:\s*'[\w-]+'\s*,?)+)\]\s*as const", t):
            v = frozenset(re.findall(r"'([\w-]+)'", m.group(1)))
            if len(v) > 1:
                uniones.append((v, rel, t[:m.start()].count('\n') + 1))
norm = lambda s: re.sub(r'[^a-z0-9]+', '_', re.sub(r'([a-z0-9])([A-Z])', r'\1_\2', s).lower()).strip('_')
res = []
for pref, sitios in sorted(usos.items()):
    tiene = {k[len(pref) + 1:] for k in cat if k.startswith(pref + '.') and '.' not in k[len(pref) + 1:]}
    tn = {norm(x) for x in tiene}
    if not tiene:
        res.append({'prefijo': pref, 'sitios': sitios[:3], 'catalogo': [], 'faltan': ['(ninguna clave con este prefijo)'], 'tipo': None})
        continue
    mejores = {}
    for v, p, l in uniones:
        vn = {norm(x) for x in v}
        comunes = vn & tn
        if len(comunes) >= max(2, int(0.6 * len(vn))) and len(comunes) >= int(0.6 * len(tn)) and vn - tn:
            mejores.setdefault(tuple(sorted(vn - tn)), []).append(f'{p}:{l}')
    for faltan, donde in mejores.items():
        res.append({'prefijo': pref, 'sitios': sitios[:3], 'catalogo': sorted(tiene), 'faltan': list(faltan), 'tipo': donde[:4]})
json.dump({'prefijos': len(usos), 'candidatas': res}, open(salida, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(usos), 'prefijos;', len(res), 'candidatas')
for r in res:
    print('-', r['prefijo'], '→ faltan', r['faltan'], '|', r['sitios'][0][0].replace('apps/core/client-web/src/app/', ''), r['sitios'][0][1], r['sitios'][0][2][:40], '| tipo', (r['tipo'] or ['—'])[0])
