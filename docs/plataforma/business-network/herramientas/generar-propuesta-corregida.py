"""Build the corrected Business Network proposal.

1. Take the proposal verbatim — from the message as it was pasted (the lines after `document:` up
   to the closing tag) or from 00-propuesta-original.txt itself — and write it as
   00-propuesta-original.txt.
2. Apply the approved changes (C1–C10) and additions (A1–A8) on the plain text, each one an exact
   replacement whose old text must occur exactly once. The notes of the joint implementation with
   the public API (update of 2026-12-21) are applied the same way.
3. Convert the plain text to Markdown without touching its wording: section headings, numbered
   subsections, phases, `A| B` tables and quoted snake_case identifiers.

Usage: python3 -I generar-propuesta-corregida.py ENTRADA OUT_DIR [TRABAJO_DIR]

ENTRADA is the pasted message or 00-propuesta-original.txt. TRABAJO_DIR, when given, receives the
corrected plain text and the list of original lines rewritten on purpose.
"""
import re
import sys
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


def fix(code, title, text):
    return f'> ✎ **Corrección {code} — {title}.** {text} Ver [{change_label(code)}]({CHANGES}).'


def add(code, title, text):
    return f'> ➕ **Adición {code} — {title}.** {text} Ver [{change_label(code)}]({CHANGES}).'


def change_label(code):
    kind = 'cambio' if code.startswith('C') else 'adición'
    return f'{kind} {code[1:]}'


JOINT_PLAN = '../implantacion-conjunta-api-y-business-network.md'


def joint(title, text):
    return (f'> 🔗 **Implantación conjunta — {title}.** {text} Ver [la actualización del 21-12-2026]({CHANGES}) '
            f'y el [plan de implantación conjunta]({JOINT_PLAN}).')


PATCHES = []


def patch(old, new):
    PATCHES.append((old, new))


# ── 3.4 Tenant — C1 ─────────────────────────────────────────────────────────────────────────
patch(
    '3.4. Tenant\n\nRepresenta la frontera técnica de aislamiento.\n\nSu responsabilidad es determinar el contexto de segregación de datos y ejecución.\n',
    '3.4. Tenant\n\n'
    'Representa la ubicación de los datos y del cómputo: la celda, la región, el nivel de aislamiento (pool, bridge o silo) y la residencia (ADR-0005, ADR-0011 y doc 02 de arquitectura).\n\n'
    'Su responsabilidad es determinar el contexto de ejecución y de residencia, y confinar las operaciones de grupo (`GroupScope`, regla T5 del doc 02).\n\n'
    'La frontera de aislamiento de los datos de negocio es la entidad legal: la RLS compara "organization_id" con la entidad legal de la petición en cada tabla de negocio (regla T2 del doc 02), y así se queda. Las entidades legales de un mismo grupo comparten tenant, y ninguna ve los datos de las demás.\n\n'
    + fix('C1', 'aislamiento',
          'Decía: «Representa la frontera técnica de aislamiento. Su responsabilidad es determinar el contexto de segregación de datos y ejecución.» '
          'En VIRTEX el filtro que separa a cada empresa (RLS) compara la entidad legal en 190 tablas (regla T2). '
          'Si se aislara por tenant, las empresas de un mismo grupo, que comparten tenant, verían los datos unas de otras, contra 3.6 y las reglas T5 y T6 del doc 02.')
    + '\n',
)

# ── 3.6 Business Group — A7 ─────────────────────────────────────────────────────────────────
patch(
    'La pertenencia a un mismo grupo no concede acceso automático a información comercial.\n',
    'La pertenencia a un mismo grupo no concede acceso automático a información comercial.\n\n'
    'Las operaciones entre entidades legales de un mismo grupo siguen en el módulo `intercompany` de VIRTEX; Business Network no las duplica.\n\n'
    + add('A7', 'operaciones dentro del grupo',
          'Esas empresas comparten tenant y ya tienen su propio módulo; pasarlas por la red duplicaría ese módulo (2.10).')
    + '\n',
)

# ── 3.10 Business Network Participant — C3 ──────────────────────────────────────────────────
patch(
    'Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa.\n',
    'Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa, pero solo si llegó a la red por una de estas vías: se unió, reclamó su identidad, fue invitada o un cliente de VIRTEX la vinculó con su cliente o proveedor local (8.2).\n\n'
    'Estar en el registro oficial de contribuyentes de un país (4.6) no es ninguna de esas vías: la red nunca crea identidades a partir del padrón.\n\n'
    + fix('C3', 'el directorio no se llena con el padrón',
          'Decía solo: «Una empresa puede existir en el directorio sin ser cliente de VIRTEX ni tener una cuenta activa.» '
          'El 37 % del padrón de la DGII son personas físicas, protegidas por la Ley 172-13, y crear 803,417 «empresas de la red» desde el archivo haría aparecer una participación que no existe, contra la distinción de esta misma sección.')
    + '\n',
)

# ── 4.1 Directorio — C3 ─────────────────────────────────────────────────────────────────────
patch(
    'VIRTEX debe disponer de un directorio global de identidades empresariales.\n\nCada identidad podrá almacenar:\n',
    'VIRTEX debe disponer de un directorio global de identidades empresariales.\n\n'
    'El directorio contiene solo las empresas de la red (3.10). Es una pieza distinta del registro oficial de contribuyentes (4.6): el registro es una fuente de referencia, con historial, que sirve para verificar identificadores y sugerir datos, y nunca se muestra como «empresas de la red».\n\n'
    + fix('C3', 'directorio y padrón son dos piezas',
          'La propuesta no mencionaba el padrón. Esta sección pide la fuente de cada dato («Fuente de información»): el padrón es una fuente, no un perfil de empresa. '
          'Publicarlo como directorio sería el recorrido masivo que prohíbe 7.3.')
    + '\n\nCada identidad podrá almacenar:\n',
)

# ── 4.6 Registro oficial de contribuyentes — A1 (new) ────────────────────────────────────────
patch(
    'Cuando una fuente oficial no esté disponible, el sistema debe reflejar la limitación y no presentar la identidad como oficialmente verificada.\n',
    'Cuando una fuente oficial no esté disponible, el sistema debe reflejar la limitación y no presentar la identidad como oficialmente verificada.\n\n'
    '4.6. Registro oficial de contribuyentes\n\n'
    + add('A1', 'registro oficial de contribuyentes',
          'La propuesta exige contrastar los identificadores con fuentes oficiales (4.5 y 19.2), pero la DGII no tiene API pública para eso. '
          'Hoy VIRTEX consulta `api.digital.gob.do`, que según la DGII no está en funcionamiento, y esa consulta enviaría a un tercero los RNC de los clientes y proveedores de cada tenant. '
          'El diseño completo está en [el padrón RNC de la DGII](../padron-rnc/README.md) y en [ADR-0047](../../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md) (propuesta).')
    + '\n\n'
    'Cada país puede tener un registro oficial de contribuyentes que VIRTEX carga como datos de referencia. En República Dominicana es el padrón RNC que publica la DGII.\n\n'
    'El registro:\n\n'
    '- Es una capacidad general del mercado: lo usan el alta de la empresa, los clientes y proveedores, la elección del comprobante, la caja, las compras, los formatos de envío a la DGII y Business Network. No pertenece a Business Network.\n'
    '- Se carga desde el archivo oficial de la DGII, que el responsable del producto sube ya corregido; VIRTEX lo toma como correcto e íntegro y no reescribe ningún valor. Cada carga es una versión con su fecha, su huella SHA-256 y sus conteos.\n'
    '- Valida el archivo antes de usarlo (encabezado, columnas, codificación, conteos y umbrales de variación) y deja en cuarentena el que no pasa, sin tocar la versión vigente.\n'
    '- Cambia de versión de una sola vez y conserva el historial de altas, bajas y cambios de estado.\n'
    '- Responde por número exacto; la búsqueda por nombre solo devuelve personas jurídicas y tiene límites de consulta.\n'
    '- No permite copias masivas, ni desde la API ni desde la base de datos.\n'
    '- Alerta cuando la versión vigente lleva más de 48 horas sin actualizarse (20.3).\n\n'
    'Business Network lo usa para:\n\n'
    '- Contrastar un identificador con una fuente oficial (nivel 3 de 19.2), citando la fecha de la versión.\n'
    '- Sugerir el nombre legal, el estado y la actividad al vincular un registro local (8.2).\n'
    '- Avisar cuando un contribuyente vinculado pasa a suspendido, dado de baja o anulado.\n\n'
    'Nunca lo usa para crear identidades ni para poblar el directorio (3.10 y 4.1).\n',
)

