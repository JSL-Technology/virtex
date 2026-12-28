import csv, sys, re, unicodedata, collections
src, ids_path = sys.argv[1], sys.argv[2]
failing = set(l.strip() for l in open(ids_path) if l.strip())
def norm(t):
    t = (t or '').replace('\u00a5','Ñ').replace('\u00a4','ñ').replace('\x90','É')
    t = unicodedata.normalize('NFKD', t.upper()); t = ''.join(c for c in t if not unicodedata.combining(c))
    return re.sub(r'\s+',' ',t).strip()
terms = ['EDESUR','EDENORTE','EDEESTE','FARMACIA CAROL','FARMACIAS CAROL','SUPERMERCADOS BRAVO','SUPERMERCADO BRAVO']
hits = collections.defaultdict(list)
fail_state = collections.Counter(); fail_rows = []
special = {'401010062','10233317'}
special_rows = {}
with open(src, encoding='latin-1', newline='') as f:
    r = csv.reader(f); next(r)
    for row in r:
        if len(row) < 6: continue
        rnc, name, act, start, state, regime = (c.strip() for c in row[:6])
        n = norm(name)
        for t in terms:
            if n.startswith(t) and len(hits[t]) < 3: hits[t].append((rnc, name[:55], state))
        if rnc in failing:
            fail_state[(len(rnc), state)] += 1
            if len(fail_rows) < 6 and len(rnc) == 9: fail_rows.append((rnc, name[:45], state, start))
        if rnc in special: special_rows[rnc] = (name[:60], state, regime, start)
for t in terms: print(t, '->', hits[t] or 'NO ENCONTRADO')
print('failing check digit by length and state:', dict(fail_state))
print('failing 9-digit rows:', fail_rows)
print('special:', special_rows)
