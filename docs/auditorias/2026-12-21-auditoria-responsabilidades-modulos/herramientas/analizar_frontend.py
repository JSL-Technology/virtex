#!/usr/bin/env python3
"""
Auditoría #33 — frontera entre features del cliente web de VIRTEX (apps/core/client-web).

    python3 -I analizar_frontend.py <raíz del repo> <salida.json>

Mide: tamaño por feature; imports entre features (producción); qué importa `core/` y `shared/`
de las features (inversión: la base dependiendo de lo que debería depender de ella); barriles de
compatibilidad en `core/api` y quién los usa; clientes HTTP por feature (`/api/v1/<recurso>`).
"""
import json
import os
import re
import sys
from collections import defaultdict

ROOT, OUT = sys.argv[1], sys.argv[2]
APP = os.path.join(ROOT, 'apps', 'core', 'client-web', 'src', 'app')
FEATURES = os.path.join(APP, 'features')


def strip_comments(src):
    src = re.sub(r'/\*[\s\S]*?\*/', lambda m: re.sub(r'[^\n]', ' ', m.group(0)), src)
    return re.sub(r'(?m)(^|[^:\'"`])//[^\n]*', lambda m: m.group(1), src)


def area_of(path):
    rel = os.path.relpath(path, APP).split(os.sep)
    if rel[0] == 'features' and len(rel) > 1:
        return 'features/' + rel[1]
    return rel[0]


files = []
for dp, _, names in os.walk(APP):
    for n in names:
        if n.endswith('.ts') and not n.endswith('.d.ts'):
            files.append(os.path.join(dp, n))
files.sort()


def is_spec(p):
    p = p.replace(os.sep, '/')
    return p.endswith('.spec.ts') or p.endswith('.testing.ts') or '/testing/' in p


size = defaultdict(lambda: {'files': 0, 'loc': 0, 'html': 0, 'specFiles': 0})
for dp, _, names in os.walk(APP):
    for n in names:
        p = os.path.join(dp, n)
        a = area_of(p)
        if n.endswith('.html'):
            size[a]['html'] += open(p, encoding='utf-8').read().count('\n') + 1
        elif n.endswith('.ts') and not n.endswith('.d.ts'):
            if is_spec(p):
                size[a]['specFiles'] += 1
            else:
                size[a]['files'] += 1
                size[a]['loc'] += open(p, encoding='utf-8').read().count('\n') + 1

def kind_of(source, dynamic):
    """How a base file reaches a feature: the route table loading a page lazily (the composition
    root, expected), a `core/api` barrel re-exporting a feature (compatibility debt), or anything
    else (the base depending on a feature)."""
    rel = os.path.relpath(source, APP).replace(os.sep, '/')
    if dynamic and (rel == 'app.routes.ts' or rel.startswith('core/modules/manifests/')):
        return 'composicion'
    if rel.startswith('core/api/'):
        return 'barril'
    return 'estatico'


IMPORT_RE = re.compile(r'''(?:from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\))''')
edges = defaultdict(list)
for f in files:
    if is_spec(f):
        continue
    a = area_of(f)
    code = strip_comments(open(f, encoding='utf-8').read())
    for i, line in enumerate(code.split('\n'), 1):
        for m in IMPORT_RE.finditer(line):
            t = m.group(1) or m.group(2)
            res = os.path.normpath(os.path.join(os.path.dirname(f), t))
            rel = os.path.relpath(res, APP)
            if rel.startswith('..'):
                continue
            b = area_of(res)
            if a == b:
                continue
            edges[(a, b)].append((f'{os.path.relpath(f, APP)}:{i} → {rel}', kind_of(f, m.group(2) is not None)))

cross_feature = {f'{a} → {b}': {'n': len(v), 'muestras': [s for s, _ in v][:6]} for (a, b), v in sorted(edges.items())
                 if a.startswith('features/') and b.startswith('features/')}
base_to_feature = {}
for (a, b), v in sorted(edges.items()):
    if a.startswith('features/') or not b.startswith('features/'):
        continue
    kinds = defaultdict(int)
    for _, kind in v:
        kinds[kind] += 1
    base_to_feature[f'{a} → {b}'] = {
        'n': len(v),
        'composicion': kinds['composicion'],
        'barril': kinds['barril'],
        'estatico': kinds['estatico'],
        'muestras': [s for s, _ in v][:6],
        'muestrasNoComposicion': [s for s, kind in v if kind != 'composicion'][:6],
    }

# Barriles de compatibilidad en core/api: archivos que solo re-exportan una feature.
barrels = []
API = os.path.join(APP, 'core', 'api')
for n in sorted(os.listdir(API)):
    p = os.path.join(API, n)
    if not n.endswith('.ts') or is_spec(p):
        continue
    code = strip_comments(open(p, encoding='utf-8').read()).strip()
    m = re.fullmatch(r"(?:export\s+\*\s+from\s+'([^']+)';\s*)+", code)
    if m:
        target = re.findall(r"from\s+'([^']+)'", code)
        users = []
        stem = 'core/api/' + n[:-3]
        for f in files:
            if f == p:
                continue
            src = open(f, encoding='utf-8').read()
            for mm in re.finditer(r"from\s+'([^']+)'", src):
                res = os.path.relpath(os.path.normpath(os.path.join(os.path.dirname(f), mm.group(1))), APP)
                if res == stem:
                    users.append(os.path.relpath(f, APP))
        barrels.append({'barril': 'core/api/' + n, 'apunta': target, 'usuarios': sorted(set(users))})

# Recursos HTTP de cada feature y de core/api.
resources = defaultdict(set)
for f in files:
    if is_spec(f):
        continue
    a = area_of(f)
    src = open(f, encoding='utf-8').read()
    for m in re.finditer(r"['`](?:\$\{[^}]+\})?/?(?:api/v1/)?([a-z][a-z0-9-]+)(?:/|['`?])", src):
        pass
    for m in re.finditer(r"api/v1/([a-z][a-z0-9-]+)", src):
        resources[a].add(m.group(1))
    for m in re.finditer(r"`\$\{[\w.]*(?:apiUrl|baseUrl|API_URL|environment\.apiUrl)[\w.]*\}/([a-z][a-z0-9-]+)", src):
        resources[a].add(m.group(1))

out = {
    'tamano': dict(sorted(size.items())),
    'entreFeatures': cross_feature,
    'baseHaciaFeatures': base_to_feature,
    'barrilesCoreApi': barrels,
    'recursosHttp': {k: sorted(v) for k, v in sorted(resources.items())},
    'totales': {
        'features': len([k for k in size if k.startswith('features/')]),
        'paresEntreFeatures': len(cross_feature),
        'importsEntreFeatures': sum(v['n'] for v in cross_feature.values()),
        'paresBaseHaciaFeatures': len(base_to_feature),
        'importsBaseHaciaFeatures': sum(v['n'] for v in base_to_feature.values()),
        'importsBaseHaciaFeaturesComposicion': sum(v['composicion'] for v in base_to_feature.values()),
        'importsBaseHaciaFeaturesBarril': sum(v['barril'] for v in base_to_feature.values()),
        'importsBaseHaciaFeaturesEstaticos': sum(v['estatico'] for v in base_to_feature.values()),
        'barriles': len(barrels),
        'barrilesSinUso': len([b for b in barrels if not b['usuarios']]),
    },
}
json.dump(out, open(OUT, 'w'), ensure_ascii=False, indent=1)
print(json.dumps(out['totales'], ensure_ascii=False, indent=1))
