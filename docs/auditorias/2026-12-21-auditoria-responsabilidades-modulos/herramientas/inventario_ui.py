#!/usr/bin/env python3
"""Auditoría visual — inventario de la arquitectura de información del cliente web de VIRTEX.

Solo lee archivos (no ejecuta código del repositorio). Uso:
    python3 -I inventario_ui.py <raíz del repo> <salida.json>

Produce, a partir de los manifiestos de módulo y del registro de ajustes:
  - cada módulo del riel (id, título, orden, panel al que pertenece, si está oculto);
  - cada ruta: path completo, tipo de ventana, permiso, plan, grupo y etiqueta del menú,
    componente y carpeta de la feature que lo implementa;
  - cada sección de Ajustes: grupo, alcance, permisos de ver y editar, componente;
  - las etiquetas resueltas al español con el catálogo del cliente.
"""
import json, os, re, sys

ROOT, OUT = sys.argv[1], sys.argv[2]
APP = os.path.join(ROOT, 'apps/core/client-web/src/app')
MAN = os.path.join(APP, 'core/modules/manifests')
ES = json.load(open(os.path.join(ROOT, 'apps/core/client-web/src/assets/i18n/es.json'), encoding='utf-8'))

def es(key):
    if not key: return None
    if key in ES: return ES[key]
    # catálogo anidado (por si alguna clave no es plana)
    node = ES
    for part in key.split('.'):
        if isinstance(node, dict) and part in node: node = node[part]
        else: return None
    return node if isinstance(node, str) else None

def strip_comments(src):
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith('//', i):
            j = src.find('\n', i); i = n if j < 0 else j
        elif src.startswith('/*', i):
            j = src.find('*/', i + 2); i = n if j < 0 else j + 2
        elif c in '\'"`':
            q = c; j = i + 1
            while j < n and src[j] != q:
                j += 2 if src[j] == '\\' else 1
            out.append(src[i:j + 1]); i = j + 1
        else:
            out.append(c); i += 1
    return ''.join(out)

def blocks(src, start):
    """Objetos {…} de primer nivel dentro del arreglo que abre en `start` (posición de '[')."""
    i, n, depth, res, cur = start + 1, len(src), 0, [], None
    while i < n:
        c = src[i]
        if c in '\'"`':
            q = c; j = i + 1
            while j < n and src[j] != q:
                j += 2 if src[j] == '\\' else 1
            i = j + 1; continue
        if c in '{[(':
            if depth == 0 and c == '{': cur = i
            depth += 1
        elif c in '}])':
            depth -= 1
            if depth == 0 and c == '}' and cur is not None:
                res.append(src[cur:i + 1]); cur = None
            if depth < 0: break
        i += 1
    return res

def field(body, name):
    m = re.search(r'\b' + name + r"\s*:\s*'([^']*)'", body)
    return m.group(1) if m else None

def load_target(body, base_dir):
    m = re.search(r"import\(\s*'([^']+)'\s*\)\s*\.then\(\s*\(?\s*m\s*\)?\s*=>\s*m\.(\w+)", body)
    if not m: return None, None, None
    rel = os.path.normpath(os.path.join(base_dir, m.group(1)))
    rel_app = os.path.relpath(rel, APP)
    parts = rel_app.split(os.sep)
    feature = parts[1] if parts[0] == 'features' and len(parts) > 1 else parts[0]
    return rel_app, m.group(2), feature

