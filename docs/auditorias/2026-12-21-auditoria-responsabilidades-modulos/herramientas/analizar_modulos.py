#!/usr/bin/env python3
"""
Auditoría #33 — medición independiente de la frontera entre módulos del backend de VIRTEX.

No ejecuta código del repositorio: solo lee archivos .ts y los mide. Uso:

    python3 -I analizar_modulos.py <raíz del repo> <boundaries-config.json> <salida.json>

Mide, por carpeta de primer nivel de apps/backend/api/src/app:
  - tamaño (archivos, líneas de producción, pruebas), entidades, controladores y rutas;
  - aristas de import entre carpetas (solo producción), con archivo:línea;
  - ciclos (componentes fuertemente conexos) entre carpetas y entre módulos de negocio;
  - entidades de otro dueño registradas con forFeature, inyectadas con @InjectRepository o
    leídas con getRepository(...), y las escrituras directas sobre ellas;
  - SQL crudo que nombra tablas de otro dueño;
  - clases con muchas dependencias inyectadas y archivos muy grandes;
  - módulos @Global.
"""
import json
import os
import re
import sys
from collections import defaultdict

ROOT, CONFIG, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
APP = os.path.join(ROOT, 'apps', 'backend', 'api', 'src', 'app')
cfg = json.load(open(CONFIG))
MODULE_OF = cfg['MODULE_OF_FOLDER']


def strip_comments(src: str) -> str:
    # Conserva los saltos de línea para que los números de línea sigan valiendo.
    src = re.sub(r'/\*[\s\S]*?\*/', lambda m: re.sub(r'[^\n]', ' ', m.group(0)), src)
    return re.sub(r'(?m)(^|[^:\'"`])//[^\n]*', lambda m: m.group(1), src)


files = []
for dirpath, _, names in os.walk(APP):
    for n in names:
        if n.endswith('.ts') and not n.endswith('.d.ts'):
            files.append(os.path.join(dirpath, n))
files.sort()

folders = sorted(d for d in os.listdir(APP) if os.path.isdir(os.path.join(APP, d)) and not d.startswith('zz-'))


def folder_of(path: str) -> str:
    return os.path.relpath(path, APP).split(os.sep)[0]


def is_spec(path: str) -> bool:
    p = path.replace(os.sep, '/')
    return p.endswith('.spec.ts') or p.endswith('.testing.ts') or '/testing/' in p


sources = {}
for f in files:
    if folder_of(f).startswith('zz-'):
        continue
    sources[f] = open(f, encoding='utf-8').read()

# ── 1. Tamaño y piezas por carpeta ──────────────────────────────────────────────────────────────
size = {d: {'files': 0, 'loc': 0, 'specFiles': 0, 'specLoc': 0, 'entities': 0, 'controllers': 0,
            'injectables': 0, 'modules': 0, 'routes': []} for d in folders}
ENTITY_RE = re.compile(r'@Entity\(\s*(?:\{[^}]*?name:\s*[\'"]([\w.]+)[\'"][^}]*\}|[\'"]([\w.]+)[\'"])?')
CLASS_AFTER_ENTITY = re.compile(r'@Entity\([\s\S]*?\)\s*(?:@[\w.]+\([\s\S]*?\)\s*)*export\s+(?:abstract\s+)?class\s+(\w+)')
entity_owner = {}      # clase → carpeta
entity_table = {}      # clase → tabla
table_owner = {}       # tabla → carpeta
for f, src in sources.items():
    d = folder_of(f)
    if d not in size:
        continue
    lines = src.count('\n') + 1
    if is_spec(f):
        size[d]['specFiles'] += 1
        size[d]['specLoc'] += lines
        continue
    size[d]['files'] += 1
    size[d]['loc'] += lines
    code = strip_comments(src)
    size[d]['controllers'] += len(re.findall(r'@Controller\(', code))
    size[d]['injectables'] += len(re.findall(r'@Injectable\(', code))
    size[d]['modules'] += len(re.findall(r'@Module\(', code))
    for m in re.finditer(r'@Controller\(\s*(?:\{[^}]*path:\s*)?[\'"]([^\'"]*)[\'"]', code):
        size[d]['routes'].append(m.group(1))
    # Entidades: cada @Entity seguido de su clase.
    for m in re.finditer(r'@Entity\(([^)]*)\)', code):
        args = m.group(1)
        tm = re.search(r'name:\s*[\'"]([\w.]+)[\'"]', args) or re.match(r'\s*[\'"]([\w.]+)[\'"]', args)
        rest = code[m.end():]
        cm = re.search(r'export\s+(?:abstract\s+)?class\s+(\w+)', rest)
        if not cm:
            continue
        cls = cm.group(1)
        size[d]['entities'] += 1
        entity_owner[cls] = d
        if tm:
            table = tm.group(1)
        else:
            # Estrategia de nombres por defecto de TypeORM: snake_case de la clase.
            table = re.sub(r'(?<!^)(?=[A-Z])', '_', cls).lower()
        entity_table[cls] = table
        table_owner[table] = d

