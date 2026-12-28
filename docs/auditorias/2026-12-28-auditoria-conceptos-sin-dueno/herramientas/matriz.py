#!/usr/bin/env python3
"""Escribe 02-matriz-por-modulo.md: lo que se miró en cada carpeta y el veredicto.

    python3 -I herramientas/matriz.py <raíz del repositorio> <carpeta con las salidas de los detectores> <salida.md>

Las cifras salen de los detectores (columnas.json, entradas.tsv, rutas.json, rastro.txt). El veredicto es de quien leyó el código, y
está aquí abajo, carpeta por carpeta: si aparece una carpeta nueva, o desaparece una, el programa falla en vez de callarlo.
"""
import collections
import json
import os
import re
import sys

raiz, datos, salida = sys.argv[1:4]
API = os.path.join(raiz, 'apps/backend/api/src/app')
WEB = os.path.join(raiz, 'apps/core/client-web/src/app')

# Tablas que deciden dinero, documentos o acceso, y cuyo cambio no deja rastro. Leídas una a una contra el código que las escribe.
CONFIGURACION = {
    'organizations', 'user_organizations', 'user_roles', 'supplier_bank_accounts', 'approval_policies', 'price_list_items',
    'identity_providers', 'payroll_company_parameters', 'departments', 'customer_groups', 'purchase_agreements',
    'tenant_units_of_measure', 'product_unit_conversions', 'product_categories', 'fiscal_regime_settings',
    'fiscal_document_ranges', 'signing_certificates', 'fixed_asset_categories', 'reconciliation_settings',
    'reconciliation_account_settings', 'replenishment_agent_settings', 'inbound_mailboxes', 'plugin_tenant_consents',
    'pos_scale_label_formats',
}

