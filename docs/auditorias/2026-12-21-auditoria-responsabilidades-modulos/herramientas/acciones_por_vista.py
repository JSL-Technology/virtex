#!/usr/bin/env python3
"""Anexo «acciones por vista»: qué se puede hacer en cada pantalla de Contabilidad, a qué ruta de la
API o a qué otra vista llega cada acción, qué permiso exige y si la pantalla la ofrece a quien no lo tiene.

Uso: python3 -I acciones_por_vista.py <inventario-ui.json> <acciones.json> <acciones-vs-permisos.json> <salida.md>

Las tres entradas las producen `inventario_ui.py` y `acciones_vs_permisos.mjs`; este script solo las ordena.
"""
import collections
import json
import re
import sys

inventario, acciones, permisos, salida = sys.argv[1:5]
inv = json.load(open(inventario, encoding='utf-8'))
todas = json.load(open(acciones, encoding='utf-8'))
res = json.load(open(permisos, encoding='utf-8'))

PREFIJOS = ('/accounting/', '/reports/financial-statements/', '/reports/fiscal-returns', '/masters/')
MODULOS = ('contabilidad', 'contabilidad-reportes', 'contabilidad-masters')
GRUPO = {'documents': 'Documentos', 'masters': 'Maestros', 'analysis': 'Análisis', 'configuration': 'Configuración'}
TIPO = {'LIST': 'lista', 'DRAFT': 'formulario', 'DOCUMENT': 'documento', 'OVERVIEW': 'panel', 'CANVAS': 'herramienta', 'INBOX': 'bandeja'}

modulos = [m for m in inv['modulos'] if (m.get('id') or m.get('titulo') or '') in MODULOS] or [
    m for m in inv['modulos'] if m['rutas'] and all(r['path'].startswith(PREFIJOS) for r in m['rutas']) and any(
        r['path'].startswith(('/accounting/chart', '/reports/financial', '/masters/taxes')) for r in m['rutas'])]
rutas = [r for m in modulos for r in m['rutas']]

ofrecidas = collections.defaultdict(set)
for h in res['hallazgos']:
    for r in [h['ruta'], *h.get('tambien_en', [])]:
        ofrecidas[r].add((h['llamada'], h['linea']))
distintas = {(m['archivo'], m['linea']): m['guarda'] for m in res['guardas_distintas']}

# Lo que el análisis estático no puede enlazar (la dirección se decide al ejecutar), leído a mano.
COMPLEMENTO = {
    '/accounting/general-ledger': 'Elegir cuenta y período; exportar CSV en el navegador. **Sin enlace del movimiento a su asiento.**',
    '/accounting/general-ledger/:accountId': 'Igual que `/accounting/general-ledger`, con la cuenta ya elegida.',
    '/accounting/partner-ledger': 'Elegir cliente o proveedor y período; cada línea abre su documento (`partner-ledger.page.html:79`). Sin exportar ni imprimir.',
    '/accounting/subsidiary-ledgers': 'Dirección antigua de `/accounting/partner-ledger`; muestra lo mismo.',
    '/accounting/fixed-assets/:id/events/new': 'Calcular → `POST /fixed-assets/:id/events/preview`; Guardar → `POST /fixed-assets/:id/events` (`fixed-assets.service.ts:765-770`). Permiso `fixed_assets:manage`, el de la vista.',
    '/accounting/audit-adjustments/:id': 'Adjuntar evidencia → `POST /audit/adjustments/:id/evidence`, protegida con `audit:propose_adjustment` (`audit-adjustment-detail.page.html:14`); enlace al asiento (`:63`). **La evidencia no se puede abrir.**',
    '/reports/financial-statements/trial-balance': 'Período, dimensión, exportar CSV y actualizar; cada cuenta abre su mayor con el mismo período (`trial-balance.page.html:102`).',
    '/reports/financial-statements/balance-sheet': 'Fecha, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**',
    '/reports/financial-statements/income-statement': 'Período, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**',
    '/reports/financial-statements/cash-flow': 'Período, dimensión, exportar CSV y actualizar. **Ninguna cifra se abre.**',
    '/masters/payment-terms': 'Ninguna: es una lista de solo lectura que se calcula con los clientes.',
}

NOMBRE = {'(cancelled)': 'Cancelar', '(reload)': 'Reintentar', '(saved)': 'Guardar', '(retry)': 'Reintentar'}


