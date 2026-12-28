"""Build the corrected VIRTEX API Platform proposal.

1. Take the proposal verbatim — from the message as it was pasted (the lines after `document:` up
   to the closing tag) or from 00-propuesta-original.txt itself — and write it as
   00-propuesta-original.txt.
2. Apply the approved changes (C1–C14) and additions (A1–A11). Each one replaces whole lines of the
   original; its old text must occur exactly once in the original, and no two replacements may
   touch the same line. Nothing is moved: notes and new lines are added next to what they correct.
3. Check, in three independent ways, that no original line is lost except the ones rewritten on
   purpose:
   - by count: every line of the result is the original minus what each replacement took out plus
     what it put in, line by line and counting repeats;
   - by diff: a line-by-line comparison of the original with the result (difflib) must find
     exactly the lines rewritten on purpose, no more and no fewer;
   - against 02: when 02-cambios-y-justificacion.md exists, its table «Líneas de la versión
     original que cambiaron» must list exactly those lines, with their number, section and text.
4. Write 01-propuesta-corregida.md: a header and the corrected text. The proposal already came in
   Markdown, so its format is not touched.

Usage: python3 -I generar-propuesta-corregida.py ENTRADA OUT_DIR [TRABAJO_DIR]

ENTRADA is the pasted message or 00-propuesta-original.txt. TRABAJO_DIR, when given, receives the
corrected text, the lines rewritten on purpose and the table for 02, ready to paste.
"""
import difflib
import re
import sys
from collections import Counter
from pathlib import Path

src, out = Path(sys.argv[1]), Path(sys.argv[2])
work = Path(sys.argv[3]) if len(sys.argv) > 3 else None
lines = src.read_text(encoding='utf-8').split('\n')
if 'document:' in lines:
    # The message as it was pasted: the proposal runs from `document:` to the closing tag.
    start = lines.index('document:') + 1
    end = next(i for i, line in enumerate(lines) if line.startswith('</pasted_content'))
    original = '\n'.join(lines[start:end]).rstrip('\n') + '\n'
else:
    # 00-propuesta-original.txt itself.
    original = '\n'.join(lines).rstrip('\n') + '\n'
(out / '00-propuesta-original.txt').write_text(original, encoding='utf-8')

CHANGES = '02-cambios-y-justificacion.md'
TABLE_HEADING = '## Líneas de la versión original que cambiaron'
ADR = '../../arquitectura/adr/0033-virtex-api-platform.md'
JOINT_PLAN = '../implantacion-conjunta-api-y-business-network.md'


def change_label(code):
    kind = 'cambio' if code.startswith('C') else 'adición'
    return f'{kind} {code[1:]}'


def fix(code, title, text):
    return f'> ✎ **Corrección {code} — {title}.** {text} Ver [{change_label(code)}]({CHANGES}).'


def add(code, title, text):
    return f'> ➕ **Adición {code} — {title}.** {text} Ver [{change_label(code)}]({CHANGES}).'


def several(codes, title, text):
    labels = ', '.join(f'[{change_label(code)}]({CHANGES})' for code in codes)
    names = ', '.join(codes[:-1]) + f' y {codes[-1]}'
    return f'> ✎ **Correcciones {names} — {title}.** {text} Ver {labels}.'


PATCHES = []


def patch(old, new):
    PATCHES.append((old, new))


def after(anchor, *blocks):
    """Keep ANCHOR and add BLOCKS after it, each separated by a blank line."""
    patch(anchor, anchor + '\n' + '\n\n'.join(blocks) + '\n')


def before(anchor, *blocks):
    """Add BLOCKS before ANCHOR, each separated by a blank line, and keep ANCHOR."""
    patch(anchor, '\n\n'.join(blocks) + '\n\n' + anchor)


def replace(old, new, *blocks):
    """Replace OLD with NEW and add BLOCKS after it."""
    patch(old, new + ('\n' + '\n\n'.join(blocks) + '\n' if blocks else ''))


def short_c4(was, why='La razón está en 2.1.'):
    return fix('C4', 'dirección pública', f'Decía {was}. {why}')


# ── Inicio — C14 ────────────────────────────────────────────────────────────────────────────
replace(
    'Procesó durante 1m 8s\n\n### Propuesta integral: API pública de VIRTEX\n\n'
    'Arquitectura empresarial · API Platform · SaaS · Seguridad · Integraciones · Developer Experience\n',
    '### Propuesta integral: API pública de VIRTEX\n\n'
    'Arquitectura empresarial · API Platform · SaaS · Seguridad · Integraciones · Developer Experience\n',
    fix('C14', 'restos de la conversación',
        'Se quitaron los restos de la conversación en la que se generó la propuesta, que no son parte de ella: '
        'la línea «Procesó durante 1m 8s» del principio; las 11 imágenes de referencia, enlaces a `images.openai.com` '
        'con capturas de productos de terceros que no muestran VIRTEX; las citas «+1» que dejó el buscador, cambiadas '
        'por el enlace a la fuente oficial en 8.2, 13 y 14.4; y la etiqueta del botón «Enviar diagnóstico técnico» del '
        'formulario de la sección 23, donde ahora están las respuestas. Las líneas exactas están en la tabla del final de 02.'),
)

# ── 1 Visión general — C1 y C2 ──────────────────────────────────────────────────────────────
after(
    'API Management\n\nVersiones · Cuotas · Keys\n',
    fix('C1', 'API Gateway y API Management',
        'En VIRTEX estas dos cajas no son un producto aparte. Lo que se hace sin saber quién llama (TLS, WAF, DDoS, '
        'límites de tamaño, límites de frecuencia gruesos y el enrutamiento a la celda de la empresa) lo hace el borde '
        'de AWS: CloudFront y AWS WAF (ADR-0020). Lo que exige saberlo (credenciales, alcances, políticas, cuotas por '
        'instalación y plan, versiones y claves) lo hace el módulo de la API pública dentro del monolito, con la '
        'función única de autorización (ADR-0007). Se mantienen todas las funciones; cambia dónde viven. Detalle en 3.1 y 3.3.'),
)
after(
    'Event Platform\n\nEventos · Webhooks · Colas\n',
    fix('C2', 'plataforma de eventos',
        'La plataforma de eventos de VIRTEX es la bandeja de salida (outbox) y la de entrada (inbox) con RabbitMQ '
        '(Amazon MQ) detrás del puerto `MessageBus` (ADR-0009 y ADR-0022), con entrega al menos una vez; Kafka solo '
        'entra con un ADR nuevo. Hoy los 19 eventos de negocio declarados en `contracts/business-events/` se emiten '
        'dentro del proceso después del commit, sin bandeja de salida, y el propio código advierte que si el proceso cae '
        'entre el commit y el envío el efecto se '
        'pierde (`shared/after-commit/after-commit.service.ts`). Por eso la bandeja de salida (entregable 1.6 de la '
        'hoja de ruta) va antes que los webhooks públicos (17).'),
)

# ── 2.1 Empresas — C4 ───────────────────────────────────────────────────────────────────────
replace(
    '```http\nGET /api/v1/organizations\nGET /api/v1/branches\nGET /api/v1/warehouses\n'
    'GET /api/v1/settings/currencies\nGET /api/v1/settings/taxes\n```\n',
    '```http\nGET /v1/organization\nGET /v1/companies\nGET /v1/branches\nGET /v1/warehouses\n'
    'GET /v1/settings/currencies\nGET /v1/settings/taxes\n```\n',
    fix('C4', 'una dirección pública y los nombres de VIRTEX',
        'Decía `GET /api/v1/organizations` y el resto bajo `/api/v1`. La API pública tiene su propia dirección, '
        '`https://api.virtex.com/v1/...`, la misma que esta propuesta usa desde 6.1. La sirve un proceso aparte de la '
        'misma imagen, sin cookies, con CORS sin credenciales y con sus propias reglas de WAF y sus límites. El '
        'subdominio `api.` se añade a la tabla de subdominios del capítulo 08 cuando se acepte ADR-0033, y lo confirma '
        'el responsable del producto, que es quien decide los subdominios (ADR-0014). `/api/v1` '
        'sigue siendo la API interna de las aplicaciones de VIRTEX, cuyas rutas tienen nombres pensados para sus '
        'pantallas: los productos están en `/api/v1/inventory` y los almacenes en `/api/v1/wms/warehouses`. Por eso la '
        'API pública es un contrato propio, con controladores propios que llaman a los mismos servicios de negocio, como '
        'pide la sección 3. Y en VIRTEX la organización es el suscriptor y la empresa es la entidad legal (ADR-0005): '
        '`GET /v1/organization` devuelve el suscriptor dueño de la instalación y `GET /v1/companies`, las empresas que '
        'la instalación tiene concedidas.'),
)

# ── 2.2 Productos — C4 ──────────────────────────────────────────────────────────────────────
replace(
    '```http\nGET    /api/v1/products\nGET    /api/v1/products/{id}\nPOST   /api/v1/products\n'
    'PATCH  /api/v1/products/{id}\nDELETE /api/v1/products/{id}\n```\n',
    '```http\nGET    /v1/products\nGET    /v1/products/{id}\nPOST   /v1/products\n'
    'PATCH  /v1/products/{id}\nDELETE /v1/products/{id}\n```\n',
    short_c4('`/api/v1/products`'),
)

