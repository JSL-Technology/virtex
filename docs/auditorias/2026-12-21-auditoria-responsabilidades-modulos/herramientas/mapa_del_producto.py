#!/usr/bin/env python3
"""Escribe el mapa «de hoy a la propuesta» de todo el menú y de Ajustes, y sus tres figuras.

Uso: python3 -I mapa_del_producto.py <inventario-ui.json> <salida.md> <carpeta-html>

Las entradas de hoy salen del inventario leído de los manifiestos; aquí solo se escribe el destino de
cada una. Contabilidad se toma de mapa_del_menu.py. Falla si algo de hoy se queda sin destino o si sobra
un destino, así que el mapa, las cifras y las figuras no se pueden separar.
"""
import html
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mapa_del_menu import DESTINO as CONTABILIDAD  # noqa: E402

GRUPOS = {'inbox': 'Bandeja', 'documents': 'Documentos', 'masters': 'Maestros', 'analysis': 'Análisis', 'configuration': 'Configuración'}
MT, VE, CO, IN, TE, RH, AN, AR = 'Mi trabajo', 'Ventas', 'Compras', 'Inventario', 'Tesorería', 'RR.HH. y nómina', 'Análisis', 'Archivos'
IM = 'Impuestos'
A_CUENTA, A_EMPRESA, A_DOC, A_CONTA, A_VENTAS, A_AUTO, A_ACCESO, A_DATOS = (
    'Ajustes › Tu cuenta', 'Ajustes › Empresa', 'Ajustes › Documentos y envío', 'Ajustes › Contabilidad', 'Ajustes › Ventas y caja',
    'Ajustes › Aprobaciones y automatización', 'Ajustes › Usuarios y acceso', 'Ajustes › Conexiones y datos')