# ── 2. Aristas de import entre carpetas ─────────────────────────────────────────────────────────
IMPORT_RE = re.compile(r'''(?:from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\))''')
edges = defaultdict(list)          # (de, a) → [archivo:línea → destino]
spec_edges = defaultdict(int)
imported_names = defaultdict(set)  # archivo → nombres importados de otras carpetas
for f, src in sources.items():
    d = folder_of(f)
    if d not in size:
        continue
    code = strip_comments(src)
    for i, line in enumerate(code.split('\n'), 1):
        for m in IMPORT_RE.finditer(line):
            target = m.group(1) or m.group(2)
            resolved = os.path.normpath(os.path.join(os.path.dirname(f), target))
            rel = os.path.relpath(resolved, APP)
            if rel.startswith('..'):
                continue
            t = rel.split(os.sep)[0]
            if t == d or t not in size:
                continue
            if is_spec(f):
                spec_edges[(d, t)] += 1
            else:
                edges[(d, t)].append(f'{os.path.relpath(f, APP)}:{i} → {rel}')

# ── 3. Ciclos: componentes fuertemente conexos (Tarjan) ─────────────────────────────────────────
def scc(nodes, adj):
    index, low, stack, on, out = {}, {}, [], set(), []
    counter = [0]

    def visit(v):
        index[v] = low[v] = counter[0]
        counter[0] += 1
        stack.append(v)
        on.add(v)
        for w in adj.get(v, ()):
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = []
            while True:
                w = stack.pop()
                on.discard(w)
                comp.append(w)
                if w == v:
                    break
            out.append(sorted(comp))

    sys.setrecursionlimit(10000)
    for v in nodes:
        if v not in index:
            visit(v)
    return [c for c in out if len(c) > 1]


folder_adj = defaultdict(set)
for (a, b) in edges:
    folder_adj[a].add(b)
folder_sccs = scc(folders, folder_adj)
two_cycles = sorted({tuple(sorted((a, b))) for (a, b) in edges if (b, a) in edges})

module_edges = defaultdict(int)
for (a, b), lst in edges.items():
    ma, mb = MODULE_OF.get(a), MODULE_OF.get(b)
    if ma and mb and ma != mb:
        module_edges[(ma, mb)] += len(lst)
module_adj = defaultdict(set)
for (a, b) in module_edges:
    module_adj[a].add(b)
modules = sorted(set(MODULE_OF.values()))
module_sccs = scc(modules, module_adj)
allowed = cfg['ALLOWED_DEPENDENCIES']
forbidden_module_edges = {f'{a} → {b}': n for (a, b), n in sorted(module_edges.items()) if b not in allowed.get(a, [])}