# ── 2.3 Inventario — C4 y A4 ────────────────────────────────────────────────────────────────
replace(
    '```http\nGET /api/v1/inventory/stock\nGET /api/v1/inventory/availability\nGET /api/v1/inventory/movements\n'
    'POST /api/v1/inventory/adjustments\nPOST /api/v1/inventory/transfers\n```\n',
    '```http\nGET /v1/inventory/stock\nGET /v1/inventory/availability\nGET /v1/inventory/movements\n'
    'POST /v1/inventory/adjustments\nPOST /v1/inventory/transfers\n```\n',
    short_c4('`/api/v1/inventory/...`'),
)
after(
    'Además, recomiendo un libro de movimientos de inventario inmutable, con correcciones mediante movimientos compensatorios.\n',
    add('A4', 'el libro de inventario que ya existe',
        'Ese libro ya existe: `stock_movements` es un kárdex por tipo (apertura, recepción y devolución de compra, '
        'despacho y devolución de venta, ajuste, revaluación, traslados y producción) que guarda la cantidad con signo, '
        'el costo, el documento de origen y, cuando corrige, el documento al que revierte. La aplicación nunca lo '
        'modifica, pero la base de datos todavía no lo impide: el libro mayor, la auditoría y los documentos emitidos ya '
        'tienen disparadores que rechazan cambios (migraciones `LedgerImmutabilityHardening`, `AuditLogAppendOnly` e '
        '`IssuedInvoiceSnapshotImmutable`) y `stock_movements` no; hay que añadírselo. La cantidad anterior y la '
        'resultante salen del propio libro (la suma de los movimientos anteriores), y el usuario o la integración '
        'responsable queda en la auditoría con su tipo de actor (7.4). La API escribe inventario solo a través de los '
        'servicios que crean esos movimientos.'),
)

# ── 2.4 Ventas — C4 y C13 ───────────────────────────────────────────────────────────────────
replace(
    '```http\nGET  /api/v1/sales\nPOST /api/v1/sales\nGET  /api/v1/sales/{id}\nPOST /api/v1/sales/{id}/returns\n'
    'GET  /api/v1/orders\nPOST /api/v1/orders\n```\n',
    '```http\nGET  /v1/quotes\nPOST /v1/quotes\nGET  /v1/invoices\nPOST /v1/invoices\nGET  /v1/invoices/{id}\n'
    'POST /v1/invoices/{id}/issue\nPOST /v1/invoices/{id}/credit-note\nGET  /v1/orders\nPOST /v1/orders\n```\n',
    fix('C4', 'la venta confirmada es la factura',
        'Decía `GET /api/v1/sales`, `POST /api/v1/sales`, `GET /api/v1/sales/{id}` y `POST /api/v1/sales/{id}/returns`. '
        'En VIRTEX la venta confirmada es la factura. Se crea como borrador, sin número fiscal ni asiento; al emitirla '
        '(`issue`) recibe su comprobante y se contabiliza; y se corrige o se devuelve con una nota de crédito, que '
        'devuelve la mercancía al inventario cuando corresponde. La venta de caja es otro documento, con su turno y su '
        'propio ciclo, y se expondrá para consulta cuando se declare su contrato. Las cotizaciones ya existen.'),
    fix('C13', 'pedidos de venta',
        'Las líneas de pedidos se mantienen, pero VIRTEX todavía no tiene pedidos de venta: hay oportunidades, '
        'cotizaciones y facturas, y ninguna entidad de pedido. Primero se construye el pedido como parte del dominio de '
        'ventas, con sus estados y su reserva de existencias, y después se expone, como pide la propia propuesta: «La '
        'API deberá exponer únicamente funcionalidades realmente implementadas y habilitadas» (introducción).'),
)

# ── 2.5 Clientes y proveedores — C4 ─────────────────────────────────────────────────────────
replace(
    '```http\nGET  /api/v1/customers\nPOST /api/v1/customers\nGET  /api/v1/customers/{id}\n'
    'GET  /api/v1/customers/{id}/transactions\n\nGET  /api/v1/suppliers\nPOST /api/v1/suppliers\n```\n',
    '```http\nGET  /v1/customers\nPOST /v1/customers\nGET  /v1/customers/{id}\n'
    'GET  /v1/customers/{id}/transactions\n\nGET  /v1/suppliers\nPOST /v1/suppliers\n```\n',
    short_c4('`/api/v1/customers` y `/api/v1/suppliers`'),
)

# ── 2.8 Fiscal — C9 ─────────────────────────────────────────────────────────────────────────
replace(
    '* Generación de documentos fiscales cuando esté habilitada.\n',
    '* Emisión del comprobante fiscal de un documento de VIRTEX ya validado (`POST /v1/invoices/{id}/issue`), cuando '
    'esté habilitada; nunca a partir de datos sueltos que lleguen de fuera.\n',
)
after(
    '* Historial y trazabilidad.\n',
    fix('C9', 'el comprobante sale de un documento de VIRTEX',
        'Decía: «Generación de documentos fiscales cuando esté habilitada.» En VIRTEX el comprobante fiscal electrónico '
        'solo sale de un documento propio ya validado (factura, nota de crédito o nota de débito): el documento emitido '
        'es una copia inmutable, y el e-CF y la venta no pueden diferir ni en un centavo (ADR-0010 y ADR-0030). Emitir '
        'comprobantes con datos que llegan de fuera, sin un documento de VIRTEX detrás, haría de VIRTEX un emisor por '
        'cuenta de terceros, que ante la DGII es otro papel (proveedor de servicios de facturación electrónica) con su '
        'propio trámite: lo decide el responsable del producto y queda a verificar con contador o abogado local. Fuera '
        'de producción solo se usa el ambiente de pruebas de la DGII (TesteCF).'),
)

# ── 2.9 Reportes — C4 ───────────────────────────────────────────────────────────────────────
replace(
    '```http\nPOST /api/v1/reports\nGET  /api/v1/reports/{id}\nGET  /api/v1/reports/{id}/download\n```\n',
    '```http\nPOST /v1/reports\nGET  /v1/reports/{id}\nGET  /v1/reports/{id}/download\n```\n',
    short_c4('`/api/v1/reports`'),
)

# ── 3.1 Capas — C1 ──────────────────────────────────────────────────────────────────────────
replace(
    'API Gateway, WAF, protección DDoS, CDN cuando corresponda y balanceadores.\n',
    'Borde de AWS: CloudFront y AWS WAF (TLS, reglas WAF, protección DDoS, límites de tamaño y de frecuencia gruesos y '
    'enrutamiento a la celda de la empresa), y los balanceadores de cada celda.\n',
    fix('C1', 'el gateway, repartido entre el borde y el módulo',
        'Decía: «API Gateway, WAF, protección DDoS, CDN cuando corresponda y balanceadores.» Se mantienen todas las '
        'funciones del gateway (3.3), sin un producto de API management aparte. El borde de AWS hace lo que no necesita '
        'saber quién llama, y el módulo de la API pública, dentro del monolito, hace lo que sí: autenticar, autorizar con '
        'la función única de ADR-0007, resolver la empresa de la petición, aplicar cuotas por instalación y plan, '
        'idempotencia, errores y auditoría. Por qué: AWS advierte que las claves y los planes de uso de su API Gateway no '
        'deben usarse para autenticar ni autorizar y que sus límites son aproximados; Apigee es de Google Cloud y Kong '
        'añade un componente con estado propio, contra la portabilidad razonable de ADR-0020; y un salto más suma '
        'latencia y un segundo sitio donde la autorización puede apartarse de la del producto. Si algún día hace falta '
        'un producto de gateway, entra con su propio ADR.'),
)

# ── 3.2 Tecnologías — C1, C2 y C6 ───────────────────────────────────────────────────────────
replace('| Contrato        | OpenAPI 3.x                               |\n',
        '| Contrato        | OpenAPI 3.1; 3.2 cuando las herramientas la soporten |\n')
replace('| Autenticación   | OAuth 2.0 / OIDC                          |\n',
        '| Autenticación   | OAuth 2.0 / OIDC con Keycloak (ADR-0021)  |\n')
replace('| Mensajería      | RabbitMQ o Kafka                          |\n',
        '| Mensajería      | RabbitMQ (Amazon MQ) detrás del puerto `MessageBus` (ADR-0022); Kafka solo con un ADR nuevo |\n')
replace('| Base de datos   | PostgreSQL o tecnología actual del ERP    |\n',
        '| Base de datos   | PostgreSQL (ADR-0004)                     |\n')
replace('| API Gateway     | Kong, Apigee o AWS API Gateway            |\n',
        '| API Gateway     | Borde de AWS (CloudFront y AWS WAF) y módulo de la API pública |\n')
replace('| Orquestación    | Kubernetes cuando la escala lo justifique |\n',
        '| Orquestación    | Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR (ADR-0011) |\n')
replace('| Infraestructura | Terraform u OpenTofu                      |\n',
        '| Infraestructura | Terraform (ADR-0011 y ADR-0020)           |\n')
after(
    'La selección definitiva debe considerar la infraestructura actual, las competencias del equipo y el costo total de operación.\n',
    several(['C2', 'C1', 'C6'], 'tecnologías ya decididas',
            'La tabla decía «OAuth 2.0 / OIDC», «RabbitMQ o Kafka», «PostgreSQL o tecnología actual del ERP», «Kong, '
            'Apigee o AWS API Gateway», «Kubernetes cuando la escala lo justifique», «Terraform u OpenTofu» y «OpenAPI '
            '3.x». El stack de VIRTEX ya está decidido y la tabla queda con esas decisiones: NestJS y Angular '
            '(ADR-0002), monolito modular (ADR-0003), PostgreSQL (ADR-0004), Keycloak (ADR-0021), RabbitMQ detrás de '
            '`MessageBus` (ADR-0022), AWS con Terraform y celdas (ADR-0011 y ADR-0020) y OpenTelemetry (ADR-0016). '
            'Cambiar una pieza exige un ADR que reemplace al anterior, y ni el costo ni el tiempo justifican una solución '
            'inferior (ADR-0026). El gateway se explica en 3.1 y 3.3, y el contrato en 8.2.'),
)

