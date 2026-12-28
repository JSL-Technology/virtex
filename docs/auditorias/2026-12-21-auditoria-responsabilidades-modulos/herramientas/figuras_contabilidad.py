"""Figuras de la auditoría de Contabilidad: menú de hoy y propuesto, enlaces entre vistas, arquitectura de hoy y
propuesta, tiempos con volumen y cuadre de los estados. Los datos medidos están escritos aquí con su origen.

Uso: python3 -I figuras_contabilidad.py <carpeta-html> [prefijos,…]
Después: node fotografiar-html.js <carpeta-html> <carpeta-png>
"""
import html
import os
import sys

SALIDA, SOLO = sys.argv[1], set(sys.argv[2].split(',')) if len(sys.argv) > 2 else set()
os.makedirs(SALIDA, exist_ok=True)
esc = lambda t: html.escape(str(t), quote=False)

CSS = """
:root { --ink:#101828; --muted:#475467; --line:#d0d5dd; --soft:#f2f4f7; --bad:#b42318; --badbg:#fef3f2; --ok:#067647; --okbg:#ecfdf3; --warn:#93370d; --warnbg:#fffaeb; }
* { box-sizing:border-box; } body { margin:0; padding:24px; width:1440px; background:#fff; color:var(--ink); font:14px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif; }
h1 { font-size:20px; margin:0 0 6px; } .lead { margin:0 0 18px; color:var(--muted); max-width:1340px; }
.cols { display:grid; gap:16px; align-items:start; } .col { border:1px solid var(--line); border-radius:8px; overflow:hidden; }
.col > h2 { margin:0; font-size:14px; padding:10px 12px; background:var(--soft); border-bottom:1px solid var(--line); display:flex; justify-content:space-between; }
.col > h2 span { color:var(--muted); font-weight:500; } .col h3 { margin:0; font-size:12px; color:var(--muted); padding:10px 12px 4px; font-weight:600; }
.it { display:flex; justify-content:space-between; gap:10px; padding:6px 12px; border-top:1px solid #eaecf0; } .col h3 + .it { border-top:0; }
.it .t { color:var(--muted); font-size:12px; text-align:right; flex:0 0 auto; max-width:60%; } .it.c { background:var(--badbg); box-shadow:inset 3px 0 0 var(--bad); } .it.c .t { color:var(--bad); font-weight:600; }
.it.n .t { color:var(--ok); } table { border-collapse:collapse; width:100%; font-size:13.5px; } th,td { padding:8px 10px; border-bottom:1px solid #eaecf0; text-align:left; vertical-align:top; } th { background:var(--soft); }
td.num,th.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; } .s { font-weight:600; white-space:nowrap; } .s.si { color:var(--ok); } .s.no { color:var(--bad); } .s.me { color:var(--warn); }
tr.grp td { background:var(--soft); font-weight:600; } .bar { height:10px; background:#1f5fbf; border-radius:0 4px 4px 0; } .cell { width:330px; }
footer { margin-top:14px; color:#667085; font-size:12px; } svg text { font-family:system-ui,-apple-system,'Segoe UI',sans-serif; } .r { text-align:right; }
"""


def pagina(nombre, titulo, entrada, cuerpo, pie):
    if SOLO and nombre.split('-')[0] not in SOLO:
        return
    with open(os.path.join(SALIDA, nombre + '.html'), 'w', encoding='utf-8') as f:
        f.write(f'<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{esc(titulo)}</title><style>{CSS}</style></head><body><h1>{esc(titulo)}</h1><p class="lead">{entrada}</p>{cuerpo}<footer>{pie}</footer></body></html>')
    print(nombre)


def columna(titulo, cuenta, bloques):
    filas = []
    for subtitulo, entradas in bloques:
        if subtitulo:
            filas.append(f'<h3>{esc(subtitulo)}</h3>')
        for nombre, nota, clase in entradas:
            filas.append(f'<div class="it {clase}"><span>{esc(nombre)}</span><span class="t">{esc(nota)}</span></div>')
    return f'<section class="col"><h2>{esc(titulo)}<span>{esc(cuenta)}</span></h2>{"".join(filas)}</section>'