# ── 4. Entidades ajenas: forFeature, @InjectRepository, getRepository, escrituras ───────────────
foreign_registration = defaultdict(list)
foreign_inject = defaultdict(list)
foreign_getrepo = defaultdict(list)
foreign_writes = defaultdict(list)
foreign_creates = defaultdict(list)
WRITE_METHODS = r'(?:save|insert|update|delete|remove|softDelete|softRemove|upsert|increment|decrement|restore)'
for f, src in sources.items():
    d = folder_of(f)
    if d not in size or is_spec(f):
        continue
    code = strip_comments(src)
    rel = os.path.relpath(f, APP)
    for m in re.finditer(r'forFeature\(\s*\[([\s\S]*?)\]', code):
        line = code[:m.start()].count('\n') + 1
        for name in re.findall(r'\b([A-Z]\w+)\b', m.group(1)):
            owner = entity_owner.get(name)
            if owner and owner != d:
                foreign_registration[(d, owner)].append(f'{rel}:{line} {name}')
    for m in re.finditer(r'@InjectRepository\(\s*(\w+)', code):
        owner = entity_owner.get(m.group(1))
        if owner and owner != d:
            line = code[:m.start()].count('\n') + 1
            foreign_inject[(d, owner)].append(f'{rel}:{line} {m.group(1)}')
    for m in re.finditer(r'getRepository\(\s*(\w+)\s*\)', code):
        owner = entity_owner.get(m.group(1))
        if owner and owner != d:
            line = code[:m.start()].count('\n') + 1
            foreign_getrepo[(d, owner)].append(f'{rel}:{line} {m.group(1)}')
            tail = code[m.end():m.end() + 160]
            if re.match(r'\s*\.\s*' + WRITE_METHODS + r'\s*\(', tail):
                foreign_writes[(d, owner)].append(f'{rel}:{line} getRepository({m.group(1)}).{re.match(r"\s*\.\s*(\w+)", tail).group(1)}')
    # Repositorios con nombre: `@InjectRepository(X) private readonly nombre` y
    # `const nombre = <algo>.getRepository(X)`; después, `this.nombre.save(` o `nombre.update(`.
    named = {}
    for m in re.finditer(r'@InjectRepository\(\s*(\w+)\s*\)\s*(?:private|protected|public)?\s*(?:readonly\s+)?(\w+)', code):
        named[m.group(2)] = m.group(1)
    for m in re.finditer(r'(?:const|let)\s+(\w+)\s*=\s*[\w.]*getRepository\(\s*(\w+)\s*\)', code):
        named[m.group(1)] = m.group(2)
    for var, ent in named.items():
        owner = entity_owner.get(ent)
        if not owner or owner == d:
            continue
        for m in re.finditer(r'(?:this\.)?\b' + re.escape(var) + r'\s*\.\s*(' + WRITE_METHODS[3:-1] + r')\s*\(', code):
            line = code[:m.start()].count('\n') + 1
            foreign_writes[(d, owner)].append(f'{rel}:{line} {var}<{ent}>.{m.group(1)}')
    # Crear una fila de otro dueño: `manager.create(X, …)`, `repo.create(…)` sobre X, `new X()`.
    for m in re.finditer(r'\.\s*create\(\s*(\w+)\s*[,)]', code):
        owner = entity_owner.get(m.group(1))
        if owner and owner != d:
            line = code[:m.start()].count('\n') + 1
            foreign_creates[(d, owner)].append(f'{rel}:{line} create({m.group(1)})')
    for m in re.finditer(r'\bnew\s+(\w+)\s*\(', code):
        owner = entity_owner.get(m.group(1))
        if owner and owner != d:
            line = code[:m.start()].count('\n') + 1
            foreign_creates[(d, owner)].append(f'{rel}:{line} new {m.group(1)}()')
    # manager.save(Entidad, …) y equivalentes
    for m in re.finditer(r'\b(?:manager|em|entityManager|transactionalEntityManager|tx|trx|queryRunner\.manager)\s*\.\s*' + WRITE_METHODS + r'\(\s*(\w+)\s*,', code):
        name = m.group(1)
        owner = entity_owner.get(name)
        if owner and owner != d:
            line = code[:m.start()].count('\n') + 1
            foreign_writes[(d, owner)].append(f'{rel}:{line} manager.write({name})')
    # Query builders que escriben: .update(Entidad) / .insert().into(Entidad) / .delete().from(Entidad)
    for m in re.finditer(r'\.(?:update|into|from)\(\s*(\w+)\s*\)', code):
        name = m.group(1)
        owner = entity_owner.get(name)
        if not owner or owner == d:
            continue
        before = code[max(0, m.start() - 200):m.start()]
        kind = m.group(0)
        if kind.startswith('.from') and '.delete()' not in before[-80:]:
            continue
        line = code[:m.start()].count('\n') + 1
        foreign_writes[(d, owner)].append(f'{rel}:{line} queryBuilder{kind}')

# ── 5. SQL crudo con tablas ajenas ──────────────────────────────────────────────────────────────
raw_sql_foreign = defaultdict(set)
raw_sql_samples = defaultdict(list)
SQL_HINT = re.compile(r'\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|JOIN|FROM)\b', re.I)
tables_sorted = sorted(table_owner, key=len, reverse=True)
for f, src in sources.items():
    d = folder_of(f)
    if d not in size or is_spec(f) or d == 'database':
        continue
    code = strip_comments(src)
    rel = os.path.relpath(f, APP)
    for m in re.finditer(r'`([^`]{20,})`', code):
        body = m.group(1)
        if not SQL_HINT.search(body):
            continue
        line = code[:m.start()].count('\n') + 1
        for t in tables_sorted:
            owner = table_owner[t]
            if owner == d:
                continue
            if re.search(r'(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:"?public"?\.)?"?' + re.escape(t) + r'"?(?:\s|$|,|\))', body, re.I):
                raw_sql_foreign[(d, owner)].add(t)
                if len(raw_sql_samples[(d, owner)]) < 6:
                    raw_sql_samples[(d, owner)].append(f'{rel}:{line} {t}')