def nombre(a):
    e = (a['etiqueta'] or '').strip()
    if e in NOMBRE:
        return NOMBRE[e]
    if not e or e.startswith('/') or e.startswith('('):
        return 'Enlace de la fila o del dato'
    return re.sub(r'\{\{.*?\}\}', '…', e)


def alcanza(necesario, permiso_vista):
    """Quien puede abrir la vista tiene su permiso y el de consulta del mismo dominio."""
    tiene = {permiso_vista, f"{permiso_vista.split(':')[0]}:view"}
    return all(n in tiene for n in necesario.split(' + '))


def destino(op):
    return f'abre `{op[6:]}`' if op.startswith('abrir ') else f'`{op}`'


lineas = [
    '# Contabilidad: acciones de cada vista',
    '',
    'Generado por `herramientas/acciones_por_vista.py` a partir del código (no se escribe a mano).',
    'Lista cada acción que lleva a una operación de la API o a otra vista. No lista los filtros, los',
    'campos ni lo que solo cambia la pantalla.',
    '',
    '- **Protegida**: la pantalla la esconde o la desactiva a quien no tiene el permiso.',
    '- **Sin proteger**: se ofrece a quien puede abrir la vista aunque la API la vaya a rechazar.',
    '- **Protegida por la acción que la abre**: vive dentro de un diálogo al que solo llega quien puede.',
    '- **Libre**: basta con el permiso con el que se abre la vista.',
    '',
]
total = collections.Counter()
por_componente = {}
for r in rutas:
    propias = [a for a in todas if a['ruta'] == r['path'] and a['operaciones']]
    entrada = f"{GRUPO.get(r['menuGroup'], r['menuGroup'])} › {r['menuLabel']}" if r['menuLabel'] else 'sin entrada'
    lineas += [f"## `{r['path']}`", '', f"**{r['titulo']}** · {TIPO.get(r['kind'], r['kind'])} · permiso `{r['permission']}` · menú: {entrada}", '']
    if not propias and r['path'] in COMPLEMENTO:
        lineas += [COMPLEMENTO[r['path']], '']
        continue
    if not propias:
        gemela = por_componente.get(r['componente']) or next((x['path'] for x in rutas if x['componente'] == r['componente'] and x['path'] != r['path'] and any(a['ruta'] == x['path'] and a['operaciones'] for a in todas)), None)
        lineas += [f'Mismo componente y mismas acciones que `{gemela}`.' if gemela else 'SIN REVISAR', '']
        continue
    por_componente[r['componente']] = r['path']
    lineas += ['| Acción | A dónde llega | Permiso | En la pantalla |', '|---|---|---|---|']
    vistas = set()
    for a in propias:
        donde, linea = a['donde'].rsplit(':', 1)
        clave = (nombre(a), tuple(a['operaciones']))
        if clave in vistas:
            continue
        vistas.add(clave)
        if (a['llamada'], int(linea)) in ofrecidas[r['path']]:
            estado = '**Sin proteger**'
        elif a['guarda']:
            otro = distintas.get((donde, int(linea)))
            estado = f"Protegida, pero mira otro permiso (`{', '.join(otro)}`)" if otro else 'Protegida'
        elif a['necesita'] and not any(alcanza(n, r['permission']) for n in a['necesita']):
            estado = 'Protegida por la acción que la abre'
        else:
            estado = 'Libre'
        total['Protegida' if estado.startswith('Protegida') else estado.strip('*')] += 1
        lineas.append(f"| {nombre(a)} | {'; '.join(destino(o) for o in a['operaciones'][:4])} | {', '.join(f'`{n}`' for n in a['necesita']) or '—'} | {estado} |")
    lineas.append('')

menus = [m for m in res['menus_contextuales'] if '/features/accounting/' in m['archivo'] or '/features/masters/' in m['archivo'] or '/financial-statements/' in m['archivo']]
lineas += ['## Menús contextuales (clic derecho o «···»)', '', '| Archivo | Acción | Operación | Permiso declarado |', '|---|---|---|---|']
for m in menus:
    if not m['ops']:
        continue
    lineas.append(f"| `{m['archivo'].split('/app/')[1]}:{m['linea']}` | {m['etiqueta'] or 'Activar o retirar'} | {'; '.join(destino(o['op']) for o in m['ops'])} | {'`' + m['permiso'] + '`' if m['permiso'] else '**ninguno**'} |")
open(salida, 'w', encoding='utf-8').write('\n'.join(lineas) + '\n')
print(len(rutas), 'rutas;', dict(total), '; menús con operación:', sum(1 for m in menus if m['ops']))