modules = []
for fn in sorted(os.listdir(MAN)):
    if not fn.endswith('.manifest.ts'): continue
    path = os.path.join(MAN, fn)
    src = strip_comments(open(path, encoding='utf-8').read())
    for m in re.finditer(r'export const (\w+)\s*:\s*ModuleManifest\s*=\s*\{', src):
        # cuerpo del manifiesto hasta su llave de cierre
        depth, i = 0, m.end() - 1
        while True:
            c = src[i]
            if c == '{': depth += 1
            elif c == '}':
                depth -= 1
                if depth == 0: break
            elif c in '\'"`':
                q = c; i += 1
                while src[i] != q: i += 2 if src[i] == '\\' else 1
            i += 1
        body = src[m.end() - 1:i + 1]
        head = body[:body.find('routes')]
        mod = {
            'const': m.group(1), 'archivo': os.path.relpath(path, ROOT),
            'id': field(head, 'id'), 'titleKey': field(head, 'titleKey'), 'titulo': es(field(head, 'titleKey')),
            'basePath': field(head, 'basePath'), 'platformModule': field(head, 'platformModule'),
            'panelOf': field(head, 'panelOf'), 'hidden': bool(re.search(r'\bhidden\s*:\s*true', head)),
            'order': (re.search(r'\border\s*:\s*([\d.]+)', head) or [None, None])[1],
            'rutas': [],
        }
        r = body.find('routes')
        arr = body.find('[', r)
        for rb in blocks(body, arr):
            target, comp, feature = load_target(rb, os.path.dirname(path))
            menu = re.search(r"menu\s*:\s*\{\s*group\s*:\s*'(\w+)'\s*,\s*labelKey\s*:\s*'([^']+)'", rb)
            kind = re.search(r'kind\s*:\s*WindowKind\.(\w+)', rb)
            perm = re.search(r"permission\s*:\s*('([^']*)'|(\w+))", rb)
            p = field(rb, 'path') or ''
            full = '/' + '/'.join(s for s in [mod['basePath'] or '', p] if s)
            mod['rutas'].append({
                'path': full, 'kind': kind.group(1) if kind else None,
                'permission': (perm.group(2) or perm.group(3)) if perm else None,
                'feature': field(rb, 'feature'), 'platformModule': field(rb, 'platformModule'),
                'titleKey': field(rb, 'titleKey'), 'titulo': es(field(rb, 'titleKey')),
                'menuGroup': menu.group(1) if menu else None, 'menuLabelKey': menu.group(2) if menu else None,
                'menuLabel': es(menu.group(2)) if menu else None,
                'componente': comp, 'archivoComponente': target, 'featureCarpeta': feature,
                'pinned': bool(re.search(r'\bpinned\s*:\s*true', rb)),
                'data': (re.search(r'data\s*:\s*(\{[^}]*\})', rb) or [None, None])[1],
            })
        modules.append(mod)

# Ajustes
reg = os.path.join(APP, 'features/settings/shell/settings-registry.ts')
src = strip_comments(open(reg, encoding='utf-8').read())
groups = {g: es(k) for g, k in re.findall(r"\{\s*id:\s*'(\w+)'\s*,\s*labelKey:\s*'([^']+)'\s*\}", src)}
arr = src.find('= [', src.find('export const SETTINGS_SECTIONS')) + 2
secciones = []
for sb in blocks(src, arr):
    target, comp, feature = load_target(sb, os.path.dirname(reg))
    secciones.append({
        'id': field(sb, 'id'), 'grupo': field(sb, 'group'), 'grupoTitulo': groups.get(field(sb, 'group')),
        'scope': field(sb, 'scope'), 'viewPermission': field(sb, 'viewPermission'),
        'editPermission': field(sb, 'editPermission'), 'feature': field(sb, 'feature'),
        'labelKey': field(sb, 'labelKey'), 'titulo': es(field(sb, 'labelKey')),
        'descripcion': es(field(sb, 'descriptionKey')),
        'inputs': (re.search(r'inputs\s*:\s*(\{[^}]*\})', sb) or [None, None])[1],
        'componente': comp, 'archivoComponente': target, 'featureCarpeta': feature,
        'countries': (re.search(r'countries\s*:\s*\[([^\]]*)\]', sb) or [None, None])[1],
        'exceptCountries': (re.search(r'exceptCountries\s*:\s*\[([^\]]*)\]', sb) or [None, None])[1],
    })

json.dump({'modulos': modules, 'ajustes': secciones, 'gruposAjustes': groups}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('módulos', len(modules), '| rutas', sum(len(m['rutas']) for m in modules),
      '| con menú', sum(1 for m in modules for r in m['rutas'] if r['menuGroup']), '| ajustes', len(secciones))
