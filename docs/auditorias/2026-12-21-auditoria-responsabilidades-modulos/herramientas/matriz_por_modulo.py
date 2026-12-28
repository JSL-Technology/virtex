#!/usr/bin/env python3
"""
Auditoría del 21-12-2026 — matriz de responsabilidades por módulo (backend y cliente web).

    python3 -I matriz_por_modulo.py <medicion-backend.json> <medicion-frontend.json> <boundaries-config.json> <salida.md>

Solo lee las tres mediciones (las producen analizar_modulos.py y analizar_frontend.py) y escribe
una tabla Markdown por carpeta del backend y por feature del cliente, con los criterios y umbrales
que se explican al principio del archivo generado. No ejecuta nada del repositorio.
"""
import json
import sys
from collections import defaultdict

BACK, FRONT, CONFIG, OUT = sys.argv[1:5]
back = json.load(open(BACK, encoding='utf-8'))
front = json.load(open(FRONT, encoding='utf-8'))
config = json.load(open(CONFIG, encoding='utf-8'))
module_of = config['MODULE_OF_FOLDER']

# ── Umbrales (los mismos que cita el informe) ───────────────────────────────────────────────────
FAN_OUT_COUPLED = 15        # depende de 15 carpetas o más
BIG_FILE_LINES = 1000       # archivo de producción de más de 1,000 líneas
WIDE_CONSTRUCTOR = 12       # constructor con 12 dependencias o más
FOREIGN_SQL_TABLES = 5      # SQL escrito a mano sobre 5 tablas ajenas o más
LOW_TEST_RATIO = 0.15       # líneas de prueba / líneas de producción, en carpetas de 1,000 líneas o más
UNTESTED_MIN_LINES = 300    # sin ninguna prueba y con 300 líneas o más



def plural(count, one, many):
    """«1 vez», «3 veces»: el número con la palabra que le corresponde."""
    return f'{count} {one if count == 1 else many}'

def n(value):
    return f'{value:,}'


def count(entry):
    if isinstance(entry, dict):
        if 'n' in entry:
            return entry['n']
        if 'tablas' in entry:
            return len(entry['tablas'])
    if isinstance(entry, list):
        return len(entry)
    return int(entry)


def pairs(table):
    out = defaultdict(dict)
    for key, value in table.items():
        source, target = key.split(' → ')
        out[source][target] = value
    return out


folders = back['carpetas']
edges = pairs(back['aristas'])
incoming = defaultdict(set)
for source, targets in edges.items():
    for target in targets:
        incoming[target].add(source)
scc = set(back['componentesConCiclo'][0]) if back['componentesConCiclo'] else set()
two_cycles = defaultdict(list)
for line in back['ciclosDeDos']:
    a, rest = line.split(' ↔ ')
    b = rest.split(' (')[0]
    two_cycles[a].append(b)
    two_cycles[b].append(a)
writes = pairs(back['escriturasAjenas'])
creations = pairs(back['creacionesAjenas'])
for_feature = pairs(back['forFeatureAjeno'])
inject_repo = pairs(back['injectRepositoryAjeno'])
get_repo = pairs(back['getRepositoryAjeno'])
sql = pairs(back['sqlAjeno'])
big_files = defaultdict(list)
for line in back['archivosGrandes']:
    lines, path = line.split(' ', 1)
    big_files[path.split('/')[0]].append(f'{path.split("/", 1)[1]} ({n(int(lines))})')
wide = defaultdict(list)
for line in back['constructoresAnchos']:
    deps, rest = line.split(' ', 1)
    path, cls = rest.split(' ')
    wide[path.split('/')[0]].append(f'{cls} ({deps})')