# ruta de hoy: (área, grupo, entrada, por qué)
MENU = {
    '/overview': (MT, '—', 'Inicio', ''),
    '/approvals': (MT, '—', 'Bandeja', 'Una sola lista: aprobaciones y tareas (V-03)'),
    '/workflow-tasks': (MT, '—', '— dentro de «Bandeja»', 'Una tarea de aprobación sale hoy en las dos (V-03)'),
    '/workflows': (A_AUTO, '—', 'Flujos de trabajo', 'Diseñar procesos es administrar, no «mi trabajo» (V-02)'),
    '/workflow-instances': (A_AUTO, '—', 'Ejecuciones', 'Supervisar procesos es administrar (V-02)'),
    '/documents/repository': (AR, '—', 'Archivos', 'Archivo de toda la empresa, sin la pestaña «Plantillas» (V-01, V-02)'),
    '/payroll/my-payslips': (MT, '—', 'Mis volantes', 'Es de cada persona, no de quien administra la nómina (V-02)'),
    '/quotes': (VE, 'Vender', 'Cotizaciones', 'Con su propio permiso (V-07)'),
    '/invoices': (VE, 'Vender', 'Facturas', ''),
    '/sales/pos': (VE, 'Vender', 'Punto de venta', ''),
    '/sales/history': (VE, 'Vender', 'Tickets', 'Con el permiso de la caja, el que exige la API (V-07, V-19)'),
    '/customer-receipts': (VE, 'Cobrar', 'Recibos', ''),
    '/collections': (VE, 'Cobrar', 'Cobranza', ''),
    '/reports/aging/receivables': (VE, 'Cobrar', 'Antigüedad de saldos', ''),
    '/contacts/customers': (VE, 'Catálogos', 'Clientes', ''),
    '/masters/price-lists': (VE, 'Catálogos', 'Listas de precios', ''),
    '/purchasing/requisitions': (CO, 'Abastecer', 'Requisiciones', 'El grupo sigue el orden del proceso; hoy está al revés (V-08)'),
    '/purchasing/rfqs': (CO, 'Abastecer', 'Solicitudes de cotización', ''),
    '/purchasing/agreements': (CO, 'Abastecer', 'Acuerdos de compra', ''),
    '/purchasing/orders': (CO, 'Abastecer', 'Órdenes de compra', ''),
    '/purchasing/receipts': (CO, 'Abastecer', 'Recepciones', ''),
    '/purchasing/landed-costs': (CO, 'Abastecer', 'Costos de importación', 'Con un permiso que Compras tenga (V-20)'),
    '/accounts-payable': (CO, 'Pagar', 'Facturas de proveedor', 'Hoy «Facturas» nombra dos cosas, aquí y en Ventas'),
    '/accounts-payable/received': (CO, 'Pagar', 'Comprobantes recibidos', 'El nombre de hoy se corta en el menú (V-08)'),
    '/accounts-payable/debit-notes': (CO, 'Pagar', 'Notas de débito', ''),
    '/accounts-payable/payments': (CO, 'Pagar', 'Pagos a proveedores', ''),
    '/reports/aging/payables': (CO, 'Pagar', 'Antigüedad de saldos', ''),
    '/contacts/suppliers': (CO, 'Catálogos', 'Proveedores', ''),
    '/inventory/transfers': (IN, 'Mover', 'Transferencias', ''),
    '/inventory/adjustments': (IN, 'Mover', 'Ajustes de inventario', ''),
    '/inventory/reservations': (IN, 'Mover', 'Reservas de existencias', 'Es un registro de trabajo, no un análisis (V-10)'),
    '/inventory/lots': (IN, 'Mover', 'Lotes y series', 'Es un registro de trabajo, no un análisis (V-10)'),
    '/inventory/stock': (IN, 'Consultar', 'Existencias', ''),
    '/inventory/movements': (IN, 'Consultar', 'Kárdex', ''),
    '/inventory/predictions': (IN, 'Consultar', 'Predicciones de demanda', ''),
    '/inventory/products': (IN, 'Catálogos', 'Productos', ''),
    '/inventory/categories': (IN, 'Catálogos', 'Categorías', ''),
    '/masters/warehouses': (IN, 'Catálogos', 'Almacenes', 'Legible con el permiso de Inventario (V-20)'),
    '/masters/units-of-measure': (IN, 'Catálogos', 'Unidades de medida', ''),
    '/accounting/treasury': (TE, 'Efectivo', 'Posición de efectivo', 'Hoy «Tablero», «Tesorería» y «Posición de efectivo» (V-09)'),
    '/accounting/treasury/cash-flow': (TE, 'Efectivo', 'Flujo de caja proyectado', ''),
    '/accounting/reconciliation': (TE, 'Efectivo', 'Conciliación bancaria', 'Hoy tiene tres nombres (V-09)'),
    '/masters/banks': (TE, 'Catálogos', 'Bancos', ''),
    '/masters/payment-methods': (TE, 'Catálogos', 'Formas de pago', 'La pestaña dice «Métodos de pago» (V-09)'),
    '/payroll/runs': (RH, 'Nómina', 'Nóminas', ''),
    '/payroll/concepts': (RH, 'Nómina', 'Conceptos', ''),
    '/payroll/parameters': (RH, 'Nómina', 'Parámetros de ley', ''),
    '/hcm/employees': (RH, 'Personas', 'Empleados', ''),
    '/hcm/departments': (RH, 'Personas', 'Departamentos', ''),
    '/reports/manager-report': (AN, '—', 'Informe del gerente', ''),
    '/reports/anomalies': (AN, '—', 'Anomalías', ''),
    '/reports/profitability-by-product': (AN, '—', 'Rentabilidad por producto', ''),
    '/reports/profitability-by-customer': (AN, '—', 'Rentabilidad por cliente', ''),
    '/reports/relationship-map': (AN, '—', 'Mapa de relaciones', ''),
    '/datasheets': (AN, '—', 'Hojas de datos', 'Hoy el menú dice «DataSheets» (V-09)'),
    '/reports/data-quality': (A_DATOS, '—', 'Calidad de datos', 'Decidir duplicados es mantener catálogos, no analizar (V-10, V-11)'),
}
# sección de Ajustes de hoy: (área, entrada, por qué)
AJUSTES = {
    'my-profile': (A_CUENTA, 'Mi perfil', ''), 'account-security': (A_CUENTA, 'Seguridad de la cuenta', ''),
    'preferences': (A_CUENTA, 'Preferencias', ''), 'organizations': (A_CUENTA, 'Mis empresas', ''),
    'profile': (A_EMPRESA, 'Perfil de la empresa', ''), 'regional-format': (A_EMPRESA, 'Formato regional', ''),
    'branding': (A_EMPRESA, 'Marca de la empresa', 'Solo la apariencia de la aplicación; el logo de los documentos va en su diseño (V-01)'),
    'subsidiaries': (A_EMPRESA, 'Estructura empresarial', ''), 'branches': (A_EMPRESA, 'Sucursales', ''), 'billing': (A_EMPRESA, 'Plan y facturación', ''),
    'smtp': (A_DOC, 'Correo saliente', 'Es cómo salen los documentos'),
    'sequences': (A_DOC, 'Numeración de documentos', 'Vale para todos los documentos, no solo para los contables (V-04)'),
    'default-accounts': (A_CONTA, 'Cuentas predeterminadas', ''), 'accounting-policies': (A_CONTA, 'Políticas contables', 'Sin el plazo de pago de clientes ni otras decisiones de Ventas (V-04)'),
    'fiscal': (IM, 'Comprobantes fiscales', 'Se trabaja todo el año: rangos y certificado vencen (V-04)'),
    'einvoicing-regime': (IM, 'Facturación electrónica', 'Junto al resto de los impuestos (V-04)'),
    'withholding-regimes': (IM, 'Retenciones', 'Junto al resto de los impuestos (V-04)'),
    'tax-jurisdictions': (IM, 'Jurisdicciones fiscales', 'Junto al resto de los impuestos (V-04)'),
    'collections': (A_VENTAS, 'Recordatorios de cobro', 'Hoy se llama igual que Ventas › Cobranza (V-04)'),
    'scale-labels': (A_VENTAS, 'Etiquetas de balanza', 'Es de la caja (V-04)'),
    'approvals': (A_AUTO, 'Reglas de aprobación', 'Junto a los flujos, que también aprueban (V-03)'),
    'users': (A_ACCESO, 'Usuarios', ''), 'roles': (A_ACCESO, 'Roles y permisos', ''), 'security': (A_ACCESO, 'Política de seguridad', ''),
    'audit-trail': (A_ACCESO, 'Pista de auditoría', ''), 'sso': (A_ACCESO, 'Inicio de sesión único (SSO)', ''),
    'integrations': (A_DATOS, 'Integraciones', 'No es «usuarios y acceso» (V-05)'), 'ai': (A_DATOS, 'Inteligencia artificial', 'No es «usuarios y acceso» (V-05)'),
    'extensions': (A_DATOS, 'Extensiones', 'No es «usuarios y acceso» (V-05)'),
}
# Lo que hoy no tiene entrada en ningún menú y la propuesta sí le da: (área, grupo, entrada, por qué)
NUEVAS = [
    (A_DOC, '—', 'Diseño de documentos', 'El dueño que hoy no tienen las plantillas (V-01)'),
    (TE, 'Efectivo', 'Transferencias entre cuentas', 'La API las registra y hoy ninguna pantalla lo ofrece (V-29)'),
    (TE, 'Efectivo', 'Reglas de conciliación', 'Hoy se aplican y nadie las puede crear (V-27)'),
    (TE, 'Catálogos', 'Cuentas bancarias', 'Hoy solo se llega desde «Tablero»'),
    (A_DATOS, '—', 'Importar datos', 'Hoy solo se llega desde Integraciones y el plan de cuentas (V-29)'),
    (A_DATOS, '—', 'Exportar datos', 'Hoy no la enlaza nadie (V-29)'),
]
CORTO = {'contabilidad': 'Contabilidad', 'contabilidad-reportes': 'Contabilidad', 'contabilidad-masters': 'Contabilidad', 'inventario': IN, 'inventario-masters': IN,
         'tesoreria': TE, 'tesoreria-masters': TE, 'ventas': VE, 'compras': CO, 'rrhh': RH, 'analisis': AN, 'datasheets': AN, 'workspace': MT}
