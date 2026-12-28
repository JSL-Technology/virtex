"""Build the corrected document platform proposal.

1. Take the proposal verbatim (the lines after `document:`, or 00-propuesta-original.txt itself) and write it as
   00-propuesta-original.txt.
2. Apply the approved changes (C1–C18) and additions (A1–A10) on the plain text. Each one replaces whole lines whose old
   text must occur exactly once, and no two may touch the same line. Notes and new lines stay next to what they correct.
3. Check in three independent ways that no original line is lost except the ones rewritten on purpose: by count, by diff
   (difflib) and against the table «Líneas de la versión original que cambiaron» of 02-cambios-y-justificacion.md.
4. Give the plain text its Markdown (headings, tables, code) and check that no word changed on the way.
5. Write 01-propuesta-corregida.md.

Usage: python3 -I generar-propuesta-corregida.py ENTRADA OUT_DIR [TRABAJO_DIR]

TRABAJO_DIR, when given, receives the corrected plain text and the table for 02, ready to paste.
"""
import difflib
import re
import sys
from collections import Counter
from pathlib import Path

src, out = Path(sys.argv[1]), Path(sys.argv[2])
work = Path(sys.argv[3]) if len(sys.argv) > 3 else None
lines = src.read_text(encoding='utf-8').split('\n')
if lines[0] == 'document:':
    lines = lines[1:]
original = '\n'.join(lines).rstrip('\n') + '\n'
(out / '00-propuesta-original.txt').write_text(original, encoding='utf-8')
rows = original.split('\n')

CHANGES = '02-cambios-y-justificacion.md'
TABLE_HEADING = '## Líneas de la versión original que cambiaron'
ADR = '../../arquitectura/adr'


def link(code):
    return f'[{"cambio" if code[0] == "C" else "adición"} {code[1:]}]({CHANGES}#{code.lower()})'


def fix(code, title, text):
    return f'> ✎ **Corrección {code} — {title}.** {text} Ver {link(code)}.'


def add(code, title, text):
    return f'> ➕ **Adición {code} — {title}.** {text} Ver {link(code)}.'


def joint(title, text):
    return f'> 🔗 **Con la API y Business Network — {title}.** {text}'


PATCHES = []


def replace(old, new):
    """Whole lines `old` (blank lines between them included) by `new`."""
    PATCHES.append((old.strip('\n') + '\n', new.strip('\n') + '\n'))


def after(anchor, *notes):
    """Keep `anchor` as it is and add `notes` under it."""
    replace(anchor, '\n\n'.join([anchor.strip('\n'), *notes]))


# ── Restos de la conversación que la generó — C18 ───────────────────────────────────────────
replace('Califica esta propuesta del 1 al 10 y justifica por que:\n', fix(
    'C18', 'Restos de la conversación',
    'La primera línea pedía calificar la propuesta: la nota está en [02](02-cambios-y-justificacion.md#la-nota). Se quitan además '
    '24 pies de imágenes de otros productos, los contadores de citas («+1», «+2», «+3») y el botón «Enviar respuestas».'))

# ── 2 Ubicación — C1 ────────────────────────────────────────────────────────────────────────
replace('''- Documentos compartidos

- Archivo histórico

CONFIGURACIÓN

Gestión de plantillas

Diseños, versiones, pruebas y publicación

- Reglas de salida documental

- Configuración de impresión

- Componentes corporativos

- Políticas de conservación

- Configuración de documentos

- Flujos de trabajo

- Ejecuciones
''', '''- Documentos compartidos

CONFIGURACIÓN › DOCUMENTOS Y ENVÍO

Diseño de documentos

Diseños, versiones, pruebas y publicación

- Qué diseño usa cada documento

- Piezas comunes: encabezado, pie y condiciones

- Conservación

''' + fix(
    'C1', 'Una sección de Ajustes, no ocho entradas de menú',
    'Decía además «Archivo histórico», «Reglas de salida documental», «Configuración de impresión», «Políticas de conservación», '
    '«Configuración de documentos», «Flujos de trabajo» y «Ejecuciones». Un documento emitido no se muda a un archivo: es un filtro de '
    '«Documentos generados». Flujos y ejecuciones ya existen en VIRTEX, para todos los procesos. Y se entra por el tipo de documento '
    '(«Factura»), que es lo que la persona busca, no por «Plantillas».'))

# ── 3.1 Catálogo — restos ───────────────────────────────────────────────────────────────────
replace('Templi — The AI-native connector for the advice workflow · Templi\n', '')
replace('Invoice V1 - Free Bootstrap 5 HTML Invoice Template\n', '')
replace('Для чого вивчати HTML\xa0— та\xa0як\xa0починати цей шлях | DOU' + '\n', '')
replace('How to Make an Invoice in Word: From a Professional Template | Envato Tuts+\n', '')
after('Importar una plantilla Permite incorporar formatos compatibles, por ejemplo DOCX, sujeto a validación y conversión o '
      'procesamiento por su motor correspondiente.\n', fix(
          'C15', 'Importar un DOCX es una etapa aparte',
          'Un DOCX no se convierte en un diseño HTML sin perder cosas: necesita su propio motor, su propio análisis de seguridad y una '
          'licencia de pago para tablas con imágenes o HTML. Se ofrece al final, para cartas y contratos, no para facturas.'))
