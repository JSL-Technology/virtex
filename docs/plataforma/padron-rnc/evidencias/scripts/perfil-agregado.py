"""Perfil agregado del padrón RNC de la DGII, sin datos personales.

Uso:  python3 -I perfil-agregado.py RUTA_AL_CSV RUTA_SALIDA_IDS [RUTA_FALLAS_VIRTEX]

- Lee el CSV tal como lo publica la DGII (ISO-8859-1, separado por comas, 6 columnas).
- Imprime solo agregados. Los únicos nombres que imprime son de empresas (RNC de 9 dígitos
  que empieza por 1 o 4); nunca imprime nombres ni números de personas físicas.
- Escribe todos los identificadores en RUTA_SALIDA_IDS para pasarlos al validador de VIRTEX
  (validate-ids.ts). Ese archivo contiene cédulas: se borra al terminar y no se versiona.
- Si se da RUTA_FALLAS_VIRTEX (la lista de identificadores que el validador de VIRTEX rechaza),
  cruza esas fallas con el estado de cada contribuyente y las resume.
"""
import collections, csv, datetime, re, sys, unicodedata

src, ids_out = sys.argv[1], sys.argv[2]
virtex_failures = set()
if len(sys.argv) > 3:
    virtex_failures = {line.strip() for line in open(sys.argv[3]) if line.strip()}

DAMAGED = {'\u00a5': '¥ (Ñ)', '\u00a4': '¤ (ñ)', '\x90': '\\x90 (É)', '\u00a8': '¨', '\u00b4': '´', '`': '`', '\u00a0': 'NBSP'}
WELL_KNOWN = [
    ('Banco Popular Dominicano', r'^BANCO POPULAR DOMINICANO'), ('Banco de Reservas', r'^BANCO DE RESERVAS'),
    ('Cervecería Nacional Dominicana', r'^CERVECERIA NACIONAL DOMINICANA'),
    ('Compañía Dominicana de Teléfonos', r'^COMPANIA DOMINICANA DE TELEFONOS'), ('Altice Dominicana', r'^ALTICE DOMINICANA'),
    ('EDESUR', r'^EDESUR\b'), ('EDENORTE', r'^EDENORTE\b'),
    ('EDEESTE', r'^(EDE ?ESTE|EMPRESA DISTRIBUIDORA DE ELECTRICIDAD DEL ESTE)\b'),
    ('Dirección General de Impuestos Internos', r'^DIRECCION GENERAL DE IMPUESTOS INTERNOS'),
    ('Centro Cuesta Nacional', r'^CENTRO CUESTA NACIONAL'), ('Grupo Ramos', r'^GRUPO RAMOS\b'),
    ('Banco Central', r'^BANCO CENTRAL DE LA REPUBLICA DOMINICANA'), ('Tesorería de la Seguridad Social', r'^TESORERIA DE LA SEGURIDAD SOCIAL'),
    ('Aerodom', r'^AEROPUERTOS DOMINICANOS SIGLO XXI'),
    ('«Farmacia Carol» (nombre comercial)', r'^FARMACIAS? CAROL\b'), ('«Supermercados Bravo» (nombre comercial)', r'^SUPERMERCADOS? BRAVO\b'),
]
EXAMPLES_IN_TESTS = ['131246753', '101123451', '101010632']


def norm(text):
    for bad, good in (('\u00a5', 'Ñ'), ('\u00a4', 'ñ'), ('\x90', 'É')):
        text = text.replace(bad, good)
    text = unicodedata.normalize('NFKD', text.upper())
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', text).strip()


def kind(rnc):
    if len(rnc) == 11:
        return 'persona (cédula)'
    if len(rnc) == 9:
        return {'1': 'empresa (1)', '4': 'Estado y sin fines de lucro (4)', '5': 'persona (RNC 5)'}.get(rnc[0], 'otro de 9')
    return f'otro ({len(rnc)} dígitos)'


def is_company(rnc):
    return len(rnc) == 9 and rnc[0] in '14'


def rnc_ok(r):
    s = sum(int(d) * k for d, k in zip(r[:8], [7, 9, 8, 6, 5, 4, 3, 2])) % 11
    return (2 if s == 0 else 1 if s == 1 else 11 - s) == int(r[8])


def cedula_ok(c):
    total = 0
    for i, d in enumerate(c[:10]):
        p = int(d) * (1 if i % 2 == 0 else 2)
        total += p // 10 + p % 10
    return (10 - total % 10) % 10 == int(c[10])


rows = malformed = 0
seen = collections.Counter()
lengths, states, regimes, kind_state = collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter()
activities, empty, maxlen = collections.Counter(), collections.Counter(), collections.Counter()
decades, years, months = collections.Counter(), collections.Counter(), collections.Counter()
no_date = bad_date = 0
date_min = date_max = date_max_valid = None
damaged, spaces = collections.Counter(), collections.Counter()
check_fail = collections.Counter(); check_fail_companies = []
virtex_fail = collections.Counter(); virtex_fail_companies = []
found = collections.defaultdict(list); examples = {}
today = datetime.date(2026, 12, 19)