# ── 5.2 Business Identity Owner — A3 ────────────────────────────────────────────────────────
patch(
    'La autoridad debe estar demostrada y limitada por alcance.\n\nC. Connected Organization\n',
    'La autoridad debe estar demostrada y limitada por alcance.\n\n'
    'Solo puede ser Business Identity Owner quien alcance el nivel 5 de verificación (19.2) y entre con doble factor. '
    'Una firma contable que administra la empresa de un cliente actúa por delegación de ese cliente (5.4 y ADR-0029), nunca como dueña de su identidad.\n\n'
    + add('A3', 'quién puede ser dueño',
          'La sección 17.6 nombra el secuestro de cuentas y el abuso de representantes como amenazas, y el dueño es la cuenta más valiosa de la red.')
    + '\n\nC. Connected Organization\n',
)

# ── 7.2 Privacidad del directorio — C4 ──────────────────────────────────────────────────────
patch(
    'No se debe revelar que una empresa utiliza VIRTEX sin autorización.\n',
    'Visibilidad por defecto:\n\n'
    '- Una persona física con identificador fiscal queda «Visible bajo coincidencia exacta»: solo aparece si se busca su número exacto, y nunca en el directorio de la red.\n'
    '- Una empresa queda «Visible para organizaciones autorizadas»: solo sabe que está en la red quien ya la tiene vinculada como cliente o proveedor (8.1).\n'
    '- Pasar a «Visible en el directorio de la red» lo decide cada empresa, de forma expresa y revocable.\n\n'
    + fix('C4', 'visibilidad por defecto',
          'La propuesta definía los seis estados, pero no cuál se aplica por defecto. '
          'Con estos valores, la regla siguiente se cumple desde el diseño y no con un ajuste que alguien puede olvidar; además, la Ley 172-13 protege a las personas físicas.')
    + '\n\nNo se debe revelar que una empresa utiliza VIRTEX sin autorización.\n',
)

# ── 8.1 Business Partner Mapping — C2 ───────────────────────────────────────────────────────
patch(
    '- Global Business Identity.\n- Organización propietaria del registro local.\n- Tenant.\n- Identificador del registro local.\n- Tipo de contraparte.\n- Estado de vinculación.\n\nEl registro local continúa perteneciendo al dominio empresarial que lo administra.\n',
    '- Global Business Identity.\n'
    '- Entidad legal propietaria del registro local ("organization_id").\n'
    '- Organización y tenant de esa entidad legal, que se deducen de ella.\n'
    '- Identificador del registro local.\n- Tipo de contraparte.\n- Estado de vinculación.\n\n'
    'El registro local continúa perteneciendo al dominio empresarial que lo administra.\n\n'
    + fix('C2', 'el dueño es la entidad legal',
          'Decía «Organización propietaria del registro local» y «Tenant». En VIRTEX todo dato de negocio pertenece a una entidad legal, y cada petición trabaja en una sola (reglas T1 y T4 del doc 02). '
          'Si el vínculo fuera de la organización, la empresa B de un grupo vería los proveedores y las conexiones de la empresa A.')
    + '\n',
)

# ── 10.1 Modelo de autorización — C7 ────────────────────────────────────────────────────────
patch(
    'El control basado en relaciones determina si existe un vínculo válido entre los participantes.\n',
    'El control basado en relaciones determina si existe un vínculo válido entre los participantes.\n\n'
    'Los tres se construyen dentro del módulo de autorización que VIRTEX ya tiene (ADR-0007: RBAC + ABAC + políticas contextuales). '
    'La conexión y el consentimiento vigentes entran como condiciones de esas políticas. No hay un motor de autorización aparte.\n\n'
    + fix('C7', 'sin motor de autorización aparte',
          'La propuesta pedía este modelo combinado y entregaba un «Motor de autorización» en la fase de directorio y conexiones. La combinación se mantiene; cambia dónde vive, y no por costo: '
          'con la regla en la misma base que la conexión, al revocarla la siguiente petición ya se rechaza (10.9), mientras que un motor aparte guarda sus propios datos y tarda en enterarse. '
          'Además, 16.7 pide reutilizar el sistema central, y un servicio consultado en cada petición es un punto más de falla (ADR-0003).')
    + '\n',
)

# ── 10.7 Evaluación de permisos — C2 ────────────────────────────────────────────────────────
patch(
    '2. Organización representada.\n3. Tenant de origen.\n',
    '2. Entidad legal representada ("organization_id"), una sola por petición.\n3. Tenant de origen, deducido de esa entidad legal.\n',
)
patch(
    '12. Estado del documento.\n\n10.8. Versionado de políticas\n',
    '12. Estado del documento.\n\n'
    + fix('C2', 'el dueño es la entidad legal',
          'Decía «Organización representada» y «Tenant de origen». Cada petición trabaja en una sola entidad legal (regla T4 del doc 02); la organización y el tenant se deducen de ella.')
    + '\n\n10.8. Versionado de políticas\n',
)

# ── 11.2 Documentos soportados — C5 y A5 ────────────────────────────────────────────────────
patch(
    '- Documentos fiscales electrónicos cuando corresponda.\n\nPagos\n\n- Avisos de pago.\n- Confirmaciones de pago.\n- Estados de cuenta autorizados.\n- Información de conciliación permitida.\n',
    '- Documentos fiscales electrónicos cuando corresponda.\n\n'
    'En República Dominicana, la factura y sus notas de crédito y de débito viajan siempre por la facturación electrónica de la DGII (e-CF), que VIRTEX ya emite y recibe. '
    'La red no transporta una segunda copia fiscal: relaciona el e-CF con la orden, el despacho y la recepción, y comparte su estado. '
    'En otros países se usa el sistema oficial de cada país, desde su paquete de localización.\n\n'
    + fix('C5', 'la factura en RD va por la DGII',
          'Decía que la factura es uno de los documentos del intercambio y que los documentos fiscales se usan «cuando corresponda». '
          'La validez fiscal la da el flujo de la DGII; un segundo camino crea dos versiones de la misma factura que pueden no coincidir. '
          'La recepción de e-CF ya existe y 2.10 prohíbe duplicarla, y 26.5 pide que lo propio de RD viva en la parte de RD.')
    + '\n\nPagos\n\n- Avisos de pago.\n- Confirmaciones de pago.\n- Estados de cuenta autorizados.\n- Información de conciliación permitida.\n\n'
    'La red intercambia avisos, confirmaciones e información para conciliar, pero no mueve ni guarda dinero: no inicia pagos, no custodia fondos y no actúa como intermediaria de pagos.\n\n'
    + add('A5', 'la red no mueve dinero',
          'Manejar dinero de terceros es una actividad regulada (verificar con abogado local). Dejarlo escrito evita que una fase futura lo agregue sin esa revisión.')
    + '\n',
)