rows = []
flagged = defaultdict(list)
for folder in sorted(folders, key=lambda f: (module_of.get(f, 'zz'), f)):
    info = folders[folder]
    loc, spec_loc, spec_files = info['loc'], info['specLoc'], info['specFiles']
    fan_out = len([t for t in edges.get(folder, {}) if t != folder])
    fan_in = len([s for s in incoming.get(folder, set()) if s != folder])
    foreign_writes = sum(count(v) for v in writes.get(folder, {}).values()) + sum(count(v) for v in creations.get(folder, {}).values())
    write_targets = sorted(set(writes.get(folder, {})) | set(creations.get(folder, {})))
    foreign_entities = sum(count(v) for v in for_feature.get(folder, {}).values())
    foreign_reads = sum(count(v) for v in inject_repo.get(folder, {}).values()) + sum(count(v) for v in get_repo.get(folder, {}).values())
    sql_tables = set()
    for value in sql.get(folder, {}).values():
        sql_tables.update(value['tablas'])
    codes = []
    reasons = []
    if (folder in scc and two_cycles.get(folder)) or fan_out >= FAN_OUT_COUPLED:
        codes.append('A')
        why = []
        if two_cycles.get(folder):
            why.append(f'ciclo de dos con {", ".join(sorted(two_cycles[folder]))}')
        if fan_out >= FAN_OUT_COUPLED:
            why.append(f'depende de {fan_out} carpetas')
        reasons.append('acoplada: ' + '; '.join(why))
    if foreign_writes or foreign_entities or len(sql_tables) >= FOREIGN_SQL_TABLES:
        codes.append('D')
        why = []
        if foreign_writes:
            why.append(f'escribe o crea {plural(foreign_writes, "vez", "veces")} en entidades de {", ".join(write_targets)}')
        if foreign_entities:
            why.append(f'registra {plural(foreign_entities, "entidad ajena", "entidades ajenas")} en su módulo')
        if len(sql_tables) >= FOREIGN_SQL_TABLES:
            why.append(f'SQL sobre {len(sql_tables)} tablas ajenas')
        reasons.append('invade: ' + '; '.join(why))
    if big_files.get(folder) or wide.get(folder):
        codes.append('R')
        reasons.append('demasiadas responsabilidades: ' + '; '.join(big_files.get(folder, []) + wide.get(folder, [])))
    ratio = (spec_loc / loc) if loc else 0
    if (loc >= 1000 and ratio < LOW_TEST_RATIO) or (spec_files == 0 and loc >= UNTESTED_MIN_LINES):
        codes.append('P')
        reasons.append(f'pruebas: {plural(spec_files, "archivo", "archivos")}, {ratio:.0%} de las líneas de producción')
    for code in codes:
        flagged[code].append(folder)
    rows.append([
        f'`{folder}`', module_of.get(folder, '—'), n(loc), f'{spec_files} · {ratio:.0%}', str(fan_out), str(fan_in),
        'sí' if folder in scc else '—', ', '.join(sorted(two_cycles.get(folder, []))) or '—',
        str(foreign_writes) if foreign_writes else '—', str(foreign_entities) if foreign_entities else '—',
        str(foreign_reads) if foreign_reads else '—', str(len(sql_tables)) if sql_tables else '—',
        ' '.join(codes) or '✓', '; '.join(reasons) or 'sin hallazgos con estos criterios',
    ])

# ── Cliente web ─────────────────────────────────────────────────────────────────────────────────
size = front['tamano']
cross = pairs(front['entreFeatures'])
cross_in = defaultdict(int)
cross_in_from = defaultdict(set)
for source, targets in cross.items():
    for target, value in targets.items():
        cross_in[target] += value['n']
        cross_in_from[target].add(source)
# Las rutas diferidas de los manifiestos (`loadComponent: () => import(...)`) son la raíz de
# composición: es lo esperado y no se marca. Sí se marcan los barriles de `core/api` que re-exportan
# una feature y cualquier otro import de la base hacia una feature.
base_in = defaultdict(int)
base_from = defaultdict(set)
routes_in = defaultdict(int)
for key, value in front['baseHaciaFeatures'].items():
    source, target = key.split(' → ')
    routes_in[target] += value.get('composicion', 0)
    other = value.get('barril', 0) + value.get('estatico', 0) if 'composicion' in value else value['n']
    if other:
        base_in[target] += other
        base_from[target].add(source)
front_rows = []
front_flagged = defaultdict(list)
for feature in sorted(k for k in size if k.startswith('features/')):
    info = size[feature]
    out_n = sum(v['n'] for v in cross.get(feature, {}).values())
    out_to = sorted(t.replace('features/', '') for t in cross.get(feature, {}))
    codes, reasons = [], []
    if out_n:
        codes.append('A')
        reasons.append(f'importa {plural(out_n, "vez", "veces")} de otras features: {", ".join(out_to)}')
    if base_in.get(feature):
        codes.append('I')
        reasons.append(f'la base ({", ".join(sorted(base_from[feature]))}) la importa {plural(base_in[feature], "vez", "veces")} fuera de las rutas')
    loc, files, specs = info['loc'], info['files'], info['specFiles']
    if (specs == 0 and loc >= UNTESTED_MIN_LINES) or (loc >= 1000 and files and specs / files < 0.2):
        codes.append('P')
        reasons.append(f'pruebas: {plural(specs, "spec", "specs")} para {plural(files, "archivo", "archivos")} TypeScript')
    for code in codes:
        front_flagged[code].append(feature)
    front_rows.append([
        f'`{feature.replace("features/", "")}`', n(loc), n(info['html']), f'{specs} / {files}', str(out_n) if out_n else '—',
        str(cross_in[feature]) if cross_in.get(feature) else '—', str(routes_in[feature]) if routes_in.get(feature) else '—',
        str(base_in[feature]) if base_in.get(feature) else '—',
        ' '.join(codes) or '✓', '; '.join(reasons) or 'sin hallazgos con estos criterios',
    ])


def table(headers, body):
    lines = ['| ' + ' | '.join(headers) + ' |', '|' + '|'.join('---' for _ in headers) + '|']
    lines += ['| ' + ' | '.join(cell.replace('|', '\\|') for cell in row) + ' |' for row in body]
    return '\n'.join(lines)