with open(src, encoding='latin-1', newline='') as f, open(ids_out, 'w') as ids:
    reader = csv.reader(f)
    header = next(reader)
    for row in reader:
        rows += 1
        if len(row) != 6:
            malformed += 1
            continue
        rnc, name, act, start, state, regime = row
        ids.write(rnc + '\n')
        seen[rnc] += 1
        lengths[len(rnc)] += 1
        states[state] += 1
        regimes[regime] += 1
        kind_state[(kind(rnc), state)] += 1
        activities[act.strip()] += 1
        for column, value in zip(header, row):
            if not value.strip():
                empty[column] += 1
            maxlen[column] = max(maxlen[column], len(value))
        if not start.strip():
            no_date += 1
        else:
            try:
                d = datetime.datetime.strptime(start.strip(), '%d/%m/%Y').date()
                decades[d.year // 10 * 10] += 1
                years[d.year] += 1
                date_min = d if date_min is None or d < date_min else date_min
                date_max = d if date_max is None or d > date_max else date_max
                if d <= today:
                    date_max_valid = d if date_max_valid is None or d > date_max_valid else date_max_valid
                    if d >= datetime.date(2026, 11, 1):
                        months[f'{d.year}-{d.month:02d}'] += 1
            except ValueError:
                bad_date += 1
        for ch, label in DAMAGED.items():
            if ch in name:
                damaged[label] += 1
        if name != name.strip():
            spaces['espacios al inicio o al final'] += 1
        if '  ' in name:
            spaces['espacios dobles'] += 1
        if len(rnc) == 9 and rnc.isdigit() and not rnc_ok(rnc):
            check_fail[(9, state)] += 1
            if is_company(rnc):
                check_fail_companies.append((rnc, norm(name)[:60], state, start.strip() or '—'))
        if len(rnc) == 11 and rnc.isdigit() and not cedula_ok(rnc):
            check_fail[(11, state)] += 1
        if rnc in virtex_failures:
            virtex_fail[(len(rnc), state)] += 1
            if is_company(rnc):
                virtex_fail_companies.append((rnc, norm(name)[:60], state))
        if is_company(rnc):
            n = norm(name)
            for label, pattern in WELL_KNOWN:
                if re.search(pattern, n) and len(found[label]) < 3:
                    found[label].append((rnc, n[:60], state))
            if rnc in EXAMPLES_IN_TESTS:
                examples[rnc] = (n[:60], state)
        if len(rnc) not in (9, 11) and is_company(rnc.ljust(9, '0')):
            examples.setdefault('otra-longitud', (rnc, norm(name)[:60], state))


def table(title, counter, width=34):
    print(f'\n## {title}')
    for key, value in sorted(counter.items(), key=lambda kv: -kv[1]):
        print(f'  {str(key):{width}} {value:>9,}')


print('# Perfil agregado del padrón RNC de la DGII')
print(f'\nEncabezado: {header}')
print(f'Filas: {rows:,} · mal formadas: {malformed} · identificadores repetidos: {sum(1 for v in seen.values() if v > 1)}')
table('Longitud del identificador', lengths)
table('Estado', states)
table('Régimen de pago', regimes)
table('Tipo y estado', {f'{k} · {s}': v for (k, s), v in kind_state.items()}, 52)
print(f'\n## Actividad económica\n  textos distintos: {len(activities):,} · vacías: {activities.get("", 0):,}')
table('Valores vacíos por columna', empty)
table('Longitud máxima por columna', maxlen)
print(f'\n## Fecha de inicio de operaciones\n  vacías: {no_date:,} · inválidas: {bad_date:,} · mínima: {date_min} · máxima: {date_max} · máxima no futura: {date_max_valid}')
print('  por década:', ', '.join(f'{k}: {v:,}' for k, v in sorted(decades.items())))
print('  por año 2019–2026:', ', '.join(f'{y}: {years[y]:,}' for y in range(2019, 2027)))
print('  noviembre y diciembre de 2026:', dict(sorted(months.items())))
table('Nombres con caracteres dañados (el carácter y lo que debía ser)', damaged)
table('Espacios de sobra en el nombre', spaces)
print('\n## Dígito verificador (implementación independiente de VIRTEX)')
for (length, state), value in sorted(check_fail.items()):
    print(f'  {length} dígitos · {state:15} {value:>4}')
print('  RNC de empresas que no cumplen el dígito:')
for item in check_fail_companies:
    print('   ', item)
if virtex_failures:
    print('\n## Identificadores que rechaza el validador de VIRTEX (isValidDominicanTaxId)')
    print(f'  total rechazados: {len(virtex_failures)}')
    for (length, state), value in sorted(virtex_fail.items()):
        print(f'  {length} dígitos · {state:15} {value:>4}')
    print('  empresas rechazadas:', virtex_fail_companies)
print('\n## Entidades conocidas, buscadas por su razón social (solo empresas)')
for label, _ in WELL_KNOWN:
    print(f'  {label:44} ->', found[label] or 'NO APARECE POR ESE NOMBRE')
print('\n## RNC que las pruebas de VIRTEX usan como ejemplo')
for rnc in EXAMPLES_IN_TESTS:
    print(f'  {rnc} ->', examples.get(rnc, 'no está en el padrón'))
print('  identificador de otra longitud:', examples.get('otra-longitud'))
