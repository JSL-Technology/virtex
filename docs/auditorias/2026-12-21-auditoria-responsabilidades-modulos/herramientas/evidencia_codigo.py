"""Auditoría #33 — páginas HTML de evidencia: fragmentos de código con números de línea y líneas
señaladas, salidas de terminal, tablas y matrices, para fotografiarlas después con Playwright.

Uso: python3 -I evidencia_codigo.py <repo> <dir-evidencias> <dir-salida-html> [páginas]

<páginas> es opcional: prefijos separados por comas («13,13b,23») para generar solo esas.
El código de las páginas «antes» se lee del commit ANTES (git show), no del árbol de trabajo, para
que la evidencia se pueda regenerar igual después de las correcciones.

Solo lee el repositorio y los archivos de medición; no ejecuta nada del repositorio.
"""
import html
import json
import os
import re
import subprocess
import sys

REPO, AUD, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
ONLY = [p for p in (sys.argv[4].split(',') if len(sys.argv) > 4 else []) if p]
os.makedirs(OUT, exist_ok=True)
# El código antes de las correcciones H-01 y H-02, y el commit que las trae.
ANTES = '39a4dace'
DESPUES = 'ef455d34'
HEAD = subprocess.run(['git', '-C', REPO, 'rev-parse', '--short=8', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
BRANCH = subprocess.run(['git', '-C', REPO, 'rev-parse', '--abbrev-ref', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()

CSS = """
:root { --ink:#101828; --muted:#475467; --line:#eaecf0; --hl:#fee4e2; --bar:#d92d20; --ok:#ecfdf3; --okbar:#067647; }
* { box-sizing: border-box; }
body { margin:0; padding:24px; background:#f4f5f8; font:14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; color:var(--ink); width:1440px; }
h1 { font-size:20px; margin:0 0 6px; }
.lead { margin:0 0 16px; color:var(--muted); max-width:1380px; }
.pane { background:#fff; border:1px solid #d0d5dd; border-radius:8px; margin-bottom:16px; overflow:hidden; }
.pane > h2 { font:600 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; margin:0; padding:8px 12px; background:#f9fafb; border-bottom:1px solid var(--line); }
.pane > .note { font:13px/1.45 system-ui, sans-serif; color:var(--muted); padding:6px 12px; border-bottom:1px solid var(--line); }
table.code { border-collapse:collapse; width:100%; font:12.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
table.code td { padding:0 10px; white-space:pre-wrap; vertical-align:top; }
table.code td.n { color:#98a2b3; text-align:right; width:56px; border-right:1px solid var(--line); }
table.code td.tag { width:330px; font:600 11.5px/1.55 system-ui, sans-serif; color:var(--bar); white-space:normal; }
table.code tr.hl td { background:var(--hl); }
table.code tr.hl td.n { color:var(--bar); font-weight:700; box-shadow: inset 3px 0 0 var(--bar); }
table.code tr.gap td { color:#98a2b3; background:#f9fafb; text-align:center; }
.term { background:#101828; color:#e4e7ec; font:12.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding:12px; white-space:pre-wrap; margin:0; }
.term .cmd { color:#7cd4fd; } .term .bad { color:#fda29b; font-weight:700; } .term .good { color:#75e0a7; font-weight:700; }
table.data { border-collapse:collapse; width:100%; font-size:13px; }
table.data th, table.data td { border-bottom:1px solid var(--line); padding:6px 10px; text-align:left; vertical-align:top; }
table.data th { background:#f9fafb; font-weight:600; }
table.data td.num { text-align:right; font-variant-numeric: tabular-nums; }
table.data tr.bad td { background:var(--hl); }
code { font:12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background:#f2f4f7; padding:1px 4px; border-radius:4px; }
footer { color:#98a2b3; font-size:12px; margin-top:6px; }
.legend { font-size:12.5px; color:var(--muted); padding:8px 12px; }
.legend span { display:inline-block; width:12px; height:12px; vertical-align:-2px; margin:0 4px 0 12px; border-radius:2px; }
"""


def esc(text):
    return html.escape(str(text), quote=False)


def read_lines(rel, rev=None):
    if rev:
        shown = subprocess.run(['git', '-C', REPO, 'show', f'{rev}:{rel}'], capture_output=True, text=True, check=True)
        return shown.stdout.split('\n')
    with open(os.path.join(REPO, rel), encoding='utf-8') as handle:
        return handle.read().split('\n')


def code_pane(rel, ranges, hl=(), tags=None, note=None, title=None, rev=None):
    lines = read_lines(rel, rev)
    tags = tags or {}
    hl = set(hl)
    rows = []
    for index, (start, end) in enumerate(ranges):
        if index:
            rows.append('<tr class="gap"><td class="n">⋯</td><td></td><td class="tag"></td></tr>')
        for number in range(start, min(end, len(lines)) + 1):
            text = lines[number - 1]
            klass = ' class="hl"' if number in hl else ''
            rows.append(f'<tr{klass}><td class="n">{number}</td><td>{esc(text) or " "}</td><td class="tag">{esc(tags.get(number, ""))}</td></tr>')
    heading = title or f'{rel}:{ranges[0][0]}–{ranges[-1][1]}' + (f'  @ {rev}' if rev else '')
    note_html = f'<div class="note">{note}</div>' if note else ''
    return f'<div class="pane"><h2>{esc(heading)}</h2>{note_html}<table class="code">{"".join(rows)}</table></div>'


def term_pane(title, command, output, marks=()):
    body = esc(output)
    for pattern, klass in marks:
        body = re.sub(pattern, lambda m: f'<span class="{klass}">{m.group(0)}</span>', body)
    return f'<div class="pane"><h2>{esc(title)}</h2><pre class="term"><span class="cmd">$ {esc(command)}</span>\n{body}</pre></div>'


def table_pane(title, headers, rows, note=None, bad=lambda row: False, numeric=()):
    head = ''.join(f'<th>{esc(h)}</th>' for h in headers)
    body = []
    for row in rows:
        cells = ''.join(f'<td class="num">{esc(c)}</td>' if i in numeric else f'<td>{c if isinstance(c, Raw) else esc(c)}</td>' for i, c in enumerate(row))
        body.append(f'<tr class="bad">{cells}</tr>' if bad(row) else f'<tr>{cells}</tr>')
    note_html = f'<div class="note">{note}</div>' if note else ''
    return f'<div class="pane"><h2>{esc(title)}</h2>{note_html}<table class="data"><thead><tr>{head}</tr></thead><tbody>{"".join(body)}</tbody></table></div>'


class Raw(str):
    """HTML ya escapado para una celda."""


def page(name, title, lead, panes):
    if ONLY and not any(name.split('-')[0] == prefix for prefix in ONLY):
        return
    footer = f'Rama {esc(BRANCH)} @ {HEAD} · auditoría de responsabilidades por módulo (2026-12-21) · evidencia generada con scripts/evidencia_codigo.py'
    doc = f'<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{esc(title)}</title><style>{CSS}</style></head><body><h1>{esc(title)}</h1><p class="lead">{lead}</p>{"".join(panes)}<footer>{footer}</footer></body></html>'
    with open(os.path.join(OUT, f'{name}.html'), 'w', encoding='utf-8') as handle:
        handle.write(doc)


def git(*args):
    return subprocess.run(['git', '-C', REPO, *args], capture_output=True, text=True).stdout


def text_file(name):
    with open(os.path.join(AUD, name), encoding='utf-8') as handle:
        return handle.read()


API = 'apps/backend/api/src/app'
WEB = 'apps/core/client-web/src/app'
medicion = json.load(open(os.path.join(AUD, 'medicion-backend.json'), encoding='utf-8'))
frontend = json.load(open(os.path.join(AUD, 'medicion-frontend.json'), encoding='utf-8'))

# ── 11. Una «plantilla» es una etiqueta ────────────────────────────────────────────────────────
consumers_api = git('grep', '-n', '-E', 'templateType|template_type|DocumentTemplateType', '--', 'apps/backend/api/src', f':!{API}/documents')
consumers_web = git('grep', '-c', '-E', 'templateType|template_type|TemplateType', '--', 'apps/core/client-web/src', 'libs', f':!{WEB}/features/documents')
page(
    '11-codigo-plantilla-es-una-etiqueta',
    'Una «plantilla» es una etiqueta sobre un archivo: fuera de documents/ nadie la lee',
    'La entidad lo dice en su propio comentario (líneas 100–102). La búsqueda en todo el backend, excluida la carpeta '
    '<code>documents/</code>, solo encuentra la migración que creó la columna: ni facturas, ni cotizaciones, ni correos, ni '
    'contratos consultan <code>template_type</code>. En el cliente, fuera de <code>features/documents</code>, tampoco.',
    [
        code_pane(f'{API}/documents/entities/document-node.entity.ts', [(10, 22), (97, 110)], hl=[15, 16, 17, 18, 19, 20, 21, 100, 101, 102],
                  tags={15: 'Seis tipos: un enum, no un dominio', 100: '«no hay motor de plantillas»', 101: 'una plantilla = un archivo etiquetado', 102: ''}),
        term_pane('Consumidores de template_type en el backend fuera de documents/', "git grep -n -E 'templateType|template_type|DocumentTemplateType' -- apps/backend/api/src ':!apps/backend/api/src/app/documents'",
                  consumers_api.strip() or '(sin resultados)', marks=[(r'database/migrations/[^:]+', 'bad')]),
        term_pane('Consumidores en el cliente y en libs/ fuera de features/documents', "git grep -c -E 'templateType|template_type|TemplateType' -- apps/core/client-web/src libs ':!apps/core/client-web/src/app/features/documents'",
                  consumers_web.strip() or '(sin resultados: 0 archivos)'),
    ],
)

# ── 12. La carpeta «Plantillas» por nombre ─────────────────────────────────────────────────────
page(
    '12-codigo-carpeta-plantillas-por-nombre',
    'Dos bibliotecas en un mismo espacio de nombres: la carpeta «Plantillas» se busca por su nombre',
    'Una plantilla subida sin carpeta se archiva en una carpeta raíz llamada «Plantillas», que se crea la primera vez y se '
    'reconoce por el nombre. Si alguien la renombra, la siguiente subida crea otra. Es la consecuencia de que plantillas y '
    'archivos compartan el mismo árbol y la misma regla de nombres únicos por carpeta.',
    [
        code_pane(f'{API}/documents/documents.service.ts', [(44, 44), (150, 166), (279, 300)], hl=[44, 154, 155, 156, 159, 160, 285],
                  tags={44: 'Nombre fijo en español en el código', 154: 'QA M-14: archivo y plantilla chocaban', 159: 'la plantilla va a otra carpeta…', 285: '…encontrada por nombre'}),
    ],
)

# ── 13. Subir, Tipo, renombrar y borrar sin guardia en la vista ─────────────────────────────────
page(
    '13-codigo-acciones-sin-guardia-en-la-vista',
    'La vista oculta «Nueva carpeta» al lector, pero no «Subir archivo», «Tipo», renombrar ni borrar',
    '«Nueva carpeta» lleva <code>appRequires="documents:manage"</code>; la etiqueta de subida, el selector de tipo y los botones '
    'de renombrar y borrar no. El servidor sí exige <code>documents:manage</code> (403 en la captura 07 y 08): el fallo es de '
    'la vista, que ofrece acciones que siempre fallarán.',
    [
        code_pane(f'{WEB}/features/documents/repository/repository.page.html', [(10, 26), (132, 164)], hl=[12, 22, 23, 24, 25, 26, 136, 137, 138, 155, 156, 157, 160, 161, 162],
                  tags={12: 'con guardia', 22: 'sin guardia', 136: 'sin guardia', 155: 'sin guardia', 160: 'sin guardia'}, rev=ANTES),
        code_pane(f'{WEB}/core/modules/can-open.directive.ts', [(20, 22)], hl=[21], tags={21: 'appRequires funciona en cualquier elemento'}, rev=ANTES),
        code_pane(f'{API}/documents/documents.controller.ts', [(95, 101), (138, 141)], hl=[96, 139], tags={96: 'el servidor sí exige manage', 139: 'también para cambiar el tipo'}, rev=ANTES),
    ],
)

# ── 14. El helper `t` global de Handlebars ─────────────────────────────────────────────────────
repro = text_file('repro-handlebars.txt')
page(
    '14-codigo-helper-t-global-de-handlebars',
    'La impresión de facturas sustituye el helper `t` de los correos: los dos usan la instancia global de Handlebars',
    'El adaptador del correo registra sus helpers en la instancia global al arrancar (línea 22). La primera factura que se '
    'imprime registra otro <code>t</code> en esa misma instancia (línea 456), que no reparte <code>params=</code> ni pasa la '
    'configuración regional. Desde ese momento, y hasta reiniciar el proceso, <code>billing-notice.hbs</code> sale con '
    '<code>{{amount}}</code> sin sustituir (capturas 10 y la prueba de reproducción de abajo).',
    [
        code_pane('node_modules/@nestjs-modules/mailer/dist/adapters/handlebars.adapter.js', [(11, 24)], hl=[22], tags={22: 'helpers del correo → instancia GLOBAL'}),
        code_pane(f'{API}/invoices/services/invoice-renderer.service.ts', [(449, 469)], hl=[456, 457, 458, 459, 460, 461, 468],
                  tags={456: 'mismo nombre, misma instancia GLOBAL', 460: 'sin params=, sin locale', 468: 'compila en la global'}, rev=ANTES),
        code_pane(f'{API}/mail/mail-template.helpers.ts', [(65, 75)], hl=[67, 68, 69, 70, 71, 72, 73], tags={67: 'el t del correo reparte params=', 72: '…y pasa locale'}, rev=ANTES),
        code_pane(f'{API}/mail/templates/billing-notice.hbs', [(1, 4)], hl=[4], tags={4: 'usa t bodyKey params=params'}, rev=ANTES),
        term_pane('Reproducción con las clases de producción (prueba temporal, fuera del repositorio)', 'npx jest -c apps/backend/api/jest.config.cts handlebars-global-helper.repro.spec.ts', repro.strip(),
                  marks=[(r'\{\{amount\}\}', 'bad'), (r'DOP 1,200\.00', 'good')]),
    ],
)

# ── 13b. H-02 corregido ──────────────────────────────────────────────────────────────────────────
page(
    '13b-codigo-acciones-con-guardia-tras-la-correccion',
    'H-02 corregido: cada acción de gestión pide documents:manage, como el servidor',
    '«Subir archivo», «Subir como», «Renombrar» y «Eliminar» llevan <code>appRequires="documents:manage"</code>, la misma '
    'directiva que ya protegía «Nueva carpeta». El tipo se sigue mostrando: como selector a quien puede cambiarlo '
    '(<code>canManage()</code>) y como texto a quien solo lee. La celda de acciones deja de ser <code>display: flex</code> '
    '(el flex pasa a un <code>div</code>), para que una fila sin acciones no se salga de la rejilla de la tabla.',
    [
        code_pane(f'{WEB}/features/documents/repository/repository.page.html', [(11, 12), (17, 28), (52, 53), (136, 153), (155, 181)],
                  hl=[12, 24, 52, 139, 148, 149, 161, 169, 175],
                  tags={12: 'ya tenía guardia', 24: 'nueva guardia', 52: 'nueva guardia («Subir como»)', 139: 'selector solo si puede', 149: 'texto para el lector',
                        161: 'flex dentro de la celda', 169: 'nueva guardia (renombrar)', 175: 'nueva guardia (eliminar)'}, rev=DESPUES),
        code_pane(f'{WEB}/features/documents/repository/repository.page.ts', [(67, 75), (163, 167)], hl=[67, 75, 164, 165],
                  tags={75: 'la misma regla que la API', 164: 'nombre del tipo para leerlo'}, rev=DESPUES),
    ],
)

# ── 14b. H-01 corregido ──────────────────────────────────────────────────────────────────────────
page(
    '14b-codigo-handlebars-propio-del-renderizador',
    'H-01 corregido: la factura compila en su propio entorno de Handlebars',
    'El renderizador crea su entorno con <code>handlebars.create()</code> y registra en él sus helpers <code>t</code> y '
    '<code>dir</code>. La instancia global queda para los correos, que la configuran al arrancar. La prueba de regresión '
    'registra un <code>t</code> de correo en la global, imprime una factura y comprueba que sigue siendo el del correo.',
    [
        code_pane(f'{API}/invoices/services/invoice-renderer.service.ts', [(133, 144), (449, 482)], hl=[144, 469, 476, 481],
                  tags={144: 'entorno propio', 469: 'helper t en el entorno propio', 476: 'helper dir en el entorno propio', 481: 'compila en el entorno propio'}, rev=DESPUES),
        code_pane(f'{API}/invoices/services/invoice-renderer.service.spec.ts', [(105, 129)], hl=[114, 120, 121], rev=DESPUES,
                  tags={114: 'un t de correo en la global', 120: 'sigue siendo el del correo', 121: '…y los correos lo usan'},
                  note='Con el código de ' + ANTES + ' esta prueba falla (Expected [Function mailT], Received [Function anonymous]); con ' + DESPUES + ' pasa.'),
    ],
)

# ── 15. Reimpresión con datos vivos ────────────────────────────────────────────────────────────
page(
    '15-codigo-reimpresion-con-datos-de-hoy',
    'Cada impresión de una factura emitida se genera de nuevo con los datos de la empresa de hoy',
    'Las tres rutas (<code>pdf</code>, <code>send</code>, <code>print</code>) llaman a <code>renderContext</code>, que lee la fila '
    'viva de <code>organizations</code> y el formato regional actual. El disparador de inmutabilidad congela importes y líneas, '
    'pero los datos del emisor no están en la factura: no hay nada que congelar. No se guarda el documento generado.',
    [
        code_pane(f'{API}/invoices/invoices.controller.ts', [(293, 301), (415, 423)], hl=[300, 301, 422, 423], tags={300: 'contexto de hoy', 301: 'se vuelve a generar', 422: 'contexto de hoy', 423: 'se vuelve a generar'}),
        code_pane(f'{API}/invoices/invoices.service.ts', [(2556, 2574)], hl=[2561, 2562, 2563, 2571], tags={2561: 'fila VIVA de la empresa', 2571: 'formato regional VIVO'}),
        code_pane(f'{API}/database/migrations/1790131200000-IssuedInvoiceSnapshotImmutable.ts', [(88, 117)], hl=[],
                  note='Lo que el disparador congela al emitir: importes, impuestos, retenciones, moneda, fecha y números. Ni nombre, ni RNC, ni dirección del emisor (no son columnas de la factura). Tampoco las columnas del comprador que la factura sí guarda (customerName, customer_tax_id, customerAddress).'),
    ],
)

# ── 16. Infectado frente a no disponible ───────────────────────────────────────────────────────
page(
    '16-codigo-infectado-frente-a-no-disponible',
    '§9 del documento ya se cumple: «infectado» (422) y «sin veredicto» (503) son caminos distintos',
    'El inspector distingue el veredicto del escáner (infectado o imposible de analizar, 422) de la falta de veredicto '
    '(503, se puede reintentar). Las capturas 04 y 05 lo muestran en vivo con ClamAV.',
    [
        code_pane(f'{API}/common/uploads/upload-inspector.ts', [(191, 215), (252, 273)], hl=[]),
    ],
)

# ── 17. Servicios y archivos demasiado grandes ─────────────────────────────────────────────────
wide = [line.split(' ', 1) for line in medicion['constructoresAnchos']]
big = [line.split(' ', 1) for line in medicion['archivosGrandes']]
page(
    '17-codigo-servicios-con-demasiadas-responsabilidades',
    'InvoicesService: 3,061 líneas y 21 dependencias inyectadas',
    'El constructor enumera lo que el servicio sabe hacer: numeración, impuestos, retenciones, precios, inventario, reservas, '
    'contabilización, envío fiscal, contingencia, cuotas del plan, traducciones… Debajo, los demás servicios del backend con '
    '12 o más dependencias y los archivos de más de 1,000 líneas.',
    [
        code_pane(f'{API}/invoices/invoices.service.ts', [(290, 314)], hl=list(range(291, 313))),
        table_pane('Constructores con 12 o más dependencias', ['Dependencias', 'Clase'], [[n, rest] for n, rest in wide], numeric=(0,)),
        table_pane('Archivos de producción de más de 1,000 líneas', ['Líneas', 'Archivo'], [[f'{int(n):,}', rest] for n, rest in big], numeric=(0,)),
    ],
)

# ── 18. Catálogo de permisos ───────────────────────────────────────────────────────────────────
rows = []
for name in sorted(os.listdir(os.path.join(REPO, API, 'shared/permissions'))):
    if not name.endswith('.permissions.ts'):
        continue
    source = open(os.path.join(REPO, API, 'shared/permissions', name), encoding='utf-8').read()
    domains = {}
    for value in re.findall(r"'([a-z_]+):[a-z_:.]+'", source):
        domains[value] = domains.get(value, 0) + 1
    rows.append([name, len(domains), sum(domains.values()), ', '.join(sorted(domains))])
misplaced = {'invoices.permissions.ts', 'config.permissions.ts', 'inventory.permissions.ts', 'treasury.permissions.ts', 'accounting.permissions.ts'}
page(
    '18-codigo-catalogo-de-permisos-disperso',
    'El catálogo de permisos agrupa dominios ajenos en el archivo de otro',
    'Los permisos de compras y proveedores viven en <code>invoices.permissions.ts</code>; los de caja (<code>pos</code>), impuestos y '
    'documentos, en <code>config.permissions.ts</code>; las listas de precios, en inventario. Ningún archivo corresponde a uno de los '
    '11 módulos del verificador de fronteras.',
    [table_pane('apps/backend/api/src/app/shared/permissions/*.permissions.ts', ['Archivo', 'Dominios', 'Permisos', 'Dominios que declara'], rows, numeric=(1, 2), bad=lambda row: row[0] in misplaced)],
)

# ── 19. organization_settings ──────────────────────────────────────────────────────────────────
columns = [line.split('|')[0] for line in text_file('organization-settings-columnas.txt').split('\n') if line.strip()]
groups = [
    ('Cuentas contables por defecto (contabilidad)', lambda c: c.startswith('default_') and (c.endswith('_id') or c.endswith('account_id')) and 'payroll' not in c and 'salary' not in c and 'employer' not in c and 'pension' not in c and 'health' not in c and 'payment_term' not in c),
    ('Nómina (rrhh)', lambda c: any(k in c for k in ('payroll', 'salary', 'employer', 'pension', 'health'))),
    ('Caja (ventas / POS)', lambda c: c.startswith('pos_')),
    ('Compras y cuentas por pagar', lambda c: c.startswith('ap_') or c.startswith('po_')),
    ('Presupuestos (finanzas)', lambda c: c.startswith('budget_')),
    ('Cobros (finanzas)', lambda c: c.startswith('collections_') or c == 'default_payment_term_days'),
    ('Divisas', lambda c: c.startswith('fx_') or c in ('exchange_rate_type', 'base_currency')),
    ('Inflación y depreciación', lambda c: c.startswith('inflation_') or c == 'default_depreciation_convention'),
    ('Fiscal', lambda c: c.startswith('fiscal_') or c == 'taxpayer_type'),
    ('Correo', lambda c: c.startswith('mail_')),
    ('Seguridad', lambda c: c == 'require_mfa'),
    ('Presentación', lambda c: c in ('branding', 'regional_format')),
    ('Contabilización', lambda c: c == 'max_future_posting_days'),
    ('Claves', lambda c: c in ('id', 'organization_id')),
]
assigned, grouped = set(), []
for label, test in groups:
    members = [c for c in columns if c not in assigned and test(c)]
    assigned.update(members)
    grouped.append([label, len(members), ', '.join(members)])
rest = [c for c in columns if c not in assigned]
if rest:
    grouped.append(['Otras', len(rest), ', '.join(rest)])
readers = git('grep', '-l', '-E', r'OrganizationSettings\b|OrgSettingsService\b', '--', API, ':!*.spec.ts', ':!*.testing.ts')
folders = sorted({path.split('/')[5] for path in readers.split('\n') if path.count('/') > 5})
page(
    '19-tabla-organization-settings',
    f'organization_settings: {len(columns)} columnas de una decena de dominios en una tabla de identidad',
    f'La tabla es de <code>organizations</code> (módulo identidad) y guarda cuentas contables, parámetros de caja, de compras, '
    f'de presupuestos, de cobros, de nómina, de divisas, de correo y de seguridad. La leen {len(folders)} carpetas del backend: '
    f'{esc(", ".join(folders))}.',
    [table_pane('information_schema.columns WHERE table_name = organization_settings (base de datos de desarrollo con todas las migraciones)', ['Dominio', 'Columnas', 'Nombres'], grouped, numeric=(1,))],
)

# ── 20. El verificador de fronteras ────────────────────────────────────────────────────────────
page(
    '20-terminal-verificador-de-fronteras',
    'El verificador de fronteras del propio repositorio: 1,094 violaciones aceptadas en su línea base',
    'Es un trinquete: impide que el número suba, no que exista. Debajo, el desglose por regla y los pares de módulos con más '
    'dependencias prohibidas (producción).',
    [
        term_pane('Salida del verificador', 'node tools/verify/module-boundaries.mjs', text_file('boundaries-default.txt').strip(), marks=[(r'\b1094\b', 'bad')]),
        table_pane('Dependencias prohibidas por par de módulos (producción)', ['Par', 'Imports'],
                   sorted(([k, v] for k, v in medicion['modulos']['prohibidas'].items()), key=lambda r: -r[1]), numeric=(1,),
                   note='Medición propia (scripts/analizar_modulos.py): 197. El verificador cuenta 199 porque trata <code>currencies/exchange-rate-resolver.testing.ts</code> (2 imports) como producción.'),
    ],
)

# ── 21. El gran ciclo de carpetas: matriz de adyacencia ────────────────────────────────────────
scc = medicion['componentesConCiclo'][0]
edges = {}
for key, value in medicion['aristas'].items():
    source, target = key.split(' → ')
    edges[(source, target)] = value['n'] if isinstance(value, dict) else value
cell, label_w, top = 24, 190, 190
size = len(scc) * cell
svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{label_w + size + 20}" height="{top + size + 20}" font-family="ui-monospace, Menlo, monospace" font-size="11">']
for i, name in enumerate(scc):
    y = top + i * cell
    svg.append(f'<text x="{label_w - 6}" y="{y + 16}" text-anchor="end">{esc(name)}</text>')
    x = label_w + i * cell
    svg.append(f'<text transform="translate({x + 16},{top - 6}) rotate(-60)">{esc(name)}</text>')
for i, a in enumerate(scc):
    for j, b in enumerate(scc):
        x, y = label_w + j * cell, top + i * cell
        n = edges.get((a, b), 0)
        mutual = n and edges.get((b, a), 0)
        fill = '#f2f4f7' if i == j else ('#d92d20' if mutual else ('#7a5af8' if n else '#ffffff'))
        svg.append(f'<rect x="{x}" y="{y}" width="{cell}" height="{cell}" fill="{fill}" stroke="#eaecf0"/>')
        if n:
            svg.append(f'<text x="{x + cell / 2}" y="{y + 16}" text-anchor="middle" fill="#fff" font-size="9.5">{n if n < 100 else "99+"}</text>')
svg.append('</svg>')
mutual_pairs = len(medicion['ciclosDeDos'])
page(
    '21-matriz-ciclo-de-45-carpetas',
    f'{len(scc)} de las 77 carpetas del backend forman un solo ciclo de dependencias',
    f'Fila importa a columna; el número es la cantidad de imports de producción. En rojo, los pares que se importan mutuamente '
    f'({mutual_pairs} ciclos de dos en todo el backend); en violeta, el resto de aristas dentro del ciclo. Desde cualquiera de '
    f'estas carpetas se llega a cualquier otra: no se puede extraer, probar ni desplegar una sin arrastrar las {len(scc) - 1} restantes.',
    [f'<div class="pane"><h2>Componente fuertemente conexo (Tarjan) del grafo de imports entre carpetas</h2><div class="legend"><span style="background:#d92d20"></span>importación mutua<span style="background:#7a5af8"></span>importación en un sentido<span style="background:#f2f4f7;border:1px solid #d0d5dd"></span>diagonal</div><div style="padding:8px 12px">{"".join(svg)}</div></div>'],
)

# ── 22. El ciclo entre módulos ─────────────────────────────────────────────────────────────────
mods = medicion['modulos']['componentesConCiclo'][0]
allowed = json.load(open(os.path.join(AUD, 'boundaries-config.json'), encoding='utf-8'))['ALLOWED_DEPENDENCIES']
module_edges = {tuple(k.split(' → ')): v for k, v in medicion['modulos']['aristas'].items()}
forbidden = {tuple(k.split(' → ')): v for k, v in medicion['modulos']['prohibidas'].items()}
head = ''.join(f'<th>{esc(m)}</th>' for m in mods)
body = []
for a in mods:
    cells = []
    for b in mods:
        n = module_edges.get((a, b), 0)
        if a == b:
            cells.append('<td class="diag"></td>')
        elif (a, b) in forbidden:
            cells.append(f'<td class="forbid">{n}</td>')
        elif n:
            cells.append(f'<td class="ok">{n}</td>')
        else:
            cells.append('<td></td>')
    body.append(f'<tr><th>{esc(a)}</th>{"".join(cells)}</tr>')
matrix = (
    '<style>table.mx{border-collapse:collapse;margin:12px;font-size:14px} table.mx th,table.mx td{border:1px solid #eaecf0;padding:10px 14px;text-align:center;min-width:110px}'
    ' table.mx thead th{background:#f9fafb} table.mx tbody th{text-align:right;background:#f9fafb} td.forbid{background:#d92d20;color:#fff;font-weight:700}'
    ' td.ok{background:#f2f4f7;color:#344054} td.diag{background:repeating-linear-gradient(45deg,#f9fafb,#f9fafb 6px,#eaecf0 6px,#eaecf0 12px)}</style>'
    f'<table class="mx"><thead><tr><th>importa → </th>{head}</tr></thead><tbody>{"".join(body)}</tbody></table>'
)
cycle_rows = [
    ['plataforma → identidad (prohibida, 11 en el verificador) y identidad → plataforma (permitida)', 'mail/mail.service.ts:6 importa la entidad User; shared/shared.module.ts:15 registra Organization'],
    ['identidad → configuracion (prohibida, 34) y configuracion → identidad (permitida)', '26 son auth, users y payment → audit (auth/auth-mfa.controller.ts:43): la auditoría es transversal y el mapa la pone en configuración; 6 van a localization y notifications'],
    ['ventas → contabilidad (prohibida, 35) y contabilidad → configuracion → identidad → … → ventas', 'ventas solo puede usar finanzas e inventario; invoices importa puertos y entidades contables'],
]
allowed_rows = [[m, ', '.join(allowed.get(m, [])) or '(ninguno)'] for m in mods]
page(
    '22-matriz-ciclo-entre-modulos',
    f'{len(mods)} de los 11 módulos del monolito forman un ciclo: plataforma depende de identidad e identidad de configuración',
    'Fila importa a columna (imports de producción). En rojo, las aristas que <code>ALLOWED_DEPENDENCIES</code> prohíbe; en gris, '
    'las permitidas. Basta una arista roja contra la dirección del DAG para cerrar un ciclo con las grises. El verificador '
    'solo cuenta ciclos de dos carpetas (5); este ciclo de siete módulos no lo detecta ninguna regla.',
    [f'<div class="pane"><h2>Imports entre los módulos del ciclo</h2>{matrix}</div>',
     table_pane('Dónde se cierra el ciclo', ['Aristas', 'Ejemplos'], cycle_rows),
     table_pane('Lo que el DAG del verificador permite a cada uno', ['Módulo', 'Puede depender de'], allowed_rows)],
)

# ── 23. Frontend: cómo llega la base a las features ──────────────────────────────────────────────
base = frontend['baseHaciaFeatures']
tot = frontend['totales']
static_rows = []
for key, value in sorted(base.items()):
    for sample in value.get('muestrasNoComposicion', []):
        if not sample.startswith('core/api/'):
            static_rows.append([key, sample])
cross_rows = sorted(([k, v['n'], (v['muestras'] or [''])[0]] for k, v in frontend['entreFeatures'].items()), key=lambda r: -r[1])
barrels = frontend['barrilesCoreApi']
unused = [b['barril'] for b in barrels if not b.get('usuarios')]
page(
    '23-frontend-base-y-features-acopladas',
    'Cliente web: features que se importan entre sí y una base con 6 imports y 34 barriles hacia features',
    f'De los {tot["importsBaseHaciaFeatures"]} imports de la base (core, layout, app.routes) hacia features, '
    f'{tot["importsBaseHaciaFeaturesComposicion"]} son las rutas diferidas de los manifiestos (<code>loadComponent: () =&gt; import(…)</code>): '
    f'es la raíz de composición y no es un defecto. Quedan {tot["importsBaseHaciaFeaturesBarril"]} re-exportaciones en <code>core/api</code> '
    f'({len(unused)} sin ningún usuario) y {tot["importsBaseHaciaFeaturesEstaticos"]} imports estáticos de la base hacia una feature. '
    f'Entre features: {tot["paresEntreFeatures"]} pares y {tot["importsEntreFeatures"]} imports.',
    [
        table_pane('Imports estáticos de la base hacia una feature (fuera de rutas y barriles)', ['Par', 'Import (archivo:línea → destino)'], static_rows),
        table_pane('Barriles de core/api que solo re-exportan una feature', ['Barril', 'Apunta a', 'Usuarios'],
                   [[b['barril'], ', '.join(b['apunta']), str(len(b.get('usuarios') or [])) if b.get('usuarios') else 'ninguno'] for b in barrels],
                   bad=lambda row: row[2] == 'ninguno'),
        table_pane('Feature → otra feature: los 12 pares con más imports', ['Par', 'Imports', 'Ejemplo'], cross_rows[:12], numeric=(1,)),
    ],
)

# ── 24. RLS en document_nodes ──────────────────────────────────────────────────────────────────
page(
    '24-terminal-rls-document-nodes',
    'Aislamiento entre empresas en document_nodes: RLS forzada y verificada',
    'Lo que sí está bien y conviene conservar en cualquier rediseño: la tabla del repositorio tiene RLS activada y forzada '
    'con la política <code>tenant_isolation</code>. El rol de la aplicación, sin contexto de empresa, no ve ninguna fila.',
    [term_pane('PostgreSQL 16 de desarrollo', 'psql (rol propietario y rol de la aplicación)', text_file('rls-document-nodes.txt').strip(), marks=[(r'\bt\|t\b', 'good')])],
)

# ── 25. Escrituras y SQL sobre tablas ajenas ───────────────────────────────────────────────────
writes = []
for key, value in sorted(medicion['escriturasAjenas'].items(), key=lambda kv: -kv[1]['n']):
    writes.append([key, value['n'], Raw('<br>'.join(esc(s) for s in value['muestras'][:4]))])
creations = []
for key, value in sorted(medicion['creacionesAjenas'].items(), key=lambda kv: -kv[1]['n']):
    creations.append([key, value['n'], Raw('<br>'.join(esc(s) for s in value['muestras'][:4]))])
page(
    '25-tabla-escrituras-en-tablas-ajenas',
    'Carpetas que escriben en las tablas de otra: la regla del dueño único no se cumple',
    'Cada fila es un par carpeta→dueño de la entidad. Una escritura directa salta las validaciones, eventos y auditoría del '
    'servicio dueño. Las creaciones no siempre se guardan: la caja (<code>pos</code>) arma objetos <code>Invoice</code> en memoria, '
    'nunca guardados (<code>pos-sale-fiscal-document.ts:57-63, 136-139</code>), porque el generador del e-CF solo acepta la '
    'entidad de facturas; <code>compliance</code> crea un <code>Organization</code> vacío solo para calcular un periodo '
    '(<code>returns.service.ts:177</code>). En esos casos el acoplamiento es con la forma de la entidad ajena, no una escritura.',
    [table_pane('Escrituras directas (save/update/insert/delete/manager.write) en entidades de otra carpeta', ['Par', 'N', 'Muestras (archivo:línea)'], writes, numeric=(1,)),
     table_pane('Creación de entidades de otra carpeta (create()/new)', ['Par', 'N', 'Muestras (archivo:línea)'], creations, numeric=(1,))],
)

sql_by_folder = {}
for key, value in medicion['sqlAjeno'].items():
    source = key.split(' → ')[0]
    sql_by_folder.setdefault(source, set()).update(value['tablas'])
sql_rows = sorted(([folder, len(tables), ', '.join(sorted(tables)[:12]) + (' …' if len(tables) > 12 else '')] for folder, tables in sql_by_folder.items()), key=lambda r: -r[1])
page(
    '26-tabla-sql-crudo-sobre-tablas-ajenas',
    f'SQL escrito a mano sobre tablas de otras carpetas: {medicion["totales"]["paresConSqlAjeno"]} pares, {medicion["totales"]["tablasAjenasEnSql"]} tablas ajenas',
    'El SQL crudo no pasa por el verificador de fronteras (que solo mira imports): una columna renombrada en el dueño rompe '
    'estos informes en tiempo de ejecución, no al compilar.',
    [table_pane('Carpetas con más tablas ajenas en su SQL (las 16 primeras)', ['Carpeta', 'Tablas ajenas', 'Algunas'], sql_rows[:16], numeric=(1,))],
)

# ── 27. El renderizador de PDF no está endurecido para HTML que no sea nuestro ───────────────────
page(
    '27-codigo-renderizador-sin-endurecer',
    'El PDF se genera con Chromium sin sandbox, con JavaScript y sin filtrar la red: hoy es seguro solo porque la plantilla es fija',
    'La plantilla de la factura es un archivo del repositorio, los datos se escapan (<code>{{…}}</code>) y el logotipo y el QR '
    'van incrustados como <code>data:</code>, así que hoy la página no pide nada a la red. Si las empresas pudieran editar '
    'plantillas HTML, como propone el documento, este mismo código cargaría lo que la plantilla pidiera (SSRF a servicios '
    'internos o a los metadatos de la nube) desde un Chromium sin sandbox. OWASP pide red cerrada o lista blanca, JavaScript '
    'apagado, sandbox activo, un contexto nuevo por conversión y límites de tiempo.',
    [
        code_pane(f'{API}/invoices/services/invoice-renderer.service.ts', [(222, 239), (554, 560)], hl=[228, 559],
                  tags={228: 'carga todo lo que la página pida', 559: 'sandbox de Chromium apagado'}),
        code_pane(f'{API}/invoices/services/invoice-renderer.service.ts', [(484, 504)], hl=[491, 498],
                  tags={491: 'por qué hoy no hace falta red', 498: 'logo incrustado'}),
        code_pane(f'{API}/invoices/templates/invoice-document.hbs', [(76, 80), (175, 178)], hl=[79, 177], tags={79: 'data: URI', 177: 'data: URI'}),
    ],
)

# ── 28. Metadatos de archivos repartidos ─────────────────────────────────────────────────────────
file_refs = [
    ['documents/entities/document-node.entity.ts:81', 'document_nodes.storage_key', 'text, nula en carpetas', 'no', 'Repositorio'],
    ['journal-entries/entities/journal-entry-attachment.entity.ts:34', 'journal_entry_attachments.storage_key', 'varchar sin longitud (inferido)', 'no', 'Adjuntos de asientos'],
    ['audit/entities/proposed-adjustment-evidence.entity.ts:37', 'proposed_adjustment_evidence.storage_key', 'varchar sin longitud (inferido)', 'no', 'Evidencias de auditoría'],
    ['accounts-payable/entities/vendor-bill-attachment.entity.ts:38', 'vendor_bill_attachments.storage_key', 'varchar(500)', 'sí (sha256, línea 42)', 'Facturas de proveedor'],
    ['inventory/entities/product-image.entity.ts:37', 'product_images.storage_key', 'varchar(512)', 'sí (sha256, línea 53)', 'Fotos de productos'],
    ['organizations/entities/organization.entity.ts:130', 'organizations.logo_storage_key', 'varchar(512)', 'no', 'Logotipo'],
    ['users/entities/user.entity/user.entity.ts:67', 'users.avatar_storage_key', 'varchar(512)', 'no', 'Avatar'],
    ['inbound-mail/entities/inbound-message.entity.ts:9-15, 74', 'inbound_messages.attachments (jsonb)', 'dentro de un JSON', 'no', 'Correo entrante'],
]
page(
    '28-codigo-metadatos-de-archivos-dispersos',
    'Una sola tubería de subida, pero ocho sitios distintos guardan qué archivo es de quién',
    'La entrada está bien centralizada: todo archivo pasa por <code>UploadInspector</code> con una política por propósito '
    '(tipo real, tamaño, macros, antivirus). La salida no: cada módulo guarda su referencia al objeto con su propia columna, '
    'tipo y reglas; solo dos guardan la huella SHA-256 y ninguno el resultado del análisis. No hay un registro común donde '
    'volver a analizar, poner en cuarentena o auditar los archivos de una empresa.',
    [
        table_pane('Dónde se guarda la referencia a un archivo almacenado (apps/backend/api/src/app/…)', ['Archivo:línea', 'Columna', 'Tipo', 'Huella', 'Para'], file_refs,
                   bad=lambda row: row[3] == 'no'),
        code_pane(f'{API}/common/uploads/upload-policy.ts', [(128, 178)], hl=[133, 141, 148, 155, 163, 174, 175, 176],
                  tags={174: 'repositorio', 175: 'adjuntos de asientos', 176: 'evidencias de auditoría'}),
    ],
)

# ── 29. «Enviar» que no envía ────────────────────────────────────────────────────────────────────
page(
    '29-codigo-enviar-solo-cambia-estado',
    'La factura es el único documento que el sistema imprime o envía: «Enviar» en cotizaciones y compras solo cambia el estado',
    'Las rutas <code>POST :id/send</code> de cotizaciones, órdenes de compra y solicitudes de cotización marcan el registro como '
    'enviado; no generan un documento ni lo mandan a nadie. La factura tiene <code>pdf</code>, <code>print</code> y <code>send</code>. '
    'Hoy la generación de documentos no está dispersa porque solo existe para la factura; cuando cada módulo necesite la suya, '
    'sin un servicio común cada uno repetiría Chromium, Handlebars y sus helpers, que es el patrón que produjo H-01.',
    [
        code_pane(f'{API}/sales/controllers/quotes.controller.ts', [(68, 73)], hl=[71, 72], tags={72: 'solo marca como enviada'}),
        code_pane(f'{API}/procurement/purchase-orders.controller.ts', [(133, 139)], hl=[136], tags={136: '«Marca la orden como enviada»'}),
        code_pane(f'{API}/procurement/rfqs.service.ts', [(147, 156)], hl=[153], tags={153: 'cambia el estado y la fecha'}),
        code_pane(f'{API}/invoices/invoices.controller.ts', [(293, 301), (317, 320), (415, 423)], hl=[293, 317, 415],
                  tags={293: 'PDF', 317: 'envío', 415: 'impresión'}),
    ],
)

# ── 31. Quitar a alguien de la empresa borra su identidad global ─────────────────────────────────
fk_rows = []
for line in text_file('fks-hacia-users.txt').split('\n'):
    if not line.strip():
        continue
    rule, column, nullable = [part.strip() for part in line.split('|')]
    effect = {
        'CASCADE': 'se borra con la persona',
        'NO ACTION': 'BLOQUEA el borrado (409)',
        'SET NULL': 'queda sin autor' if nullable == 'NULL' else 'CONTRADICCIÓN: NOT NULL con SET NULL (400)',
    }.get(rule, rule)
    fk_rows.append([rule, column, nullable, effect])
flows = (text_file('usuarios-borrado-flow.txt').strip() + '\n\n' + text_file('usuarios-borrado-2-flow.txt').strip())
page(
    '31-codigo-quitar-miembro-borra-identidad',
    'H-07: «Eliminar usuario» quita a la persona de la empresa y, si no está en otra, borra su identidad',
    '<code>UsersService.remove</code> hace dos cosas de dueños distintos en una transacción: revoca la membresía y los roles de '
    'ESTA empresa (responsabilidad del inquilino) y, si la persona no pertenece a otra, borra su identidad global (responsabilidad '
    'de la plataforma). El comentario de la línea 466 da por hecho que nada más la referencia; en la base, 30 claves foráneas de '
    '30 tablas apuntan a <code>users</code>, y 10 de ellas, de otros módulos (CRM, cotizaciones, notificaciones, hojas de datos), '
    'bloquean el borrado. En vivo: con una sola notificación ya no se puede sacar a nadie de '
    'la empresa (409), salvo que pertenezca a otra empresa, y entonces sí (200); con una evidencia de auditoría la respuesta es un '
    '400 que culpa a los datos de la solicitud.',
    [
        code_pane(f'{API}/users/users.service.ts', [(436, 437), (454, 477)], hl=[455, 461, 464, 466, 467], rev=DESPUES,
                  tags={455: 'quita la membresía de ESTA empresa', 461: '…y sus roles en ella', 464: 'depende de OTRAS empresas',
                        466: 'falso: 30 claves foráneas apuntan a users', 467: 'borra la identidad global'}),
        term_pane('Reproducción en vivo (API real, empresa QA-DOCS33, datos QA-)',
                  'ts-node usuarios-borrado-33.ts && ts-node usuarios-borrado-2-33.ts', flows,
                  marks=[(r'HTTP 409', 'bad'), (r'HTTP 400', 'bad'), (r'SQLSTATE 23502', 'bad'), (r'HTTP 200', 'good')]),
        table_pane('Claves foráneas hacia users en la base de desarrollo (pg_constraint)', ['Regla', 'Columna', 'Nulabilidad', 'Efecto al borrar la identidad'],
                   fk_rows, bad=lambda row: row[0] == 'NO ACTION' or (row[0] == 'SET NULL' and row[2] == 'NOT NULL'),
                   note='15 CASCADE (sesiones, tokens, membresías: correctas, salvo <code>legal_acceptances</code>, que borra la constancia de '
                        'aceptación de los términos: verificar con un abogado local), 10 NO ACTION y 5 SET NULL, una de ellas sobre una columna NOT NULL.'),
        code_pane(f'{API}/audit/entities/proposed-adjustment-evidence.entity.ts', [(40, 47)], hl=[42], rev=DESPUES,
                  tags={42: 'nullable: false con onDelete SET NULL'}),
        code_pane(f'{API}/i18n/i18n-exception.filter.ts', [(390, 394)], hl=[391, 393], rev=DESPUES,
                  tags={391: '400: «la solicitud no es válida»', 393: '«revisa los datos»: el propietario no puede corregir nada'}),
    ],
)

# ── 32. audit/: dos responsabilidades con el mismo nombre ─────────────────────────────────────────
audit_files = [p for p in git('ls-files', f'{API}/audit').split('\n') if p and not p.endswith('.spec.ts')]
audit_listing = '\n'.join(p.replace(f'{API}/audit/', '') for p in audit_files)
audit_cycles = [c for c in medicion['ciclosDeDos'] if 'audit' in re.split(r' ↔ | \(', c)[:2]]
module_of = json.load(open(os.path.join(AUD, 'boundaries-config.json'), encoding='utf-8'))['MODULE_OF_FOLDER']
audit_split = {}
for cycle in audit_cycles:
    a, b = re.split(r' ↔ | \(', cycle)[:2]
    audit_split[b if a == 'audit' else a] = {'ajustes': 0, 'registro': 0, 'ciclo': cycle}
for path in audit_files:
    part = 'ajustes' if ('/adjustments/' in path or '/entities/proposed-adjustment' in path) else 'registro'
    for found in re.finditer(r"from\s+['\"](\.[^'\"]+)['\"]", open(os.path.join(REPO, path), encoding='utf-8').read()):
        target = os.path.relpath(os.path.normpath(os.path.join(os.path.dirname(path), found.group(1))), API).split(os.sep)[0]
        if target in audit_split:
            audit_split[target][part] += 1
audit_total = sum(v['ajustes'] + v['registro'] for v in audit_split.values())
audit_from_adjustments = sum(v['ajustes'] for v in audit_split.values())
audit_broken = sum(1 for v in audit_split.values() if v['registro'] == 0)
page(
    '32-codigo-audit-dos-responsabilidades',
    'audit/: el registro de auditoría y los ajustes del auditor externo comparten carpeta y módulo de fronteras',
    'El equipo ya separó los módulos de NestJS: <code>AuditModule</code> es el registro técnico de quién hizo qué, y '
    '<code>AuditAdjustmentsModule</code> las correcciones que un auditor externo propone a un ejercicio cerrado, que se contabilizan '
    'en el diario. El propio código dice que son «different concerns». Pero los dos siguen en la carpeta <code>audit/</code>, con sus '
    f'entidades en el mismo <code>entities/</code>, y el verificador de fronteras clasifica la carpeta entera como <code>{esc(module_of.get("audit"))}</code>. '
    f'De los {audit_total} imports de <code>audit/</code> hacia las carpetas con las que forma ciclos de dos, {audit_from_adjustments} salen del flujo de '
    f'ajustes: sacarlo de la carpeta rompe {audit_broken} de esos {len(audit_split)} ciclos.',
    [
        term_pane('Archivos de producción de audit/ (en rojo, el flujo contable del auditor externo)', f"git ls-files {API}/audit ':!*.spec.ts'", audit_listing,
                  marks=[(r'(?m)^adjustments/.*$', 'bad'), (r'(?m)^entities/proposed-adjustment.*$', 'bad')]),
        code_pane(f'{API}/audit/adjustments/audit-adjustments.module.ts', [(13, 15), (28, 53)], hl=[14, 34, 35, 45],
                  tags={14: 'correcciones contables a un ejercicio cerrado', 34: 'el propio equipo: «different concerns»', 45: 'contabiliza en el diario'}),
        code_pane(f'{API}/audit/audit.module.ts', [(10, 13), (19, 25)], hl=[11, 13, 24],
                  tags={11: 'el registro: quién hizo qué', 13: 'separado de los ajustes en el módulo, no en la carpeta', 24: 'global'}),
        table_pane('Imports de audit/ hacia cada carpeta con la que forma un ciclo de dos, según la parte que importa',
                   ['Carpeta', 'Desde los ajustes', 'Desde el registro', 'Ciclo (imports en cada sentido)', 'Sin los ajustes'],
                   [[k, v['ajustes'], v['registro'], v['ciclo'], 'el ciclo desaparece' if v['registro'] == 0 else 'el ciclo sigue'] for k, v in audit_split.items()],
                   numeric=(1, 2), bad=lambda row: row[2] == 0),
    ],
)

print('\n'.join(sorted(name for name in os.listdir(OUT) if name.endswith('.html'))))
