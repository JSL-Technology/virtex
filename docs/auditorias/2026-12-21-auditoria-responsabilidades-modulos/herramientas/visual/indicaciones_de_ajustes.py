"""
Las indicaciones que da el producto («Ajustes › …», «Configuración › …») contra los nombres que la persona ve.
  python3 -I indicaciones_de_ajustes.py <raíz del repo> <inventario-ui.json> <salida.json>
Cada mensaje se cuenta una vez aunque esté en el catálogo del cliente y en el de la API.
"""
import json, re, sys, collections

root, inventory, out = sys.argv[1:4]
load = lambda p: json.load(open(p, encoding='utf8'))

def flat(d, pre=''):
    res = {}
    for k, v in d.items():
        if isinstance(v, dict): res.update(flat(v, pre + k + '.'))
        elif isinstance(v, str): res[pre + k] = v
    return res

base = f'{root}/apps/core/client-web/src/assets/i18n/'
client = {**flat(load(base + 'es.json')), **flat(load(base + 'es.core.json'))}
api = flat(load(f'{root}/apps/backend/api/src/app/i18n/messages/es.json'))
inv = load(inventory)
sections = {s['titulo'] for s in inv['ajustes']}
groups = {v for k, v in client.items() if re.match(r'settings\.groups', k)} | {'Tu cuenta', 'Empresa', 'Usuarios y acceso', 'Contabilidad e impuestos', 'Operaciones'}
module_menu = {r['menuLabel'] for m in inv['modulos'] for r in m['rutas'] if r.get('menuLabel')}
STOP = r'\s+(?:para|antes|y|o|a fin|si|con)\b.*$'
seen = collections.OrderedDict()
for origin, cat in (('cliente', client), ('api', api)):
    for key, text in cat.items():
        for m in re.finditer(r'(Ajustes|Configuración)\s*(?:›|→|>)\s*([^.;:,)»]+(?:\s*(?:›|→|>)\s*[^.;:,)»]+)*)', text):
            parts = [s.strip() for s in re.split(r'›|→|>', m.group(2))]
            names = [p if p in sections | groups else re.sub(STOP, '', p) for p in parts]
            row = seen.setdefault((key, m.group(1), names[0]), {'mensaje': key, 'area': m.group(1), 'indica': ' › '.join(names), 'catalogos': [], 'texto': text})
            row['catalogos'].append(origin)
rows = []
for row in seen.values():
    first = row['indica'].split(' › ')[0]
    if first in sections: row['resultado'] = 'sección'
    elif first in groups: row['resultado'] = 'grupo'
    else:
        near = sorted(n for n in sections | groups if first.lower() in n.lower())
        row['resultado'] = 'no existe con ese nombre'
        row['parecidos'] = near
        row['esta_en_un_modulo'] = first in module_menu
    rows.append(row)
summary = {
    'mensajes_con_indicacion': len(rows),
    'llaman_al_area': dict(collections.Counter(r['area'] for r in rows)),
    'resultado': dict(collections.Counter(r['resultado'] for r in rows)),
    'nombres_inexistentes': dict(collections.Counter(r['indica'].split(' › ')[0] for r in rows if r['resultado'].startswith('no'))),
}
json.dump({'resumen': summary, 'detalle': rows}, open(out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print(json.dumps(summary, ensure_ascii=False, indent=1))
for r in rows:
    if r['resultado'].startswith('no'): print('-', r['area'], '›', r['indica'], '| parecidos', r['parecidos'], '| en un módulo', r['esta_en_un_modulo'], '|', r['mensaje'])
