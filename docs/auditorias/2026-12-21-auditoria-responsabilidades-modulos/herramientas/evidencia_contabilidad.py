"""Capturas de código de la auditoría de Contabilidad: genera una página HTML por captura.

Uso: python3 -I evidencia_contabilidad.py <repo> <aristas.json> <carpeta-html> [prefijos,…]
Después: node fotografiar-html.js <carpeta-html> <carpeta-png>
"""
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paginas import Paginas, Raw, esc  # noqa: E402

REPO, ARISTAS, SALIDA = sys.argv[1:4]
P = Paginas(REPO, SALIDA, 'bbe84482', (sys.argv[4].split(',') if len(sys.argv) > 4 else ()))
API = 'apps/backend/api/src/app'
E = [e for e in json.load(open(ARISTAS, encoding='utf-8'))['aristas'] if not e['prueba']]
PLURAL = {'entidad': 'entidades', 'servicio': 'servicios', 'dto': 'DTO', 'contrato': 'contratos', 'módulo': 'módulos', 'guard': 'guardas', 'enum': 'enumeraciones', 'otro': 'otras piezas'}
SINGULAR = {'dto': 'DTO', 'guard': 'guarda', 'enum': 'enumeración', 'otro': 'otra pieza'}
cuantos = lambda c: ', '.join(f'{x} {SINGULAR.get(k, k) if x == 1 else PLURAL[k]}' for k, x in c.most_common())
n = lambda a, b: sum(1 for e in E if e['de'] == a and e['a'] == b)

# ── c31a. Las cifras de 2.2 ─────────────────────────────────────────────────────────────────────
OCHO = ['accounting', 'journal-entries', 'chart-of-accounts', 'dimensions', 'fixed-assets', 'financial-reporting', 'consolidation', 'intercompany']
filas = []
for a in OCHO:
    celdas = []
    for b in OCHO:
        if a == b:
            celdas.append('<td class="self"></td>')
            continue
        x, y = n(a, b), n(b, a)
        celdas.append(f'<td class="{"two" if x and y else "one" if x else ""}">{x or ""}</td>')
    filas.append(f'<tr><th>{a}</th>{"".join(celdas)}</tr>')
dsm = ('<div class="pane"><h2>Imports entre las ocho carpetas del mayor (código de producción; las pruebas no cuentan)</h2>'
       '<div class="note">Cada fila importa de la columna. En rojo, las parejas que se necesitan en los dos sentidos; en gris, las de un solo sentido.</div>'
       f'<table class="dsm"><thead><tr><th></th>{"".join(f"<th class=col>{b}</th>" for b in OCHO)}</tr></thead><tbody>{"".join(filas)}</tbody></table></div>')
pares = [('accounting', 'journal-entries', '28 / 16'), ('chart-of-accounts', 'journal-entries', '9 / 11'), ('accounting', 'chart-of-accounts', '20 / 2'), ('accounting', 'fixed-assets', '2 / 8')]
def clases(a, b):
    return cuantos(Counter(e['clase'] for e in E if e['de'] == a and e['a'] == b))
P.pagina('c31a-imports-entre-las-carpetas-del-mayor', 'Las cuatro parejas del documento, medidas de nuevo: las cifras son exactas',
         'Imports contados con el analizador de TypeScript, no con búsqueda de texto. Lo que más se cruza son <strong>entidades</strong>: cada carpeta lee las tablas de las otras.',
         [dsm, P.tabla('Lo que dice el documento y lo que mide el código', ['Pareja', 'Documento', 'Medido', 'Qué importa la primera de la segunda', 'Qué importa la segunda de la primera'],
                       [(f'{a} ↔ {b}', d, f'{n(a, b)} / {n(b, a)}', clases(a, b), clases(b, a)) for a, b, d in pares])])

# ── c31b. forwardRef ────────────────────────────────────────────────────────────────────────────
P.pagina('c31b-un-solo-ciclo-real-de-forwardref', 'Solo un ciclo real de módulos: Asientos ↔ Plan de cuentas. En Contabilidad y Activos fijos no lo hay',
         'La afirmación «<code>forwardRef</code> entre JournalEntriesModule, ChartOfAccountsModule, AccountingModule y fixed-assets» es cierta solo para los dos primeros.',
         [P.codigo(f'{API}/journal-entries/journal-entries.module.ts', [(70, 76)], mal={70: 'necesario: ciclo real', 75: 'sobra', 76: 'sobra'}),
          P.codigo(f'{API}/chart-of-accounts/chart-of-accounts.module.ts', [(33, 37)], mal={33: 'sobra', 37: 'necesario: ciclo real'}),
          P.codigo(f'{API}/accounting/accounting.module.ts', [(46, 49), (64, 71)], bien={48: 'el propio código dice que no hay ciclo', 49: 'import directo', 68: 'import directo'}, mal={67: 'su único forwardRef: hacia Auth, no hacia el mayor'}),
          P.codigo(f'{API}/fixed-assets/fixed-assets.module.ts', [(46, 48)], mal={48: 'sobra: nadie vuelve'}),
          P.codigo(f'{API}/fixed-assets/depreciation.module.ts', [(38, 40)], mal={39: 'sobra: nadie vuelve'}),
          P.terminal('Prueba: arrancar la aplicación completa en una copia aparte del repositorio', 'npm run verify:boot   # sin los cinco forwardRef que sobran',
                     '✓ Module graph resolved: every provider in the application injected cleanly.', [(r'✓.*', 'good')]),
          P.terminal('Contraste: la misma prueba quitando los dos necesarios', 'npm run verify:boot   # sin el de Asientos ni el de Plan de cuentas',
                     'UndefinedModuleException [Error]: Nest cannot create the JournalEntriesModule instance.\n- A circular dependency between modules. Use forwardRef() to avoid it.', [(r'UndefinedModuleException|A circular dependency between modules', 'bad')])])