replace('''Generate invoices with Baserow and Documint automatically

TemplateTo PDF Generation API - A Powerful Document Generation API

Getting Started with Rynko in 5 Minutes

14.20. Style and Shape MSP Invoice Layouts: Branding, Line-Item Tables, Totals, and Transforms - Nine Minds Documentation

pdf noodle - Automate PDF Generation with Ease



F1309 - Crear mi propio diseño o modelo de factura

单据设计管理 - ZQ Platform

ProTip: How to Add Fields to Your Form Templates - GoFormz

Warenwirtschaft Amicron Faktura - Das ERP für Ihr Business

Print-ready Invoice Template App - Akaunting - Worksheets Library

Documint Software Reviews, Demo & Pricing - 2026

Customize Toolbar Button Visibility in Bold Reports

Logiciel de facturation - Flexina : le logiciel de facturation électronique Peppol pour le Luxembourg
''', '')

# ── 3.3 Editor — A2, A3 ─────────────────────────────────────────────────────────────────────
after('No permitiría que el modo visual sobrescriba código avanzado que no sabe interpretar.\n', add(
    'A2', 'Los bloques que exige la autoridad no se pueden quitar',
    'Un comprobante fiscal tiene partes obligatorias: identificación de las dos partes, número y tipo, código de seguridad, QR, leyendas. '
    'Las declara el mercado (`markets/<cc>/documents.ts`), no el diseño. El editor las enseña con un candado: se pueden mover y dar '
    'estilo, no borrar ni cambiar su texto. Publicar un diseño sin ellas falla.'),
    add('A3', 'El idioma es del documento, no del diseño',
        'Un diseño sirve para todos los idiomas: sus rótulos son claves del catálogo, y los textos propios de la empresa se escriben en cada '
        f'idioma que use. El documento sale en el idioma de quien lo recibe ([ADR-0028]({ADR}/0028-idioma-por-pais.md)).'))

# ── 4.2 Tecnologías — C3, C4, C5, C15, A8 ───────────────────────────────────────────────────
replace('''Motor de variables	Nunjucks o Handlebars con configuración restrictiva
''', '''Motor de variables	Handlebars con configuración restrictiva (el que ya usa VIRTEX)
''')
replace('''PDF	Chromium aislado mediante Playwright
DOCX	Docxtemplater o motor equivalente
XLSX	ExcelJS o motor equivalente
''', '''PDF	Chromium aislado mediante Puppeteer (el que ya usa VIRTEX), en un proceso aparte
DOCX	En la última etapa; motor por decidir con su licencia a la vista
XLSX	ExcelJS (ya presente), para exportar datos en el servidor; no es una plantilla
''')
replace('''Colas	RabbitMQ o Kafka, según volumen y necesidades
''', '''Colas	BullMQ sobre Redis para los trabajos; RabbitMQ solo para los eventos entre módulos
''')
after('Estas son elecciones de arquitectura, no requisitos universales. Particularmente, evaluaría el motor DOCX y XLSX mediante pruebas de '
      'compatibilidad antes de comprometer el formato de las plantillas.\n',
      fix('C3', 'Nunjucks queda descartado',
          'Su documentación dice que «does not sandbox execution so it is not safe to run user-defined templates» '
          '([mozilla.github.io](https://mozilla.github.io/nunjucks/api.html)). Es justo lo que haría falta. Handlebars ya está en VIRTEX, no '
          'ejecuta expresiones y desde la versión 4.6 impide llegar a los prototipos '
          '([handlebarsjs.com](https://handlebarsjs.com/api-reference/runtime-options.html)).'),
      fix('C5', 'La cola de trabajos ya existe y no es RabbitMQ ni Kafka',
          f'Decía «RabbitMQ o Kafka». [ADR-0022]({ADR}/0022-rabbitmq-broker-inicial.md) ya lo decidió: un trabajo interno no es un evento de '
          'integración. Generar un PDF es un trabajo, y va por BullMQ, como el correo y los informes de IA.'),
      add('A8', 'Un PDF accesible y conservable',
          'Los PDF salen etiquetados, para que un lector de pantalla los lea (Puppeteer ya lo hace por omisión), y con su título y su idioma. '
          'Ese PDF no es PDF/A, el formato de archivo a largo plazo: si la conservación legal lo pide **[PC]**, hace falta un paso de '
          'conversión y otro de validación.'))

# ── 4.3 Contexto — C13 ──────────────────────────────────────────────────────────────────────
replace('''  "totals": {  
    "subtotal": 10000,  
    "tax": 1800,  
    "total": 11800  
  },  
''', '''  "totals": {  
    "subtotal": { "amount": "10000.00", "currency": "DOP" },  
    "tax": { "amount": "1800.00", "currency": "DOP" },  
    "total": { "amount": "11800.00", "currency": "DOP" }  
  },  
''')
after('El motor recibe exclusivamente los campos que necesita.\n', fix(
    'C13', 'Los importes viajan con su moneda y ya redondeados',
    f'Eran números sueltos. El documento ya calculó y redondeó sus importes una vez ([ADR-0030]({ADR}/0030-documento-emitido-inmutable-y-redondeo-unico.md)): '
    'el diseño los presenta y no vuelve a sumar nada. Cuántos decimales y qué separadores se usan lo decide el escritor de importes de la '
    'plataforma, el mismo para el PDF, el correo y la pantalla.'))