# ── 11.3 Sobre documental — C2 ──────────────────────────────────────────────────────────────
patch(
    '- Organización emisora.\n- Organización destinataria cuando corresponda.\n- Tenant de origen.\n',
    '- Entidad legal emisora ("organization_id").\n- Entidad legal destinataria cuando corresponda.\n- Tenant de origen, deducido de la entidad legal emisora.\n',
)
patch(
    'Los datos del sobre no deben sustituir el contenido comercial del documento.\n',
    'Los datos del sobre no deben sustituir el contenido comercial del documento.\n\n'
    + fix('C2', 'el dueño es la entidad legal',
          'Decía «Organización emisora», «Organización destinataria cuando corresponda» y «Tenant de origen».')
    + '\n',
)

# ── 11.4 Ciclo de vida documental — C6 ──────────────────────────────────────────────────────
patch(
    'Una entrega técnica no implica aceptación comercial.\n',
    'Una entrega técnica no implica aceptación comercial.\n\n'
    'En el sistema de quien recibe, todo documento entra como borrador: una orden de compra recibida crea un pedido de venta en borrador, y una factura recibida, una factura de compra en borrador. '
    'Nada se aprueba, se contabiliza ni se paga solo: una persona autorizada de la entidad legal receptora lo revisa y lo confirma.\n\n'
    + fix('C6', 'lo recibido llega en borrador',
          'La sección distinguía la entrega técnica de la aceptación comercial, pero no decía qué crea el sistema de quien recibe. '
          'Es la forma concreta de cumplir la regla anterior, y protege el control interno de quien recibe: un error o un fraude del que envía no entra solo a su contabilidad.')
    + '\n\n'
    + joint('el pedido de venta todavía no existe',
            'VIRTEX tiene órdenes de compra y facturas de compra, pero ninguna entidad de pedido de venta. Se construye en el dominio de ventas '
            'antes de que la fase 4 reciba órdenes, y la API pública también lo necesita para exponer pedidos. Las facturas recibidas ya tienen '
            'su destino: la factura de compra.')
    + '\n',
)

# ── 11.7 Almacenamiento — C9 ────────────────────────────────────────────────────────────────
patch(
    'La retención debe respetar los requisitos legales y las políticas documentales existentes.\n',
    'La retención debe respetar los requisitos legales y las políticas documentales existentes.\n\n'
    'Dónde vive cada parte:\n\n'
    '- La parte central de Business Network guarda solo el sobre, los estados, las huellas (hashes) y la ruta.\n'
    '- El contenido del documento vive en la entidad legal que lo envía y en la que lo recibe, dentro de su tenant y protegido por su RLS.\n\n'
    + fix('C9', 'el contenido vive en los tenants',
          'La propuesta decía que la red no debe apropiarse de los documentos, pero no dónde vive cada parte. '
          'Cada región guarda sus propios datos (ADR-0011); si alguien entra a la parte central, no encuentra documentos; y se guarda solo lo mínimo (18.2).')
    + '\n',
)

# ── 13.3 Contrato de eventos — C2 (mismo criterio) ──────────────────────────────────────────
patch(
    '- Emisor.\n- Contexto de organización.\n- Referencia de correlación.\n',
    '- Emisor.\n- Contexto de entidad legal ("organization_id").\n- Referencia de correlación.\n',
)
patch(
    'Los eventos no deben contener información privada innecesaria.\n',
    'Los eventos no deben contener información privada innecesaria.\n\n'
    + fix('C2', 'el dueño es la entidad legal (aplicado también aquí)',
          'Decía «Contexto de organización». Es la misma idea que el cambio 2 corrige en 8.1, 10.7, 11.3 y 16.11.')
    + '\n',
)

# ── 14.2 Canales previstos — C5 ─────────────────────────────────────────────────────────────
patch(
    'Adaptadores específicos| Integración con ERP y sistemas de terceros\n',
    'Adaptadores específicos| Integración con ERP y sistemas de terceros\n'
    'e-CF de la DGII (República Dominicana)| Canal obligatorio en RD para la factura, las notas de crédito y de débito y su estado; en otros países, el sistema oficial de cada país\n\n'
    + fix('C5', 'canal fiscal obligatorio', 'La tabla no incluía a la DGII.')
    + '\n',
)

# ── 14.6 EDI y formatos comerciales — C10 ───────────────────────────────────────────────────
patch(
    'Los formatos iniciales se priorizarán según los casos de uso reales.\n',
    'Los formatos iniciales se priorizarán según los casos de uso reales.\n\n'
    'El modelo canónico y los adaptadores se construyen en su fase. Cada estándar (cXML, X12, EDIFACT, AS2, Peppol) se implementa junto con un socio real que lo use, con su guía de implementación y su certificación (por ejemplo, la de Drummond para AS2), o mediante un proveedor ya certificado. '
    'Peppol exige operar como punto de acceso certificado y solo aplica en los países que lo usan; República Dominicana no lo usa.\n\n'
    + fix('C10', 'cada estándar con un socio real (precisión)',
          'No existe un X12 o un EDIFACT «genérico»: cada socio publica su propia guía, y sin un socio no hay forma de probar que funciona (30.6 exige pruebas reales). '
          'Un punto AS2 abierto y sin uso solo agrega superficie de ataque.')
    + '\n',
)

# ── 16.3 Estructura empresarial — C8 ────────────────────────────────────────────────────────
patch(
    '"business_structural_relationship"| Relaciones corporativas y legales\n',
    '"business_structural_relationship"| Relaciones corporativas y legales\n\n'
    'Los establecimientos y el grupo de una empresa que usa VIRTEX no se vuelven a capturar: se publican desde lo que VIRTEX ya tiene registrado ("branches" y "organization_subsidiaries"), si el dueño de la identidad lo decide, y se mantienen sincronizados. '
    'Para empresas de fuera de VIRTEX, los declara su dueño con evidencias. Estas tablas guardan esa publicación y lo declarado, nunca una segunda copia editable de lo que ya existe.\n\n'
    + fix('C8', 'sin tablas duplicadas', 'Dos copias de lo mismo terminan siendo distintas (2.10).')
    + '\n',
)

# ── 16.5 Vinculación local — C2 (mismo criterio) ────────────────────────────────────────────
patch(
    'Debe conservar el contexto de tenant y organización conforme al modelo existente.\n',
    'Debe conservar el contexto de tenant y organización conforme al modelo existente. En ese modelo, el contexto de propiedad es la entidad legal ("organization_id"); la organización y el tenant se deducen de ella.\n\n'
    + fix('C2', 'el dueño es la entidad legal (aplicado también aquí)', 'Precisión de lo que significa «el modelo existente» (doc 02, reglas T1 y T4).')
    + '\n',
)