# ── c32a. El menú de hoy ────────────────────────────────────────────────────────────────────────
I = lambda n, t: (n, t, 'c' if t == 'Cierre' else '')
HOY = [('Documentos', [I('Asientos', 'Registro'), I('Asientos recurrentes', 'Registro'), I('Plantillas de asiento', 'Registro'), I('Activos fijos', 'Activos fijos'), I('Ejecutar depreciación', 'Cierre'),
                       I('Ajuste por inflación', 'Cierre'), I('Presupuestos', 'Presupuesto'), I('Cierre — anual', 'Cierre'), I('Ajustes de auditoría', 'Cierre'), I('Cierre de período', 'Cierre')]),
       ('Maestros', [I('Plan de cuentas', 'Catálogos')]),
       ('Análisis', [I('Libro: diario', 'Libros'), I('Libro: mayor', 'Libros'), I('Mayor de terceros', 'Libros'), I('Consolidación del grupo', 'Estados'), I('Conciliación registro↔mayor', 'Activos fijos'), I('Depreciación fiscal', 'Activos fijos'),
                     I('Análisis de variaciones', 'Presupuesto'), I('Balance general', 'Estados'), I('Estado de resultados', 'Estados'), I('Balanza de comprobación', 'Estados'), I('Flujo de efectivo', 'Estados'), I('Declaraciones fiscales', 'Impuestos')]),
       ('Configuración', [I('Dimensiones analíticas', 'Catálogos'), I('Multilibros', 'Catálogos'), I('Diarios', 'Catálogos'), I('Periodos contables', 'Cierre'), I('Categorías de activos fijos', 'Activos fijos'), I('Impuestos', 'Impuestos'),
                          I('Monedas', 'Compartido'), I('Tipos de cambio', 'Compartido'), I('Condiciones de pago', 'Compartido')])]
assert sum(len(x) for _, x in HOY) == 32
pagina('c32a-el-menu-de-hoy', 'El menú de hoy: 32 entradas agrupadas por tipo de pantalla, no por tarea',
       'Los grupos dicen <em>qué clase de pantalla</em> es cada entrada (documento, maestro, análisis, configuración). Quien cierra el mes necesita seis entradas que están en dos grupos y sin orden; quien lleva los activos fijos, cinco repartidas en tres. A la derecha, la tarea a la que pertenece cada entrada.',
       f'<div class="cols" style="grid-template-columns:repeat(4,1fr)">{"".join(columna(t, len(x), [(None, x)]) for t, x in HOY)}</div>',
       'Fuente: apps/core/client-web/src/app/core/modules/manifests/contabilidad.manifest.ts (bbe84482). En rojo, las seis entradas del cierre.')

# ── c32b. El menú propuesto ─────────────────────────────────────────────────────────────────────
A = lambda n, t='': (n, t, 'n' if t else '')
conta = [('Registro', [A('Asientos', 'reúne recurrentes, plantillas e importar')]),
         ('Libros', [A('Libro diario'), A('Libro mayor'), A('Mayor de terceros')]),
         ('Cierre', [A('Cierre del período', 'una sola puerta: lista, tareas y cierre'), A('Cierre anual'), A('Ajustes de auditoría')]),
         ('Estados e informes', [A('Balance general'), A('Estado de resultados'), A('Flujo de efectivo'), A('Balanza de comprobación'), A('Consolidación del grupo')]),
         ('Presupuesto', [A('Presupuestos'), A('Variaciones')]),
         ('Catálogos', [A('Plan de cuentas'), A('Dimensiones'), A('Diarios'), A('Libros paralelos', 'antes «Multilibros»')])]
activos = [(None, [A('Activos fijos'), A('Depreciación', 'antes «Ejecutar depreciación»'), A('Conciliación con el mayor'), A('Depreciación fiscal'), A('Categorías')])]
impuestos = [('Vienen de Contabilidad', [A('Declaraciones fiscales'), A('Impuestos y tasas')]),
             ('Vienen de Ajustes', [A('Comprobantes fiscales'), A('Facturación electrónica'), A('Retenciones'), A('Jurisdicciones fiscales')])]