# ── c31c. El puerto existe, pero casi nadie entra por él ─────────────────────────────────────────
NUCLEO = {'accounting', 'journal-entries', 'chart-of-accounts', 'dimensions'}
PUERTO = 'journal-entries/accounting-posting.port.ts'
contrato = lambda e: e['destino'] == PUERTO or e['destino'].startswith(('contracts/ledger-posting', 'contracts/accounting'))
def fila(v):
    dentro = [e for e in E if e['de'] == v and e['a'] in NUCLEO and e['destino'] != PUERTO]
    return (v, len(dentro), cuantos(Counter(e['clase'] for e in dentro)), sum(1 for e in E if e['de'] == v and contrato(e)))
vecinos = [fila(v) for v in ('fixed-assets', 'financial-reporting', 'intercompany', 'consolidation')]
fuera = [e for e in E if e['de'] not in OCHO and e['de'] != 'contracts' and e['a'] in NUCLEO and e['destino'] != PUERTO and e['clase'] != 'módulo']
ent = Counter(s for e in fuera if e['clase'] == 'entidad' for s in e['simbolos'])
P.pagina('c31c-el-puerto-del-mayor-y-quien-entra-por-dentro', 'El mayor tiene un puerto para contabilizar, pero sus vecinos siguen entrando por dentro',
         f'Fuera de las ocho carpetas, otras {len({e["de"] for e in fuera})} hacen {len(fuera)} imports de su interior. La entidad más leída es <code>Account</code> ({ent["Account"]} veces), seguida de <code>Ledger</code> ({ent["Ledger"]}) y <code>Journal</code> ({ent["Journal"]}).',
         [P.tabla('Los vecinos que el documento propone separar', ['Carpeta', 'Imports del interior', 'De qué clase', 'Imports de un contrato'], vecinos, mal=lambda f: f[1] > f[3], numericas=(1, 3),
                  nota='Interior = <code>accounting</code>, <code>journal-entries</code>, <code>chart-of-accounts</code> y <code>dimensions</code>. Contrato = el puerto de contabilización, <code>contracts/ledger-posting</code> y <code>contracts/accounting</code>.'),
          P.codigo(f'{API}/journal-entries/accounting-posting.port.ts', [(1, 3), (57, 63), (80, 80), (88, 93)], mal={2: 'el puerto expone la entidad…', 3: '…y el DTO del controlador', 90: 'quien lo usa importa el interior', 93: ''}),
          P.codigo('tools/verify/module-boundaries.config.mjs', [(223, 231)], mal={228: 'el puerto no está en ninguna de estas carpetas', 229: 'la puerta de fronteras lo cuenta como import privado'}),
          P.codigo('tools/verify/module-boundaries.mjs', [(117, 122)], mal={120: 'mismo módulo → no se mide: estos ciclos no fallan nunca'})])

JE, COA, ACC, FA = f'{API}/journal-entries', f'{API}/chart-of-accounts', f'{API}/accounting', f'{API}/fixed-assets'
WEB = 'apps/core/client-web/src/app/features'