# ── 3.3 API Gateway — C1 ────────────────────────────────────────────────────────────────────
after(
    'No confiaría en que los clientes externos respeten límites voluntarios.\n',
    '| Responsabilidad del gateway | Dónde vive en VIRTEX |\n'
    '| --- | --- |\n'
    '| Validar credenciales | Módulo de la API pública: tokens de Keycloak y claves de API guardadas con hash |\n'
    '| Aplicar políticas de acceso | Módulo: la función única de autorización (ADR-0007) con los alcances de la instalación |\n'
    '| Controlar límites de consumo | Borde: límites gruesos por IP y por cliente (reglas por frecuencia de AWS WAF). Módulo: cuotas exactas por instalación, empresa y plan |\n'
    '| Bloquear solicitudes maliciosas | Borde: AWS WAF y AWS Shield |\n'
    '| Aplicar límites de tamaño | Borde (WAF) y el proceso (límite del cuerpo de Fastify) |\n'
    '| Controlar tiempos de espera | Borde y proceso, por ruta, con el grupo de conexiones propio de la API pública (10.4) |\n'
    '| Dirigir solicitudes a los servicios correspondientes | Borde: a la celda de la empresa, con un mapa empresa → celda en caché; la celda vuelve a validar (10.4) |\n'
    '| Generar métricas | OpenTelemetry en el proceso (ADR-0016) y métricas del borde |\n'
    '| Registrar información de trazabilidad | OpenTelemetry con contexto W3C, desde el borde hasta el asiento y el webhook |\n'
    '| Gestionar políticas por cliente y aplicación | Módulo: la instalación, sus alcances y su plan (4.5) |',
    fix('C1', 'dónde vive cada responsabilidad',
        'La lista de arriba no cambia; la tabla dice dónde se cumple cada punto. Lo que depende de quién llama se decide '
        'en un solo sitio, el módulo, con las mismas reglas que el resto del producto.'),
)

# ── 3.4 Empresas — C3 ───────────────────────────────────────────────────────────────────────
after(
    'La plataforma es multiempresa y SaaS, por lo que la API debe respetar exactamente ese modelo.\n',
    fix('C3', 'tenant y empresa',
        'En VIRTEX las palabras tienen un significado fijo (ADR-0005 y glosario): la organización es el suscriptor; el '
        'tenant es dónde viven sus datos y su cómputo (celda, región y nivel de aislamiento); y la empresa es la entidad '
        'legal. La frontera de aislamiento de los datos de negocio es la empresa: la seguridad por fila de PostgreSQL '
        'compara la columna `organization_id`, que guarda la empresa, con la empresa de la petición en las 190 tablas '
        'protegidas (doc 02 de arquitectura). En esta sección, donde dice tenant debe leerse empresa.'),
)
replace(
    '* El backend obtiene el tenant del contexto autenticado, nunca de un valor arbitrario enviado por el usuario.\n',
    '* El backend obtiene la empresa del contexto autenticado. La petición la nombra con la cabecera '
    '`X-Virtex-Organization`, obligatoria en las rutas de una empresa, y el servidor solo la acepta si está entre las '
    'empresas concedidas a la instalación y, cuando la aplicación actúa en nombre de un usuario, también entre las de '
    'ese usuario. Una empresa ajena o inexistente se contesta igual, sin revelar si existe.\n',
)
replace(
    '* La base de datos incorpora políticas de seguridad por fila cuando resulte compatible.\n',
    '* La base de datos aplica siempre políticas de seguridad por fila: ya están en las 190 tablas protegidas y se '
    'prueban con el rol restringido de la aplicación.\n',
)
after(
    'Mi recomendación adicional: mantener una capa centralizada de resolución de contexto empresarial y no permitir que '
    'cada módulo implemente su propio mecanismo de aislamiento.\n',
    fix('C3', 'la empresa de cada petición',
        'Decía: «El backend obtiene el tenant del contexto autenticado, nunca de un valor arbitrario enviado por el '
        'usuario» y «La base de datos incorpora políticas de seguridad por fila cuando resulte compatible». Una '
        'instalación puede tener concedidas varias empresas, así que la petición tiene que decir con cuál trabaja; lo '
        'importante es que el servidor no le crea sin comprobar. La capa centralizada que recomienda este párrafo ya '
        'existe: `ActiveCompanyResolver` (`shared/tenancy/active-company.ts`) decide la empresa de cada petición, valida '
        'la forma del valor antes de buscarlo y contesta igual a una empresa ajena que a una inexistente, y '
        '`runInTenantContext` la fija en la conexión para la seguridad por fila. La API pública la extiende a las '
        'instalaciones en vez de copiarla porque, como dice el propio código, «dos copias de la regla serían dos sitios '
        'donde olvidar una mitad». Y la seguridad por fila no es opcional en VIRTEX: es la última barrera cuando una '
        'consulta olvida su filtro.'),
)

# ── 4.1 OAuth — A2 ──────────────────────────────────────────────────────────────────────────
after(
    'Las credenciales de aplicaciones deben poder revocarse y rotarse.\n',
    'Cada credencial se protege según el riesgo de lo que abre:',
    '* Entre servidores, el cliente se autentica con una clave privada propia (`private_key_jwt`, RFC 7523) en lugar de '
    'un secreto compartido; el secreto compartido queda solo para clientes de riesgo bajo.',
    '* Los tokens de acceso duran pocos minutos y van dirigidos a `api.virtex.com` (indicador de recurso, RFC 8707): un '
    'token emitido para otro servicio no sirve aquí.',
    '* Los alcances de riesgo alto (pagos, contabilidad y fiscal) exigen tokens atados a una clave del cliente, con DPoP '
    '(RFC 9449) o mTLS, y el perfil FAPI 2.0, que Keycloak 26.4 ya trae en sus políticas de cliente.',
    '* Las claves de API quedan para riesgo bajo y medio. Llevan el prefijo `vtx_live_` o `vtx_test_`, que se registra '
    'en los escáneres de secretos para detectar una clave publicada por error; se muestran una sola vez, se guardan con '
    'hash, caducan, admiten dos activas durante la rotación, registran su último uso y aceptan una lista de IP opcional.',
    add('A2', 'credenciales según el riesgo',
        'La propuesta pide OAuth y no depender de claves estáticas (22), pero no dice cómo se protege cada tipo de '
        'credencial. El RFC 9700 recomienda atar los tokens al cliente que los presenta (*sender-constrained*), limitarlos '
        'a su audiencia y autenticar a los clientes con claves asimétricas; las claves de API siguen el capítulo 10 '
        '(prefijo, caducidad, rotación sin corte y último uso). La capacidad de Keycloak con muchos clientes se mide antes '
        'de abrir la API.'),
)

# ── 4.2 Alcances — C7 ───────────────────────────────────────────────────────────────────────
replace(
    '```text\nproducts:read\nproducts:write\n\ninventory:read\ninventory:adjust\ninventory:transfer\n\n'
    'sales:read\nsales:create\nsales:cancel\n\ncustomers:read\ncustomers:write\n\nfinance:read\n'
    'finance:payments:create\n\naccounting:read\naccounting:entries:create\n\nreports:read\nwebhooks:manage\n```\n',
    '```text\nproducts:view\nproducts:create\nproducts:edit\n\ninventory:view_stock\ninventory:adjust\ninventory:transfer\n\n'
    'invoices:view\ninvoices:create\ninvoices:void\n\ncustomers:view\ncustomers:create\ncustomers:edit\n\n'
    'accounts_receivable:view\naccounts_receivable:collect\naccounts_payable:pay\ntreasury:view\n\n'
    'accounting:view\njournal_entries:view\njournal_entries:create\n\nreports:view_sales\nreports:view_financial\n'
    'webhooks:manage\n```\n',
    fix('C7', 'los alcances son los permisos de VIRTEX',
        'Decía `products:read`, `products:write`, `sales:create`, `finance:read`, `accounting:entries:create`, '
        '`reports:read` y otros, y `sales:create` en el párrafo siguiente. Los alcances de la API son los mismos nombres '
        'del catálogo de permisos de VIRTEX (169 en `libs/shared/types/src/lib/permissions`), como ya manda el capítulo 10: un solo '
        'vocabulario y una sola función que decide (ADR-0007). Así ningún alcance agrupa en silencio permisos que se '
        'añadan después, como haría un `write` o un `finance:read`, y la pantalla de consentimiento los muestra agrupados '
        'por área para que se lean fácil, como hace Xero con los alcances granulares que exige a las aplicaciones nuevas '
        'desde el 2 de marzo de 2026. `webhooks:manage` es un permiso nuevo del catálogo. Las ventas son `invoices` por '
        'lo dicho en 2.4.'),
)
replace(
    'No basta con comprobar si el token tiene acceso a `sales:create`.\n',
    'No basta con comprobar si el token tiene acceso a `invoices:create`.\n',
)