replace('Para la generación de PDF utilizaría procesos aislados, con contextos de ejecución independientes y sin credenciales de producción. La '
        'documentación de Playwright explica los contextos aislados y sus límites de aislamiento, pero eso por sí solo no constituye un '
        'sandbox de seguridad completo. Playwright +1\n',
        'Para la generación de PDF utilizaría procesos aislados, con contextos de ejecución independientes y sin credenciales de producción.\n\n' + fix(
            'C4', 'Puppeteer, en su propio proceso, y con el aislamiento puesto en el contenedor',
            'Citaba Playwright. VIRTEX ya genera sus PDF con Puppeteer, que controla el mismo Chromium: cambiarlo no aporta nada. Lo que sí '
            'cambia: JavaScript apagado, solo recursos incrustados (`data:`), un contexto nuevo por documento y límites de tiempo, memoria y '
            'páginas. En AWS Fargate no se puede dar a la tarea el permiso que pide el aislamiento propio de Chromium: solo admite añadir '
            '`SYS_PTRACE` ([AWS](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_KernelCapabilities.html)). Por eso el aislamiento '
            'es la tarea entera: aparte, sin secretos, sin salida a la red, sin acceso a la base y con el disco de solo lectura.'))

# ── 5.1 Modelo — C2, C8, C10 ────────────────────────────────────────────────────────────────
replace('''erDiagram  
    TENANTS ||--o{ FILES : owns  
    TENANTS ||--o{ TEMPLATES : owns  
''', '''erDiagram  
    ORGANIZATIONS ||--o{ FILES : owns  
    ORGANIZATIONS ||--o{ TEMPLATES : owns  
''')
replace('''    TENANTS {  
        uuid id PK  
        string name  
    }  
''', '''    ORGANIZATIONS {  
        uuid id PK  
        string legal_name  
    }  
''')
replace('''        uuid tenant_id FK  
        string storage_key  
''', '''        uuid organization_id FK  
        string storage_key  
''')
replace('''        string scan_status  
        bigint size  
''', '''        string scan_verdict  
        string scan_signatures  
        datetime scanned_at  
        bigint size  
''')
replace('''        uuid tenant_id FK  
        string code  
        string name  
        string document_type  
''', '''        uuid organization_id FK  
        string code  
        string name  
        string document_type  
''')
replace('''        uuid company_id  
        string document_type  
        int priority  
''', '''        uuid organization_id FK  
        uuid branch_id  
        uuid customer_id  
        string document_type  
        date valid_from  
''')
replace('Es una base inicial. Añadiría otras entidades especializadas según las funcionalidades.\n',
        'Es una base inicial. Añadiría otras entidades especializadas según las funcionalidades.\n\n' + fix(
            'C2', 'Los nombres y las llaves de VIRTEX',
            f'Decía `TENANTS`, `tenant_id` y `company_id`. En VIRTEX la empresa es `organizations`, su llave es `organization_id` y la sucursal '
            f'es `branches` ([ADR-0005]({ADR}/0005-modelo-de-tenencia.md)). No se crea otra tabla de empresas.') + '\n\n' + fix(
            'C10', 'El archivo se analiza antes de guardarlo',
            'Decía `scan_status`, que supone archivos guardados «pendientes» de analizar. En VIRTEX un archivo sin veredicto limpio no llega al '
            'almacenamiento. Lo que se guarda es el veredicto, con qué firmas se dio y cuándo, para poder repetirlo.'))

# ── 5.2 Complementarias — C11, C8 ───────────────────────────────────────────────────────────
replace('''document_access_logs	Acceso a documentos
document_audit_events	Historial de cambios y operaciones
''', '''document_deliveries	A quién se entregó, por dónde, cuándo, qué archivo y con qué resultado
''')
after('Restricciones que implementaría\n', fix(
    'C11', 'La auditoría es la de la plataforma',
    'Listaba `document_access_logs` y `document_audit_events`. VIRTEX ya registra las lecturas sensibles y los cambios en un solo sitio, '
    'sellado; una segunda auditoría habría que cruzarla con la primera. Las tablas nuevas se dan de alta en ella.'))
replace('- Un código de plantilla único por tenant y ámbito correspondiente.\n', '- Un código de plantilla único por empresa.\n')
replace('- Índices por tenant, empresa, módulo, tipo de documento y estado.\n', '- Índices por empresa, sucursal, tipo de documento y estado.\n')
replace('Si utilizas PostgreSQL, estudiaría Row-Level Security como defensa adicional para el aislamiento entre tenants. No la utilizaría como '
        'sustituto de la autorización de aplicación: ambas capas deben coincidir.\n',
        'La seguridad por fila de PostgreSQL es obligatoria en todas estas tablas. No sustituye a la autorización de la aplicación: ambas capas '
        'deben coincidir.\n\n' + fix(
            'C6', 'La seguridad por fila no se estudia: se exige',
            'Decía «estudiaría Row-Level Security como defensa adicional». En VIRTEX toda tabla de una empresa la lleva, forzada, y el CI falla '
            'si una tabla nueva no la tiene.'))

