import csv, sys, datetime, unicodedata, re
src, dst = sys.argv[1], sys.argv[2]
MOJI = {'¥': 'Ñ', '¤': 'ñ', '\x90': 'É', '\xa0': ' ', '´': "'", '`': "'", '¨': "'"}
today = datetime.date(2026, 12, 19)
def clean(s):
    for a, b in MOJI.items(): s = s.replace(a, b)
    s = unicodedata.normalize('NFC', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s
def esc(v):
    return '\\N' if v is None else v.replace('\\', '\\\\').replace('\t', ' ').replace('\n', ' ')
n = 0
with open(src, encoding='latin-1', newline='') as f, open(dst, 'w', encoding='utf-8') as out:
    r = csv.reader(f); next(r)
    for rnc, name, act, start, est, reg in r:
        d = None
        try:
            x = datetime.datetime.strptime(start.strip(), '%d/%m/%Y').date()
            if datetime.date(1900, 1, 1) <= x <= today: d = x.isoformat()
        except ValueError:
            pass
        kind = 'company' if len(rnc) == 9 and rnc[0] in '14' else 'individual' if len(rnc) == 11 or rnc[0] == '5' else 'unknown'
        out.write('\t'.join(esc(v) for v in [rnc, kind, name, clean(name), clean(act) or None, start.strip() or None, d, est, reg]) + '\n')
        n += 1
print('rows', n)
