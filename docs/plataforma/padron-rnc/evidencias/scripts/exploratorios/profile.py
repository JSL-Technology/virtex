import csv, sys, collections, re, datetime
path = sys.argv[1]
rows = 0; bad = []; lens = collections.Counter(); estados = collections.Counter(); regimen = collections.Counter()
acts = collections.Counter(); dates_bad = 0; years = collections.Counter(); dup = collections.Counter()
empty = collections.Counter(); prefixes9 = collections.Counter(); prefixes11 = collections.Counter()
nonnumeric = 0; name_chars = collections.Counter(); maxlen = collections.Counter(); minmax = {}
date_min = None; date_max = None; nodate = 0
with open(path, encoding='latin-1', newline='') as f:
    reader = csv.reader(f)
    header = next(reader)
    print('HEADER', header)
    for row in reader:
        rows += 1
        if len(row) != 6:
            if len(bad) < 5: bad.append(row)
            continue
        rnc, name, act, start, est, reg = row
        if not rnc.isdigit(): nonnumeric += 1
        lens[len(rnc)] += 1
        dup[rnc] += 1
        if len(rnc) == 9: prefixes9[rnc[0]] += 1
        if len(rnc) == 11: prefixes11[rnc[:3]] += 1
        estados[est] += 1; regimen[reg] += 1; acts[act] += 1
        for i, v in enumerate(row):
            if not v.strip(): empty[header[i]] += 1
            maxlen[header[i]] = max(maxlen[header[i]], len(v))
        if start.strip():
            try:
                d = datetime.datetime.strptime(start.strip(), '%d/%m/%Y').date()
                years[d.year // 10 * 10] += 1
                date_min = d if date_min is None or d < date_min else date_min
                date_max = d if date_max is None or d > date_max else date_max
            except ValueError:
                dates_bad += 1
        else:
            nodate += 1
        for ch in set(name):
            if not (ch.isalnum() or ch in ' .,&-'): name_chars[ch] += 1
print('ROWS', rows, 'BAD', len(bad), bad[:3])
print('RNC LENGTHS', lens.most_common())
print('NON-NUMERIC RNC', nonnumeric)
print('DUPLICATE RNC', sum(1 for k, v in dup.items() if v > 1), [k for k, v in dup.items() if v > 1][:5])
print('ESTADOS', estados.most_common())
print('REGIMEN', regimen.most_common())
print('DISTINCT ACTIVITIES', len(acts), acts.most_common(8))
print('EMPTY', empty)
print('MAXLEN', maxlen)
print('DATES bad', dates_bad, 'none', nodate, 'min', date_min, 'max', date_max, 'by decade', sorted(years.items()))
print('9-digit first digit', prefixes9.most_common())
print('11-digit prefix (top)', prefixes11.most_common(6))
print('NAME odd chars', name_chars.most_common(25))