SERVIDOR = {
    'accounting': 'SD-20: reglas de correspondencia entre libros con condiciones que nadie evalúa. Es de Contabilidad.',
    'accounts-payable': 'SD-02: el pago no sabe a qué cuenta del proveedor va. SD-05: la factura recibida, la nota de débito y el pago leen al proveedor de hoy. SD-07: la antigüedad a una fecha usa el saldo de hoy.',
    'ai': 'Limpio. Lo que figura sin lector son trazas del modelo y cifras que la pantalla enseña; los límites de gasto y retención sí se aplican (se copian a otro tipo antes de leerlos).',
    'analytical-reporting': 'SD-14: tres rutas sin pantalla.',
    'audit': 'SD-04: aquí vive la lista de lo que deja rastro. SD-03: `audit:approve_adjustment` no lo pide nadie. SD-20.',
    'auth': 'SD-17: el tamaño de la empresa se pide al registrarse y nadie lo usa; un correo «sin verificar» no cambia nada. SD-18: una regla mira el nombre del rol.',
    'bi': 'SD-14: su única ruta no la llama nadie, y la tabla de tiempo ya no se llena.',
    'budgets': 'Limpio.',
    'cache': 'Limpio: infraestructura, sin conceptos de la persona.',
    'chart-of-accounts': 'SD-20: segmento «obligatorio», campos propios y versiones de jerarquía sin efecto. Es de Contabilidad.',
    'collections': 'SD-17: el canal de un contacto de cobro se guarda y no se enseña ni se usa.',
    'common': 'Limpio. El Excel que «se reconoce por el nombre» es el formato del archivo, no una decisión de negocio.',
    'compliance': 'Limpio: las columnas sin lector son el acuse y la dispensa, que la pantalla enseña.',
    'config': 'SD-03: el rol de fábrica «Contador» incluye `bills:view`, que no abre nada.',
    'consolidation': 'Limpio en lo suyo: la corrida guarda su resultado entero. SD-20: dos rutas de correspondencias sin pantalla.',
    'contracts': 'Limpio: solo tipos y registros.',
    'control-plane': 'SD-17: el tope y el nivel de aislamiento de una celda no los escribe ni los lee nadie.',
    'core': 'Limpio.',
    'currencies': 'Limpio: trazas de cada consulta de tasas. Nueve rutas sin pantalla, casi todas de operación.',
    'customer-service': 'Limpio en columnas. El portal del cliente lo llama otro cliente.',
    'customers': 'SD-05: el recibo lee al cliente de hoy. SD-07: antigüedad a una fecha. SD-08: el texto de las condiciones de pago. SD-09: el límite de crédito y el estado. SD-14: grupos sin pantalla.',
    'dashboard': 'Limpio.',
    'data-transfer': 'Limpio: el resumen de cada importación lo enseña la pantalla.',
    'database': 'Limpio.',
    'datasheets': 'SD-17: etiquetas, formatos condicionales y nombres de rango se aceptan y se guardan sin que nada los enseñe.',
    'dimensions': 'SD-20: una regla admite condiciones que nadie evalúa. «Obligatoria» sí funciona.',
    'documents': '**El caso de partida.** SD-01: plantillas que nada usa y carpeta buscada por nombre. SD-12: el archivo no guarda huella ni dictamen del antivirus.',
    'einvoicing': 'SD-04: cambiar el certificado de firma, el régimen o los rangos no deja rastro. Lo enviado a la autoridad sí está completo: es el buen modelo.',
    'extensions': 'Limpio, salvo SD-04 en los consentimientos.',
    'financial-reporting': 'Limpio.',
    'fixed-assets': 'Las columnas sin lector son casi todas el detalle que enseña el expediente del activo. SD-20: las cuentas de baja de la categoría. SD-04 en las categorías.',
    'geo': 'Limpio.',
    'hcm': 'SD-02: la cuenta del empleado. SD-10: tipo de contrato, centro de costo y responsable del departamento.',
    'health': 'Limpio.',
    'i18n': 'Limpio: el formato regional se usa entero.',
    'inbound-mail': 'Limpio, salvo SD-04 en los buzones.',
    'integrations': 'Limpio: los ocho eventos que se pueden elegir se emiten.',
    'intercompany': 'SD-14: cuatro rutas y ninguna pantalla.',
    'inventory': 'Limpio en columnas. SD-05: la transferencia lee los datos de hoy. SD-04 en categorías y conversiones.',
    'invoices': 'SD-05: la factura emitida cambia con los datos de la empresa. SD-08: no imprime las condiciones. SD-11: no guarda lo que envió. SD-13: motor propio, sin aislamiento.',
    'journal-entries': 'SD-03: reversar pide el permiso de crear. SD-14: adjuntos y ajustes sin pantalla. SD-20: la marca de saldo de apertura.',
    'legal': 'Limpio.',
    'localization': 'SD-17: `FiscalRegion`, `TaxScheme`, `CoaTemplate`, `TaxTemplate` y `ReportDefinition` no los lee nadie: el mercado los sustituyó (ya en FU-19). Las definiciones de tipos de documento sí se cumplen, leídas del mercado.',
    'mail': 'SD-13: segundo entorno de Handlebars. SD-11: no queda constancia de lo enviado en el documento.',
    'manufacturing': 'SD-14: 19 rutas y ninguna pantalla. SD-17: la capacidad y el costo por hora de un centro de trabajo no entran en ningún cálculo.',
    'markets': 'Limpio. La expresión que busca «impuesto sobre la renta» en un nombre de cuenta solo produce un aviso.',
    'metrics': 'Limpio.',
    'my-work': 'Enseña el importe equivocado de SD-06; el defecto está en `workflow-engine`.',
    'notifications': 'Limpio.',
    'organizations': 'SD-04: razón social, identificación y dirección cambian sin rastro. SD-05: de ahí salen los datos del emisor. SD-15. SD-17: `taxIdVerifiedAt` se escribe en tres sitios y no se lee.',
    'overview': 'Limpio.',
    'payment': 'Limpio.',
    'payroll': 'SD-02: el pago no usa la cuenta del empleado. SD-10: el concepto dice a qué cuenta va y el asiento no lo mira. SD-04 en los parámetros de la empresa.',
    'pos': 'SD-05 solo por el emisor: la venta sí guarda al cliente. SD-14: ver y resolver el rechazo de una venta no tiene pantalla. SD-04 en los formatos de balanza.',
    'price-lists': 'SD-04: cambiar un precio de lista no deja rastro. SD-15: un precio no se puede dejar programado.',
    'procurement': 'SD-05 y SD-11: orden, solicitud de cotización y recepción leen al proveedor de hoy y no se imprimen. SD-17: la fecha límite de respuesta no limita.',
    'projects': 'SD-14: doce de sus trece rutas no tienen pantalla.',
    'push-notifications': 'Limpio: las columnas son las llaves que usa la librería de envío.',
    'queues': 'Limpio.',
    'reconciliation': 'Limpio en columnas. SD-14: las reglas no tienen pantalla (V-27). SD-04 en sus ajustes.',
    'relationship-map': 'Limpio.',
    'reports': 'SD-03: `reports:view_sales` abre el menú y la puerta pide otro. SD-14: `POST /reports/generate` acepta un formato y siempre responde JSON.',
    'roles': 'SD-03: el editor ofrece ocho casillas sin efecto. SD-18: copiar un rol escribe «(Copia)» en español.',
    'saas': 'Limpio: las 12 funciones y los 7 límites del plan tienen al menos una puerta que los aplica.',
    'sales': 'SD-05 y SD-11: la cotización lee al cliente de hoy y no se imprime. SD-14: prospectos y oportunidades sin pantalla.',
    'sales-figures': 'Limpio.',
    'search': 'Limpio.',
    'security': 'Limpio.',
    'shared': 'Limpio.',
    'storage': 'SD-12: guarda bytes, no archivos: quién lo subió, su huella y si se analizó lo anota (o no) cada módulo.',
    'suppliers': 'SD-02 y SD-04: la cuenta bancaria del proveedor, que además cambia sin rastro. El bloqueo de un proveedor sí funciona: es el buen modelo para SD-09.',
    'supply-chain': 'SD-14: las ubicaciones no tienen pantalla.',
    'taxes': 'Limpio.',
    'treasury': 'Limpio en lo suyo. SD-20: el IBAN y el SWIFT de la cuenta propia solo se enseñan.',
    'units-of-measure': 'Limpio, salvo SD-04.',
    'users': 'SD-04: dar o quitar un rol no deja rastro. SD-17: puesto, departamento y correo verificado.',
    'websockets': 'Limpio.',
    'workflow-engine': 'SD-06: el importe de una aprobación se elige por cómo se llama la variable. Todas las opciones de los nodos se aplican, y las definiciones tienen versión: es el buen modelo.',
    'workflows': 'SD-04: crear, cambiar o borrar una política de aprobación no deja rastro.',
}