# ── 4.5 Aplicaciones e instalaciones — A1 ───────────────────────────────────────────────────
after(
    'Para partners que desarrollen integraciones comerciales y puedan distribuirlas dentro del ecosistema VIRTEX.\n',
    '### 4.5. Aplicaciones e instalaciones',
    'Registrar una aplicación y darle acceso a los datos de un cliente son dos pasos distintos, como en las '
    'aplicaciones de GitHub, Xero o Shopify:',
    '* El registro se hace una vez. Crea la aplicación con su manifiesto (los datos que lee, las acciones que ejecuta, '
    'los eventos que recibe y los alcances que puede pedir), sus direcciones de retorno exactas y sus credenciales.',
    '* La instalación la hace cada organización cliente. Elige qué empresas concede, y si quiere qué sucursales, y qué '
    'alcances acepta, siempre dentro de los del manifiesto. Solo puede aprobarla quien tenga esos permisos: nadie delega '
    'un permiso que no tiene (ADR-0007).',
    '* Lo que una llamada puede hacer es la intersección de lo concedido a la instalación, de los permisos del usuario '
    'cuando la aplicación actúa en su nombre, de lo contratado (producto y módulos) y de las reglas por atributos.',
    '* Cada instalación tiene su propia identidad de servicio, sin cuentas humanas compartidas (capítulo 05 de '
    'arquitectura), sus credenciales y su registro de actividad.',
    '* Revocar una instalación surte efecto desde la petición siguiente. Desinstalarla revoca sus tokens, borra sus '
    'suscripciones de webhooks y aplica las obligaciones de datos del contrato (16).',
    '* Los conectores propios de VIRTEX (tiendas en línea y marketplaces) son aplicaciones de primera parte sobre esta '
    'misma API pública, sin atajos internos.',
    add('A1', 'aplicaciones e instalaciones',
        'La propuesta habla de aplicaciones, pero no separa la aplicación de su instalación en cada cliente. Sin esa '
        'separación, una aplicación pública distribuida a muchos clientes tendría una sola credencial para todos o habría '
        'que registrarla de nuevo en cada uno, y no habría dónde guardar qué empresas y alcances concedió cada cliente ni '
        'cómo revocarlos uno por uno. Que los conectores propios usen la misma API demuestra que la API pública alcanza '
        'para integraciones reales.'),
)

# ── 5.1 Eventos — A5 ────────────────────────────────────────────────────────────────────────
after(
    'Los eventos son ejemplos de nomenclatura; cada uno debe corresponder a un hecho real del negocio.\n',
    add('A5', 'eventos finos y el catálogo real',
        'VIRTEX ya declara 19 eventos de negocio en tres archivos de `contracts/business-events/`. En '
        '`business-events.contract.ts`: `invoice.created`, `invoice.issued`, `invoice.credit-note-created`, '
        '`quote.created`, `quote.accepted`, `quote.rejected`, `customer.created`, `customer-payment.received`, '
        '`purchase-order.created`, `goods-receipt.created`, `vendor.bill.posted`, `vendor.bill.voided`, '
        '`journal-entry.posted`, `approval.requested` y `approval.decided`; en `payroll-run.events.ts`: '
        '`payroll.run.calculated`, `payroll.run.approved` y `payroll.run.paid`; y en `budget.events.ts`: '
        '`budget.exceeded`. El catálogo público parte de ellos y se declara evento por evento, '
        'con su esquema, su versión y el alcance que hace falta para recibirlo; un evento nuevo nace en el módulo que '
        'produce el hecho, no en la API. Los eventos son finos por defecto: llevan el tipo, el identificador y la '
        'empresa, y la aplicación pide el estado actual por la API con sus alcances, como hace Stripe con sus eventos '
        'finos. Así un webhook nunca entrega datos personales a quien ya no tiene permiso para leerlos (Ley 172-13, a '
        'verificar con abogado local) y un evento que llega tarde o fuera de orden nunca impone un estado viejo.'),
)

# ── 5.2 Webhooks — C8 ───────────────────────────────────────────────────────────────────────
replace(
    '```http\nX-Virtex-Event: inventory.stock_changed\nX-Virtex-Event-Id: evt_123456\nX-Virtex-Timestamp: 1797768000\n'
    'X-Virtex-Signature: sha256=...\n```\n',
    '```http\nwebhook-id: msg_2Lw9Kq1pXyZ\nwebhook-timestamp: 1797768000\n'
    'webhook-signature: v1,<HMAC-SHA256 de id.timestamp.cuerpo, en base64>\n'
    'content-type: application/cloudevents+json\n```\n\n'
    '```json\n{\n  "specversion": "1.0",\n  "id": "msg_2Lw9Kq1pXyZ",\n'
    '  "source": "https://api.virtex.com/v1/companies/2b6f0c1e-4a7d-4c55-9e1a-7c0d5f3e9b21",\n'
    '  "type": "inventory.stock_changed",\n  "time": "2026-12-20T12:00:00Z",\n'
    '  "datacontenttype": "application/json",\n  "data": {\n'
    '    "product_id": "3f2b9c6e-1a4d-4e8b-9f7a-2c5d8e1b0a63",\n'
    '    "warehouse_id": "9a7e4d21-5c3b-4f8e-a1d6-0b2c7e5f4a19"\n  }\n}\n```\n',
    fix('C8', 'cabeceras de Standard Webhooks y cuerpo CloudEvents',
        'Decía las cabeceras `X-Virtex-Event`, `X-Virtex-Event-Id`, `X-Virtex-Timestamp` y `X-Virtex-Signature: '
        'sha256=...`. Se usan las de la especificación abierta Standard Webhooks (`webhook-id`, `webhook-timestamp` y '
        '`webhook-signature`), que cumplen lo que exige el capítulo 10 (HMAC-SHA256 del cuerpo con marca de tiempo, '
        'identificador único y ventana contra la repetición) y ya tienen bibliotecas de verificación en muchos lenguajes, '
        'así que el integrador no escribe su propio verificador. La firma cubre `id.timestamp.cuerpo`; el secreto empieza '
        'por `whsec_`; durante la rotación van dos firmas separadas por un espacio; y la firma asimétrica de la '
        'especificación, `v2a` (Ed25519 sobre el SHA-256 de `id_del_destino.id.timestamp.cuerpo`, con un par de claves '
        'por entorno guardado en un KMS), queda como opción para quien no quiera compartir un secreto. La variante '
        'anterior, `v1a`, quedó obsoleta en la especificación ([copia](evidencias/estandares/standard-webhooks/'
        'standard-webhooks.md)). El cuerpo es un evento CloudEvents 1.0 en JSON, como pide la tabla de 3.2, y fino (5.1). '
        'El RFC 6648 desaconseja además el prefijo `X-` en cabeceras nuevas.'),
)

# ── 5.3 Destinos de webhooks — A6 ───────────────────────────────────────────────────────────
after(
    '* Probar endpoints.\n',
    'Cada destino de webhook se protege así:',
    '* Al registrarlo, VIRTEX comprueba que el destino quiere recibirlo: le envía un evento de verificación firmado y '
    'solo lo activa si contesta bien.',
    '* Solo HTTPS, sin seguir redirecciones, y con la dirección comprobada al registrarlo y en cada entrega: nunca rangos '
    'privados, de enlace local (como 169.254.169.254, el de los metadatos de la nube) ni de la propia red de VIRTEX, '
    'para que nadie use los webhooks para alcanzar servicios internos.',
    '* Las entregas salen por un proxy de salida propio, con tiempos de espera cortos, y de la respuesta del destino '
    'solo se guarda el código y un extracto corto.',
    '* Los reintentos siguen el capítulo 10: exponenciales y hasta 72 horas. Después la suscripción se desactiva y se '
    'avisa al administrador de la organización, que puede reactivarla y reenviar lo pendiente.',
    add('A6', 'destinos seguros',
        'La propuesta lista lo que el integrador puede hacer, pero no cómo se protege VIRTEX de un destino malicioso. Un '
        'webhook es una petición que VIRTEX hace hacia una dirección que escribe un tercero: sin estas reglas sirve para '
        'atacar servicios internos (SSRF, API7:2023 del OWASP API Security Top 10) o para que VIRTEX guarde lo que conteste '
        'el destino. La verificación inicial sigue lo que ya hacen Xero y Business Central.'),
)

# ── 6.1 Versionado — C4 ─────────────────────────────────────────────────────────────────────
replace(
    '```http\nhttps://api.virtex.com/v1/products\nhttps://api.virtex.com/v1/sales\n```\n',
    '```http\nhttps://api.virtex.com/v1/products\nhttps://api.virtex.com/v1/invoices\n```\n',
    short_c4('`https://api.virtex.com/v1/sales`', 'La venta confirmada es la factura (2.4).'),
)

# ── 6.2 Formato — C5 ────────────────────────────────────────────────────────────────────────
replace(
    'Utilizaría JSON, nombres de campos consistentes y fechas ISO 8601 en UTC.\n',
    'Utilizaría JSON y nombres de campos consistentes. Los instantes van en RFC 3339 y en UTC '
    '(`2026-12-20T13:00:00Z`). Las fechas de negocio y fiscales van como fecha sola (`2026-12-20`), en la zona de la '
    'jurisdicción de la empresa. Los importes y las cantidades van como texto decimal exacto, con su moneda en ISO 4217.\n',
)
replace('    "id": "prd_01JXYZ",\n', '    "id": "3f2b9c6e-1a4d-4e8b-9f7a-2c5d8e1b0a63",\n')
replace('    "price": 1500.00,\n', '    "price": "1500.00",\n')
before(
    '### 6.3. Errores estandarizados\n',
    fix('C5', 'importes, identificadores y fechas',
        'Decía «fechas ISO 8601 en UTC», `"id": "prd_01JXYZ"` y `"price": 1500.00`. Un importe como número JSON se lee '
        'como coma flotante en JavaScript y en muchos lenguajes, donde 0.1 + 0.2 no da 0.3; como texto decimal conserva '
        'exactamente el valor que VIRTEX redondeó con su regla única (`common/money`, ADR-0030). Los identificadores son '
        'los UUID que VIRTEX ya usa, sin traducirlos: un segundo identificador obligaría a mantener un mapa en cada '
        'llamada y en cada evento. Y una fecha fiscal no es un instante: República Dominicana está en UTC−4, así que una '
        'factura del 31 de diciembre a las 9 de la noche, pasada a UTC, cae el 1 de enero y en otro período fiscal; por '
        'eso VIRTEX ya guarda la fecha de emisión como fecha sola (`issueDate`).'),
)

# ── 6.3 Errores — C5 y A4 ───────────────────────────────────────────────────────────────────
replace('  "type": "https://api.virtex.com/problems/validation-error",\n',
        '  "type": "https://developers.virtex.com/problems/validation-error",\n')
