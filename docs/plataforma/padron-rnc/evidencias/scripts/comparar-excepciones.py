"""Compara las listas de excepciones al dígito verificador de python-stdnum con el padrón y con
las fallas del validador de VIRTEX. Solo imprime agregados; de los RNC imprime los de empresas
(9 dígitos que empiezan por 1 o 4) y el de 8 dígitos. Nunca imprime cédulas.

Uso: python3 -I comparar-excepciones.py RNC_PY CEDULA_PY IDS_DEL_PADRON FALLAS_VIRTEX

Los archivos de python-stdnum se leen con `ast` (no se ejecutan).
"""
import ast, sys

rnc_py, cedula_py, ids_path, failures_path = sys.argv[1:5]


def whitelist(path):
    tree = ast.parse(open(path, encoding='utf-8').read())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, 'id', None) == 'whitelist' for t in node.targets):
            call = node.value  # set('''...'''.split())
            text = call.args[0].func.value.value
            return set(text.split())
    raise SystemExit(f'sin whitelist en {path}')


rnc_white, cedula_white = whitelist(rnc_py), whitelist(cedula_py)
padron = {line.strip() for line in open(ids_path) if line.strip()}
failures = {line.strip() for line in open(failures_path) if line.strip()}
fail9 = {f for f in failures if len(f) == 9}
fail11 = {f for f in failures if len(f) == 11}


def visible(number):
    return (len(number) == 9 and number[0] in '14') or len(number) == 8


print('# Excepciones al dígito verificador: python-stdnum frente al padrón y a VIRTEX\n')
print('## RNC (stdnum/do/rnc.py)')
print(f'  entradas en la lista de excepciones:            {len(rnc_white)}')
print(f'  por longitud:                                   { {n: sum(1 for x in rnc_white if len(x) == n) for n in sorted({len(x) for x in rnc_white})} }')
print(f'  por primer dígito (9 dígitos):                  { {d: sum(1 for x in rnc_white if len(x) == 9 and x[0] == d) for d in sorted({x[0] for x in rnc_white if len(x) == 9})} }')
print(f'  presentes en el padrón del 19/12/2026:          {len(rnc_white & padron)}')
print(f'  ausentes del padrón:                            {len(rnc_white - padron)}')
print(f'  RNC que VIRTEX rechaza (9 dígitos):             {len(fail9)}')
print(f'  ...de ellos, en la lista de python-stdnum:      {len(fail9 & rnc_white)}')
print(f'  ...sin cubrir por python-stdnum:                {sorted(fail9 - rnc_white)}')
print(f'  rechazados por VIRTEX y cubiertos:              {sorted(x for x in fail9 & rnc_white if visible(x))}')
print(f'  el de 8 dígitos (10233317) en la lista:         {"10233317" in rnc_white}')
print(f'  excepciones de empresas presentes en el padrón: {sorted(x for x in rnc_white & padron if visible(x))}')
print('\n## Cédulas (stdnum/do/cedula.py) — solo conteos')
print(f'  entradas en la lista de excepciones:            {len(cedula_white)}')
print(f'  presentes en el padrón (como contribuyentes):   {len(cedula_white & padron)}')
print(f'  cédulas que VIRTEX rechaza:                     {len(fail11)}')
print(f'  ...de ellas, en la lista de python-stdnum:      {len(fail11 & cedula_white)}')
print(f'  ...sin cubrir por python-stdnum:                {len(fail11 - cedula_white)}')