CLIENTE = {
    'accounting': 'SD-20.', 'accounts-payable': 'SD-02: la pantalla de pago no nombra la cuenta de destino. SD-19: un método sin uso.',
    'ai': 'Limpio. El informe del gerente se imprime con `window.print()` (SD-13).', 'approvals': 'SD-06: enseña el importe equivocado.',
    'auth': 'SD-17: pide el tamaño de la empresa.', 'company-unavailable': 'Limpio.',
    'contacts': 'SD-02, SD-08: los dos formularios donde se escriben los datos que nadie usa.', 'customer-receipts': 'SD-11: el recibo no se imprime ni se envía.',
    'dashboard': 'Limpio.', 'data-exports': 'Limpio.', 'data-imports': 'Limpio: mira la extensión del archivo, que es lo correcto.',
    'datasheets': 'SD-17.', 'documents': 'SD-01: la pestaña «Plantillas» y su columna.', 'extensions': 'SD-19: un método sin uso.',
    'global-search': 'SD-19: un método sin uso.', 'hcm': 'SD-02 y SD-10: cuenta, tipo de contrato y centro de costo. SD-19.',
    'inbound-mail': 'Limpio.', 'inventory': 'Limpio.', 'invoices': 'SD-13: el Excel se arma dentro de la pantalla. SD-11: no dice si se envió ni a quién.',
    'legal': 'Limpio.', 'masters': 'SD-08: la pantalla de condiciones agrupa clientes por un texto libre.', 'notifications': 'Limpio.',
    'overview': 'SD-06: repite el importe equivocado.', 'payroll': 'SD-10: el concepto no ofrece la cuenta que su propio comentario promete.',
    'purchasing': 'SD-11: orden y solicitud se marcan como enviadas; la pantalla ya lo dice con honradez. SD-19: dos métodos sin uso.',
    'relationship-map': 'Limpio.', 'reports': 'SD-03 (el menú pregunta por otro permiso) y SD-07 (dice que hay que investigar una diferencia que no existe).',
    'sales': 'SD-11: la cotización no se imprime.', 'settings': 'SD-03 (casillas de permisos) y SD-04 (la pista de auditoría). La marca de la empresa es honrada: dice que solo el logo va a los documentos. SD-19.',
    'unauthorized': 'Limpio.', 'workflow': 'SD-19: una salida sin oyente. El nombre `dato1` lo pone y lo lee el propio diseñador.',
}