patch('  "code": "INVALID_PRODUCT_PRICE",\n',
      '  "code": "INVALID_PRODUCT_PRICE",\n  "message_key": "products.invalid_price",\n')
before(
    'La API debe diferenciar correctamente:\n',
    fix('C5', 'el tipo del error y su clave',
        'Decía `"type": "https://api.virtex.com/problems/validation-error"`. El `type` apunta a la página que explica el '
        'error en el portal de desarrolladores, que es donde vive la documentación (capítulos 08 y 10); `api.virtex.com` solo sirve '
        'la API. Se añadió `message_key`, la clave localizable que VIRTEX ya devuelve en cada error (`messageKey` en '
        '`i18n/i18n-exception.filter.ts`), como pide el capítulo 10: el `code` es estable para los programas y la clave '
        'permite mostrar el mensaje en el idioma de quien lo lee.'),
)
patch(
    '| 409  | Conflicto                            |\n| 422  | Error de validación                  |\n',
    '| 409  | Conflicto                            |\n| 412  | El recurso cambió desde que se leyó (`If-Match`) |\n'
    '| 422  | Error de validación                  |\n| 428  | Falta `If-Match` donde es obligatorio |\n',
)
before(
    '### 6.4. Paginación, filtros y ordenamiento\n',
    add('A4', 'versiones de cada recurso',
        'La propuesta pide control de concurrencia (7.2) pero no dice cómo. Cada recurso modificable devuelve un `ETag` '
        'con su versión; una modificación envía `If-Match` con esa versión y recibe 412 si alguien cambió el recurso '
        'entretanto, o 428 si no la envió donde es obligatoria. Así dos integraciones no se pisan en silencio. Las '
        'existencias no se protegen así sino con reservas explícitas, y mientras una caja trabaja sin conexión el '
        'inventario se pone al día con retraso: el contrato lo dice.'),
)

# ── 6.4 Paginación — C4 ─────────────────────────────────────────────────────────────────────
replace(
    '```http\nGET /v1/sales?status=completed\nGET /v1/sales?created_after=2026-12-01T00:00:00Z\n'
    'GET /v1/products?sort=-created_at\n```\n',
    '```http\nGET /v1/invoices?status=paid\nGET /v1/invoices?created_after=2026-12-01T00:00:00Z\n'
    'GET /v1/products?sort=-created_at\n```\n',
    short_c4('`GET /v1/sales?status=completed`', 'La venta confirmada es la factura (2.4), y una factura cobrada tiene el estado `paid`.'),
)

# ── 6.5 Idempotencia — C4 y A4 ──────────────────────────────────────────────────────────────
replace(
    '```http\nPOST /v1/sales\nIdempotency-Key: 2e8e8d7f-1234-4567\n```\n',
    '```http\nPOST /v1/invoices\nIdempotency-Key: 2e8e8d7f-1234-4567\n```\n',
    short_c4('`POST /v1/sales`', 'La venta confirmada es la factura (2.4).'),
)
after(
    'Esto también debe contemplar concurrencia y persistencia de la clave.\n',
    'En VIRTEX:',
    '* La clave vale para una empresa y una instalación: la misma clave enviada por dos aplicaciones distintas son dos '
    'operaciones distintas.',
    '* El cuerpo se compara en forma canónica (RFC 8785), para que el orden de los campos o los espacios no cuenten como '
    'un cambio.',
    '* Mientras la primera petición está en curso, la repetición recibe 409; si la clave llega con otro cuerpo, 422; y '
    'si falta donde es obligatoria, 400, como dice el borrador del IETF sobre la cabecera `Idempotency-Key`.',
    '* Las claves se guardan durante un plazo declarado en el contrato, de al menos 24 horas, y después un barrido las borra.',
    add('A4', 'idempotencia para terceros',
        'La tabla `idempotency_records` ya existe y resuelve la carrera con un índice único, pero tiene tres huecos para '
        'una API pública: su clave única es (empresa, clave), sin la instalación; contesta 409 tanto en curso como con '
        'otro cuerpo; y nadie la limpia, porque el comentario de la entidad menciona un barrido que no existe en el '
        'código, así que las filas se acumulan sin límite. Stripe guarda las claves al menos 24 horas.'),
)

# ── 7 Seguridad — A9 ────────────────────────────────────────────────────────────────────────
after(
    'Mi objetivo sería adoptar una estrategia basada en Zero Trust y controles verificables.\n',
    'Antes de construir cada superficie (la API, el portal, los webhooks y la instalación de aplicaciones):',
    '* Un modelo de amenazas STRIDE, revisado en cada cambio que la afecte.',
    '* La matriz de pruebas del OWASP API Security Top 10 2023 (13) y los requisitos de OWASP ASVS: nivel 2 para todo y '
    'nivel 3 para identidad, pagos y administración (ADR-0012).',
    '* Una prueba de penetración independiente antes de abrir la API al público, y después una vez al año (capítulo 05).',
    '* Un programa de divulgación de vulnerabilidades, con `security.txt` (RFC 9116) en los dominios públicos.',
    add('A9', 'seguridad desde el diseño',
        'La propuesta pide seguridad en el diseño, pero sin los entregables que la hacen comprobable. ADR-0012 ya exige '
        'OWASP ASVS (nivel 2, y nivel 3 en identidad, pagos y administración) y el OWASP API Security Top 10 para la API '
        'pública, y el capítulo 05 pide pruebas de penetración independientes antes del lanzamiento y una vez al año. El '
        'modelo de amenazas por superficie y el programa de divulgación de vulnerabilidades se agregan aquí, porque la API '
        'abre a terceros superficies que hoy no existen.'),
)

# ── 7.4 Auditoría — A7 ──────────────────────────────────────────────────────────────────────
patch('  "application_id": "app_456",\n',
      '  "application_id": "app_456",\n  "installation_id": "inst_321",\n')
patch('  "request_id": "req_123456",\n  "result": "success"\n',
      '  "request_id": "req_123456",\n  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",\n  "result": "success"\n')
after(
    'Tendría un registro de auditoría de negocio, protegido contra alteraciones, con políticas de retención y acceso independientes.\n',
    add('A7', 'quién actuó y desde dónde',
        'La auditoría de VIRTEX (`audit_logs`) ya es de solo inserción en la base de datos, pero guarda usuario, empresa, '
        'entidad, acción, IP y valores, y no el tipo de actor, la instalación, el cliente OAuth, el usuario en cuyo nombre '
        'se actuó, el identificador de la petición ni el de la traza (`audit/entities/audit-log.entity.ts`). Se añaden '
        'esas columnas; en el ejemplo, `installation_id` y `trace_id` son nuevos. Los registros técnicos de cada llamada '
        'guardan solo metadatos, nunca cuerpos con datos personales.'),
)

# ── 8.2 OpenAPI — C6 ────────────────────────────────────────────────────────────────────────
replace(
    'La especificación OpenAPI 3.2.1 es una referencia vigente para describir contratos HTTP, generar documentación y '
    'producir herramientas de integración. OpenAPI Initiative Publications +1\n',
    'La especificación OpenAPI es la referencia para describir contratos HTTP, generar documentación y producir '
    'herramientas de integración. Su versión vigente es la 3.2.1, del 10 de septiembre de 2026 '
    '([copia de la especificación](evidencias/estandares/openapi/3.2.1.md)). VIRTEX publica su contrato en OpenAPI 3.1, '
    'como fija el capítulo 10, y pasa a 3.2 cuando sus herramientas la soporten.\n',
    fix('C6', 'la versión de OpenAPI',
        'Decía: «La especificación OpenAPI 3.2.1 es una referencia vigente…», con la cita «OpenAPI Initiative '
        'Publications +1» que dejó el buscador. La referencia es correcta: la 3.2.1 es un parche de la 3.2 publicado el '
        '10 de septiembre de 2026, y la 3.2.0 es del 19 de septiembre de 2025, según el historial de revisiones de la '
        'propia especificación (apéndice A de la copia). Lo que cambia es la versión en la que VIRTEX publica: la '
        "librería con la que genera el contrato (`@nestjs/swagger` 11.4.7) escribe `openapi: '3.0.0'`, así que el "
        'contrato se convierte y se valida como 3.1 en la integración continua, como fija el capítulo 10; el paso a 3.2 '
        'espera a que el generador, el validador, `oasdiff` y los generadores de SDK la soporten. La cita del buscador '
        'se quita.'),
)

# ── 8.3 Sandbox — A8 ────────────────────────────────────────────────────────────────────────
after(
    'Además, el sandbox debería simular condiciones difíciles: timeouts, respuestas 429, errores de validación, eventos '
    'duplicados, retrasos y fallos temporales.\n',
    'En VIRTEX el sandbox es una celda propia, con organizaciones y datos `QA-`, conectada solo al ambiente de pruebas de '
    'la DGII (TesteCF) y nunca a producción. Sus credenciales empiezan por `vtx_test_` y no sirven en producción, ni al '
    'revés. Los datos se pueden reiniciar, y los fallos se piden con una cabecera que solo existe en el sandbox.',
    add('A8', 'dónde vive el sandbox',
        'La propuesta describe el sandbox pero no dónde vive ni qué lo separa de producción. Una celda propia evita que '
        'una prueba consuma capacidad o datos de los clientes, y TesteCF evita que un ejercicio emita un comprobante real.'),
)

