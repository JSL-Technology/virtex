import csv, sys, re, unicodedata
def norm(t):
    t = (t or '').replace('\u00a5','Ñ').replace('\u00a4','ñ').replace('\x90','É')
    t = unicodedata.normalize('NFKD', t.upper()); t = ''.join(c for c in t if not unicodedata.combining(c))
    return re.sub(r'\s+',' ',t).strip()
pats = {
  'EDEESTE': re.compile(r'^(EDE ?ESTE|EMPRESA DISTRIBUIDORA DE ELECTRICIDAD DEL ESTE)\b'),
  'FARMACIA CAROL (palabra completa)': re.compile(r'^FARMACIAS? CAROL\b'),
  'BRAVO (supermercado)': re.compile(r'\bBRAVO\b.*\b(SUPERMERCADO|SUPER|CENTRO)|^(SUPERMERCADOS?|CENTRO) .*\bBRAVO\b'),
}
hits = {k: [] for k in pats}
with open(sys.argv[1], encoding='latin-1', newline='') as f:
    r = csv.reader(f); next(r)
    for row in r:
        if len(row) < 6: continue
        rnc, name, state = row[0].strip(), norm(row[1]), row[4].strip()
        if len(rnc) != 9: continue  # empresas solamente: no se imprimen personas
        for k, p in pats.items():
            if p.search(name) and len(hits[k]) < 4: hits[k].append((rnc, name[:60], state))
for k, v in hits.items(): print(k, '->', v or 'NO ENCONTRADO')