ajustes = [(None, [A('Monedas'), A('Tipos de cambio'), A('Condiciones de pago', 'un catálogo de verdad')])]
assert sum(len(x) for _, x in conta) == 18
pagina('c32b-el-menu-propuesto', 'El menú propuesto: agrupado por tarea, con Contabilidad en 18 entradas',
       'Cada grupo responde a «¿qué vengo a hacer?». Activos fijos e Impuestos pasan a ser áreas propias, porque las lleva otra persona y tienen su propio ciclo. Lo que comparten varios módulos va a Ajustes. No se pierde ninguna función: las cuatro entradas que desaparecen quedan dentro de otra.',
       f'<div class="cols" style="grid-template-columns:1.35fr 1fr 1fr 1fr">{columna("Contabilidad", "18", conta)}{columna("Activos fijos", "5", activos)}{columna("Impuestos", "2 + 4", impuestos)}{columna("Ajustes › Moneda y condiciones", "3", ajustes)}</div>',
       'Las 32 entradas de hoy: 18 + 5 + 2 + 3 = 28, y 4 integradas en otra (recurrentes y plantillas en «Asientos»; períodos y ajuste por inflación en «Cierre del período»).')

# ── c32c. Los enlaces entre las vistas ──────────────────────────────────────────────────────────
E = lambda x: {'si': '<span class="s si">✓ Sí</span>', 'no': '<span class="s no">✗ No</span>', 'rt': '<span class="s no">✗ Roto</span>', 'me': '<span class="s me">△ A medias</span>'}[x]
ENL = [('Del documento a su asiento', None, None, None),
       ('Factura de venta, factura de proveedor, cobro y nómina', 'Asiento', 'me', 'Solo dando un rodeo por «Mapa de relaciones»'),
       ('Pago a proveedor, nota de débito, recepción y ajuste de inventario', 'Asiento', 'si', ''),
       ('Activo fijo, depreciación, recurrente, plantilla, inflación, ajuste de auditoría, cierre anual', 'Asiento', 'si', ''),
       ('Bandeja de aprobaciones', 'Asiento', 'rt', 'Abre «Página no encontrada» (C-02)'),
       ('Del asiento hacia afuera', None, None, None),
       ('Asiento', 'Documento de origen', 'me', 'Solo si nació de una factura de venta, de la depreciación o de un recurrente (C-14)'),
       ('Línea del asiento', 'Mayor de la cuenta', 'no', ''),
       ('Entre los libros', None, None, None),
       ('Libro diario', 'Asiento', 'si', ''), ('Libro mayor', 'Asiento', 'no', 'La referencia es texto'), ('Mayor de terceros', 'Documento', 'si', ''), ('Plan de cuentas', 'Mayor de la cuenta', 'si', ''),
       ('Del estado al detalle', None, None, None),
       ('Balanza de comprobación', 'Mayor de la cuenta', 'si', 'Conserva el período'), ('Balance general, estado de resultados y flujo de efectivo', 'Mayor de la cuenta', 'no', 'Ninguna cifra se puede abrir (C-33)'),
       ('Análisis de variaciones', 'Mayor de la cuenta', 'no', ''), ('Antigüedad de saldos', 'Documento', 'no', '')]
filas = ''.join(f'<tr class="grp"><td colspan="4">{esc(a)}</td></tr>' if b is None else f'<tr><td>{esc(a)}</td><td>{esc(b)}</td><td>{E(c)}</td><td>{esc(d)}</td></tr>' for a, b, c, d in ENL)
pagina('c32c-enlaces-entre-las-vistas', 'Seguir un número de punta a punta: la cadena se corta en seis tramos y otros dos van a medias',
       'Un contador recorre siempre el mismo camino: estado → cuenta → movimiento → asiento → documento, y al revés. Esto es lo que hoy se puede recorrer con un clic.',
       f'<table><thead><tr><th style="width:470px">Desde</th><th style="width:190px">Hacia</th><th style="width:120px">¿Con un clic?</th><th>Detalle</th></tr></thead><tbody>{filas}</tbody></table>',
       'Fuente: enlaces escritos en las plantillas del cliente (bbe84482) y comprobación en vivo de los dudosos. Todo enlace a un asiento abre su formulario de edición, porque no existe una vista de lectura (C-13).')

