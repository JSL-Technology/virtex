#!/usr/bin/env python3
"""Enseña, para cada cita archivo:línea de un documento, la frase que la usa y el código citado."""
import os,re,sys
repo,doc=sys.argv[1:3]
BASES=['','apps/core/client-web/src/app/','apps/backend/api/src/app/','apps/pos/src/','apps/pos/','apps/core/client-web/src/','apps/core/client-web/']
t=open(doc,encoding='utf-8').read()
n=0
for m in re.finditer(r'`([\w@./-]+\.(?:ts|html|scss|json|cts|mjs|js|css)):(\d+)(?:-(\d+))?(?:, (\d+)(?:-(\d+))?)?`',t):
    f,a,b=m.group(1),int(m.group(2)),int(m.group(3) or m.group(2))
    ruta=next((os.path.join(repo,x+f) for x in BASES if os.path.exists(os.path.join(repo,x+f))),None)
    n+=1
    ini=max(t.rfind('\n\n',0,m.start()),t.rfind('\n|',0,m.start())); fin=min(x for x in (t.find('\n\n',m.end()),t.find('\n|',m.end()),len(t)) if x>0)
    frase=re.sub(r'\s+',' ',t[ini:fin]).strip()
    pos=frase.find(f'`{f}:{a}'); frase=frase[max(0,pos-230):pos+len(f)+60]
    print(f'\n[{n}] {f}:{a}{"-"+str(b) if b!=a else ""}\n   DICE: …{frase}')
    if not ruta: print('   ¡NO EXISTE!'); continue
    L=open(ruta,encoding='utf-8').read().split('\n')
    for i in range(a,min(b,a+5)+1):
        print(f'   {i:5d} | {L[i-1].strip()[:190]}' if i<=len(L) else f'   {i:5d} | (fuera del archivo)')
print(n,'citas')
