import csv, sys, collections, re
path = sys.argv[1]
def rnc_ok(r):
    w = [7,9,8,6,5,4,3,2]
    s = sum(int(d)*k for d, k in zip(r[:8], w)); m = s % 11
    dv = 2 if m == 0 else 1 if m == 1 else 11 - m
    return dv == int(r[8])
def ced_ok(c):
    s = 0
    for i, d in enumerate(c[:10]):
        p = int(d) * (1 if i % 2 == 0 else 2)
        s += p // 10 + p % 10
    return (10 - s % 10) % 10 == int(c[10])
bad9 = []; bad11 = []; n9 = n11 = 0
mojibake = collections.Counter(); moj_samples = collections.defaultdict(list)
spaces = collections.Counter(); suffix = collections.Counter(); est_by_len = collections.Counter()
samples = collections.defaultdict(list); quotes_in = 0; lower = 0
SUFFIXES = [('SRL', r'\bS\.?\s*R\.?\s*L\.?\b'), ('SAS', r'\bS\.?\s*A\.?\s*S\.?\b'), ('SA', r'\bS\.?\s*A\.?$'), ('EIRL', r'\bE\.?\s*I\.?\s*R\.?\s*L\.?\b'),
            ('ASOC/FUND', r'\b(ASOCIACION|ASOCIACIÓN|FUNDACION|FUNDACIÓN|COOPERATIVA|CLUB|IGLESIA|JUNTA DE VECINOS)\b'), ('AYUNT/MINIST', r'\b(AYUNTAMIENTO|MINISTERIO|DIRECCION GENERAL|DIRECCIÓN GENERAL|INSTITUTO|CONSEJO)\b'),
            ('CONDOMINIO', r'\bCONDOMINIO|RESIDENCIAL|TORRE\b')]
with open(path, encoding='latin-1', newline='') as f:
    reader = csv.reader(f); next(reader)
    for rnc, name, act, start, est, reg in reader:
        L = len(rnc); est_by_len[(L, est)] += 1
        if L == 9:
            n9 += 1
            if not rnc_ok(rnc): bad9.append(rnc)
            samples[rnc[0]].append(name) if len(samples[rnc[0]]) < 6 else None
        elif L == 11:
            n11 += 1
            if not ced_ok(rnc): bad11.append(rnc)
        else:
            print('ODD LENGTH', L, rnc, name, act, start, est, reg)
        for ch in ('¥', '¤', '\x90', '¨', '´', '`', '\xa0'):
            if ch in name:
                mojibake[ch] += 1
                if len(moj_samples[ch]) < 4: moj_samples[ch].append(name)
        if name != name.strip(): spaces['lead/trail'] += 1
        if '  ' in name: spaces['double'] += 1
        if '"' in name: quotes_in += 1
        if name != name.upper(): lower += 1
        if L == 9:
            for label, pat in SUFFIXES:
                if re.search(pat, name):
                    suffix[label] += 1; break
            else:
                suffix['(sin sufijo)'] += 1
print('9-digit', n9, 'checksum fail', len(bad9), bad9[:5])
print('11-digit', n11, 'checksum fail', len(bad11), bad11[:5])
print('MOJIBAKE', mojibake); [print(' ', k, v) for k, v in moj_samples.items()]
print('SPACES', spaces, 'quotes', quotes_in, 'has lowercase', lower)
print('9-digit name forms', suffix.most_common())
for k, v in samples.items(): print('PREFIX', k, v)
print('ESTADO by length', sorted(est_by_len.items()))