# ── 6 Ciclo de vida — C7 ────────────────────────────────────────────────────────────────────
replace('''- Draft

  La versión está siendo desarrollada y todavía no puede utilizarse en producción.

- Validation

  Se verifican estructura, variables, dependencias, formatos y permisos.

- Testing

  Se ejecutan pruebas con datos de referencia, distintos escenarios y formatos de página.

- Approval

  Si la organización exige aprobación, una persona autorizada revisa el resultado.

- Published

  Se crea una publicación inmutable y se permite utilizar la versión.

- Superseded / Archived

  Se conserva el historial. Ya no se asigna a documentos nuevos, salvo una operación de recuperación autorizada.
''', '''- Borrador

  La versión está siendo desarrollada y todavía no puede utilizarse en producción.

- Publicada

  Se crea una publicación inmutable y se permite utilizar la versión. Para llegar aquí tiene que pasar tres comprobaciones:

  Validación. Se verifican estructura, variables, dependencias, formatos y permisos.

  Prueba. Se ejecutan pruebas con datos de referencia, distintos escenarios y formatos de página.

  Aprobación. Si la organización exige aprobación, una persona autorizada revisa el resultado.

- Archivada

  Se conserva el historial. Ya no se asigna a documentos nuevos, salvo una operación de recuperación autorizada.

''' + fix(
    'C7', 'Tres estados y tres comprobaciones, no seis estados',
    'Validar y probar son condiciones para publicar, no sitios donde un diseño se queda esperando a que alguien lo empuje. La aprobación, '
    f'cuando la empresa la exige, la lleva el motor de procesos de VIRTEX ([ADR-0031]({ADR}/0031-un-solo-motor-de-procesos.md)), no uno propio.'))

# ── 7 Reglas — C8, C9, A4, A6 ───────────────────────────────────────────────────────────────
replace('''- Tipo: Factura de venta

- País: República Dominicana

- Empresa: Empresa A

ENTONCES

Factura nacional

Regla 2 — Exportaciones

SI

- Tipo: Factura de venta

- Cliente internacional

ENTONCES

Factura internacional
''', '''- Tipo: Factura de venta

- Empresa: Empresa A

ENTONCES

Factura nacional

Regla 2 — Exportaciones

SI

- Tipo: Factura de exportación

ENTONCES

Factura internacional

''' + fix(
    'C9', 'Lo fiscal no lo decide una regla de la empresa',
    'Las condiciones eran «País: República Dominicana» y «Cliente internacional». El país es de la empresa y no cambia de una factura a otra. '
    'Y que una venta sea exportación lo dice su tipo de comprobante, con las reglas del mercado: una regla suelta podría dar a una exportación '
    'el papel de una venta local.'))
replace('''El motor debe resolver conflictos mediante una política explícita de prioridad y especificidad.
''', '''El motor debe resolver conflictos mediante una política explícita de especificidad.
''')
replace('''- Asignación específica de empresa + sucursal + tipo de documento.

- Asignación específica de empresa + tipo de documento.

- Asignación general del tenant + tipo de documento.

- Plantilla estándar del ERP.
''', '''- Asignación para un cliente + tipo de documento.

- Asignación específica de empresa + sucursal + tipo de documento.

- Asignación específica de empresa + tipo de documento.

- Plantilla estándar del ERP.
''')
after('No permitiría reglas ambiguas. Si dos reglas de igual prioridad coinciden y no existe una resolución determinista, la configuración debe '
      'considerarse inválida.\n', fix(
          'C8', 'Una lista ordenada de casos, no reglas libres con prioridad',
          'Había un número de prioridad y un nivel «general del tenant». Con esta lista cerrada, la ambigüedad no se detecta: no se puede '
          'escribir, porque una restricción de la base impide dos asignaciones para el mismo caso y la misma fecha. SAP llegó a sus tablas de '
          'decisión ([SAP Learning](https://learning.sap.com/courses/customizing-output-control-in-sap-s-4hana-sales/determining-output-parameters)) '
          'para empresas con miles de combinaciones; si un cliente las necesita, se añade un caso a la lista. Un diseño compartido por varias '
          'empresas del mismo dueño se copia de una a otra.'))
replace('Correo electrónico	PDF + email\n', 'Correo electrónico	PDF + correo, con su propio diseño\n')
after('Esto se inspira en el enfoque de Output Management de SAP, pero lo implementaría de manera desacoplada de la generación visual.\n',
      add('A4', 'Los correos son una familia más',
          'VIRTEX tiene 17 plantillas de correo con su propio motor. Pasan al mismo sitio, con las mismas versiones, variables y pruebas. Las de '
          'seguridad (código de acceso, cambio de contraseña) no se pueden editar.'),
      add('A6', 'Cada entrega queda escrita',
          'Hoy, enviar una factura no deja nada: ni a quién, ni cuándo, ni qué archivo. Cada entrega guarda destinatario, canal, momento, archivo '
          'exacto y resultado, y se ve en el propio documento.'))