# ── c01c. El tipo del asiento ───────────────────────────────────────────────────────────────────
f1, f2, f3, f4 = f'{JE}/dto/create-journal-entry.dto.ts', f'{JE}/entities/journal-entry.entity.ts', f'{COA}/account-balances.service.ts', f'{JE}/journal-entries.service.ts'
a, b, c, d = P.linea(f1, '@IsEnum(JournalEntryType'), P.linea(f2, 'export enum JournalEntryType'), P.linea(f3, 'if (scope.excludeClosingEntries)'), P.linea(f4, 'if (!this.budgetControl) return;')
P.pagina('c01c-el-tipo-del-asiento-lo-elige-quien-llama', 'El tipo del asiento decide en qué estados aparece, y lo elige quien llama',
         'Un asiento marcado como «cierre» desaparece del estado de resultados y del flujo de efectivo, pero no del balance ni de la balanza. Cualquier persona que pueda crear asientos puede ponerle ese tipo.',
         [P.codigo(f1, [(a, a + 3)], mal={a: 'la API pública lo acepta', a + 2: 'debería asignarlo el servidor'}),
          P.codigo(f2, [(b, b + 6)], mal={b + 2: 'fuera del resultado y del flujo', b + 4: 'el control de presupuesto no lo mira'}),
          P.codigo(f3, [(c, c + 4)], mal={c: 'así se excluye del resultado', c + 1: ''}),
          P.codigo(f4, [(d, d + 2)], mal={d + 2: 'todo lo que no sea MANUAL se salta el presupuesto'}),
          P.terminal('Probado en vivo con el rol Contador de fábrica', "POST /api/v1/journal-entries  { entryType: 'CLOSING_ENTRY', … 5300 Alquileres 77,000 … }",
                     'HTTP 201 · Posted · GENERAL-2026-000145\nEstado de resultados   pérdida del ejercicio    926,256.00\nBalance general        resultado del ejercicio -1,003,256.00\nFlujo de efectivo      diferencia sin explicar    77,000.00', [(r'926,256\.00|-1,003,256\.00|77,000\.00', 'bad')])])

# ── c02f. Los caminos que no pasan por la política de aprobación ─────────────────────────────────
g1, g2, g3, g4 = f'{JE}/journal-entries.service.ts', f'{JE}/adjustments.service.ts', f'{JE}/journal-entry-import.service.ts', f'{JE}/recurring-entries.processor.ts'
ap, up, rv = P.linea(g1, 'const approvalRequest = await this.workflowsService.startApprovalProcess('), P.linea(g1, 'const prepared = await this.prepare(manager, updateDto'), P.linea(g1, 'return this.reverseWithin(id, organizationId, reverseDto, manager, context);')
pe, im, re_ = P.linea(g2, 'const createWithManager = (d: CreateJournalEntryDto)'), P.linea(g3, 'await this.journalEntriesService.createWithManager(manager, entryDto'), P.linea(g4, 'await this.journalEntriesService.createWithQueryRunner(')
wf = f'{API}/workflows/workflow-approval.source.ts'
r1, r2 = P.linea(wf, 'JOURNAL_ENTRY: (id)'), P.linea(wf, 'number: request.documentId.slice(0, 8)')
P.pagina('c02f-caminos-que-no-pasan-por-la-aprobacion', 'La política «desde 100,000 lo aprueba el Administrador» solo vigila dos de los siete caminos probados',
         'Solo <code>create()</code> pregunta a la política. Los demás caminos que una persona puede usar llaman a la contabilización directa.',
         [P.tabla('Probado en vivo con un asiento por encima del límite', ['Camino', 'Dónde se decide', '¿Pregunta a la política?', 'Resultado'],
                  [('Asiento nuevo', f'journal-entries.service.ts:{ap}', 'sí', 'Pendiente de aprobación'), ('Reclasificación', 'adjustments.service.ts:113', 'sí', 'Pendiente de aprobación'),
                   ('Corregir un asiento de 100 a 300,000', f'journal-entries.service.ts:{up}', 'no', 'Contabilizado · GENERAL-2026-000159'), ('Ajuste de fin de período', f'adjustments.service.ts:{pe}', 'no', 'Contabilizado · GENERAL-2026-000160 · sin autor'),
                   ('Importar un archivo', f'journal-entry-import.service.ts:{im}', 'no', 'Contabilizado · GENERAL-2026-000161'), ('Asiento recurrente', f'recurring-entries.processor.ts:{re_}', 'no', 'Contabilizado · GENERAL-2026-000163 · sin autor'),
                   ('Revertir uno de 150,000', f'journal-entries.service.ts:{rv}', 'no', 'Contabilizado · GENERAL-2026-000008')], mal=lambda f: f[2] == 'no'),
          P.codigo(g1, [(ap, ap + 13), (up, up + 8)], bien={ap: 'el único punto que pregunta'}, mal={up: 'la corrección no pregunta', up + 3: 'contabiliza directo'}),
          P.codigo(wf, [(r1 - 2, r1 + 4), (r2 - 3, r2 + 5)], mal={r1: 'esa pantalla no existe: la ruta es …/:id/edit', r2: 'lo que ve quien aprueba: 8 letras internas', r2 + 1: 'sin tercero', r2 + 4: 'sin fecha'})])