total_back = len(rows)
clean_back = sum(1 for row in rows if row[12] == '✓')
total_front = len(front_rows)
clean_front = sum(1 for row in front_rows if row[8] == '✓')
doc = f"""# Matriz de responsabilidades por módulo

> Generada por `herramientas/matriz_por_modulo.py` a partir de `evidencias/medicion-backend.json`,
> `evidencias/medicion-frontend.json` y `evidencias/boundaries-config.json` (medidos en el commit
> ef455d34). No editar a mano: se regenera con el comando de la sección «Cómo se regenera».

## Criterios y umbrales

Cada carpeta de `apps/backend/api/src/app` y cada feature de `apps/core/client-web/src/app/features`
se marca con un código por cada criterio que incumple. Los umbrales son deliberadamente simples y
mecánicos, para que cualquiera pueda repetirlos; el informe explica los casos que merecen matiz.

| Código | Criterio | Umbral (backend) | Umbral (cliente) |
|---|---|---|---|
| **A** | Acoplada | Está en el ciclo de {len(scc)} carpetas **y** se importa mutuamente con otra, o depende de {FAN_OUT_COUPLED} carpetas o más | Importa código de otra feature |
| **I** | Invertida | — | La base (`core/`, `layout/`) la importa fuera de la tabla de rutas: un barril de `core/api` que la re-exporta o un import estático. Las rutas diferidas de los manifiestos no cuentan: son la raíz de composición |
| **D** | Invade / dispersa | Escribe o crea entidades de otra carpeta, registra entidades ajenas en su `TypeOrmModule.forFeature`, o tiene SQL escrito a mano sobre {FOREIGN_SQL_TABLES} tablas ajenas o más | — |
| **R** | Demasiadas responsabilidades | Un archivo de producción de más de {n(BIG_FILE_LINES)} líneas o un constructor con {WIDE_CONSTRUCTOR} dependencias o más | — |
| **P** | Pocas pruebas | Sin pruebas y con {UNTESTED_MIN_LINES} líneas o más, o menos de {LOW_TEST_RATIO:.0%} de líneas de prueba en una carpeta de {n(1000)} líneas o más | Sin specs y con {UNTESTED_MIN_LINES} líneas o más, o menos de un spec por cada cinco archivos en una feature de {n(1000)} líneas o más |
| ✓ | Sin hallazgos con estos criterios | | |

## Resumen

- Backend: {total_back} carpetas; {total_back - clean_back} con al menos un hallazgo y {clean_back} sin ninguno.
  A: {len(flagged['A'])} · D: {len(flagged['D'])} · R: {len(flagged['R'])} · P: {len(flagged['P'])}.
- Cliente web: {total_front} features; {total_front - clean_front} con al menos un hallazgo y {clean_front} sin ninguno.
  A: {len(front_flagged['A'])} · I: {len(front_flagged['I'])} · P: {len(front_flagged['P'])}.

## Backend, carpeta por carpeta

Columnas: módulo del verificador de fronteras (`MODULE_OF_FOLDER`); líneas de producción; pruebas
(archivos de prueba · líneas de prueba sobre líneas de producción); carpetas de las que depende y que
dependen de ella; si está en el gran ciclo; con quién se importa mutuamente; escrituras y creaciones
en entidades ajenas; entidades ajenas registradas; repositorios ajenos inyectados o pedidos al
`DataSource`; tablas ajenas en SQL escrito a mano.

{table(['Carpeta', 'Módulo', 'Líneas', 'Pruebas', 'Depende de', 'Dependen de ella', 'Ciclo', 'Ciclos de dos con', 'Escrituras ajenas', 'Entidades ajenas', 'Repos ajenos', 'Tablas ajenas en SQL', 'Códigos', 'Por qué'], rows)}

## Cliente web, feature por feature

Columnas: líneas TypeScript; líneas de plantilla HTML; specs / archivos TypeScript; imports hacia
otras features; imports que recibe de otras features; rutas diferidas que la cargan desde los
manifiestos (informativo, no es un defecto); imports que recibe de la base fuera de esas rutas.

{table(['Feature', 'Líneas TS', 'Líneas HTML', 'Specs / archivos', 'Importa de otras', 'La importan otras', 'Rutas diferidas', 'La importa la base', 'Códigos', 'Por qué'], front_rows)}

## Cómo se regenera

```bash
python3 -I herramientas/analizar_modulos.py <repo> evidencias/boundaries-config.json evidencias/medicion-backend.json
python3 -I herramientas/analizar_frontend.py <repo> evidencias/medicion-frontend.json
python3 -I herramientas/matriz_por_modulo.py evidencias/medicion-backend.json evidencias/medicion-frontend.json evidencias/boundaries-config.json 05-matriz-por-modulo.md
```
"""
open(OUT, 'w', encoding='utf-8').write(doc)
print(f'backend: {total_back} carpetas, {total_back - clean_back} con hallazgos; A={len(flagged["A"])} D={len(flagged["D"])} R={len(flagged["R"])} P={len(flagged["P"])}')
print(f'cliente: {total_front} features, {total_front - clean_front} con hallazgos; A={len(front_flagged["A"])} I={len(front_flagged["I"])} P={len(front_flagged["P"])}')
for code in 'ADRP':
    print(code, ', '.join(flagged[code]))
for code in 'AIP':
    print('front', code, ', '.join(front_flagged[code]))