# ── 16.7 Consentimiento y autorización — C8 ─────────────────────────────────────────────────
patch(
    '"business_connection_consent"| Consentimientos\n"business_consent_scope"| Alcances de consentimiento\n"business_authorization_policy"| Políticas específicas\n"business_authorization_decision"| Evidencias de decisiones\n"business_authorization_history"| Historial de autorizaciones\n\nCuando existan componentes equivalentes en el dominio central de autorización, deben reutilizarse en lugar de crear una implementación paralela.\n',
    '"business_connection_consent"| Consentimientos\n"business_consent_scope"| Alcances de consentimiento\n\n'
    'Cuando existan componentes equivalentes en el dominio central de autorización, deben reutilizarse en lugar de crear una implementación paralela.\n\n'
    'Por eso las políticas, las decisiones y su historial ("business_authorization_policy", "business_authorization_decision" y "business_authorization_history" en la versión original) viven en el módulo central de autorización (ADR-0007). '
    'Si ese módulo aún no versiona las políticas o no registra las decisiones como piden 10.8 y 10.10, se agrega allí, no aquí. Business Network aporta la conexión y el consentimiento como condiciones.\n\n'
    + fix('C8', 'sin tablas duplicadas', 'Lo exige esta misma sección y 2.10: dos copias de lo mismo terminan siendo distintas.')
    + '\n',
)

# ── 16.8 Intercambio documental — C9 ────────────────────────────────────────────────────────
patch(
    '"business_document_status_history"| Historial de estados\n',
    '"business_document_status_history"| Historial de estados\n\n'
    'En la parte central se guardan el sobre, los estados, las huellas y la ruta. El contenido de cada versión vive en los tenants de quien envía y de quien recibe (11.7): "business_document_version" registra en la parte central el número, la huella y la referencia de cada versión, no su contenido.\n\n'
    + fix('C9', 'el contenido vive en los tenants', 'Si alguien entra a la parte central, no encuentra documentos.')
    + '\n',
)

# ── 16.10 Eventos y auditoría — C8 ──────────────────────────────────────────────────────────
patch(
    '"business_exchange_event"| Eventos de intercambio\n"business_event_outbox"| Publicación transaccional\n"business_event_delivery"| Entrega de eventos\n"business_network_audit"| Auditoría de operaciones\n\nLa auditoría general puede reutilizar el dominio Audit existente.\n\nNo debe duplicarse si ya existe un mecanismo que satisfaga estos requisitos.\n',
    '"business_exchange_event"| Eventos de intercambio\n"business_event_delivery"| Entrega de eventos\n\n'
    'La auditoría general puede reutilizar el dominio Audit existente.\n\n'
    'No debe duplicarse si ya existe un mecanismo que satisfaga estos requisitos.\n\n'
    'Por eso la publicación transaccional usa la bandeja común de eventos de la plataforma (outbox transaccional, ADR-0009, con RabbitMQ, ADR-0022), que falta terminar y se termina en las bases en paralelo de la sección 24; '
    'y la auditoría de operaciones usa el módulo de auditoría existente. Las tablas "business_event_outbox" y "business_network_audit" de la versión original no se crean.\n\n'
    + fix('C8', 'sin tablas duplicadas', 'Lo exigen esta misma sección y 2.10.')
    + '\n',
)

# ── 16.11 Requisitos transversales — C2 ─────────────────────────────────────────────────────
patch(
    '- Propietario.\n- Contexto de organización.\n- Contexto de tenant cuando corresponda.\n',
    '- Propietario: en los datos privados, la entidad legal ("organization_id").\n- Contexto de organización, deducido de la entidad legal.\n- Contexto de tenant cuando corresponda, deducido de la entidad legal.\n',
)
patch(
    'los mappings y registros comerciales privados sí deben conservar su contexto de propiedad.\n',
    'los mappings y registros comerciales privados sí deben conservar su contexto de propiedad.\n\n'
    'Ese contexto de propiedad es la entidad legal: los mappings y los registros comerciales privados llevan "organization_id", y la RLS los filtra como al resto de las tablas de negocio.\n\n'
    + fix('C2', 'el dueño es la entidad legal', 'Decía «Propietario», «Contexto de organización» y «Contexto de tenant cuando corresponda», sin decir cuál manda.')
    + '\n',
)

# ── 17.1 Separación lógica — C9 ─────────────────────────────────────────────────────────────
patch(
    'La comunicación debe realizarse mediante APIs y contratos controlados.\n',
    'La comunicación debe realizarse mediante APIs y contratos controlados.\n\n'
    'En el plano de control viven las piezas compartidas de la red: las identidades globales, el directorio publicable, las conexiones y los sobres con sus estados, huellas y rutas. '
    'El contenido de los documentos (11.7) y los mappings y registros comerciales privados (16.11) viven en las celdas, con su entidad legal y bajo su RLS.\n\n'
    + fix('C9', 'qué vive en cada lado', 'Cada región guarda sus propios datos (ADR-0011).')
    + '\n',
)

# ── 17.2 Reglas de aislamiento — C1 ─────────────────────────────────────────────────────────
patch(
    '- No sustituir RLS por "organization_id".\n- No utilizar la identidad global para evitar controles de tenant.\n',
    '- No cambiar la RLS de "organization_id" a "tenant_id": la RLS sigue comparando la entidad legal.\n'
    '- No utilizar la identidad global para evitar controles de tenant ni de entidad legal: la identidad global nunca da acceso.\n',
)
patch(
    '- No compartir documentos sin autorización.\n',
    '- No compartir documentos sin autorización.\n\n'
    + fix('C1', 'aislamiento',
          'Decía «No sustituir RLS por "organization_id"». En VIRTEX la RLS ya es por "organization_id" (regla T2 del doc 02) y así se queda; '
          'cambiarla a "tenant_id" abriría los datos entre las empresas de un mismo grupo.')
    + '\n',
)

# ── 17.3 Seguridad de APIs — C2 (mismo criterio) ────────────────────────────────────────────
patch(
    '- Autenticación.\n- Organización representada.\n- Tenant.\n- Permisos.\n',
    '- Autenticación.\n- Entidad legal representada ("organization_id").\n- Tenant, deducido de la entidad legal.\n- Permisos.\n',
)
patch(
    'Se debe proteger contra IDOR y acceso directo a objetos mediante identificadores conocidos.\n',
    'Se debe proteger contra IDOR y acceso directo a objetos mediante identificadores conocidos.\n\n'
    + fix('C2', 'el dueño es la entidad legal (aplicado también aquí)', 'Decía «Organización representada» y «Tenant».')
    + '\n',
)

# ── 17.6 Amenazas — A4 y A1 ─────────────────────────────────────────────────────────────────
patch(
    '- Abuso de representantes autorizados.\n',
    '- Abuso de representantes autorizados.\n'
    '- Fraude por cambio de datos bancarios (17.8).\n'
    '- Extracción masiva de datos personales del registro oficial de contribuyentes (4.6).\n\n'
    + '> ➕ **Adiciones A4 y A1 — amenazas que faltaban.** La primera es la que trata 17.8; la segunda, la que el registro oficial de contribuyentes (4.6) impide con su búsqueda protegida. Ver [cambios y adiciones](02-cambios-y-justificacion.md).'
    + '\n',
)