# ── 8.4 SDK — A8 ────────────────────────────────────────────────────────────────────────────
after(
    'No mantendría seis implementaciones completamente independientes a mano. Generaría los clientes a partir de los '
    'contratos y añadiría capas de conveniencia, pruebas de compatibilidad y publicación automatizada.\n',
    'El orden es TypeScript primero, porque es el lenguaje de VIRTEX y de sus propios conectores, y después los demás '
    'según la demanda que se mida. Se generan con un generador que corre dentro de la integración continua de VIRTEX a '
    'partir del contrato publicado, se publican con procedencia verificable (npm provenance), lista de componentes (SBOM) '
    'y firma, e incluyen la verificación de firmas de Standard Webhooks.',
    add('A8', 'orden y cadena de suministro de los SDK',
        'La propuesta lista seis lenguajes sin orden; el capítulo 10 ya fija TypeScript primero. Generar dentro de la '
        'propia integración continua evita depender de un servicio externo para publicar el cliente oficial, y la '
        'procedencia y la firma protegen a quien lo instala.'),
)

# ── 9.1 Cuotas — C1 ─────────────────────────────────────────────────────────────────────────
after(
    'También establecería cuotas diferenciadas para endpoints pesados. Una consulta de producto no consume lo mismo que '
    'generar un reporte financiero.\n',
    fix('C1', 'dónde se cuentan las cuotas',
        'Las cuotas se aplican en dos capas (3.3): límites gruesos en el borde, por IP y por cliente, y cuotas exactas en '
        'el módulo, por instalación, empresa y plan. Una petición rechazada recibe 429 con `Retry-After`, y las '
        'respuestas anuncian el consumo con las cabeceras `RateLimit` del borrador del IETF, como pide el capítulo 10; '
        'mientras sea borrador, su forma puede cambiar.'),
)

# ── 9.2 Planes — C10 ────────────────────────────────────────────────────────────────────────
replace(
    '* SLA contractual.\n',
    '* SLA contractual, cuando haya meses de medición que lo respalden (ADR-0016) y lo apruebe el responsable del producto.\n',
    fix('C10', 'SLA contractual',
        'Decía solo «SLA contractual.» Ningún SLA comercial se ofrece sin la evidencia operativa que lo respalde '
        '(ADR-0016), y los planes y sus precios los decide el responsable del producto (ADR-0026). Los objetivos de '
        'servicio están en 11.4.'),
)

# ── 10.4 Aislamiento de cargas — A3 ─────────────────────────────────────────────────────────
after(
    'Para evitar que una operación pesada degrade las operaciones comerciales de otros clientes.\n',
    add('A3', 'despliegue y aislamiento',
        'En VIRTEX la API pública corre en su propio proceso de la misma imagen (ADR-0003: una imagen, varios procesos), '
        'con su propio grupo de conexiones a la base de datos, sus tiempos de espera y un límite de concurrencia por '
        'instalación: una integración desbocada no le quita conexiones a la caja ni a las aplicaciones. El borde lleva '
        'cada petición a la celda de la empresa con un mapa empresa → celda en caché y la celda vuelve a validar. El '
        'plano de control no está en el camino de cada petición: la celda guarda en caché la ubicación y las licencias '
        '(capítulo 01 y ADR-0011).'),
)

# ── 11.4 Objetivos — C10 ────────────────────────────────────────────────────────────────────
replace('| Disponibilidad mensual API pública | 99.95%            |\n',
        '| Disponibilidad de la API pública en ventanas de 28 días | 99.95%            |\n')
replace('| Recuperación ante incidente grave  | RTO de 60 minutos |\n',
        '| Recuperación ante incidente grave  | RTO de 60 minutos; 30 para el nivel 0 (autenticación, venta en caja y emisión fiscal) |\n')
replace('| Pérdida máxima de datos            | RPO de 5 minutos  |\n',
        '| Pérdida máxima de datos            | RPO de 5 minutos; 0 para lo emitido a la autoridad fiscal |\n')
after(
    'Para los procesos de negocio críticos, establecería objetivos independientes.\n',
    fix('C10', 'objetivos alineados con los de VIRTEX',
        'Decía «Disponibilidad mensual API pública», «RTO de 60 minutos» y «RPO de 5 minutos». Se alinean con los '
        'objetivos que VIRTEX ya fijó: disponibilidad medida en ventanas de 28 días (ADR-0016) y la tabla de criticidad '
        'del capítulo 09 §4, donde el nivel 0 (autenticación, venta en caja y emisión fiscal) tiene un RTO de 30 minutos '
        'y lo emitido a la autoridad fiscal no se puede perder (RPO 0). Son objetivos de ingeniería, no promesas '
        'comerciales (capítulo 09 §3).'),
)

# ── 13 Pruebas — C14 ────────────────────────────────────────────────────────────────────────
replace(
    'La matriz de pruebas debe cubrir explícitamente los riesgos del OWASP API Security Top 10, especialmente '
    'autorización por objeto, autenticación, autorización por propiedades, consumo de recursos y flujos de negocio '
    'sensibles. OWASP API Security Top 10 +1\n',
    'La matriz de pruebas debe cubrir explícitamente los riesgos del OWASP API Security Top 10, especialmente '
    'autorización por objeto, autenticación, autorización por propiedades, consumo de recursos y flujos de negocio '
    'sensibles ([OWASP API Security Top 10 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)).\n',
    fix('C14', 'cita del buscador',
        'Decía «… sensibles. OWASP API Security Top 10 +1», con la cita que dejó el buscador; ahora enlaza la edición '
        '2023, la vigente.'),
)

# ── 14.2 Diseño primero — C6 ────────────────────────────────────────────────────────────────
after(
    '    Despliegue controlado, monitorización y changelog.\n',
    fix('C6', 'el contrato como código',
        'En VIRTEX «diseño primero» se cumple con el contrato como código. El contrato se escribe en los DTO y '
        'decoradores antes que la lógica, se genera, se guarda en el repositorio (`openapi.public.json`) y cada cambio se '
        'revisa como diferencia en el pull request, con dueños obligatorios (CODEOWNERS). En la integración continua, '
        'Spectral comprueba las convenciones, `oasdiff breaking --fail-on ERR` rechaza los cambios incompatibles (el '
        'capítulo 10 ya lo exige) y pruebas generadas desde el contrato (Schemathesis) comprueban que la implementación lo '
        'cumple. Un cambio compatible solo añade (un campo opcional, un endpoint o un valor de enumeración), y por eso los '
        'clientes deben tolerar campos y valores nuevos; la documentación lo dice.'),
)

# ── 14.3 Deprecación — C6 ───────────────────────────────────────────────────────────────────
replace(
    '* Incluir cabeceras de deprecación cuando proceda.\n',
    '* Incluir siempre las cabeceras `Deprecation` (RFC 9745) y `Sunset` (RFC 8594), con un enlace `rel="deprecation"` '
    'a la guía de migración.\n',
)
after(
    '* Retirarla únicamente conforme a una política previamente comunicada.\n',
    fix('C6', 'deprecación',
        'Decía «Incluir cabeceras de deprecación cuando proceda.» El capítulo 10 ya fija la política: una versión nueva '
        'convive con la anterior al menos 12 meses, y el aviso va siempre en las cabeceras estándar. `Deprecation` '
        '(RFC 9745, marzo de 2025) anuncia desde cuándo y `Sunset` (RFC 8594) cuándo se retira, nunca antes que la deprecación.'),
)

# ── 14.4 OAuth — C14 ────────────────────────────────────────────────────────────────────────
replace(
    'Seguiría las recomendaciones del RFC 9700, publicado por el IETF en enero de 2025, como referencia de seguridad para '
    'OAuth 2.0. rfc-editor.org +1\n',
    'Seguiría las recomendaciones del RFC 9700 (BCP 240), publicado por el IETF en enero de 2025, como referencia de '
    'seguridad para OAuth 2.0 ([RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)).\n',
    fix('C14', 'cita del buscador',
        'Decía «… para OAuth 2.0. rfc-editor.org +1», con la cita que dejó el buscador; ahora enlaza el RFC.'),
)

# ── 15.1 Marketplace — C12 ──────────────────────────────────────────────────────────────────
after(
    'Crearía un marketplace donde los clientes puedan descubrir integraciones disponibles.\n',
    fix('C12', 'un solo marketplace',
        'VIRTEX ya tiene un marketplace de extensiones gobernado (módulo `extensions`, '
        '[docs/extensions.md](../../extensions.md)): admisión con SBOM, políticas OPA, análisis estático y de '
        'dependencias, firma, ejecución aislada, consentimiento y medición. El marketplace de integraciones lo amplía con '
        'las aplicaciones de la API pública (4.5) en vez de crear otro catálogo con otras reglas. Cobrar comisiones por '
        'aplicaciones de pago implica cobros, ITBIS, contratos y acuerdos de tratamiento de datos: lo deciden el '
        'responsable del producto y un abogado local.'),
)

# ── 16 Legal — A10 ──────────────────────────────────────────────────────────────────────────
after(
    'La API no debe permitir que una integración eluda controles fiscales o genere documentos con estados que no '
    'correspondan a los procedimientos oficiales.\n',
    'Para la API pública esto se concreta en:',
    '* El consentimiento de cada instalación queda registrado (quién lo dio, cuándo, con qué alcances y para qué '
    'empresas) y se puede consultar y revocar.',
    '* Las aplicaciones públicas aceptan unos términos y un acuerdo de tratamiento de datos antes de publicarse.',
    '* Al desinstalar una aplicación se aplican las obligaciones de borrado o devolución de datos que diga el acuerdo.',
    '* Compartir datos personales con una aplicación de terceros exige el consentimiento libre, expreso y consciente que '
    'pide la Ley 172-13; cómo se aplica a las aplicaciones y quién responde de qué se verifica con un abogado local antes '
    'de abrir la API.',
    add('A10', 'privacidad en la instalación',
        'La propuesta menciona acuerdos de tratamiento y privacidad, pero no los ata a la instalación, que es el momento en '
        'que un cliente entrega datos a un tercero. En la investigación no se encontraron reglas dominicanas específicas '
        'sobre transferencias a encargados del tratamiento: queda a verificar con abogado local.'),
)