# ── c03d. Las protecciones miran otra marca ──────────────────────────────────────────────────────
h1, h2 = f'{COA}/chart-of-accounts.service.ts', f'{COA}/entities/account.entity.ts'
m1 = P.linea(h1, 'if (source.isSystemAccount)'); m2 = P.linea(h1, 'if (account.isSystemAccount) {'); m3 = P.linea(h1, 'if (account.isSystemAccount) {', m2 + 1)
e1, e2 = P.linea(h2, 'systemRole: AccountRole | null;'), P.linea(h2, 'isSystemAccount: boolean;')
P.pagina('c03d-las-protecciones-miran-otra-marca', 'El producto reconoce sus cuentas por su rol, pero las protege por una marca que ninguna tiene',
         'Las facturas, los cobros y el cierre buscan la cuenta por <code>systemRole</code>. Fusionar, desactivar y desactivar en lote preguntan por <code>isSystemAccount</code>.',
         [P.codigo(h2, [(e1, e1), (e2 - 1, e2)], bien={e1: 'con esto contabiliza el producto'}, mal={e2: 'con esto se protege'}),
          P.codigo(h1, [(m1 - 4, m1), (m2 - 5, m2 + 2), (m3 - 1, m3 + 1)], mal={m1: 'fusionar', m2: 'desactivar', m3: 'desactivar en lote'}),
          P.terminal('En la base de datos de las dos empresas de prueba', "SELECT empresa, cuentas con system_role, cuentas con isSystemAccount",
                     ' QA-CONTA33    35 cuentas con rol del producto    0 marcadas de sistema\n QA-CONTA33P   35 cuentas con rol del producto    0 marcadas de sistema', [(r'0 marcadas de sistema', 'bad')])])

# ── c05d. El presupuesto busca la etiqueta exacta ────────────────────────────────────────────────
k1, k2 = f'{API}/budgets/budget-control.service.ts', f'{WEB}/accounting/budgets/budget-form.page.ts'
q1, q2, q3 = P.linea(k1, "query.andWhere(`(line.dimensions IS NULL"), P.linea(k1, 'this.findMatchingBudgetLine(budget.lines, accountId, dimensions) ??'), P.linea(k2, 'lines: (raw.lines as Array')
q4 = P.linea(k2, 'this.fb.group({ accountId: [line.accountId', q3)
P.pagina('c05d-el-presupuesto-no-ve-lo-etiquetado', 'Un límite sobre la cuenta entera solo suma los movimientos SIN centro de costo',
         'Si la línea del presupuesto no tiene centro de costo, lo gastado se busca solo entre las líneas sin etiqueta. Y la pantalla, al guardar, borra la etiqueta que tuviera el presupuesto.',
         [P.codigo(k1, [(q2 - 1, q2 + 1), (q1 - 3, q1 + 1)], mal={q2 + 1: 'cae a la línea de la cuenta entera…', q1: '…pero ahí no cuenta el gasto etiquetado'}),
          P.codigo(k2, [(q3 - 3, q3 + 4), (q4 - 2, q4 + 2)], mal={q3 + 1: 'se envían solo cuenta y monto: «dimensions» se pierde', q3 + 2: '', q4: 'al cargar tampoco se leen'}),
          P.terminal('Probado en vivo: presupuesto de diciembre, 5400 Servicios públicos = 10,000', 'POST /journal-entries   9,000 con centro ADM · 9,000 con centro ADM · 9,000 sin centro · 9,000 sin centro',
                     '201 · 201 · 201 · 403\nGastado en la cuenta en ese momento: 27,000.  El control responde «actual: 9000».', [(r'27,000|«actual: 9000»', 'bad')])])

# ── c07c. Una guarda que escribe ─────────────────────────────────────────────────────────────────
w1, w2, w3 = f'{ACC}/guards/period-lock.guard.ts', f'{ACC}/period-status.ts', f'{ACC}/inflation-adjustment.service.ts'
t1, t2, t3, t4 = P.linea(w1, 'return runAsTenantJob('), P.linea(w2, 'const AUTO_OPEN_YEARS_BACK = 15;'), P.linea(w2, 'await ensureFiscalYearWithPeriods('), P.linea(w3, '{ createIfMissing: false }')
P.pagina('c07c-una-guarda-que-escribe', 'Una guarda, que solo debería preguntar, crea el ejercicio y lo deja guardado',
         'Las guardas corren antes de validar la petición. Esta abre su propia transacción, crea el año y los doce períodos y confirma. Si después el asiento se rechaza, el año se queda.',
         [P.codigo(w1, [(t1, t1 + 7)], mal={t1: 'transacción propia, se confirma sola', t1 + 6: 'crea el ejercicio si no existe'}),
          P.codigo(w2, [(t2, t2), (t3 - 2, t3)], mal={t2: 'hasta 15 años atrás', t3: 'un año y doce períodos abiertos'}),
          P.codigo(w3, [(t4 - 1, t4)], bien={t4: 'el ajuste por inflación ya lo hace bien: pregunta sin crear'}),
          P.terminal('Probado en vivo', "POST /journal-entries  { date: '2016-12-15', … }   # quería escribir 2026",
                     'HTTP 422  (el asiento se rechaza)\nQueda creado: ejercicio 2016 con 12 períodos abiertos\nCerrar enero de 2026 → HTTP 400 «Cierra primero enero de 2016»', [(r'Queda creado.*|HTTP 400.*', 'bad')])])