# ── 17.8 Cambio de datos bancarios — A4 (new) ───────────────────────────────────────────────
patch(
    'Los controles de acceso a auditoría deben ser independientes de los permisos comerciales ordinarios.\n',
    'Los controles de acceso a auditoría deben ser independientes de los permisos comerciales ordinarios.\n\n'
    '17.8. Cambio de datos bancarios\n\n'
    + add('A4', 'fraude por cambio de cuenta bancaria',
          'Con avisos de pago y perfiles compartidos, cambiar la cuenta bancaria es el blanco típico del fraude entre empresas, y 17.6 no lo mencionaba.')
    + '\n\n'
    'Un cambio de cuenta bancaria en el perfil de una identidad:\n\n'
    '- Exige volver a iniciar sesión.\n'
    '- Avisa a todas las entidades legales conectadas.\n'
    '- Tiene un plazo de espera antes de quedar vigente.\n'
    '- Nunca cambia solo la cuenta del proveedor en el sistema de quien le paga: cada pagador la confirma en su propio registro local.\n'
    '- Queda auditado (2.7 y 17.7).\n',
)

# ── 18.7 Opinión legal — A6 (new) ───────────────────────────────────────────────────────────
patch(
    'No se debe asumir que una autorización comercial sustituye las obligaciones legales de cada país.\n',
    'No se debe asumir que una autorización comercial sustituye las obligaciones legales de cada país.\n\n'
    '18.7. Opinión legal antes de producción\n\n'
    + add('A6', 'opinión legal',
          'La propia propuesta (30.10) pide intervención humana cuando hay requisitos legales sin definir, y estos lo están solo a medias.')
    + '\n\n'
    'Antes de llevar a producción Business Network o el registro oficial de contribuyentes, un abogado local debe dar una opinión escrita sobre, como mínimo:\n\n'
    '- La Ley 172-13 de protección de datos personales, artículos 27, 44 y 45: si el padrón de la DGII es una fuente de acceso público, y qué se puede añadir a los datos de una persona sin su consentimiento.\n'
    '- El artículo 47 del Código Tributario (reserva de la información).\n'
    '- Los términos de uso de la DGII para sus publicaciones y consultas.\n\n'
    'El desarrollo con datos `QA-` no se detiene mientras tanto. Todo lo regulatorio de este documento queda «a verificar con contador o abogado local».\n',
)

# ── 19.2 Niveles de verificación — A2 ───────────────────────────────────────────────────────
patch(
    'No se debe presentar una validación sintáctica como verificación legal.\n',
    'No se debe presentar una validación sintáctica como verificación legal.\n\n'
    'Evidencia de cada nivel en República Dominicana, dentro del adaptador de RD (26.5):\n\n'
    'Nivel| Evidencia en RD\n'
    '1. Declarada| Lo que escribe el usuario. No se contrasta.\n'
    '2. Formato| Dígito verificador del RNC (9 dígitos) o de la cédula (11 dígitos), sin rechazar las excepciones reales: la lista de identificadores del padrón que no cumplen el dígito se genera en cada carga, nunca a mano.\n'
    '3. Identificador contrastado| El identificador aparece en el padrón de la DGII. Se guardan la fecha y la huella de la versión del padrón usada.\n'
    '4. Existencia legal| Registro Mercantil u otra fuente autorizada. El padrón no la demuestra.\n'
    '5. Representación comprobada| La entidad emite desde VIRTEX e-CF que la DGII aceptó (la DGII solo acepta e-CF firmados con un certificado autorizado para ese RNC), o se revisan sus documentos de representación. A verificar con abogado local.\n'
    '6. Reforzada| Evidencias adicionales según el riesgo; sin evidencia propia de RD por ahora.\n\n'
    + add('A2', 'evidencia de RD por nivel',
          'Sin evidencia definida, cada nivel queda a criterio de quien revisa. La prueba con e-CF es fuerte porque la DGII solo acepta e-CF firmados por alguien autorizado para ese RNC.')
    + '\n',
)

# ── 20.3 Alertas — A8 ───────────────────────────────────────────────────────────────────────
patch(
    '- Errores de integridad.\n\n20.4. Continuidad\n',
    '- Errores de integridad.\n'
    '- Registro oficial de contribuyentes con más de 48 horas sin actualizarse, o con una carga en cuarentena.\n\n'
    + add('A8', 'alertas del padrón', 'El registro es una pieza nueva y la sección 20 exige vigilar cada pieza.')
    + '\n\n20.4. Continuidad\n',
)