ORDEN = [MT, VE, CO, IN, TE, 'Contabilidad', 'Activos fijos', IM, RH, AN, AR, A_CUENTA, A_EMPRESA, A_DOC, A_CONTA, 'Ajustes › Moneda y condiciones', A_VENTAS, A_AUTO, A_ACCESO, A_DATOS]
esc = html.escape


def leer(inventario):
    """Una fila por cada entrada de hoy: área, grupo, nombre, dirección y su destino."""
    filas, rutas = [], set()
    for m in inventario['modulos']:
        for r in m['rutas']:
            if not r.get('menuGroup'):
                continue
            rutas.add(r['path'])
            conta = CONTABILIDAD.get(r['path'])
            destino = conta or MENU.get(r['path'])
            if not destino:
                raise SystemExit(f"Sin destino: {r['path']}")
            filas.append({'area': CORTO[m['id']], 'grupo': GRUPOS[r['menuGroup']], 'nombre': r['menuLabel'], 'ruta': r['path'],
                          'a': destino[0], 'g': destino[1], 'n': destino[2], 'por': destino[3], 'conta': bool(conta)})
    sobran = (set(MENU) | set(CONTABILIDAD)) - rutas
    ids = {s['id'] for s in inventario['ajustes']}
    if sobran or ids != set(AJUSTES):
        raise SystemExit(f'Sobran {sorted(sobran)}; Ajustes sin cuadrar {sorted(ids ^ set(AJUSTES))}')
    for s in inventario['ajustes']:
        a, n, por = AJUSTES[s['id']]
        filas.append({'area': 'Ajustes › ' + s['grupoTitulo'], 'grupo': '—', 'nombre': s['titulo'], 'ruta': '#settings/' + s['id'], 'a': a, 'g': '—', 'n': n, 'por': por, 'conta': False})
    for f in filas:
        misma = f['a'] == f['area'] or (f['area'] == 'Ajustes › Contabilidad e impuestos' and f['a'] == A_CONTA)
        f['que'] = 'Se integra' if f['n'].startswith('—') else 'Cambia de sitio' if not misma else 'Se queda' if f['n'] == f['nombre'] else 'Se queda, con otro nombre'
    return filas