# ── 8 Seguridad — C10, A7 ───────────────────────────────────────────────────────────────────
replace('''Cuarentena

Antivirus + análisis de contenido

Validado

Puede continuar

Rechazado

Permanece aislado

Además, un error del antivirus debe producir scan_failed, nunca clean.
''', '''Antivirus + análisis de contenido, antes de guardar

Validado

Se guarda, con su veredicto

Rechazado, o sin veredicto

No se guarda

Además, un error del antivirus nunca equivale a limpio: se le pide a la persona que lo intente de nuevo.
''')
after('No aplicaría Object Lock indiscriminadamente a todos los archivos: las políticas de conservación deben responder a los requisitos legales y '
      'operativos de cada tipo documental.\n', add(
          'A7', 'Conservar tiene un final',
          'Object Lock en modo «compliance» no lo puede quitar nadie, ni la cuenta raíz, hasta que venza '
          '([AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)). Por eso va en un depósito aparte, solo para '
          'comprobantes emitidos y con el plazo del mercado (diez años en RD **[PC]**). Un recibo de nómina o un contrato tienen datos '
          'personales: se conservan lo que diga la ley y después se borran, así que ahí no se usa ese modo. Subir el plazo es fácil; bajarlo, imposible.'))

# ── 9 Infraestructura — C5 ──────────────────────────────────────────────────────────────────
replace('''- Se publica un evento.

- Un worker toma el trabajo.
''', '''- El trabajo entra en la cola cuando la transacción de Ventas se confirma, no antes.

- Un worker toma el trabajo.
''')
replace('Implementaría OpenTelemetry para correlacionar logs, métricas y trazas entre los módulos, colas y workers. OpenTelemetry +2\n',
        'Implementaría OpenTelemetry para correlacionar logs, métricas y trazas entre los módulos, colas y workers.\n')

# ── 10 Integración — C12, A5, A9 ────────────────────────────────────────────────────────────
replace('''Un módulo debería poder solicitar algo conceptualmente parecido a:

POST /api/v1/document-generations
''', add(
    'A9', 'Cada módulo declara su documento en un solo sitio',
    'Tipo, variables con su nombre y su ejemplo, permiso para verlo, partes obligatorias según el mercado y casos de prueba. Se declara en '
    '`contracts/`, y con eso el diseño, la vista previa, la impresión, el envío y el historial funcionan sin escribir nada más. Un tipo '
    'sin declarar no compila.') + '\n\n' + add(
    'A5', 'El tiquete de caja entra en el catálogo y sale por otra puerta',
    'La caja imprime sin conexión en una impresora térmica: no puede esperar a un Chromium en un servidor. Comparte el catálogo de variables y '
    'los bloques obligatorios; su diseño se descarga con la configuración de la terminal y lo dibuja la propia caja.') + '''

Dentro del monolito, un módulo pide su documento por un puerto, no por HTTP, y con algo conceptualmente parecido a:

''')
after('El servicio resuelve la plantilla, obtiene los datos autorizados, genera el documento y devuelve un identificador del trabajo.\n', fix(
    'C12', 'Un puerto interno y la ruta de cada documento, no una ruta para todos',
    'Proponía `POST /api/v1/document-generations` con el tipo y el identificador dentro. Esa ruta no podría declarar qué permiso pide, y en '
    'VIRTEX toda ruta lo declara: quien la llame con `payroll.payslip` tendría que ser detenido por código escrito a mano. Se quedan las rutas '
    'que ya existen, una por documento y cada una con su permiso (`GET /invoices/:id/pdf`, `POST /invoices/:id/send`), y todas usan el mismo puerto.'),
    joint('documentos por API',
          'Una aplicación externa descarga el archivo emitido y recibe el aviso de que está listo por los webhooks de la '
          '[API Platform](../api-platform/README.md). No puede pedir un diseño distinto del asignado.'))

# ── 11 Documento emitido — A1 ───────────────────────────────────────────────────────────────
after('No debe regenerarlo con la versión 4.\n', add(
    'A1', 'Las dos partes se guardan al emitir, en el propio documento',
    'Guardar el PDF no basta. Hoy la factura guarda al cliente como era, pero lee a la empresa como es: se cambió la dirección y una factura '
    'de hace ocho días salió con la nueva ([SD-05](../../auditorias/2026-12-28-auditoria-conceptos-sin-dueno/01-hallazgos.md#sd-05)). Ningún '
    'documento guarda al emisor. La instantánea va en la misma transacción que emite, antes de cualquier PDF; de ella salen el archivo, el correo y '
    'la reconstrucción de lo que se emitió antes de este cambio.'))
after('- Registro de auditoría.\n', joint(
    'el archivo que se intercambia',
    'Lo que se envía por [Business Network](../business-network/README.md) es este archivo, con esta huella, y no uno generado aparte.'))