OTROS = [
    ('Cliente · `core/`', 'apps/core/client-web/src/app/core', 'SD-03: el manifiesto de Análisis pide `reports:view_sales`. SD-19: ocho métodos de servicios sin uso.'),
    ('Cliente · `layout/`', 'apps/core/client-web/src/app/layout', 'SD-16: Ayuda, tres entradas de comentarios y dos atajos que anuncian algo que no existe.'),
    ('Cliente · `shared/`', 'apps/core/client-web/src/app/shared', 'Limpio: ninguna entrada de un componente queda sin enlazar. SD-19: dos salidas y cuatro métodos sin uso.'),
    ('Caja (`apps/pos`)', 'apps/pos/src/app', 'SD-05 por el emisor. SD-19: una salida y un método sin uso.'),
    ('Librerías (`libs/shared`)', 'libs/shared', 'Limpio. El generador del e-CF compara nombres de etiquetas del esquema oficial: es su trabajo.'),
    ('Motor de IA (`apps/ai-engine`)', 'apps/ai-engine', 'Limpio: ningún campo de petición ni ajuste sin lector.'),
]


def carpetas(ruta):
    return sorted(n for n in os.listdir(ruta) if os.path.isdir(os.path.join(ruta, n)))


def archivos(ruta, sufijos=('.ts', '.html', '.py')):
    total = 0
    for base, dirs, nombres in os.walk(ruta):
        dirs[:] = [d for d in dirs if d not in ('node_modules', '__pycache__', 'dist', 'testing', 'tests')]
        total += sum(1 for n in nombres if n.endswith(sufijos) and not n.endswith(('.spec.ts', '.testing.ts')))
    return total


def comprobar(nombre, reales, escritos):
    faltan, sobran = set(reales) - set(escritos), set(escritos) - set(reales)
    if faltan or sobran:
        sys.exit(f'{nombre}: sin veredicto {sorted(faltan)}; con veredicto y sin carpeta {sorted(sobran)}')


columnas = json.load(open(os.path.join(datos, 'columnas.json')))
LEE = ('filtro', 'usa', 'sql', 'base', 'plantilla', 'motor')
# No son lectores: el catálogo de textos (una palabra igual en una frase) y el disparador que solo comprueba que la fila es de la empresa.
RUIDO = ('i18n/messages/', 'tg_same_tenant_')


def tiene_lector(columna):
    return any(not any(r in str(sitio) for r in RUIDO) for clase in LEE for sitio in (columna.get(clase) or []))


miradas, sin_lector, tabla_de, calladas = collections.Counter(), collections.Counter(), {}, []
for c in columnas:
    miradas[c['modulo']] += 1
    tabla_de[c['tabla']] = c['modulo']
    if not tiene_lector(c):
        sin_lector[c['modulo']] += 1
        calladas.append(c)
entradas = collections.Counter(l.split('\t')[0] for l in open(os.path.join(datos, 'entradas.tsv')) if l.strip())
rutas = json.load(open(os.path.join(datos, 'rutas.json')))
fuera = {l.split('\t')[0].strip() for l in open(os.path.join(datos, 'rastro.txt')) if 'guarda autor' in l}
no_estan = CONFIGURACION - fuera
if no_estan:
    sys.exit(f'tablas que ya dejan rastro o ya no existen: {sorted(no_estan)}')
tabla_de.setdefault('user_roles', 'users')
config = collections.defaultdict(list)
for t in sorted(CONFIGURACION):
    config[tabla_de[t]].append(t)

servidor = [c for c in carpetas(API)]
comprobar('servidor', servidor, SERVIDOR)
features = carpetas(os.path.join(WEB, 'features'))
comprobar('cliente', features, CLIENTE)

