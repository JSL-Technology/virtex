import csv, sys, collections, re, json, unicodedata, datetime

src, ids_out, rows_out = sys.argv[1], sys.argv[2], sys.argv[3]

def norm(text):
    text = (text or '').replace('\u00a5', 'Ñ').replace('\u00a4', 'ñ').replace('\x90', 'É')
    text = unicodedata.normalize('NFKD', text.upper())
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return re.sub(r'\s+', ' ', text).strip()

def kind(rnc):
    if len(rnc) == 11: return 'persona (cédula)'
    if len(rnc) == 9:
        return {'1': 'empresa', '4': 'gobierno/sin fines de lucro', '5': 'persona (RNC 5)'}.get(rnc[0], 'otro 9')
    return 'otro'

def parse_date(text):
    text = (text or '').strip()
    for fmt in ('%d/%m/%Y', '%Y-%m-%d', '%d-%m-%Y', '%m/%d/%Y'):
        try: return datetime.datetime.strptime(text, fmt).date()
        except ValueError: pass
    return None

wanted = {
  'BANCO POPULAR DOMINICANO': None, 'BANCO DE RESERVAS': None, 'CERVECERIA NACIONAL DOMINICANA': None,
  'COMPANIA DOMINICANA DE TELEFONOS': None, 'ALTICE DOMINICANA': None,
  'EMPRESA DISTRIBUIDORA DE ELECTRICIDAD DEL SUR': None, 'DIRECCION GENERAL DE IMPUESTOS INTERNOS': None,
  'CENTRO CUESTA NACIONAL': None, 'GRUPO RAMOS': None, 'BANCO CENTRAL DE LA REPUBLICA DOMINICANA': None,
  'TESORERIA DE LA SEGURIDAD SOCIAL': None, 'AEROPUERTOS DOMINICANOS SIGLO XXI': None,
}
hits = collections.defaultdict(list)
by_kind_state = collections.Counter()
years = collections.Counter()
samples = []
max_date = None
recent = collections.Counter()
lookup = {}
with open(src, encoding='latin-1', newline='') as f, open(ids_out, 'w') as ids:
    reader = csv.reader(f)
    header = next(reader)
    for row in reader:
        if len(row) < 6: continue
        rnc, name, act, start, state, regime = (c.strip() for c in row[:6])
        ids.write(rnc + '\n')
        k = kind(rnc)
        by_kind_state[(k, state)] += 1
        if len(samples) < 3: samples.append(start)
        d = parse_date(start)
        if d and d.year <= 2026:
            years[d.year] += 1
            if max_date is None or d > max_date: max_date = d
            if d >= datetime.date(2026, 11, 1): recent[(d.year, d.month)] += 1
        n = norm(name)
        for w in wanted:
            if n.startswith(w) and len(hits[w]) < 2:
                hits[w].append((rnc, name.strip()[:60], state, regime))
        if rnc in ('101010632', '131246753', '101123451', '131123456'):
            lookup[rnc] = (name.strip()[:60], state, regime)

print('header:', header)
print('date samples:', samples)
print('max start date (<=2026):', max_date, '| Nov-Dec 2026 starts:', dict(recent))
print('starts per year 2019-2026:', {y: years[y] for y in range(2019, 2027)})
print('found by name:')
for w in wanted:
    print('  ', w, '->', hits[w] if hits[w] else 'NO ENCONTRADO')
print('ids used as examples in virtex code:', lookup)
print('by kind and state:')
for (k, s), c in sorted(by_kind_state.items(), key=lambda x: (-x[1])):
    if c >= 50: print(f'   {k:28} {s:15} {c:>8,}')
json.dump({}, open(rows_out, 'w'))