# ── 12 Objetivos — C14 ──────────────────────────────────────────────────────────────────────
replace('''Pérdida de documentos confirmados	RPO cercano a cero
Recuperación ante desastre	RTO inferior a 1 hora
''', '''Pérdida de documentos confirmados	RPO ≤ 5 minutos, y ninguno que no se pueda reconstruir
Recuperación ante desastre	RTO ≤ 60 minutos
''')
after('Establecería pruebas de carga, recuperación, aislamiento, penetración y regresión visual antes de considerar el sistema listo para '
      'producción.\n', fix(
          'C14', 'Los objetivos son los de la plataforma',
          f'Pedía un RPO «cercano a cero» solo para los documentos. [ADR-0016]({ADR}/0016-confiabilidad-y-observabilidad.md) fija 99.95 %, cinco '
          'minutos y sesenta para los servicios críticos, y un archivo no puede ser más seguro que la base que lo nombra. Lo que sí se garantiza: '
          'con la instantánea y la versión del diseño, un archivo perdido se vuelve a producir igual.'))

# ── 13 Plan — C16 ───────────────────────────────────────────────────────────────────────────
replace('''1	Arquitectura documental y almacenamiento	Crítica
2	Gestión de plantillas y versiones	Crítica
3	Motor HTML/CSS y PDF	Crítica
4	Catálogo de variables	Crítica
5	Asignación y reglas de salida	Alta
6	Seguridad, auditoría y retención	Crítica
7	Editor visual	Alta
8	Procesamiento masivo	Alta
9	DOCX y XLSX	Media
10	Automatizaciones e integraciones avanzadas	Media
''', '''1	Instantánea de las dos partes al emitir	Crítica
2	Registro único de archivos, con veredicto y huella	Crítica
3	Generador aislado, en su proceso, y un solo sitio que genera	Crítica
4	Archivo final de lo emitido, entregas y conservación	Crítica
5	Los documentos que faltan: cotización, orden, solicitud, recibo, estado de cuenta, nómina, retención	Crítica
6	Catálogo de variables, diseños con versiones, pruebas y publicación	Alta
7	Asignación y correos	Alta
8	Procesamiento masivo	Alta
9	Editor visual	Según la decisión 1
10	DOCX y automatizaciones avanzadas	Media

''' + fix(
    'C16', 'Primero lo que ya está mal, después lo nuevo',
    'Empezaba por la gestión de plantillas. Las etapas 1 a 5 corrigen defectos de hoy y no necesitan que nadie diseñe nada. Las plantillas de una '
    'empresa solo se aceptan cuando el generador está aislado: antes sería abrir la puerta y poner la cerradura después.'))

# ── 14 Stack — C4, C5, restos ───────────────────────────────────────────────────────────────
replace('Homepage | DAO Systems Latino América\n', '')
replace('S3 | mbedded.ninja\n', '')
replace('''Playwright Logo PNG Vector (SVG) Free Download

Chromium + Playwright
''', 'Chromium + Puppeteer\n')
replace('''Best practices for running RabbitMQ in OpenStack

RabbitMQ

Procesamiento asíncrono y colas

AI-Discovered Flaw: Redis Flaw (CVE-2025-62507) Allows Remote Code Execution via Stack Buffer Overflow

Redis

Caché, coordinación y límites de frecuencia

Opentelemetry Logo PNG Vectors Free Download
''', '''BullMQ

Procesamiento asíncrono y colas

RabbitMQ, por la bandeja de salida

Eventos entre módulos

Redis

Caché, coordinación y límites de frecuencia
''')
replace('PaperMC/Velocity - k8s 中文文档\n', '')
replace('''Kubernetes

Orquestación y escalado de workers cuando la escala lo justifique
''', f'''Amazon ECS

Orquestación y escalado de los workers ([ADR-0020]({ADR}/0020-aws-proveedor-cloud.md)); Kubernetes necesitaría su propia decisión
''')

# ── 15 Implementación actual — C17 ──────────────────────────────────────────────────────────
after('La interfaz del repositorio debe ser sencilla. No debe convertirse en el centro de configuración de toda la plataforma documental.\n', fix(
    'C17', 'Lo que ya está marcado no se tira',
    'La tabla elimina el selector «No es plantilla» y no dice qué pasa con lo ya marcado. Cada archivo etiquetado se ofrece a la empresa '
    'como borrador de un diseño; si no lo quiere, queda como un archivo normal. La carpeta «Plantillas» se queda, como una carpeta cualquiera, y '
    'nadie la vuelve a crear.'))

# ── 16 Principios — A10 ─────────────────────────────────────────────────────────────────────
after('- Todos los procesos importantes son auditables y observables.\n', add(
    'A10', 'Los principios que se pueden comprobar, se comprueban',
    'Un verificador impide que otro módulo importe Handlebars, Puppeteer o ExcelJS; otro, que una pantalla arme un documento; y una prueba emite cada '
    'tipo de documento, cambia la empresa y el tercero, lo vuelve a pedir y exige el mismo archivo, byte por byte.'))

# ── 17 Preguntas — C18 ──────────────────────────────────────────────────────────────────────
replace('Enviar respuestas\n', fix(
    'C18', 'Tres de las cuatro preguntas ya tienen respuesta',
    f'VIRTEX es un monolito modular ([ADR-0003]({ADR}/0003-monolito-modular.md)), en Node.js y TypeScript, y un SaaS para varias empresas '
    f'([ADR-0005]({ADR}/0005-modelo-de-tenencia.md)). La cuarta, cuánta personalización ofrecer, es del responsable del producto: está en el '
    '[análisis](03-analisis-inicial.md#7-la-decisión-que-necesito-de-ti).'))