CSS = """
:root { --ink:#101828; --muted:#475467; --line:#d0d5dd; --soft:#f2f4f7; --bad:#b42318; --badbg:#fef3f2; --ok:#067647; --okbg:#ecfdf3; }
* { box-sizing:border-box; } body { margin:0; padding:28px 32px 22px; width:1400px; font:14px/1.4 Inter,system-ui,-apple-system,'Segoe UI',sans-serif; color:var(--ink); background:#fff; }
h1 { font-size:20px; margin:0 0 6px; } p.lead { margin:0 0 18px; color:var(--muted); max-width:1180px; }
.cols { display:grid; gap:12px; align-items:start; } .col { border:1px solid var(--line); border-radius:8px; overflow:hidden; background:#fff; }
.pila { display:grid; gap:12px; align-content:start; }
.col > h2 { margin:0; font-size:14px; padding:9px 12px; background:var(--soft); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; gap:8px; }
.col > h2 span { color:var(--muted); font-weight:500; white-space:nowrap; } .col h3 { margin:0; font-size:12px; color:var(--muted); padding:9px 12px 3px; font-weight:600; }
.it { padding:5px 12px; border-top:1px solid #eaecf0; } .col h3 + .it, .col h2 + .it { border-top:0; } .it .t { display:block; color:var(--muted); font-size:12px; }
.it.c { background:var(--badbg); box-shadow:inset 3px 0 0 var(--bad); } .it.c .t { color:var(--bad); } .it.n { background:var(--okbg); box-shadow:inset 3px 0 0 var(--ok); } .it.n .t { color:var(--ok); }
.it.m .t { color:var(--ok); } footer { margin-top:14px; color:#667085; font-size:12px; }
"""


def pagina(carpeta, nombre, titulo, entrada, cuerpo, pie):
    with open(os.path.join(carpeta, nombre + '.html'), 'w', encoding='utf-8') as f:
        f.write(f'<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{esc(titulo)}</title><style>{CSS}</style></head><body>'
                f'<h1>{esc(titulo)}</h1><p class="lead">{entrada}</p>{cuerpo}<footer>{pie}</footer></body></html>')


def columna(titulo, cuenta, bloques):
    filas = []
    for sub, entradas in bloques:
        if sub and sub != '—':
            filas.append(f'<h3>{esc(sub)}</h3>')
        filas += [f'<div class="it {c}">{esc(n)}' + (f'<span class="t">{esc(t)}</span>' if t else '') + '</div>' for n, t, c in entradas]
    return f'<section class="col"><h2>{esc(titulo)}<span>{cuenta}</span></h2>{"".join(filas)}</section>'


def agrupa(filas, clave):
    grupos = {}
    for f in filas:
        grupos.setdefault(f[clave], []).append(f)
    return grupos


def corto(area):
    return area.replace('Ajustes › ', 'Ajustes: ')


def orden_del_proceso(filas):
    """El anexo lista cada área en el orden en que aparece hoy en el menú."""
    return [a for a in [MT, VE, CO, IN, TE, 'Contabilidad', RH, AN] if any(f['area'] == a for f in filas)] + list(dict.fromkeys(f['area'] for f in filas if f['area'].startswith('Ajustes')))