# ── 17 Hoja de ruta — C11 ───────────────────────────────────────────────────────────────────
replace('Fase 1. Fundamentos y arquitectura\n\nMeses 1–3\n',
        'Fase 1. Fundamentos y arquitectura\n\nDepende de: nada; empieza ahora, en documentos.\n')
patch('* Estrategia de datos y eventos.\n',
      '* Estrategia de datos y eventos.\n\n'
      '* Modelo de amenazas, evaluación de impacto en la privacidad y opinión legal (7 y 16).\n')
replace('Fase 2. Plataforma central\n\nMeses 4–6\n',
        'Fase 2. Plataforma central\n\nDepende de: la fase 1 y, de la hoja de ruta de VIRTEX, el proveedor de identidad '
        '(1.2), la bandeja de salida y el bus de mensajes (1.6), la observabilidad (1.7) y el programa de seguridad (1.9).\n')
patch('* Entornos independientes.\n',
      '* Entornos independientes.\n\n* Bandeja de salida y bus de eventos.\n')
replace('Fase 3. API empresarial\n\nMeses 7–9\n',
        'Fase 3. API empresarial\n\nDepende de: la fase 2. Es el entregable 1.5 de la hoja de ruta de VIRTEX.\n')
patch('* Reportes.\n\n* Operaciones bulk.\n\n    Entregable: primera versión funcional de la API.\n',
      '* Reportes.\n\n* Operaciones bulk.\n\n'
      '* Primera versión de webhooks firmados, portal de desarrolladores, sandbox y SDK de TypeScript.\n\n'
      '    Entregable: primera versión funcional de la API.\n')
replace('Fase 4. Eventos y experiencia desarrollador\n\nMeses 10–12\n',
        'Fase 4. Eventos y experiencia desarrollador\n\nDepende de: la fase 3.\n')
replace('* Event Bus.\n', '* Catálogo público de eventos sobre el bus de la fase 2.\n')
replace('Fase 5. Seguridad y certificación\n\nMeses 13–15\n',
        'Fase 5. Seguridad y certificación\n\nDepende de: la fase 4. La seguridad empieza en la fase 1 (7).\n')
replace('Fase 6. Ecosistema y expansión\n\nMeses 16–18\n',
        'Fase 6. Ecosistema y expansión\n\nDepende de: la fase 5 y el marketplace ampliado (fase 8 de la hoja de ruta '
        'de VIRTEX).\n')
after(
    'Estos son horizontes de planificación, no estimaciones de esfuerzo basadas en una auditoría del código actual.\n',
    fix('C11', 'fases por dependencias',
        'Decía «Meses 1–3», «Meses 4–6», «Meses 7–9», «Meses 10–12», «Meses 13–15» y «Meses 16–18», y «Event Bus» en '
        'la fase 4. Las fases quedan en orden de dependencias, no de calendario: el calendario lo decide el responsable '
        'del producto, y hoy la prioridad son los verticales (ADR-0027). La fase 1 empieza ya, porque, como dice la hoja '
        'de ruta, «investigar y diseñar la fase siguiente no espera a que termine la anterior; construir sobre algo que '
        'la fase anterior aún no garantiza, sí». La bandeja de salida y el bus de eventos '
        'pasan de la fase 4 a la 2 porque los webhooks y la sincronización dependen de ellos (hoy los eventos se emiten '
        'sin bandeja de salida, 1), y en la fase 4 queda el catálogo público. La fase 3 es el entregable 1.5 de la hoja '
        'de ruta, cuyo criterio de aceptación ya incluye un webhook firmado y verificable, así que recibe una primera '
        'versión de webhooks, portal, sandbox y SDK que la fase 4 completa. Los pedidos entran cuando exista su módulo '
        '(2.4). El «API Gateway» de la fase 2 es el borde y el módulo de 3.1 y 3.3. Y la seguridad no espera a la fase 5: '
        'el modelo de amenazas, la evaluación de privacidad y la opinión legal van en la fase 1.'),
)

# ── 19.1 Sincronización — A5 ────────────────────────────────────────────────────────────────
after(
    'Y, para integraciones más complejas, un mecanismo de sincronización basado en cursores de cambios.\n',
    'En VIRTEX el cursor de cambios es la vía principal y `updated_since` queda como atajo de consulta. El cursor es '
    'opaco y firmado, sale del registro de eventos de la bandeja de salida y no de la fecha de modificación, e incluye '
    'las bajas. `updated_since` no ve lo borrado, que ya no tiene fecha de modificación, y puede saltarse filas: la '
    'fecha se asigna antes del commit, y una transacción lenta puede confirmar una fila con fecha anterior a otra que el '
    'cliente ya leyó. Además, `GET /v1/events` devuelve los eventos de los últimos 30 días, más que las 72 horas de '
    'reintentos de los webhooks, para recuperar lo que un webhook no entregó.',
    add('A5', 'sincronización fiable',
        'La propuesta deja el cursor de cambios para «integraciones más complejas», pero `updated_since` solo no basta '
        'para una sincronización fiable, por las dos razones de arriba. Según una guía de terceros, QuickBooks limita su '
        'consulta de cambios a 30 días y 1,000 objetos por respuesta; y Stripe reintenta una entrega fallida hasta 3 días, '
        'así que guardar 30 días de eventos cubre de sobra cualquier ventana de reintentos.'),
)

# ── 19.3 Simulación — C9 ────────────────────────────────────────────────────────────────────
after(
    'Esto requiere endpoints específicos de simulación y una separación estricta entre operaciones de prueba y '
    'operaciones reales.\n',
    fix('C9', 'simular sin efectos',
        'VIRTEX ya tiene esos endpoints para la factura: `POST /invoices/preview` calcula una factura nueva y '
        '`POST /invoices/{id}/issue/preview` muestra qué pasaría al emitirla, sin guardar nada. La simulación de la API '
        'pública sigue ese modelo: un cálculo puro que no reserva números fiscales (NCF ni e-NCF) ni contabiliza. Nunca se '
        'simula ejecutando la operación real y deshaciendo la transacción: emitir bloquea con `SELECT … FOR UPDATE` el '
        'rango de numeración fiscal de la empresa (`einvoicing/services/fiscal-range.service.ts`), así que cada simulación '
        'frenaría las ventas reales, y un fallo al deshacer dejaría una emisión verdadera.'),
)

# ── 19.5 IA — C12 ───────────────────────────────────────────────────────────────────────────
after(
    'Utilizaría permisos específicos, confirmación humana para operaciones sensibles y límites de ejecución.\n',
    fix('C12', 'un solo servidor de autorización',
        'VIRTEX ya tiene esa interfaz: un servidor MCP con su propio servidor OAuth (`ai/mcp/`), con descubrimiento por '
        'RFC 8414 y RFC 9728, registro dinámico de clientes públicos (RFC 7591), PKCE S256, tokens opacos de los que solo '
        'se guarda el hash SHA-256, tokens de refresco rotativos (si uno se usa dos veces se revoca toda su familia) y '
        'alcances `erp:read` y `erp:draft`; y la regla de ADR-0018: la IA asiste y nunca contabiliza, aprueba ni emite sin '
        'aprobación humana. Habrá un solo servidor de autorización, Keycloak (ADR-0021), para las aplicaciones y para los '
        'agentes. El servidor OAuth propio del MCP pasa a Keycloak cuando Keycloak cubra lo que MCP exige, incluido lo que '
        'hoy le falta al propio: leer el parámetro `resource` del RFC 8707 en las peticiones de autorización y de token, '
        'admitir el registro de clientes por documento de metadatos (*Client ID Metadata Documents*) y anunciar en sus '
        'metadatos el parámetro `iss` del RFC 9207, que ya envía en sus respuestas de autorización '
        '(`authorization_response_iss_parameter_supported`, que la revisión de MCP del 28-07-2026 exige a quien lo envía). '
        '«Crear pedidos» espera a que existan los pedidos (2.4).'),
)

# ── 21 Arquitectura objetivo — C1, C2 y C12 ─────────────────────────────────────────────────
replace('* API REST sobre HTTPS.\n\n* API Gateway.\n\n* WAF y protección DDoS.\n',
        '* API REST sobre HTTPS.\n\n'
        '* Borde de AWS (CloudFront y AWS WAF) y módulo de la API pública, con las funciones del gateway (3.3).\n\n'
        '* WAF y protección DDoS.\n')
replace('* PostgreSQL o base de datos actual del ERP.\n', '* PostgreSQL (ADR-0004).\n')
replace('* Kubernetes según necesidad operativa.\n',
        '* Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR (ADR-0011).\n')
replace('* Terraform / OpenTofu.\n', '* Terraform (ADR-0011 y ADR-0020).\n')
after(
    '* Marketplace de integraciones.\n',
    several(['C1', 'C2', 'C12'], 'la arquitectura objetivo de VIRTEX',
            'Decía «API Gateway», «PostgreSQL o base de datos actual del ERP», «Kubernetes según necesidad operativa» y '
            '«Terraform / OpenTofu». La arquitectura objetivo queda con las piezas que VIRTEX ya decidió (3.2) y con el '
            'gateway repartido entre el borde y el módulo (3.3). «Servicios independientes cuando estén justificados» '
            'significa, en VIRTEX, procesos de la misma imagen; extraer un servicio exige un ADR (ADR-0003). El '
            'marketplace de integraciones es el de extensiones ampliado (15.1).'),
)

# ── 22 Decisiones — C1 ──────────────────────────────────────────────────────────────────────
after(
    '* Pruebas de seguridad: verificar autorización por objeto, aislamiento y resistencia a ataques antes de publicar.\n',
    fix('C1', 'la decisión 7',
        'La decisión «API Gateway» se cumple con el borde de AWS y el módulo de la API pública (3.3): las políticas se '
        'centralizan en la función única de autorización, la misma del resto del producto.'),
)