# ── c31d y c31e. Arquitectura de hoy y propuesta ────────────────────────────────────────────────
def caja(x, y, w, h, titulo, lineas=(), fondo='#fff', borde='#98a2b3', tinta='#101828', grosor=1.2):
    t = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fondo}" stroke="{borde}" stroke-width="{grosor}"/>', f'<text x="{x + w / 2}" y="{y + 24}" text-anchor="middle" font-size="14" font-weight="600" fill="{tinta}">{esc(titulo)}</text>']
    t += [f'<text x="{x + w / 2}" y="{y + 44 + i * 18}" text-anchor="middle" font-size="12" fill="#475467">{esc(l)}</text>' for i, l in enumerate(lineas)]
    return ''.join(t)
def flecha(x1, y1, x2, y2, color='#475467', texto='', dx=0, dy=-6, doble=False, ancho=1.6, guion='', ancla='middle'):
    m = {'#b42318': 'r', '#067647': 'g'}.get(color, 'k')
    ini = f' marker-start="url(#{m})"' if doble else ''
    t = f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{ancho}" stroke-dasharray="{guion}" marker-end="url(#{m})"{ini}/>'
    if texto:
        t += f'<text x="{(x1 + x2) / 2 + dx}" y="{(y1 + y2) / 2 + dy}" text-anchor="{ancla}" font-size="12" font-weight="600" fill="{color}">{esc(texto)}</text>'
    return t
PUNTAS = '<defs>' + ''.join(f'<marker id="{i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{c}"/></marker>' for i, c in (('k', '#475467'), ('r', '#b42318'), ('g', '#067647'))) + '</defs>'
R, G = '#b42318', '#067647'
rotulo = lambda x, y, t, c='#475467', tam=13, ancla='start': f'<text x="{x}" y="{y}" font-size="{tam}" font-weight="600" fill="{c}" text-anchor="{ancla}">{esc(t)}</text>'

hoy = [PUNTAS, rotulo(16, 26, 'Otras 17 carpetas (compras, tesorería, ventas, clientes, conciliación, inventario, nómina, informes…)'),
       '<rect x="8" y="38" width="1376" height="58" rx="8" fill="#f9fafb" stroke="#98a2b3"/>', rotulo(696, 72, 'Leen por dentro: Account 15 veces, Ledger 10, Journal 6, JournalEntry 5', '#475467', 13, 'middle'),
       flecha(420, 96, 420, 158, R, '110 imports del interior', 12, 4, ancho=3, ancla='start'), flecha(960, 96, 960, 158, G, 'por el puerto o el contrato', 12, 4, ancla='start'),
       '<rect x="8" y="160" width="1376" height="286" rx="10" fill="#fff" stroke="#667085" stroke-dasharray="6 4"/>', rotulo(24, 184, 'El mayor, partido en cuatro carpetas que se necesitan entre sí'),
       caja(60, 264, 300, 76, 'accounting', ['períodos, cierres, libros, revaluación, inflación']), caja(560, 264, 300, 76, 'journal-entries', ['asientos, diarios, importación, recurrentes']),
       caja(1040, 264, 300, 76, 'chart-of-accounts', ['plan, segmentos, saldos']), caja(560, 376, 300, 56, 'dimensions', ['reglas y valores analíticos']),
       flecha(362, 290, 556, 290, R, '28', 0, -6), flecha(558, 316, 364, 316, R, '16', 0, 18), flecha(1038, 290, 864, 290, R, '9', 0, -6), flecha(862, 316, 1036, 316, R, '11', 0, 18),
       flecha(710, 341, 710, 374, '#475467', '4', 12, 5), flecha(862, 404, 1150, 343, '#475467', '2', 0, 18),
       '<path d="M210,262 C420,196 980,196 1190,260" fill="none" stroke="#b42318" stroke-width="1.6" marker-end="url(#r)" marker-start="url(#r)"/>', rotulo(700, 205, '20 y 2', R, 12, 'middle'),
       caja(8, 502, 330, 84, 'fixed-assets', ['27 imports del interior · 12 de un contrato', 'y accounting lo importa de vuelta (2)'], '#fef3f2', R), caja(357, 502, 330, 84, 'financial-reporting', ['9 del interior · 0 de un contrato'], '#fef3f2', R),
       caja(706, 502, 330, 84, 'intercompany', ['9 del interior · 3 de un contrato'], '#fef3f2', R), caja(1055, 502, 330, 84, 'consolidation', ['4 del interior · 0 de un contrato'], '#fef3f2', R),
       ''.join(flecha(x, 500, x, 448, R) for x in (173, 522, 871, 1220)), rotulo(16, 612, 'Los cuatro vecinos entran por dentro en vez de usar el puerto')]
pagina('c31d-la-arquitectura-de-hoy', 'Hoy: un solo mayor repartido en cuatro carpetas, sin una puerta única',
       'El documento de arquitectura ya las declara un solo módulo. En el código se importan entre sí, y otras 17 carpetas usan sus entidades y servicios internos en vez de un contrato. En rojo, lo que entra por dentro.',
       f'<svg width="1392" height="622" viewBox="0 0 1392 622" role="img" aria-label="Arquitectura actual del mayor">{"".join(hoy)}</svg>',
       'Fuente: imports de producción leídos con el analizador de TypeScript (bbe84482). Detalle en c31a, c31b y c31c.')

prop = [PUNTAS, rotulo(16, 26, 'Módulos operativos: publican el hecho de negocio y no conocen el mayor por dentro'),
        ''.join(caja(8 + i * 278, 36, 262, 44, t) for i, t in enumerate(['Ventas y cobros', 'Compras y pagos', 'Inventario', 'Nómina', 'Caja (POS)'])),
        ''.join(flecha(139 + i * 278, 82, 139 + i * 278, 126, G) for i in range(5)),
        '<rect x="8" y="128" width="1376" height="66" rx="8" fill="#ecfdf3" stroke="#067647" stroke-width="2"/>', rotulo(696, 154, 'La superficie pública del mayor: dos contratos con tipos propios', G, 15, 'middle'),
        rotulo(360, 180, 'Contabilizar · anular · corregir', '#101828', 13, 'middle'), rotulo(1030, 180, 'Leer saldos y movimientos', '#101828', 13, 'middle'),
        '<rect x="8" y="216" width="1376" height="192" rx="10" fill="#fff" stroke="#667085"/>', rotulo(24, 240, 'Contexto «Mayor» (interior: nadie de fuera lo importa)'),
        caja(28, 256, 256, 62, 'Asientos', ['contabilizar, revertir, numerar']), caja(300, 256, 256, 62, 'Cuentas y diarios', ['plan, segmentos, diarios']), caja(572, 256, 256, 62, 'Calendario y cierre', ['ejercicios, períodos, cierres']),
        caja(844, 256, 256, 62, 'Dimensiones', ['reglas y valores']), caja(1116, 256, 250, 62, 'Libros paralelos', ['valoración y correspondencias']),
        caja(300, 334, 800, 58, 'Saldos', ['una sola fuente de sumas: account-balances.service.ts, que ya existe y ya lo hace bien'], '#f9fafb'), flecha(696, 196, 696, 214, G),
        rotulo(16, 548, 'Contextos vecinos: usan los dos contratos, como cualquier otro módulo'),
        ''.join(caja(8 + i * 232, 458, 216, 62, t, [l]) for i, (t, l) in enumerate([('Estados financieros', 'lado de lectura'), ('Activos fijos', 'área propia'), ('Consolidación', 'grupo'), ('Intercompañía', 'grupo'), ('Presupuesto', 'compara con saldos'), ('Tesorería', 'y conciliación')])),
        ''.join(f'<line x1="{116 + i * 232}" y1="456" x2="{116 + i * 232}" y2="428" stroke="{G}" stroke-width="1.6"/>' for i in range(6)), f'<path d="M116,428 L1390,428 L1390,161 L1386,161" fill="none" stroke="{G}" stroke-width="1.6" marker-end="url(#g)"/>']
pagina('c31e-la-arquitectura-propuesta', 'Propuesta: un solo contexto «Mayor» con dos contratos, y vecinos que los usan',
       'No hacen falta microservicios ni tablas nuevas. Es el mismo código, ordenado: lo que cambia junto vive junto, y lo de fuera entra por dos puertas. En verde, los únicos caminos permitidos.',
       f'<svg width="1400" height="556" viewBox="0 0 1400 556" role="img" aria-label="Arquitectura propuesta del mayor">{"".join(prop)}</svg>',
       'Propuesta de esta auditoría. Parte de dos piezas que ya existen: contracts/ledger-posting y account-balances.service.ts.')

# ── c37a. Tiempos con volumen ───────────────────────────────────────────────────────────────────
VOL = [('Flujo de efectivo (año)', 11, 529, 1780), ('Asientos, primera página', 11, 193, 508), ('Libro mayor de Bancos (un mes)', 11, 209, 455), ('Balanza de comprobación (año)', 12, 98, 300), ('Dimensiones', 4, 65, 280),
       ('Balance general', 13, 106, 267), ('Asientos, buscar un texto', 5, 153, 242), ('Estado de resultados (año)', 11, 80, 170), ('Estado de resultados (un mes)', 9, 33, 69), ('Plan de cuentas', 12, 14, 9)]
n = lambda v: f'{v:,} ms'
filas = ''.join(f'<tr><td>{esc(q)}</td><td class="num">{n(a)}</td><td class="num">{n(b)}</td><td class="num">{n(c)}</td><td class="cell"><div class="bar" style="width:{max(2, c / 1780 * 320):.0f}px"></div></td></tr>' for q, a, b, c in VOL)
pagina('c37a-tiempos-con-volumen', 'Con 300,000 asientos todo responde en menos de 0.6 s, salvo el flujo de efectivo (1.8 s)',
       'Mediana de cinco peticiones a la API sobre una copia desechable de la base, con una empresa de 0, 100,000 y 300,000 asientos (900,000 líneas). El tiempo crece en proporción a toda la historia, no al período consultado.',
       f'<table><thead><tr><th>Consulta</th><th class="num">Sin volumen</th><th class="num">100,000 asientos</th><th class="num">300,000 asientos</th><th>Con 300,000 asientos</th></tr></thead><tbody>{filas}</tbody></table>',
       'Un solo usuario, servidor de desarrollo de 4 núcleos y PostgreSQL 16 sin ajustar: sirve para ver la tendencia, no para prometer tiempos de producción. Guion: herramientas/volumen/.')

# ── c40a. Cuadre de los estados ─────────────────────────────────────────────────────────────────
CUA = [('Asientos descuadrados en la base', '0', '0', '0'), ('Balanza contra la base, cuenta por cuenta', '✓ 19 cuentas, 0 distintas', '✓ 13 cuentas, 0 distintas', '✓ 6 cuentas, 0 distintas'),
       ('Activo del balance contra la base', '✓ 1,818,345.00', '✓ 108,339.00', '✓ 70,000.00'), ('Pasivo del balance contra la base', '✓ 821,601.00', '✓ 1,554.00', '✓ 1,500.00'),
       ('Libro mayor de caja, bancos, clientes y proveedores', '✓ iguales', '✓ iguales', '✓ iguales'), ('Resultado: estado de resultados', '-926,256.00', '38,285.00', '98,500.00'),
       ('Resultado: línea del balance general', '✗ -1,003,256.00', '✗ 8,285.00', '✗ -30,000.00 (cerrado: debería ser 0)'), ('Diferencia que explica C-01', '77,000.00', '30,000.00', '30,000.00'), ('Flujo de efectivo: diferencia sin explicar', '✗ 77,000.00', '✓ 0.00', '✗ 30,000.00')]
filas = ''.join(f'<tr><td>{esc(q)}</td>' + ''.join(f'<td class="num"><span class="{"s no" if "✗" in v else ""}">{esc(v)}</span></td>' for v in vs) + '</tr>' for q, *vs in CUA)
pagina('c40a-cuadre-de-los-estados', 'Los números cuadran con la base; lo único que no cuadra entre estados viene del tipo del asiento (C-01)',
       'Cada estado se comparó con una suma independiente, hecha en SQL sobre los asientos, en dos empresas de prueba y tres ejercicios.',
       f'<table><thead><tr><th>Comprobación</th><th class="num">Empresa 1 · 2026</th><th class="num">Empresa 2 · 2026</th><th class="num">Empresa 2 · 2025 (cerrado)</th></tr></thead><tbody>{filas}</tbody></table>',
       'Guion: herramientas/cuadre-de-estados.mjs. Solo lee la base y la API.')