# ── c10c. Dos listas de diarios ──────────────────────────────────────────────────────────────────
u1, u2 = f'{JE}/journals.service.ts', f'{API}/contracts/ledger-posting/system-journals.ts'
v1, v2 = P.linea(u1, 'export const SYSTEM_JOURNAL_CODES'), P.linea(u2, "fixedAssets: { code: 'ACT-FIJOS'")
P.pagina('c10c-dos-listas-de-los-diarios-del-producto', 'La lista que protege los diarios se escribió a mano y le faltan dos',
         'El catálogo del producto tiene trece diarios. La lista que impide borrarlos tiene doce códigos: faltan <code>ACT-FIJOS</code> y <code>AJU-INF</code>, y sobra uno que no está en el catálogo.',
         [P.codigo(u1, [(v1, v1 + 2)], mal={v1: 'copia a mano', v1 + 1: 'sin ACT-FIJOS ni AJU-INF'}),
          P.codigo(u2, [(v2 - 1, v2 + 5)], bien={v2: 'está en el catálogo', v2 + 2: 'está en el catálogo'}),
          P.terminal('Probado en vivo', 'DELETE /journals/<ACT-FIJOS> · DELETE /journals/<AJU-INF> · DELETE /journals/<CIERRE>',
                     '204 · 204 · 400\nDespués, registrar cualquier activo fijo → HTTP 400 journal_entries.journal_code_not_found', [(r'204 · 204|HTTP 400.*', 'bad')])])

# ── c14d. De dónde viene un asiento ──────────────────────────────────────────────────────────────
x1, x2 = f'{JE}/entry-origin.ts', f'{API}/accounts-payable/accounts-payable.service.ts'
y1, y2, y3, y4 = P.linea(x1, 'const DOCUMENT_ROUTES'), P.linea(x1, 'function documentOf('), P.linea(x2, "systemReason: 'vendor-bill-approved'"), P.linea(x1, 'const MANUALLY_AUTHORED_REASONS')
z = P.linea(g1, 'if (original?.systemReason) {')
P.pagina('c14d-el-origen-se-adivina-por-la-clave', 'El asiento no guarda de qué documento viene: se adivina partiendo una clave técnica',
         'Si quien contabiliza no puso esa clave, el asiento no sabe su documento. Además, el mayor conoce de memoria las direcciones de pantalla de otros módulos.',
         [P.codigo(x1, [(y1, y1 + 8), (y2, y2 + 5)], mal={y1 + 1: 'el mayor conoce pantallas ajenas', y1 + 6: 'conocido, pero sin pantalla', y2 + 1: 'sin clave no hay documento', y2 + 2: 'se parte la clave por «:»'}),
          P.codigo(x2, [(y3, y3)], mal={y3: 'la factura de proveedor no pone clave: su asiento no la nombra'}),
          P.codigo(x1, [(y4, y4 + 4)], bien={y4 + 2: 'aquí, un recurrente lo escribió una persona…'}),
          P.codigo(g1, [(z, z + 4)], mal={z: '…y aquí no se puede revertir porque «es de un documento»'})])

# ── c15d. La página ignora que hay más ───────────────────────────────────────────────────────────
l1, l2 = f'{ACC}/ledgers.service.ts', f'{WEB}/accounting/data/ledgers.service.ts'
o1, o2, o3 = P.linea(l1, 'const pageSize = Math.min(500'), P.linea(l1, 'hasMore: page * pageSize < totalLines'), P.linea(l2, 'getGeneralLedger(')
P.pagina('c15d-el-cliente-ignora-que-hay-mas-lineas', 'El servidor avisa de que hay más líneas; la pantalla no lo lee',
         'El servidor envía 100 líneas por página, el total y si hay más. La pantalla pide sin página y no muestra ni el total ni el aviso.',
         [P.codigo(l1, [(o1, o1), (o2 - 3, o2)], bien={o2 - 1: 'dice cuántas hay', o2: 'dice si faltan'}, mal={o1: '100 por omisión'}),
          P.codigo(l2, [(o3, o3 + 6)], mal={o3 + 5: 'sin página: siempre las 100 primeras'}),
          P.terminal('Probado en vivo: cuenta 1120, año 2026', 'GET /accounting/ledgers/general-ledger?accountId=<1120>&startDate=2026-01-01&endDate=2026-12-31',
                     'lines: 100   totalLines: 169   hasMore: true\nÚltimo saldo en pantalla 2,084,050.00 · saldo final 1,486,745.00', [(r'lines: 100|hasMore: true|2,084,050\.00', 'bad')])])