# ── 24 Fases de implementación ──────────────────────────────────────────────────────────────
patch(
    'La implementación debe ser progresiva, con dependencias explícitas y entregables verificables.\n',
    'La implementación debe ser progresiva, con dependencias explícitas y entregables verificables.\n\n'
    '> ✎ **Fases.** Las fases de la versión original se mantienen y en el mismo orden. Se agrega la fase 1 (registro oficial de contribuyentes) antes de la identidad y, en paralelo, las bases que la propia propuesta pide reutilizar; '
    'por eso las fases originales 1 a 6 pasan a ser las 2 a 7. Cada fase se cierra con pruebas reales (secciones 25 y 31) y con evidencia en vivo. Ver [cómo quedan las fases](02-cambios-y-justificacion.md).\n',
)
patch(
    '- Definir contratos iniciales.\n\nEntregables:\n\n- Informe de arquitectura existente.\n- Mapa de dominios.\n- Matriz de reutilización.\n- Modelo conceptual.\n- ADR.\n- Registro de riesgos.\n- Plan de migraciones.\n',
    '- Definir contratos iniciales.\n'
    '- Corregir las reglas de aislamiento (3.4, 17.2 y regla 31).\n'
    '- Analizar amenazas (17.6 y 17.8).\n'
    '- Evaluar el impacto en la privacidad (18).\n'
    '- Pedir la opinión legal (18.7).\n\n'
    'Entregables:\n\n- Informe de arquitectura existente.\n- Mapa de dominios.\n- Matriz de reutilización.\n- Modelo conceptual.\n- ADR.\n- Registro de riesgos.\n- Plan de migraciones.\n'
    '- ADR-0047 (registro oficial de contribuyentes) y ADR-0032 (Business Network).\n'
    '- Modelo de amenazas.\n'
    '- Evaluación de impacto en la privacidad.\n'
    '- Solicitud de opinión legal; la opinión se exige antes de producción, no antes de desarrollar con datos `QA-`.\n',
)
patch(
    'No se deben crear tablas antes de completar esta validación.\n\nFase 1 — Identidad empresarial global\n',
    'No se deben crear tablas antes de completar esta validación.\n\n'
    'Fase 1 — Registro oficial de contribuyentes\n\n'
    + add('A1', 'fase nueva',
          'Para reconocer empresas, 4.3 pide primero comparar el identificador con una fuente oficial, y hoy no existe.')
    + '\n\n'
    'Objetivo: tener el padrón de la DGII como dato de referencia confiable, para todo VIRTEX y no solo para la red.\n\n'
    'Actividades:\n\n'
    '- Carga del archivo corregido, versionada y con cuarentena (4.6).\n'
    '- Aviso cuando la DGII publica una versión más nueva que la vigente, si su publicación se puede consultar de forma automática.\n'
    '- Reemplazo del registro que hoy consulta `api.digital.gob.do`.\n'
    '- Regla de validación invertida: lo que está en el padrón es válido aunque falle el dígito verificador.\n'
    '- Lista de excepciones al dígito, generada en cada carga.\n'
    '- Consulta protegida y límites de consulta.\n'
    '- Alerta de antigüedad.\n'
    '- Padrón sintético `QA-` para las pruebas.\n\n'
    'Entregables:\n\n'
    '- Registro versionado en cada celda.\n'
    '- APIs de consulta por número exacto y de búsqueda de personas jurídicas.\n'
    '- Pruebas de 25.11.\n\n'
    'Criterio de finalización: VIRTEX contrasta un RNC o una cédula con la versión vigente del padrón, cita su fecha y no rechaza a ningún contribuyente que el padrón tenga.\n\n'
    'Bases en paralelo — Bandeja común de eventos, acceso externo y API pública\n\n'
    + '> ✎ **Fases — bases en paralelo.** La propuesta exige la bandeja de eventos (13.4) y reutilizar el inicio de sesión (15.4), sin duplicar (2.10). Ver [cómo quedan las fases](02-cambios-y-justificacion.md).'
    + '\n\n'
    'Objetivo: terminar las piezas de plataforma que Business Network reutiliza, mientras avanzan las fases 1 a 3.\n\n'
    'Actividades:\n\n'
    '- Terminar la bandeja común de eventos (outbox transaccional, ADR-0009, con RabbitMQ, ADR-0022).\n'
    '- Inicio de sesión para usuarios de fuera de VIRTEX en el proveedor de identidad central (ADR-0006 y ADR-0021).\n'
    '- API pública versionada y notificaciones (webhooks) firmadas (ADR-0017 y ADR-0033).\n\n'
    'Criterio de finalización: las fases 4, 5 y 6 pueden usar estas piezas sin crear las suyas.\n\n'
    + joint('las mismas bases que la API pública',
            'Estas bases son también las de la API pública (ADR-0033). Se construyen una sola vez, en el orden y con los criterios de '
            'aceptación del plan de implantación conjunta, que además pide el pedido de venta antes de que la fase 4 reciba órdenes.')
    + '\n\n'
    'Fase 2 — Identidad empresarial global (antes fase 1)\n',
)
patch(
    '- Vinculación local.\n- Auditoría.\n\nEntregables:\n\n- Directorio interno de identidades.\n',
    '- Vinculación local.\n- Auditoría.\n'
    '- Evidencia de RD por nivel de verificación (19.2).\n'
    '- Reglas de dueño de identidad (5.2).\n\n'
    'Depende de: fase 1.\n\n'
    'Entregables:\n\n- Directorio interno de identidades.\n',
)
patch(
    'Fase 2 — Directorio y conexiones\n',
    'Fase 3 — Directorio y conexiones (antes fase 2)\n',
)
patch(
    '- Administración de representantes.\n- Autorizaciones.\n\nEntregables:\n\n- Directorio empresarial.\n- APIs de conexión.\n- Modelo de relaciones.\n- Motor de autorización.\n- Auditoría de consentimientos.\n- Pruebas de privacidad.\n',
    '- Administración de representantes.\n- Autorizaciones.\n'
    '- Visibilidad por defecto (7.2).\n\n'
    'Depende de: fase 2.\n\n'
    'Entregables:\n\n- Directorio empresarial.\n- APIs de conexión.\n- Modelo de relaciones.\n'
    '- Autorización de conexiones y consentimientos dentro del módulo central (ADR-0007), sin motor aparte.\n'
    '- Auditoría de consentimientos.\n- Pruebas de privacidad.\n\n'
    + fix('C7', 'sin motor de autorización aparte', 'El tercer entregable decía «Motor de autorización».')
    + '\n',
)
patch(
    'Fase 3 — Intercambio documental nativo\n',
    'Fase 4 — Intercambio documental nativo (antes fase 3)\n',
)
patch(
    '- Eventos.\n- Trazabilidad.\n\nPrimeros documentos:\n',
    '- Eventos.\n- Trazabilidad.\n'
    '- Recepción como borrador (11.4).\n\n'
    'Depende de: fase 3, la bandeja común de eventos y, para recibir órdenes, el pedido de venta (11.4).\n\n'
    'Primeros documentos:\n',
)
patch(
    '- Confirmaciones de recepción.\n- Facturas.\n\nEntregables:\n\n- Exchange Gateway.\n',
    '- Confirmaciones de recepción.\n'
    '- Facturas: en RD, vínculo con el e-CF de la DGII (11.2), nunca una segunda copia fiscal.\n\n'
    + fix('C5', 'la factura en RD va por la DGII', 'Este punto decía solo «Facturas».')
    + '\n\nEntregables:\n\n- Exchange Gateway.\n',
)
patch(
    'Fase 4 — Portal externo\n',
    'Fase 5 — Portal externo (antes fase 4)\n',
)
patch(
    '- Despachos.\n- Auditoría.\n\nEntregables:\n\n- Portal.\n',
    '- Despachos.\n- Auditoría.\n\n'
    'Depende de: fase 4 y el inicio de sesión para usuarios de fuera.\n\n'
    'Entregables:\n\n- Portal.\n',
)
patch(
    'Fase 5 — Integraciones externas\n',
    'Fase 6 — Integraciones externas (antes fase 5)\n',
)
patch(
    'La implementación debe priorizar los canales de mayor demanda y no intentar desarrollar todos simultáneamente.\n',
    'La implementación debe priorizar los canales de mayor demanda y no intentar desarrollar todos simultáneamente.\n\n'
    'Cada estándar se implementa con un socio real, su guía y su certificación, o mediante un proveedor certificado (14.6).\n\n'
    'Depende de: fase 4 y la API pública.\n\n'
    + fix('C10', 'cada estándar con un socio real', 'Precisión de la frase anterior.')
    + '\n',
)
patch(
    'Fase 6 — Ecosistema empresarial\n',
    'Fase 7 — Ecosistema empresarial (antes fase 6)\n',
)
patch(
    'Criterio de finalización: Business Network soporta un ecosistema de intercambio empresarial extensible y gobernado.\n',
    'Depende de: el intercambio ya probado (fases 4 a 6).\n\n'
    'Criterio de finalización: Business Network soporta un ecosistema de intercambio empresarial extensible y gobernado.\n\n'
    'Cada fase se cierra con pruebas reales, según las secciones 25 y 31, y con evidencia en vivo (capturas de las pruebas).\n',
)

# ── 25.2 Multi-tenancy — C1 ─────────────────────────────────────────────────────────────────
patch(
    '- Las APIs rechazan contextos de tenant inconsistentes.\n',
    '- Las APIs rechazan contextos de tenant inconsistentes.\n'
    '- La empresa A no ve los mappings, las conexiones privadas ni los documentos de la empresa B del mismo grupo (mismo tenant).\n'
    '- Todas las pruebas de aislamiento se ejecutan con el rol de aplicación `virtex_app`, que no salta la RLS (regla T7 del doc 02).\n\n'
    + fix('C1', 'pruebas de aislamiento', 'Las pruebas entre tenants no detectan una fuga entre empresas del mismo grupo, que comparten tenant.')
    + '\n',
)

