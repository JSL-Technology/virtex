#!/usr/bin/env python3
"""Escribe el anexo de las acciones que se ofrecen a quien la API va a rechazar.

Uso: python3 -I acciones_sin_permiso.py <acciones-vs-permisos.json> <salida.md>
"""
import json
import sys

AREAS = [('workspace', 'Mi trabajo'), ('ventas', 'Ventas'), ('compras', 'Compras'), ('inventario', 'Inventario'), ('inventario-masters', 'Inventario'), ('tesoreria', 'Tesorería'),
         ('tesoreria-masters', 'Tesorería'), ('contabilidad', 'Contabilidad'), ('contabilidad-masters', 'Contabilidad'), ('contabilidad-reportes', 'Contabilidad'),
         ('rrhh', 'RR.HH. y nómina'), ('analisis', 'Análisis'), ('datasheets', 'Análisis'), ('ajustes', 'Ajustes')]
RAIZ = 'apps/core/client-web/src/app/'
RAIZ_API = 'apps/backend/api/src/app/'


# Acciones que salen de un componente compartido: su rótulo está en la barra de la factura, no en la plantilla que las recibe.
ROTULOS = {'(collectRequested)': 'Registrar cobro', '(copyFrom)': 'Copiar de', '(copyTo)': 'Copiar a', '(confirmed)': 'Emitir'}


def perm(lista):
    return ', '.join(f'`{p}`' for p in lista)


def nombre(h):
    if h.get('etiqueta') and '{{' not in h['etiqueta']:
        return ROTULOS.get(h['etiqueta'], h['etiqueta']).replace('|', '\\|')
    llamada = h['llamada'].replace(':x', '…')
    return f'Enlace a `{llamada}`' if llamada.startswith('/') else f'`{llamada}`'