# ── c17c. Una categoría que no existe ────────────────────────────────────────────────────────────
s1, s2 = f'{API}/financial-reporting/financial-reporting.service.ts', f'{COA}/enums/account-enums.ts'
n1, n2 = P.linea(s1, "account.statementMapping?.cashFlowCategory === 'CASH'"), P.linea(s2, 'export enum CashFlowCategory')
P.pagina('c17c-la-categoria-de-flujo-no-la-lee-nadie', 'La cuenta pide su «Categoría de flujo de efectivo», pero el informe busca un valor que no existe',
         'Es el único sitio del servidor que lee ese dato. Compara con <code>CASH</code>, que no está entre los cuatro valores posibles: elegir «Financiación» en la cuenta no cambia nada.',
         [P.codigo(s1, [(n1 - 5, n1 + 1)], mal={n1: 'nunca es cierto'}), P.codigo(s2, [(n2, n2 + 5)], mal={n2: 'no hay ningún «CASH»'})])

# ── c20c. La importación calla el motivo ─────────────────────────────────────────────────────────
i1, i2, i3 = f'{WEB}/accounting/journal-entries/import/import.page.ts', f'{JE}/parsers/file-parser.service.ts', f'{API}/data-transfer/data-transfer.service.ts'
j1, j2, j3 = P.linea(i1, 'this.journalEntriesService.importHeaders(file)'), P.linea(i2, "delimiter: options?.delimiter || ','"), P.linea(i3, "const delimiter = currentLanguage() === 'en' ? ',' : ';';")
P.pagina('c20c-la-importacion-calla-el-motivo', 'El producto exporta con punto y coma y, al importar, solo entiende la coma',
         'El servidor sí explica por qué no pudo leer el archivo; la pantalla recibe el motivo y lo descarta.',
         [P.codigo(i3, [(j3, j3)], bien={j3: 'al exportar en español usa «;»'}), P.codigo(i2, [(j2, j2)], mal={j2: 'al importar asientos supone «,»'}),
          P.codigo(i1, [(j1, j1 + 10)], mal={j1 + 6: 'no recibe el error', j1 + 7: 'solo «falló»'}),
          P.terminal('Probado en vivo con un archivo guardado por Excel en español', 'POST /journal-entries/import/headers  (fecha;descripcion;cuenta;debito;credito)',
                     'HTTP 400 journal_entries.csv_file_cannot_read_detail\nEn pantalla: «No se pudo procesar el archivo. Revisa el formato e inténtalo de nuevo.»', [(r'HTTP 400.*', 'bad')])])

# ── c23c. La baja se calcula dos veces ───────────────────────────────────────────────────────────
aa, bb = f'{WEB}/accounting/fixed-assets/fixed-asset-dispose.page.ts', f'{FA}/fixed-assets.service.ts'
cc, dd = P.linea(aa, 'export function carryingOnDisposal('), P.linea(bb, 'const stub = depreciation.stub;')
P.pagina('c23c-la-baja-se-calcula-en-dos-sitios', 'La pantalla y el servidor calculan el resultado de la baja con fórmulas distintas',
         'La pantalla no resta la depreciación del mes de la baja ni el deterioro. Con tres de las cuatro convenciones de depreciación, el resultado que anuncia no es el que se contabiliza.',
         [P.codigo(aa, [(cc, cc + 4)], mal={cc + 2: 'solo los meses anteriores: falta el mes de la baja', cc + 3: 'y no resta el deterioro'}),
          P.codigo(bb, [(dd - 1, dd + 9)], bien={dd + 1: 'incluye el mes de la baja', dd + 4: 'y el deterioro'}, mal={dd + 7: 'pide una cuenta que la pantalla no ofrece'}),
          P.terminal('Probado en vivo: activo de 120,000 con depreciación por días, vendido el 20/12 en 118,000', 'pantalla y servidor',
                     'Pantalla: valor en libros 120,000.00 · Pérdida 2,000.00\nServidor: valor en libros 117,849.46 · Ganancia 150.54', [(r'Pérdida 2,000\.00', 'bad'), (r'Ganancia 150\.54', 'good')])])


# ── c34a. La reversión automática de devengos no está registrada ────────────────────────────────
R = f'{API}/journal-entries/auto-reversal.service.ts'; M = f'{API}/journal-entries/journal-entries.module.ts'; S = f'{API}/journal-entries/journal-entries.service.ts'
a = P.linea(R, "@Cron('0 4 1 * *'"); m1 = P.linea(M, 'providers: ['); m2 = P.linea(M, 'controllers: [', m1); s1 = P.linea(S, 'if (original?.systemReason)')
P.pagina('c34a-la-tarea-que-revierte-los-devengos-no-esta-registrada', 'La tarea que revierte los devengos no está registrada: nunca se ejecuta',
    'Un gasto devengado de fin de mes se contabiliza con la marca «se revierte el mes siguiente». La tarea que debe revertirlo existe en el código, pero ningún módulo la incluye, así que NestJS no la crea y su horario no existe. Y si se ejecutara, el propio mayor la rechazaría.',
    [P.codigo(R, [(a - 13, a + 2)], mal={a: 'Debería correr el día 1 de cada mes a las 04:00'}),
     P.codigo(M, [(m1, m2 - 1)], mal={m1: 'AutoReversalService no está en esta lista ni en la de ningún otro módulo'}),
     P.terminal('Nadie la registró nunca, y el contenedor no la conoce', "git log --all --oneline -S'AutoReversalService' -- '*.module.ts'; npx ts-node 56-tarea-devengos.ts",
                '(ningún resultado: no aparece en ningún módulo desde el primer commit, 2026-05-21)\n\nUnknownElementException [Error]: Nest could not find AutoReversalService element (this provider does not exist in the current context)',
                [(r'Nest could not find[^\n]*', 'bad')]),
     P.codigo(S, [(s1 - 5, s1 + 5)], mal={s1: 'El ajuste de fin de período se guarda con systemReason = «system»: aquí se rechaza siempre'}),
     P.tabla('Prueba en vivo con un ajuste de 10.00 marcado «se revierte el mes siguiente» (GENERAL-2026-000009)', ['Intento', 'Respuesta'],
             [['La función que usa la tarea automática', 'HTTP 400 · document_entry_reverse_through_document'], ['Revertirlo a mano', 'HTTP 400 · document_entry_reverse_through_document'],
              ['Corregirlo', 'HTTP 409 · generated_entry_correct_from_source'], ['Lista de cierre de diciembre', 'pendiente: 1 devengo sin revertir, y ofrece «Resolver»']], mal=lambda f: True)])