# ── 23 Diagnóstico — A11 y C14 ──────────────────────────────────────────────────────────────
replace(
    'Enviar diagnóstico técnico\n',
    'Respuestas para VIRTEX:\n\n'
    '1. Backend: Node.js / NestJS (ADR-0002), con Angular en los clientes.\n\n'
    '2. Base de datos: PostgreSQL (ADR-0004), con seguridad por fila en las 190 tablas protegidas.\n\n'
    '3. Estructura: monolito modular (ADR-0003): una imagen y varios procesos, sin microservicios salvo por un ADR nuevo.\n\n'
    '4. Alojamiento: AWS (ADR-0020), con celdas y Terraform (ADR-0011).\n\n'
    '5. Quién usará la API: ambos (ADR-0017): los clientes con sus aplicaciones privadas, y los desarrolladores y '
    'partners con aplicaciones públicas.\n\n'
    '6. Alcance inicial: núcleo inicial y expansión progresiva (entregable 1.5 de la hoja de ruta). Qué dominios entran '
    'primero lo decide el responsable del producto.\n\n'
    '7. Información adicional: las decisiones están en los ADR citados y en los capítulos 02, 05, 09 y 10 de '
    'arquitectura, y el contraste con el código, en el [análisis](03-analisis-inicial.md) de esta carpeta.\n',
    add('A11', 'respuestas al diagnóstico',
        'La sección 23 era un formulario para contestar en la conversación. Estas son las respuestas, cada una con la '
        'decisión que la respalda; la etiqueta del botón «Enviar diagnóstico técnico» se quitó (cambio 14).'),
)
after(
    '* Plan de pruebas y criterios de aceptación.\n',
    add('A11', 'la especificación ya empezó',
        f'Esa especificación ya empezó en esta carpeta: esta propuesta corregida, el [análisis](03-analisis-inicial.md), '
        f'[ADR-0033]({ADR}) y el [plan de implantación conjunta con Business Network]({JOINT_PLAN}). El resto de la lista '
        f'son los entregables de la fase 1 (17). Que la API sea además una línea de negocio propia es una decisión '
        f'comercial del responsable del producto (ADR-0026).'),
)

# ── Imágenes de la conversación — C14 ───────────────────────────────────────────────────────
original_rows = original.split('\n')
for number, row in enumerate(original_rows, 1):
    if row.startswith('![') and 'images.openai.com/' in row:
        if original_rows[number] != '':
            raise SystemExit(f'línea {number}: la imagen no va seguida de una línea en blanco')
        patch(row + '\n\n', '')


# ── Aplicar ─────────────────────────────────────────────────────────────────────────────────
spans = []
for i, (old, new) in enumerate(PATCHES, 1):
    count = original.count(old)
    if count != 1:
        raise SystemExit(f'patch {i}: el texto original aparece {count} veces:\n{old[:200]}')
    pos = original.index(old)
    if not old.endswith('\n') or (pos > 0 and original[pos - 1] != '\n'):
        raise SystemExit(f'patch {i}: no abarca líneas enteras:\n{old[:200]}')
    if new and not new.endswith('\n'):
        raise SystemExit(f'patch {i}: el texto nuevo no termina en un salto de línea:\n{new[-200:]}')
    spans.append((pos, pos + len(old), i))
spans.sort()
for (_, end1, i1), (start2, _, i2) in zip(spans, spans[1:]):
    if start2 < end1:
        raise SystemExit(f'patches {i1} y {i2} tocan las mismas líneas')
pieces, cursor = [], 0
for start, end, i in spans:
    pieces.append(original[cursor:start])
    pieces.append(PATCHES[i - 1][1])
    cursor = end
pieces.append(original[cursor:])
text = ''.join(pieces)
print(f'{len(PATCHES)} reemplazos aplicados')

# Lines rewritten on purpose: the lines a patch took out and did not put back, with their numbers.
rewritten = []  # (line number in 00, text)
for start, end, i in spans:
    old, new = PATCHES[i - 1]
    first = original.count('\n', 0, start) + 1
    kept = Counter(line for line in new.split('\n') if line)
    for offset, line in enumerate(old.split('\n')[:-1]):
        if not line:
            continue
        if kept[line]:
            kept[line] -= 1
        else:
            rewritten.append((first + offset, line))
print(f'líneas reescritas a propósito: {len(rewritten)}')


def nonblank(lines_):
    return Counter(line for line in lines_ if line)


# Check 1, by count: the result is the original minus what each patch took out plus what it put in.
expected = nonblank(original.split('\n'))
for old, new in PATCHES:
    expected.subtract(nonblank(old.split('\n')))
    expected.update(nonblank(new.split('\n')))
expected = +expected
if expected != nonblank(text.split('\n')):
    raise SystemExit('comprobación por recuento: el resultado no es el original con los reemplazos')
lost = +(nonblank(original.split('\n')) - nonblank(text.split('\n')) - Counter(line for _, line in rewritten))
if lost:
    raise SystemExit(f'comprobación por recuento: líneas originales perdidas: {list(lost)[:5]}')
print('comprobación por recuento: ok')

# Check 2, by diff: the lines a line-by-line comparison cannot match are exactly the rewritten ones.
# Blank lines are left out of the comparison: they are everywhere, and pairing them lets the diff cross
# over a kept line and report it as changed.
orig_lines = [line for line in original.split('\n') if line]
new_lines = [line for line in text.split('\n') if line]
unmatched = Counter()
for tag, i1, i2, _, _ in difflib.SequenceMatcher(None, orig_lines, new_lines, autojunk=False).get_opcodes():
    if tag in ('replace', 'delete'):
        unmatched.update(orig_lines[i1:i2])
if unmatched != Counter(line for _, line in rewritten):
    extra = list((unmatched - Counter(line for _, line in rewritten)).elements())[:5]
    missing = list((Counter(line for _, line in rewritten) - unmatched).elements())[:5]
    raise SystemExit(f'comprobación por diff: no coincide. Solo en el diff: {extra}. Solo en los reemplazos: {missing}')
print('comprobación por diff: ok')


# The table for 02: number, section and text of each line rewritten on purpose.
def section_of(number):
    for row in reversed(original_rows[:number]):
        if row.startswith('### '):
            return row[4:].replace('\\.', '.').replace('|', '\\|')
    return 'Inicio'


def code_span(line):
    fence = '``' if '`' in line else '`'
    pad = ' ' if fence == '``' else ''
    return f'{fence}{pad}{line.replace("|", chr(92) + "|")}{pad}{fence}'


table = ['| Línea en 00 | Sección | Texto original |', '|---:|---|---|']
table += [f'| {number} | {section_of(number)} | {code_span(line)} |' for number, line in sorted(rewritten)]
if work:
    (work / 'propuesta-corregida.md').write_text(text, encoding='utf-8')
    (work / 'lineas-reescritas.txt').write_text(
        ''.join(f'{number}\t{line}\n' for number, line in sorted(rewritten)), encoding='utf-8')
    (work / 'tabla-lineas-cambiadas.md').write_text('\n'.join(table) + '\n', encoding='utf-8')

# Check 3, against 02: its table must list exactly these lines.
changes_doc = out / CHANGES
if changes_doc.exists():
    doc = changes_doc.read_text(encoding='utf-8').split('\n')
    if TABLE_HEADING not in doc:
        raise SystemExit(f'{CHANGES}: falta la sección «{TABLE_HEADING[3:]}»')
    start = doc.index(TABLE_HEADING) + 1
    end = next((i for i in range(start, len(doc)) if doc[i].startswith('## ')), len(doc))
    # Every table row, the `|---:|` separator included, so that `rows` lines up with `table`.
    rows = [row for row in doc[start:end] if row.startswith('|')]
    if rows != table:
        listed = {row for row in rows[2:]}
        expected_rows = set(table[2:])
        raise SystemExit(
            f'{CHANGES}: la tabla no coincide con las líneas reescritas. '
            f'Faltan: {sorted(expected_rows - listed)[:3]}. Sobran: {sorted(listed - expected_rows)[:3]}')
    print(f'tabla de {CHANGES}: ok')
else:
    print(f'tabla de {CHANGES}: el documento todavía no existe')

# ── 01 ──────────────────────────────────────────────────────────────────────────────────────
codes = sorted({code for code in re.findall(r'\*\*(?:Corrección|Adición) ([CA]\d+)', text)},
               key=lambda code: (code[0], int(code[1:])))
changes = [code for code in codes if code.startswith('C')]
additions = [code for code in codes if code.startswith('A')]
if changes != [f'C{n}' for n in range(1, 15)] or additions != [f'A{n}' for n in range(1, 12)]:
    raise SystemExit(f'faltan cambios o adiciones en el texto: {changes} {additions}')
header = (
    '# VIRTEX API Platform — propuesta corregida\n\n'
    f'**Estado:** `planned` · Propuesta · 2026-12-20 · Decisión registrada en [ADR-0033]({ADR}) (propuesta).\n\n'
    'Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir '
    f'nada, con {len(changes)} cambios y {len(additions)} adiciones aplicados en su sitio. Cada cambio queda marcado:\n\n'
    '- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.\n'
    '- **➕ Adición An**: texto o sección que la propuesta no tenía.\n\n'
    'La justificación completa de cada cambio está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md), '
    f'con la lista de las {len(rewritten)} líneas del original que cambiaron. La propuesta ya venía en Markdown y se '
    'conserva su formato. Las secciones sin recuadro se mantienen palabra por palabra, salvo los restos de la '
    'conversación que quita el cambio 14 (11 imágenes de referencia de otros productos).\n\n'
    'Todo lo regulatorio queda **a verificar con contador o abogado local**.\n\n---\n\n'
)
(out / '01-propuesta-corregida.md').write_text(header + text.strip('\n') + '\n', encoding='utf-8')
print('ok')