limpias_s = [c for c in servidor if 'SD-' not in SERVIDOR[c] and c not in config]
limpias_c = [c for c in features if 'SD-' not in CLIENTE[c]]
f = []
f += [
    '# Matriz por módulo', '',
    'Todas las carpetas del servidor, todas las pantallas del cliente, sus piezas compartidas, la caja, las librerías y el motor de IA: qué',
    'se miró en cada una y con qué veredicto. La escribe [`herramientas/matriz.py`](herramientas/matriz.py); las cifras salen de los',
    'detectores y el veredicto, de leer el código. No se edita a mano: si aparece una carpeta nueva sin veredicto, el programa falla.', '',
    '## Cómo leerla', '',
    '- **Rutas**: las que tiene la carpeta y, entre paréntesis, las que no llama ninguna pantalla.',
    '- **Columnas**: las que se miraron una por una y, entre paréntesis, las que ningún código del servidor lee después de escribirlas. **No son',
    '  defectos por sí solas**: casi todas son trazas (quién, cuándo) o datos que la pantalla enseña. El veredicto dice cuáles sí lo son.',
    '- **Campos**: los de una petición cuyo lector no encontró el detector; se miraron a mano.',
    '- **Sin rastro**: tablas que deciden dinero, documentos o acceso y cuyo cambio no llega a la pista de auditoría ([SD-04](01-hallazgos.md#sd-04)).', '',
    '## Resumen', '',
    f'- Servidor: {len(servidor)} carpetas, {sum(miradas.values()):,} columnas de {len({c["entidad"] for c in columnas})} entidades ({len(calladas)} sin lector: '
    f'[la lista](evidencias/columnas-sin-lector.tsv)) y {sum(r["rutas"] for r in rutas.values())} rutas. '
    f'**{len(servidor) - len(limpias_s)} carpetas con algún hallazgo y {len(limpias_s)} limpias.**',
    f'- Cliente: {len(features)} pantallas o grupos de pantallas. **{len(features) - len(limpias_c)} con algún hallazgo y {len(limpias_c)} limpios.**', '',
    '## Servidor', '',
    '| Carpeta | Archivos | Rutas | Columnas | Campos | Sin rastro | Veredicto |', '|---|---:|---:|---:|---:|---|---|',
]
for c in servidor:
    r = rutas.get(c)
    f.append('| `{}` | {} | {} | {} | {} | {} | {} |'.format(
        c, archivos(os.path.join(API, c)),
        '—' if not r else f'{r["rutas"]} ({len(r["sin"])})' if r['sin'] else r['rutas'],
        '—' if not miradas[c] else f'{miradas[c]} ({sin_lector[c]})' if sin_lector[c] else miradas[c],
        entradas[c] or '—', ', '.join(f'`{t}`' for t in config.get(c, [])) or '—',
        re.sub(r'SD-(\d\d)', r'[SD-\1](01-hallazgos.md#sd-\1)', SERVIDOR[c])))
f += ['', '## Cliente web, pantalla por pantalla', '', '| Carpeta | Archivos | Veredicto |', '|---|---:|---|']
for c in features:
    f.append(f'| `features/{c}` | {archivos(os.path.join(WEB, "features", c))} | ' + re.sub(r'SD-(\d\d)', r'[SD-\1](01-hallazgos.md#sd-\1)', CLIENTE[c]) + ' |')
f += ['', '## Lo compartido y las otras aplicaciones', '', '| Parte | Archivos | Veredicto |', '|---|---:|---|']
for nombre, ruta, texto in OTROS:
    f.append(f'| {nombre} | {archivos(os.path.join(raiz, ruta))} | ' + re.sub(r'SD-(\d\d)', r'[SD-\1](01-hallazgos.md#sd-\1)', texto) + ' |')
f.append('')
open(salida, 'w').write('\n'.join(f))
with open(os.path.join(os.path.dirname(salida), 'evidencias', 'columnas-sin-lector.tsv'), 'w') as lista:
    lista.write('módulo\tcolumna\ttipo\tla enseña una pantalla\tdeclarada en\n')
    for c in sorted(calladas, key=lambda c: (c['modulo'], c['entidad'], c['propiedad'])):
        lista.write(f"{c['modulo']}\t{c['entidad']}.{c['propiedad']}\t{c['tipo']}\t{'sí' if c.get('cliente') else 'no'}\t{c['donde']}\n")
print(f'servidor {len(servidor)} ({len(limpias_s)} limpias), cliente {len(features)} ({len(limpias_c)} limpias)')
print('limpias:', ', '.join(limpias_s))