# ── c34c. Funciones contables sin pantalla ──────────────────────────────────────────────────────
SIN = [('Reclasificar un importe entre cuentas', 'POST /journal-entries/adjustments/reclassify', 'journal_entries:create'),
       ('Ajuste de fin de período (devengo, diferido, provisión)', 'POST /journal-entries/adjustments/period-end', 'journal_entries:create'),
       ('Reversión de un devengo', 'POST /journal-entries/:id/create-reversal', 'journal_entries:create'),
       ('Adjuntar, ver, descargar y quitar documentos de un asiento', '4 rutas en /journal-entries/…/attachments', 'journal_entries:view / edit'),
       ('Desactivar, bloquear y desbloquear una cuenta; desactivar varias', '4 rutas en /chart-of-accounts', 'coa:edit'),
       ('Historial de cambios de una cuenta', 'GET /chart-of-accounts/:accountId/history', 'coa:view'),
       ('Cerrar y reabrir un solo módulo en un período', 'POST /accounting/close-module-period, reopen-module-period', 'accounting:close_period / reopen_period'),
       ('Bloquear y desbloquear una cuenta en un período', 'POST /accounting/lock-account-in-period, unlock-…', 'accounting:close_period / reopen_period'),
       ('Reglas de correspondencia entre libros paralelos', 'GET y POST /accounting/ledger-mappings', 'accounting:manage_ledgers'),
       ('Correspondencia de cuentas para consolidar', 'GET y POST /consolidation/mapping', 'financials:consolidate'),
       ('Transacciones entre empresas del grupo', '4 rutas en /intercompany', 'intercompany:view / transact'),
       ('Crear, ver, editar y borrar reglas de conciliación bancaria', '4 rutas en /reconciliation/rules', 'reconciliation:view / manage_rules')]
P.pagina('c34c-funciones-contables-sin-pantalla', 'Doce funciones contables existen en el servidor y ninguna pantalla las ofrece',
    'Rutas de la API de Contabilidad que ninguna llamada del cliente web usa. Se obtuvieron leyendo con el compilador de TypeScript todas las llamadas HTTP del cliente y todas las rutas del servidor.',
    [P.tabla('Función, ruta y permiso', ['Función', 'Ruta', 'Permiso que pide'], SIN)])

# ── c35b. El ejercicio siempre empieza el 1 de enero ────────────────────────────────────────────
PR = f'{API}/accounting/provisioning/tenant-bookkeeping.provisioner.ts'; PS = f'{API}/accounting/period-status.ts'; CO = f'{API}/consolidation/consolidation.service.ts'
x = P.linea(PR, "`${year}-01-01`, 12"); y = P.linea(PS, "`${year}-01-01`, 12"); z = P.linea(CO, '-01-01`')
P.pagina('c35b-el-ejercicio-siempre-empieza-en-enero', 'El ejercicio siempre va de enero a diciembre: la fecha está escrita en el código',
    'Tres sitios crean o suponen el ejercicio, y los tres escriben el 1 de enero. Ningún ajuste de la empresa lo cambia.',
    [P.codigo(PR, [(x - 7, x + 2)], mal={x: 'Al crear la empresa'}), P.codigo(PS, [(y - 5, y + 3)], mal={y: 'Cuando se contabiliza en un año que no existe'}),
     P.codigo(CO, [(z - 4, z + 1)], mal={z: 'Al consolidar sin indicar la fecha inicial'})])