# The sentences that end in a counter of quoted sources keep everything but the counter.
for number, row in enumerate(rows):
    counter = re.search(r' (?:OWASP Cheat Sheet Series|Amazon Simple Storage Service|OpenTelemetry|Playwright) \+\d$', row)
    if counter:
        if not any(row in p[0].split('\n') for p in PATCHES):
            replace(row, row[:counter.start()])

# ── Apply ───────────────────────────────────────────────────────────────────────────────────
spans = []
for old, new in PATCHES:
    found = [m.start() for m in re.finditer(re.escape('\n' + old), '\n' + original)]
    if len(found) != 1:
        raise SystemExit(f'el texto debe aparecer una sola vez y aparece {len(found)}: {old[:90]!r}')
    spans.append((found[0], found[0] + len(old), old, new))
spans.sort()
for (_, end, old, _), (start, *_rest) in zip(spans, spans[1:]):
    if start < end:
        raise SystemExit(f'dos cambios tocan la misma línea: {old[:90]!r}')
pieces, position, rewritten = [], 0, []
for start, end, old, new in spans:
    pieces += [original[position:start], new if new.strip('\n') else '']
    position = end
    first = original.count('\n', 0, start) + 1
    kept = Counter(line for line in new.split('\n') if line.strip())
    for offset, line in enumerate(old.split('\n')[:-1]):
        if not line.strip():
            continue
        if kept[line]:
            kept[line] -= 1
        else:
            rewritten.append((first + offset, line))
pieces.append(original[position:])
text = ''.join(pieces)
print(f'{len(PATCHES)} reemplazos aplicados')
print(f'líneas reescritas a propósito: {len(rewritten)}')


def nonblank(lines_):
    return Counter(line for line in lines_ if line.strip())


# Check 1, by count.
expected = nonblank(rows)
for old, new in PATCHES:
    expected.subtract(nonblank(old.split('\n')))
    expected.update(nonblank(new.split('\n')))
if +expected != nonblank(text.split('\n')):
    raise SystemExit('comprobación por recuento: el resultado no es el original con los reemplazos')
if +(nonblank(rows) - nonblank(text.split('\n')) - Counter(line for _, line in rewritten)):
    raise SystemExit('comprobación por recuento: hay líneas originales perdidas')
print('comprobación por recuento: ok')

# Check 2, by diff: what a line-by-line comparison cannot match is among the rewritten lines.
before, now = [r for r in rows if r.strip()], [r for r in text.split('\n') if r.strip()]
unmatched = Counter()
for tag, i1, i2, _, _ in difflib.SequenceMatcher(None, before, now, autojunk=False).get_opcodes():
    if tag in ('replace', 'delete'):
        unmatched.update(before[i1:i2])
if unmatched != Counter(line for _, line in rewritten):
    raise SystemExit(f'comprobación por diff: no coincide. {list((unmatched - Counter(l for _, l in rewritten)).elements())[:5]} '
                     f'{list((Counter(l for _, l in rewritten) - unmatched).elements())[:5]}')
print('comprobación por diff: ok')

SECTIONS = [
    '1. Arquitectura funcional: separación de responsabilidades', '2. Ubicación de los módulos en la interfaz',
    '3. Gestión de plantillas: funcionalidad completa', '4. Motor de plantillas: arquitectura técnica', '5. Modelo de datos empresarial',
    '6. Versionado, publicación y control de calidad', '7. Output Management: el sistema inteligente de asignación', '8. Seguridad empresarial',
    '9. Arquitectura de infraestructura y escalabilidad', '10. Integración con todos los módulos del ERP',
    '11. Integridad y conservación de documentos emitidos', '12. Requisitos de calidad y objetivos operativos', '13. Plan de implementación',
    '14. Decisiones tecnológicas que tomaría', '15. Qué haría con tu implementación actual',
    '16. Mi recomendación definitiva: qué construiría realmente', '17. Antes de convertir esta propuesta en una especificación de implementación']
SUBHEADS = {
    'Estructura del ERP', 'Modo visual', 'Modo avanzado', 'Ciclo de vida', 'Pruebas automatizadas', 'Manifiesto de versión', 'Ejemplo de reglas',
    'También permitiría configurar canales', 'Arquitectura de despliegue', '¿Por qué procesamiento asíncrono?', 'Observabilidad',
    'Restricciones que implementaría', 'Stack tecnológico recomendado', 'Referencias técnicas fundamentales', 'Reglas de salida documental',
    'Regla 1 — Facturación nacional', 'Regla 2 — Exportaciones', 'Regla 3 — Preferencia empresarial'}
missing = [s for s in SECTIONS if s not in rows] + [s for s in SUBHEADS if s not in rows]
if missing:
    raise SystemExit(f'títulos que no están en el original: {missing}')


def section_of(number):
    current = 'Inicio'
    for row in rows[:number]:
        if row in SECTIONS or re.match(r'^\d+\.\d+ \S', row):
            current = row
    return current