def main():
    datos, salida = sys.argv[1:3]
    d = json.load(open(datos, encoding='utf-8'))
    r, h = d['resumen'], d['hallazgos']
    grupos = {}
    for modulo, area in AREAS:
        for x in h:
            if x['modulo'] == modulo:
                grupos.setdefault(area, {}).setdefault((x['ruta'], x['pantalla'], x['permiso_pantalla']), []).append(x)
    assert sum(len(v) for g in grupos.values() for v in g.values()) == len(h) == r['acciones_ofrecidas_sin_permiso'], 'hay acciones sin área'
    sal = ['# Acciones que se ofrecen sin tener el permiso', '',
           'Generado por `herramientas/acciones_sin_permiso.py` a partir de la medición de `herramientas/acciones_vs_permisos.mjs` (no se escribe a mano). El análisis está en '
           '[V-06](../09-auditoria-visual.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar).', '',
           '**Es la medición de la auditoría, y se conserva como el «antes».** Todas están corregidas menos las de Contabilidad '
           '([registro](../10-registro-de-correcciones.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)). '
           'El estado de hoy lo da `npm run verify:screen-permissions -- --report`.', '',
           'El servidor rechaza todas estas acciones cuando falta el permiso: **no es un agujero de seguridad**. Es una pantalla que promete lo que no va a cumplir.', '',
           '| Medida | Valor |', '|---|---|',
           f"| Rutas de la API leídas | {r['rutas_de_api']} |",
           f"| Pantallas y secciones analizadas | {r['pantallas_y_secciones_analizadas']} |",
           f"| Acciones que exigen un permiso distinto del de la pantalla | {r['acciones_que_exigen_permiso']} |",
           f"| — ya protegidas en la pantalla | {r['acciones_con_guarda']} |",
           f"| — **ofrecidas sin tener el permiso** | **{r['acciones_ofrecidas_sin_permiso']}** en {r['pantallas_afectadas']} pantallas |",
           f"| De ellas, a la vista nada más entrar | {r['de_entrada']}: {r['de_entrada_que_escriben']} escriben y {r['de_entrada_que_abren_otra_pantalla']} abren una pantalla que se le va a negar |",
           f"| De ellas, dentro de un diálogo o editor que ya se ofrecía sin permiso | {r['dentro_de_un_editor_ya_ofrecido']} |",
           f"| Guardas que preguntan por un permiso distinto del que exige la API | {r['guardas_que_piden_otro_permiso']} |", '',
           'El resto de las que exigen permiso vive en pantallas o diálogos a los que solo llega quien lo tiene.', '',
           f'Rutas del cliente relativas a `{RAIZ}`; rutas de la API relativas a `{RAIZ_API}`.', '', '## Por área', '', '| Área | Acciones | Pantallas |', '|---|---|---|']
    for area, pantallas in grupos.items():
        sal.append(f"| {area} | {sum(len(v) for v in pantallas.values())} | {len(pantallas)} |")
    sal += ['', 'En Contabilidad son 21 porque aquí se cuenta cada sitio: el [anexo de ese módulo](acciones-de-contabilidad.md) junta en una fila los dos enlaces «Ver factura» de la ficha del activo, y suma 20.', '']
    for area, pantallas in grupos.items():
        sal += [f'## {area}', '']
        for (ruta, pantalla, permiso), acciones in pantallas.items():
            sal += [f'**{pantalla}** · `{ruta}` · se abre con ' + ('cualquier sesión' if permiso in (None, 'authenticated') else f'`{permiso}`'), '', '| Acción | Permiso que exige la API | Dónde se ofrece | Dónde se exige |', '|---|---|---|---|']
            for x in acciones:
                api = f"`{x['api'][0].replace(RAIZ_API, '')}`" if x.get('api') else 'al abrir ' + ', '.join(f'`{o[6:]}`' for o in x['operaciones'] if o.startswith('abrir '))
                sal.append(f"| {nombre(x)}{' (dentro de un editor)' if x['secundaria'] else ''} | {perm(x['necesita'])} | `{x['archivo'].replace(RAIZ, '')}:{x['linea']}` | {api} |")
            sal.append('')
    sal += ['## Guardas que preguntan por otro permiso', '', 'La pantalla sí esconde la acción, pero mira un permiso distinto del que exige la API. Falla en los dos sentidos: se ofrece a quien no puede y se '
            'esconde a quien sí.', '', '| Pantalla | Acción | La pantalla mira | La API exige |', '|---|---|---|---|']
    sal += [f"| {x['pantalla']} | {nombre(x)} | {perm(x['guarda'])} | {perm(x['necesita'])} |" for x in d['guardas_distintas']]
    cruzadas = {}
    for x in d['lecturas_cruzadas']:
        cruzadas.setdefault((x['pantalla'], x['ruta'], x['permiso_pantalla']), []).append(x)
    sal += ['', '## Pantallas que leen con el permiso de otro módulo', '',
            f'Al abrirlas piden datos que exigen un permiso que esa pantalla no exige: {len(cruzadas)} pantallas y {len(d["lecturas_cruzadas"])} lecturas. Con solo el permiso de la pantalla, el dato '
            'llega vacío o la pantalla falla ([V-20](../09-auditoria-visual.md#v-20-pantallas-que-necesitan-el-permiso-de-otro-módulo)).', '',
            '| Pantalla | Se abre con | Además pide |', '|---|---|---|']
    for (pantalla, ruta, permiso), xs in cruzadas.items():
        sal.append(f"| {pantalla} (`{ruta}`) | `{permiso}` | " + '; '.join(f"`{x['pide']}` → `{x['necesita']}`" for x in xs) + ' |')
    sal += ['', '## Descartadas tras leerlas', '', '| Pantalla | Llamada | Por qué no cuenta |', '|---|---|---|'] + [f"| `{x['ruta']}` | `{x['llamada']}` | {x['motivo']} |" for x in d['descartadas']]
    open(salida, 'w', encoding='utf-8').write('\n'.join(sal) + '\n')
    print(len(h), 'acciones', sum(len(p) for p in grupos.values()), 'pantallas', len(cruzadas), 'con lecturas cruzadas')


main()