# ── c36a. Los libros paralelos, a medias ────────────────────────────────────────────────────────
CR = f'{API}/financial-reporting/comparative-reporting.service.ts'; RT = f'{API}/accounting/result-transfer.service.ts'; DS = 'apps/core/client-web/src/app/features/reports/data/financial-reporting.service.ts'
q = P.linea(CR, 'export class ComparativeReportingService'); t = P.linea(RT, 'const defaultLedger = await manager.findOneBy(Ledger, {', 150); u = P.linea(DS, 'ledgerId?: string;')
P.pagina('c36a-los-libros-paralelos-a-medias', 'Se puede llevar un segundo libro, pero no consultarlo ni cerrarlo',
    'El servidor guarda cada asiento valorado por libro y los informes aceptan un libro como parámetro. Pero ninguna pantalla lo envía, el informe comparativo entre libros no está registrado en ningún módulo y el cierre anual solo traslada el resultado del libro por defecto.',
    [P.codigo(CR, [(q - 1, q + 12)], mal={q: 'Ningún módulo lo registra y ninguna ruta lo usa'}),
     P.codigo(DS, [(u - 3, u + 1)], mal={u: 'El parámetro existe en el servicio del cliente…'}),
     P.terminal('…y ninguna pantalla de informes ni del libro mayor lo envía', "grep -rn 'ledgerId' apps/core/client-web/src/app/features/reports/financial-statements apps/core/client-web/src/app/features/accounting/general-ledger",
                '(ningún resultado)', [(r'\(ningún resultado\)', 'bad')]),
     P.codigo(RT, [(t - 1, t + 7)], mal={t: 'El cierre anual solo mira el libro por defecto'})])

# ── c38a. El resultado de la fusión no llega ────────────────────────────────────────────────────
AJ = f'{API}/chart-of-accounts/account-jobs.processor.ts'; ES = f'{API}/i18n/messages/es.json'
f1 = P.linea(AJ, "status: 'COMPLETED'"); f2 = P.linea(AJ, "status: 'FAILED'"); e1 = P.linea(ES, '"chart_of_accounts.merge_started"')
P.pagina('c38a-el-resultado-de-la-fusion-no-llega', '«Te avisaremos al terminar», pero nadie escucha el aviso',
    'La fusión de cuentas corre en segundo plano. El servidor promete avisar y emite el evento «job-status» al terminar o al fallar; el cliente web solo escucha otros tres eventos.',
    [P.codigo(ES, [(e1, e1)], mal={e1: 'La promesa'}), P.codigo(AJ, [(f1 - 1, f1 + 1), (f2 - 1, f2 + 1)], mal={f1: 'Terminó: se emite «job-status»', f2: 'Falló: se emite «job-status»'}),
     P.terminal('Los únicos eventos que el cliente escucha', "grep -rnE \"listen<|'(user-status-update|force-logout|new_notification|job-status)'\" apps/core/client-web/src/app",
                "features/settings/user-management/user-management.page.ts:242  .listen<…>('user-status-update')\ncore/services/auth.ts:289                                      .listen<…>('force-logout')\ncore/services/notification-center.service.ts:74                .listen<…>('new_notification')\n\n«job-status»: ninguno", [(r'«job-status»: ninguno', 'bad')])])

# ── c39a. Fechas tomadas del navegador ──────────────────────────────────────────────────────────
W = 'apps/core/client-web/src/app'
sitios = [(f'{W}/features/accounting/periods/periods.page.ts', 'localIsoDate(new Date())', 'Qué períodos ya terminaron'), (f'{W}/features/accounting/budgets/budget-form.page.ts', 'const now = new Date();', 'Mes propuesto para el presupuesto'),
          (f'{W}/features/accounting/fixed-assets/depreciation-run.page.ts', 'today = new Date()', 'Mes propuesto para depreciar'), (f'{W}/features/accounting/treasury/treasury.page.ts', 'signal(toIsoDate(new Date()))', 'Fecha de la posición de efectivo'),
          (f'{W}/features/reports/aging/aging.page.ts', 'signal(toIsoDate(new Date()))', 'Fecha de la antigüedad de saldos'),
          (f'{W}/features/accounting/fiscal-returns/fiscal-returns.page.ts', 'private readonly today = new Date();', 'Período propuesto para la declaración fiscal'), (f'{W}/features/accounting/fixed-assets/tax-depreciation.page.ts', 'today = new Date()', 'Meses propuestos para la depreciación fiscal')]
filas = []
for rel, texto, uso in sitios:
    k = P.linea(rel, texto); filas.append([uso, Raw(f'<code>{esc(rel.replace(W + "/features/", ""))}:{k}</code>'), Raw(f'<code>{esc(P.lineas(rel)[k - 1].strip())}</code>')])
P.pagina('c39a-fechas-del-navegador', 'Siete pantallas contables toman «hoy» del navegador, no de la empresa',
    'El resto del módulo usa <code>tenantToday()</code>, el día en el calendario de la empresa. Estas usan el reloj y la zona horaria del equipo: quien trabaja desde otra zona ve otro día cerca de medianoche o de fin de mes.',
    [P.tabla('Dónde', ['Para qué se usa', 'Archivo', 'Código'], filas)])