# ── 6. Clases grandes y con muchas dependencias ─────────────────────────────────────────────────
big_files = []
wide_constructors = []
for f, src in sources.items():
    d = folder_of(f)
    if d not in size or is_spec(f):
        continue
    rel = os.path.relpath(f, APP)
    n = src.count('\n') + 1
    if n >= 1000:
        big_files.append((n, rel))
    code = strip_comments(src)
    for m in re.finditer(r'class\s+(\w+)[^{]*\{', code):
        ctor = re.search(r'constructor\s*\(', code[m.end():])
        if not ctor:
            continue
        start = m.end() + ctor.end()
        depth, i = 1, start
        while i < len(code) and depth:
            depth += {'(': 1, ')': -1}.get(code[i], 0)
            i += 1
        params = code[start:i - 1]
        count = len(re.findall(r'\b(?:private|protected|public)\s+(?:readonly\s+)?\w+\s*:', params))
        if count >= 12:
            line = code[:m.start()].count('\n') + 1
            wide_constructors.append((count, f'{rel}:{line} {m.group(1)}'))
        break
big_files.sort(reverse=True)
wide_constructors.sort(reverse=True)

# ── 7. Módulos globales ─────────────────────────────────────────────────────────────────────────
global_modules = []
for f, src in sources.items():
    if is_spec(f):
        continue
    code = strip_comments(src)
    for m in re.finditer(r'@Global\(\)\s*@Module', code):
        cm = re.search(r'export\s+class\s+(\w+)', code[m.end():])
        global_modules.append(f'{os.path.relpath(f, APP)} {cm.group(1) if cm else "?"}')


def ser(d):
    return {f'{a} → {b}': v for (a, b), v in sorted(d.items())}


out = {
    'carpetas': size,
    'totales': {
        'carpetas': len(folders),
        'archivosProduccion': sum(s['files'] for s in size.values()),
        'lineasProduccion': sum(s['loc'] for s in size.values()),
        'archivosPrueba': sum(s['specFiles'] for s in size.values()),
        'entidades': len(entity_owner),
        'aristasCarpetas': len(edges),
        'importsEntreCarpetas': sum(len(v) for v in edges.values()),
        'ciclosDeDos': len(two_cycles),
        'componentesConCiclo': len(folder_sccs),
        'carpetasEnElMayorCiclo': max((len(c) for c in folder_sccs), default=0),
        'registrosForFeatureAjenos': sum(len(v) for v in foreign_registration.values()),
        'injectRepositoryAjenos': sum(len(v) for v in foreign_inject.values()),
        'getRepositoryAjenos': sum(len(v) for v in foreign_getrepo.values()),
        'escriturasDirectasAjenas': sum(len(v) for v in foreign_writes.values()),
        'creacionesAjenas': sum(len(v) for v in foreign_creates.values()),
        'paresConSqlAjeno': len(raw_sql_foreign),
        'tablasAjenasEnSql': sum(len(v) for v in raw_sql_foreign.values()),
    },
    'aristas': {f'{a} → {b}': {'n': len(v), 'muestras': v[:5]} for (a, b), v in sorted(edges.items())},
    'aristasPrueba': {f'{a} → {b}': n for (a, b), n in sorted(spec_edges.items())},
    'ciclosDeDos': [f'{a} ↔ {b} ({len(edges[(a, b)])}/{len(edges[(b, a)])})' for a, b in two_cycles],
    'componentesConCiclo': folder_sccs,
    'modulos': {
        'aristas': {f'{a} → {b}': n for (a, b), n in sorted(module_edges.items())},
        'prohibidas': forbidden_module_edges,
        'componentesConCiclo': module_sccs,
    },
    'forFeatureAjeno': {k: v for k, v in ser(foreign_registration).items()},
    'injectRepositoryAjeno': ser(foreign_inject),
    'getRepositoryAjeno': {k: {'n': len(v), 'muestras': v[:5]} for k, v in ser(foreign_getrepo).items()},
    'escriturasAjenas': {k: {'n': len(v), 'muestras': v[:8]} for k, v in ser(foreign_writes).items()},
    'creacionesAjenas': {k: {'n': len(v), 'muestras': v[:8]} for k, v in ser(foreign_creates).items()},
    'sqlAjeno': {f'{a} → {b}': {'tablas': sorted(t), 'muestras': raw_sql_samples[(a, b)]} for (a, b), t in sorted(raw_sql_foreign.items())},
    'archivosGrandes': [f'{n} {p}' for n, p in big_files],
    'constructoresAnchos': [f'{n} {p}' for n, p in wide_constructors],
    'modulosGlobales': sorted(global_modules),
    'entidadSinDueñoClaro': [],
}
json.dump(out, open(OUT, 'w'), ensure_ascii=False, indent=1)
t = out['totales']
print(json.dumps(t, ensure_ascii=False, indent=1))