def figuras(filas, carpeta):
    def hoy(area, abreviada=False):
        suyas = [f for f in filas if f['area'] == area]
        if abreviada:
            g = agrupa(suyas, 'grupo')
            return columna(area, len(suyas), [(None, [(f'{k}: {len(v)} entrada' + ('' if len(v) == 1 else 's'), '', '') for k, v in g.items()] + [('Entrada por entrada, en la captura c32a', '', '')])])
        def nota(f):
            if f['que'] == 'Cambia de sitio':
                return (f['nombre'], '→ ' + corto(f['a']), 'c')
            if f['que'] == 'Se integra':
                return (f['nombre'], '→ dentro de ' + f['n'].split(' de ', 1)[1], 'c')
            return (f['nombre'], '', '')
        return columna(area.replace('Ajustes › ', ''), len(suyas), [(k, [nota(f) for f in v]) for k, v in agrupa(suyas, 'grupo').items()])

    def nuevo(area):
        orden = {ruta: i for i, ruta in enumerate(MENU)}
        suyas = sorted((f for f in filas if f['a'] == area and f['que'] != 'Se integra'), key=lambda f: orden.get(f['ruta'], len(orden)))
        grupos = {}
        for f in suyas:
            nota = '' if f['que'] == 'Se queda' else ('viene de ' + corto(f['area']) if f['que'] == 'Cambia de sitio' else f'antes «{f["nombre"]}»')
            if f['que'] == 'Cambia de sitio' and f['n'] != f['nombre']:
                nota += f' («{f["nombre"]}»)'
            grupos.setdefault(f['g'], []).append((f['n'], nota, 'm' if nota else ''))
        for a, g, n, por in NUEVAS:
            if a == area:
                grupos.setdefault(g, []).append((n, 'nueva en el menú', 'n'))
        return columna(area.replace('Ajustes › ', ''), sum(len(v) for v in grupos.values()), list(grupos.items()))

    menu = [f for f in filas if not f['area'].startswith('Ajustes')]
    fuera = sum(f['que'] in ('Cambia de sitio', 'Se integra') for f in menu if not f['conta'])
    pagina(carpeta, 'v00a-las-areas-de-hoy', 'Las ocho áreas de hoy: 88 entradas de menú',
           f'Agrupadas por la clase de pantalla (bandeja, documentos, maestros, análisis, configuración). En rojo, las {fuera} entradas que están en el área de otro, con su sitio natural. Contabilidad va resumida: se analiza en el documento 08.',
           f'<div class="cols" style="grid-template-columns:repeat(4,1fr)"><div class="pila">{hoy(MT)}{hoy(TE)}</div><div class="pila">{hoy(VE)}{hoy(RH)}</div><div class="pila">{hoy(CO)}{hoy("Contabilidad", True)}</div><div class="pila">{hoy(IN)}{hoy(AN)}</div></div>',
           'Fuente: manifiestos del cliente en bbe84482 (apps/core/client-web/src/app/core/modules/manifests).')
    pagina(carpeta, 'v00b-las-areas-propuestas', 'Las áreas propuestas: cada grupo dice qué se viene a hacer',
           'Mi trabajo queda para lo que es de cada persona. Activos fijos, Impuestos y Archivos pasan a ser áreas propias. Compras sigue el orden del proceso y separa abastecer de pagar, que son dos puestos. En verde, lo que cambia.',
           f'<div class="cols" style="grid-template-columns:repeat(5,1fr)"><div class="pila">{nuevo(MT)}{nuevo(AR)}{nuevo(TE)}</div><div class="pila">{nuevo(VE)}{nuevo(RH)}</div><div class="pila">{nuevo(CO)}</div><div class="pila">{nuevo(IN)}</div>'
           f'<div class="pila">{nuevo(AN)}{nuevo("Activos fijos")}{nuevo(IM)}</div></div>',
           'Contabilidad (18 entradas) se detalla en la captura c32b. Cada área termina con un enlace «Ajustes de …», que abre su grupo de Ajustes.')
    ajustes_hoy = list(dict.fromkeys(f['area'] for f in filas if f['area'].startswith('Ajustes')))
    nuevos = [a for a in ORDEN if a.startswith('Ajustes')]
    mitad = lambda xs: f'<div class="cols" style="grid-template-columns:repeat(4,1fr)">{"".join(xs)}</div>'
    izq = [f'<div class="pila">{hoy(ajustes_hoy[0])}</div>', f'<div class="pila">{hoy(ajustes_hoy[1])}</div>', f'<div class="pila">{"".join(hoy(a) for a in ajustes_hoy[2:-1])}</div>', f'<div class="pila">{hoy(ajustes_hoy[-1])}</div>']
    der = [f'<div class="pila">{nuevo(nuevos[0])}{nuevo(nuevos[2])}</div>', f'<div class="pila">{nuevo(nuevos[1])}{nuevo(nuevos[3])}</div>', f'<div class="pila">{nuevo(nuevos[7])}{nuevo(nuevos[4])}{nuevo(nuevos[5])}</div>', f'<div class="pila">{nuevo(nuevos[8])}{nuevo(nuevos[6])}</div>']
    pagina(carpeta, 'v00c-ajustes-de-hoy-y-propuestos', 'Ajustes: los cinco grupos de hoy y los nueve propuestos',
           'La regla es una sola: lo que se usa al trabajar vive en su área; lo que se decide una vez, o comparten varias áreas, vive en Ajustes, en un grupo que se llama como lo que gobierna.',
           f'<h1 style="font-size:16px;margin:4px 0 10px">Hoy: 29 secciones</h1>{mitad(izq)}<h1 style="font-size:16px;margin:22px 0 10px">Propuesto</h1>{mitad(der)}',
           'Los comprobantes fiscales, la facturación electrónica, las retenciones y las jurisdicciones pasan al área Impuestos.')