def cell(line):
    shown = line.strip().replace('|', '\\|').replace('\t', ' · ')
    return f'`` {shown} ``' if '`' in shown else f'`{shown}`'


table = ['| Línea en 00 | Sección | Texto original |', '|---:|---|---|']
table += [f'| {n} | {section_of(n)} | {cell(line)} |' for n, line in sorted(rewritten)]


# ── Markdown ────────────────────────────────────────────────────────────────────────────────
def markdown(plain):
    source, result, i = plain.split('\n'), [], 0
    while i < len(source):
        row = source[i]
        if row == 'Propuesta de arquitectura empresarial para el sistema de plantillas de tu ERP':
            result.append(f'**{row}**')
        elif row in SECTIONS:
            result.append(f'## {row}')
        elif re.match(r'^\d+\.\d+ \S', row):
            result.append(f'### {row}')
        elif row in SUBHEADS:
            result.append(f'#### {row}')
        elif '\t' in row:
            block = []
            while i < len(source) and ('\t' in source[i] or (not source[i].strip() and i + 1 < len(source) and '\t' in source[i + 1])):
                if source[i].strip():
                    block.append([c.strip().replace('|', '\\|') for c in source[i].split('\t')])
                i += 1
            result += ['| ' + ' | '.join(block[0]) + ' |', '|' + '---|' * len(block[0])]
            result += ['| ' + ' | '.join(r) + ' |' for r in block[1:]]
            continue
        elif row.strip() in ('{', 'erDiagram'):
            language = 'json' if row.strip() == '{' else 'mermaid'
            result += ['```' + language, row.rstrip()]
            i += 1
            depth = 1
            while i < len(source) and (depth if language == 'json' else source[i].strip() and not source[i].startswith('Es una base') or not source[i].strip()):
                if language == 'json':
                    depth += source[i].count('{') - source[i].count('}')
                    depth += source[i].count('[') * 0
                if source[i].startswith('Es una base'):
                    break
                result.append(source[i].rstrip())
                i += 1
                if language == 'json' and depth == 0:
                    break
            while result[-1] == '':
                result.pop()
            result += ['```', '']
            continue
        else:
            result.append(row.rstrip())
        i += 1
    return re.sub(r'\n{3,}', '\n\n', '\n'.join(result))


body = markdown(text)
def words(value):
    """The words, without what gives them shape: heading marks, bold, table bars and rules, code fences."""
    value = re.sub(r'^```\w*$|^\|(?:---\|)+$', ' ', value, flags=re.M)
    return re.findall(r'\w+', value)
if words(body) != words(text):
    before, now = words(text), words(body)
    where = next((n for n, (a, b) in enumerate(zip(before, now)) if a != b), min(len(before), len(now)))
    raise SystemExit(f'el formato cambió el texto: {before[where - 4:where + 5]} → {now[where - 4:where + 5]}')
print('comprobación del formato: ok')

if work:
    (work / 'propuesta-corregida.txt').write_text(text, encoding='utf-8')
    (work / 'tabla-lineas-cambiadas.md').write_text('\n'.join(table) + '\n', encoding='utf-8')

# Check 3, against 02.
changes_doc = out / CHANGES
if changes_doc.exists():
    doc = changes_doc.read_text(encoding='utf-8').split('\n')
    if TABLE_HEADING not in doc:
        raise SystemExit(f'{CHANGES}: falta la sección «{TABLE_HEADING[3:]}»')
    start = doc.index(TABLE_HEADING) + 1
    end = next((i for i in range(start, len(doc)) if doc[i].startswith('## ')), len(doc))
    if [row for row in doc[start:end] if row.startswith('|')] != table:
        raise SystemExit(f'{CHANGES}: la tabla no coincide con las líneas reescritas')
    print(f'tabla de {CHANGES}: ok')
else:
    print(f'tabla de {CHANGES}: el documento todavía no existe')

codes = set(re.findall(r'\*\*(?:Corrección|Adición) ([CA]\d+)', body))
if codes != {f'C{n}' for n in range(1, 19)} | {f'A{n}' for n in range(1, 11)}:
    raise SystemExit(f'faltan cambios o adiciones en el texto: {sorted(codes)}')
header = (
    '# Plataforma documental — propuesta corregida\n\n'
    f'**Estado:** `planned` · Propuesta · 2026-12-28 · Decisión registrada en [ADR-0048]({ADR}/0048-plataforma-documental.md) (propuesta).\n\n'
    'Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir nada, con 18 cambios y 10 '
    'adiciones aplicados en su sitio. Cada uno queda marcado:\n\n'
    '- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.\n'
    '- **➕ Adición An**: algo que la propuesta no tenía.\n'
    '- **🔗**: dónde se une con la API Platform y con Business Network.\n\n'
    f'La justificación completa está en [02-cambios-y-justificacion.md]({CHANGES}), con la lista de las {len(rewritten)} líneas del original que '
    'cambiaron. La propuesta venía en texto plano: aquí se le dan títulos, tablas y bloques de código, sin tocar una palabra.\n\n'
    '**[PC]** marca lo que hay que verificar con contador o abogado local.\n\n---\n\n')
(out / '01-propuesta-corregida.md').write_text(header + body.strip('\n') + '\n', encoding='utf-8')
print('ok')