# ── 25.11 Registro oficial — A8 (new) ───────────────────────────────────────────────────────
patch(
    'Los objetivos cuantitativos deben definirse mediante requisitos operativos y pruebas de carga, no inventarse antes de conocer la infraestructura disponible.\n',
    'Los objetivos cuantitativos deben definirse mediante requisitos operativos y pruebas de carga, no inventarse antes de conocer la infraestructura disponible.\n\n'
    '25.11. Registro oficial de contribuyentes\n\n'
    + add('A8', 'pruebas del padrón', 'Las secciones 20 y 25 exigen pruebas y monitoreo de cada pieza, y el registro es una pieza nueva.')
    + '\n\n'
    'Con un padrón sintético (nombres con prefijo `QA-`; nunca el archivo real), se debe probar:\n\n'
    '- Archivo cortado o vacío: queda en cuarentena y la versión vigente no cambia.\n'
    '- Columnas cambiadas, renombradas o de más: cuarentena.\n'
    '- Archivo con una codificación distinta de la declarada, o con una fila que no se puede leer: cuarentena, indicando la fila y la columna.\n'
    '- Valores tal como vienen en el archivo: ninguna carga reescribe nombres, fechas ni estados, y un campo vacío queda vacío.\n'
    '- Variación de filas por encima del umbral: cuarentena hasta revisión.\n'
    '- Identificadores del padrón que no cumplen el dígito verificador: se aceptan y entran en la lista de excepciones.\n'
    '- Cambio de versión de una sola vez: ninguna consulta ve una mezcla de dos versiones.\n'
    '- Alerta cuando la versión vigente supera las 48 horas.\n'
    '- Límites de consulta y bloqueo de extracción masiva, con el rol `virtex_app`.\n',
)

# ── 26.5 Internacionalización — A2, A1, C5 ──────────────────────────────────────────────────
patch(
    'No se debe introducir lógica exclusiva de República Dominicana en el núcleo global.\n',
    'No se debe introducir lógica exclusiva de República Dominicana en el núcleo global.\n\n'
    'Lo propio de República Dominicana —la evidencia por nivel de 19.2, el padrón de la DGII (4.6) y el canal e-CF (11.2 y 14.2)— vive en el adaptador de RD (`apps/backend/api/src/app/markets/do`), detrás de contratos comunes que cada país implementa a su manera.\n\n'
    + '> ➕ **Precisión: dónde vive lo de RD.** Se deriva del cambio 5 y de las adiciones 1 y 2. Ver [cambios y adiciones](02-cambios-y-justificacion.md).'
    + '\n',
)

# ── 27 Riesgos ──────────────────────────────────────────────────────────────────────────────
patch(
    'Pérdida de evidencia| Retención y auditoría protegida\n',
    'Pérdida de evidencia| Retención y auditoría protegida\n'
    'Aislamiento por tenant en lugar de entidad legal| RLS por "organization_id" y pruebas entre empresas del mismo grupo con `virtex_app` (3.4, 17.2 y 25.2)\n'
    'Exposición de datos personales del padrón| Consulta por número exacto, búsqueda por nombre solo de personas jurídicas, límites de consulta, sin exportación masiva y opinión legal (4.6 y 18.7)\n'
    'Padrón desactualizado o con formato cambiado| Validación de cada carga, cuarentena, versión vigente intacta y alerta a las 48 horas (4.6, 20.3 y 25.11)\n'
    'Contribuyentes reales rechazados por el dígito verificador| Lo que está en el padrón es válido; lista de excepciones generada en cada carga (19.2)\n'
    'Fraude por cambio de datos bancarios| Reautenticación, aviso a las conexiones, plazo de espera y confirmación de cada pagador (17.8)\n'
    'Dos versiones de la misma factura en RD| La factura viaja solo por el e-CF de la DGII (11.2)\n\n'
    + '> ➕ **Riesgos nuevos.** Las seis últimas filas cubren los riesgos que atienden o traen los cambios 1 y 5 y las adiciones 1, 2 y 4. Ver [cambios y adiciones](02-cambios-y-justificacion.md).'
    + '\n',
)

# ── 28 Reglas — C1 y reglas nuevas ──────────────────────────────────────────────────────────
patch(
    '31. Tenant conserva la frontera técnica de aislamiento.\n',
    '31. Tenant conserva la frontera de residencia y ejecución, y confina las operaciones de grupo; la frontera de aislamiento de los datos es la entidad legal (3.4).\n\n'
    + fix('C1', 'aislamiento', 'Decía «Tenant conserva la frontera técnica de aislamiento.»')
    + '\n',
)
patch(
    '53. No se deben modificar decisiones arquitectónicas aprobadas sin el procedimiento correspondiente.\n',
    '53. No se deben modificar decisiones arquitectónicas aprobadas sin el procedimiento correspondiente.\n\n'
    '54. La RLS sigue por "organization_id", no se cambia a "tenant_id", y la identidad global nunca da acceso.\n\n'
    '55. El registro oficial de contribuyentes es una fuente de referencia: nunca crea identidades ni puebla el directorio.\n\n'
    '56. En República Dominicana la factura viaja siempre por el e-CF de la DGII.\n\n'
    '57. Lo recibido por la red entra como borrador en el sistema de quien recibe.\n\n'
    '58. La red no mueve ni guarda dinero.\n\n'
    '59. El contenido de los documentos vive en los tenants de quien envía y de quien recibe.\n\n'
    '> ✎ **Reglas nuevas.** La 54 es la regla del cambio 1; las 55 a 59 dejan como regla los cambios 3, 5, 6 y 9 y la adición 5. Ver [cambios y adiciones](02-cambios-y-justificacion.md).\n',
)

# ── 29.5 ADR — A1 ───────────────────────────────────────────────────────────────────────────
patch(
    '- Verificación internacional.\n\nLos ADR deben documentar contexto, alternativas, decisión, consecuencias y estado.\n',
    '- Verificación internacional.\n'
    '- Registro oficial de contribuyentes por país (ADR-0047, en propuesta).\n'
    '- Business Network como capacidad, con esta propuesta corregida (ADR-0032, en propuesta).\n\n'
    + add('A1', 'ADR del registro', 'El registro oficial de contribuyentes es una decisión de arquitectura propia, útil fuera de la red.')
    + '\n\nLos ADR deben documentar contexto, alternativas, decisión, consecuencias y estado.\n',
)

# ── 31 Criterios — A1 y A8 ──────────────────────────────────────────────────────────────────
patch(
    '30. Que existe evidencia verificable de funcionamiento.\n',
    '30. Que existe evidencia verificable de funcionamiento.\n'
    '31. Que el registro oficial de contribuyentes se carga, se versiona y se vigila, y nunca se usa como directorio de la red.\n\n'
    + '> ➕ **Criterio nuevo.** Deja como criterio de terminado las adiciones 1 y 8. Ver [cambios y adiciones](02-cambios-y-justificacion.md).'
    + '\n',
)