def main():
    inventario, salida, carpeta = sys.argv[1:4]
    filas = leer(json.load(open(inventario, encoding='utf-8')))
    os.makedirs(carpeta, exist_ok=True)
    figuras(filas, carpeta)
    menu = [f for f in filas if not f['area'].startswith('Ajustes')]
    cuenta = lambda xs: {q: sum(f['que'] == q for f in xs) for q in ('Se queda', 'Se queda, con otro nombre', 'Cambia de sitio', 'Se integra')}
    total = cuenta(filas)
    lineas = ['# El producto completo: de la entrada de hoy a la propuesta', '',
              'Generado por `herramientas/mapa_del_producto.py`. Las entradas de hoy salen de los manifiestos del cliente y del registro de Ajustes; la propuesta se razona en la '
              '[auditoría visual](../09-auditoria-visual.md). Las direcciones de hoy se conservan como alias.', '',
              f'Son {len(menu)} entradas de menú y {len(filas) - len(menu)} secciones de Ajustes: {len(filas)} en total. {total["Se queda"]} se quedan como están, {total["Se queda, con otro nombre"]} solo cambian de nombre, '
              f'{total["Cambia de sitio"]} cambian de sitio y {total["Se integra"]} se integran en otra. Ninguna función se pierde, y {len(NUEVAS)} que hoy no tienen entrada pasan a tenerla.', '']
    for area in orden_del_proceso(filas):
        suyas = [f for f in filas if f['area'] == area]
        lineas += [f'## {area}', '', '| Hoy | Grupo | Dirección | Qué pasa | Sitio propuesto | Por qué |', '|---|---|---|---|---|---|']
        for f in suyas:
            sitio = f['a'] + (f" › {f['g']}" if f['g'] != '—' else '') + (f" › {f['n']}" if not f['n'].startswith('—') else f", {f['n'][2:]}")
            lineas.append(f"| {f['nombre']} | {f['grupo']} | `{f['ruta']}` | {f['que']} | {sitio} | {f['por'] or '—'} |")
        lineas.append('')
    lineas += ['## Nuevas en el menú', '', '| Sitio propuesto | Por qué |', '|---|---|'] + [f"| {a}{'' if g == '—' else ' › ' + g} › {n} | {por} |" for a, g, n, por in NUEVAS]
    open(salida, 'w', encoding='utf-8').write('\n'.join(lineas) + '\n')
    print('todo', total, '| menú', cuenta(menu), '| sin contabilidad', cuenta([f for f in menu if not f['conta']]), '| ajustes', cuenta([f for f in filas if f['area'].startswith('Ajustes')]))
    print({a: sum(f['a'] == a and f['que'] != 'Se integra' for f in filas) + sum(x[0] == a for x in NUEVAS) for a in ORDEN})


if __name__ == '__main__':
    main()