# ── Implantación conjunta con la API pública (actualización del 21-12-2026) ─────────────────
# 14.4 API REST
patch(
    '- Correlation IDs.\n\n14.5. Webhooks\n',
    '- Correlation IDs.\n\n'
    + joint('una sola API',
            'Estas APIs son parte de la API pública de VIRTEX (ADR-0033): la misma dirección (`api.virtex.com/v1`), el mismo contrato y su '
            'versionado, las aplicaciones e instalaciones, la empresa de cada petición, los alcances del catálogo de permisos, las cuotas, la '
            'idempotencia, los errores y las trazas. Cubren cada punto de esta lista; la red no construye otra API.')
    + '\n\n14.5. Webhooks\n',
)
# 14.5 Webhooks
patch(
    '- Registro de resultados.\n\n14.6. EDI y formatos comerciales\n',
    '- Registro de resultados.\n\n'
    + joint('un solo servicio de webhooks',
            'Los webhooks de la red los entrega el servicio común de la API pública: cabeceras de Standard Webhooks, secreto rotable con dos '
            'firmas vigentes, reintentos durante 72 horas, destinos verificados y protegidos contra SSRF, y desactivación con aviso al '
            'administrador. Cubre cada punto de esta lista.')
    + '\n\n14.6. EDI y formatos comerciales\n',
)
# 16.9 Integraciones
patch(
    '"business_endpoint_credential_reference"| Referencias a credenciales seguras\n'
    '"business_webhook_subscription"| Suscripciones\n'
    '"business_exchange_attempt"| Intentos de intercambio\n\n'
    'Los secretos no deben almacenarse en texto plano en estas entidades.\n\n'
    'Deben utilizarse los mecanismos de gestión de secretos existentes.\n',
    '"business_endpoint_credential_reference"| Referencias a credenciales seguras\n'
    '"business_exchange_attempt"| Intentos de intercambio\n\n'
    'Los secretos no deben almacenarse en texto plano en estas entidades.\n\n'
    'Deben utilizarse los mecanismos de gestión de secretos existentes.\n\n'
    'Las suscripciones a los webhooks de la red son suscripciones del servicio común de la API pública, filtradas a los eventos de la red, '
    'así que la tabla "business_webhook_subscription" de la versión original no se crea. Las demás entidades de esta sección sirven a los '
    'canales propios de la red (cXML, X12, EDIFACT, AS2, correo y adaptadores) y se mantienen; un destino de webhook se registra en el '
    'servicio común, no aquí.\n\n'
    + joint('sin un segundo servicio de webhooks',
            'La tabla tenía la fila "business_webhook_subscription" (Suscripciones). Lo exigen 2.10 y 16.10: no duplicar un mecanismo que ya '
            'satisface estos requisitos.')
    + '\n',
)
# 21.2 Integration API
patch(
    '- Gestionar webhooks.\n- Administrar credenciales mediante referencias seguras.\n\n21.3. Contratos\n',
    '- Gestionar webhooks.\n- Administrar credenciales mediante referencias seguras.\n\n'
    + joint('la Integration API',
            'Los webhooks y el acceso de las aplicaciones se administran con las piezas comunes de la API pública: el servicio de webhooks y '
            'las aplicaciones e instalaciones (ADR-0033). Esta API administra los canales propios de la red y sus credenciales.')
    + '\n\n21.3. Contratos\n',
)

text = original
for i, (old, new) in enumerate(PATCHES, 1):
    count = text.count(old)
    if count != 1:
        raise SystemExit(f'patch {i}: el texto original aparece {count} veces:\n{old[:200]}')
    text = text.replace(old, new)
print(f'{len(PATCHES)} reemplazos aplicados')
if work:
    (work / 'propuesta-corregida.txt').write_text(text, encoding='utf-8')

# Every original line that a patch did not explicitly rewrite must still be there.
corrected_lines = set(text.split('\n'))
rewritten = set()
for old, new in PATCHES:
    for line in old.split('\n'):
        if line and line not in new.split('\n'):
            rewritten.add(line)
missing = [line for line in original.split('\n') if line and line not in corrected_lines and line not in rewritten]
if missing:
    raise SystemExit(f'líneas originales perdidas: {missing[:5]}')
print(f'líneas reescritas a propósito: {len(rewritten)}')
if work:
    (work / 'lineas-reescritas.txt').write_text('\n'.join(sorted(rewritten)) + '\n', encoding='utf-8')


# ── Markdown ────────────────────────────────────────────────────────────────────────────────
def snake(match):
    return f'`{match.group(1)}`'


def markdown(plain):
    rows = plain.split('\n')
    md = []
    i = 0
    prev_nonblank = ''
    while i < len(rows):
        line = rows[i]
        # Tables: a run of `A| B` lines.
        if '| ' in line and not line.startswith('>') and not line.startswith('- ') and re.match(r'^[^|]+\| ', line):
            run = []
            while i < len(rows) and re.match(r'^[^|]+\| ', rows[i]) and not rows[i].startswith('>'):
                run.append([cell.strip() for cell in rows[i].split('| ', 1)])
                i += 1
            header, body = run[0], run[1:]
            md.append(f'| {header[0]} | {header[1]} |')
            md.append('|---|---|')
            for a, b in body:
                md.append(f'| {a} | {b} |')
            prev_nonblank = md[-1]
            continue
        if re.match(r'^\d{1,2}\. \S', line) and prev_nonblank == '---':
            line = '## ' + line
        elif re.match(r'^\d{1,2}\.\d{1,2}\. \S', line):
            line = '### ' + line
        elif re.match(r'^(Fase \d+|Bases en paralelo) — ', line):
            line = '### ' + line
        elif re.match(r'^[A-C]\. [A-Z]', line) and prev_nonblank.startswith(('Se contemplan', 'No debe modificar', 'La autoridad', '> ➕')):
            line = '#### ' + line
        if line == '---' and md and md[-1] != '':
            md.append('')
        md.append(line)
        if line.strip():
            prev_nonblank = line.strip()
        i += 1
    result = '\n'.join(md)
    result = re.sub(r'"([a-z][a-z0-9_.]*[a-z0-9_])"', snake, result)
    return result


body = markdown(text)
header = (
    '# VIRTEX Business Network — propuesta corregida\n\n'
    '**Estado:** `planned` · Propuesta · 2026-12-20 · Decisión registrada en '
    '[ADR-0032](../../arquitectura/adr/0032-virtex-business-network.md) (propuesta).\n\n'
    'Es la propuesta original completa ([00-propuesta-original.txt](00-propuesta-original.txt)), sin omitir ni resumir nada, '
    'con 10 cambios y 8 adiciones aplicados en su sitio, y las notas de la implantación conjunta con la API pública. Cada cambio queda marcado:\n\n'
    '- **✎ Corrección Cn**: el texto de la propuesta se cambió. El recuadro cita lo que decía y explica por qué.\n'
    '- **➕ Adición An**: texto o sección que la propuesta no tenía.\n'
    '- **🔗 Implantación conjunta**: nota de la actualización del 21-12-2026, que aplica el '
    '[plan de implantación conjunta con la API pública](../implantacion-conjunta-api-y-business-network.md). Si cambia el texto de la '
    'propuesta, el recuadro cita lo que decía.\n\n'
    'La justificación completa de cada cambio está en [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md). '
    'Las secciones y reglas sin recuadro se mantienen palabra por palabra; solo se les dio formato Markdown '
    '(títulos, tablas e identificadores entre comillas como código).\n\n'
    'Todo lo regulatorio queda **a verificar con contador o abogado local**.\n\n---\n\n'
)
(out / '01-propuesta-corregida.md').write_text(header + body.strip('\n') + '\n', encoding='utf-8')
print('ok')
