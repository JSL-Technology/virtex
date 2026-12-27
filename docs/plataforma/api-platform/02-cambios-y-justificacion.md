# VIRTEX API Platform — qué cambia de la propuesta y por qué

**Fecha:** 2026-12-20 · **Estado:** propuesta (`planned`) · **Decisión:** [ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md)

Responde a la pregunta «¿la propuesta original de la API pública de VIRTEX cambia o se mantiene igual? Y si
cambia, ¿qué cambia?», con la justificación de cada punto. El tiempo y el dinero no fueron criterio.

- La propuesta original, palabra por palabra: [00-propuesta-original.txt](00-propuesta-original.txt).
- La propuesta con estos cambios aplicados en su sitio: [01-propuesta-corregida.md](01-propuesta-corregida.md).
- El análisis (robustez, competencia, qué hacer y qué no, pros y contras, cómo funciona):
  [03-analisis-inicial.md](03-analisis-inicial.md). Donde ese análisis y este documento difieren, prevalece este.
- Cómo se implanta junto con VIRTEX Business Network:
  [../implantacion-conjunta-api-y-business-network.md](../implantacion-conjunta-api-y-business-network.md).

## Respuesta corta

La propuesta se mantiene en casi todo. Cambian 14 puntos concretos, se agregan 11 piezas que no tenía y las
fases conservan su contenido y su orden, pero pasan a depender de lo que necesitan en vez de meses. Además,
se retiran 4 afirmaciones de la primera pasada del análisis.

El 21-12-2026 se descargaron las especificaciones que se podían descargar, y corrigieron tres datos de este
análisis. OpenAPI 3.2.1 sí existe, como decía la propuesta. La firma asimétrica de Standard Webhooks ahora es
`v2a`. Y lo nuevo de MCP es el `iss` del RFC 9207. Ninguna decisión cambia, y aparece un hallazgo más en el
código. Ver la
[actualización del 21-12-2026](#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones).

Para llegar a esto se releyeron las 23 secciones de la propuesta y se contrastaron con los ADR, los
capítulos de arquitectura de VIRTEX y el código. Ningún cambio se justifica por ahorrar tiempo o dinero.
Cada uno tiene al menos una de estas razones:

- contradice una decisión ya aceptada en VIRTEX;
- crea un riesgo de seguridad, fiscal o legal;
- no coincide con el código real: nombres, rutas, permisos, eventos o tablas;
- hay un estándar publicado que resuelve lo mismo y que los integradores ya conocen;
- la propia propuesta lo exige, por ejemplo exponer solo lo implementado o no conectar la API directamente
  al ERP;
- una dependencia técnica obliga a hacerlo en ese orden.

## Lo que se retira del análisis inicial

El análisis se hizo en dos pasadas: primero contra la documentación de arquitectura y después contra el
código. Estas cuatro afirmaciones de la primera pasada (dos de ellas dichas en los avisos de avance de la
conversación) no se sostuvieron al verificarlas, y no aparecen ni en [03](03-analisis-inicial.md) ni en
[01](01-propuesta-corregida.md):

1. **Que VIRTEX tiene 14 eventos de negocio.** Tiene 19, declarados en tres archivos de
   `contracts/business-events/`: 15 en `business-events.contract.ts`, 3 de nómina en `payroll-run.events.ts`
   y 1 de presupuesto en `budget.events.ts` (adición 5).
2. **Que la API pública sería un subconjunto de las rutas internas, marcadas como públicas.** Las rutas
   internas tienen nombres pensados para las pantallas: los productos están en `/api/v1/inventory` y los
   almacenes en `/api/v1/wms/warehouses`. La API pública es un contrato propio, con controladores propios que
   llaman a los mismos servicios (cambio 4).
3. **Que una simulación que ejecuta y deshace la transacción gastaría números de una secuencia de
   PostgreSQL.** La numeración fiscal no usa secuencias: en el código no hay ningún `nextval`. Los números
   salen de rangos que se bloquean con `SELECT … FOR UPDATE` dentro de la transacción de emisión
   (`einvoicing/services/fiscal-range.service.ts`). La razón correcta es ese bloqueo, que frenaría las ventas
   reales, y el riesgo de que un fallo al deshacer deje una emisión real (cambio 9).
4. **Que los errores de VIRTEX salen como `{statusCode, code, message, timestamp, path}`.** Salen como
   `{statusCode, code, messageKey, params, timestamp, path}` (`i18n/i18n-exception.filter.ts`, al responder).
   Lo desactualizado es el comentario de la cabecera de ese mismo archivo, que todavía dice `message`
   (cambio 5).

## Actualización del 21-12-2026 · Lo que corrigieron las copias de las especificaciones

El 20-12-2026, el análisis se apoyó en búsquedas web. El 21-12-2026 se descargaron, desde el repositorio
oficial de cada especificación, las que se podían descargar: OpenAPI, Standard Webhooks, CloudEvents, el OWASP
API Security Top 10 y la autorización de MCP. Están en [evidencias/](evidencias/README.md), con su licencia y
su huella. Al leerlas, tres datos de este documento no se sostuvieron:

1. **OpenAPI 3.2.1 sí existe.** Es un parche de la 3.2 publicado el 10-09-2026, según el historial de
   revisiones de la propia especificación (apéndice A de la
   [copia](evidencias/estandares/openapi/3.2.1.md), línea 4834). La propuesta original tenía razón al citarla:
   la búsqueda 13 solo la había encontrado en un agregador. La 3.2.0 es del 19-09-2025, no del 23, que es la
   fecha del anuncio. El cambio 6 se mantiene, porque no depende de esa versión: VIRTEX publica en 3.1 porque
   su generador escribe 3.0.0 y el capítulo 10 fija 3.1. Lo que se corrige es su justificación.
2. **La firma asimétrica de Standard Webhooks es `v2a`.** Firma con Ed25519 el SHA-256 de
   `endpoint_id.msg_id.timestamp.payload`, con un par de claves por entorno que puede vivir en un KMS. La
   `v1a` que encontró la búsqueda 17 quedó obsoleta
   ([copia](evidencias/estandares/standard-webhooks/standard-webhooks.md), línea 236). Se corrige el cambio 8.
3. **El RFC 8707 ya era obligatorio para los clientes MCP el 25-11-2025**
   ([copia](evidencias/estandares/mcp/authorization-2025-11-25.mdx), línea 402). No lo hizo obligatorio la
   revisión del 28-07-2026, como decía una fuente que no era oficial. Lo que esa revisión añade es el `iss`
   del RFC 9207 ([copia](evidencias/estandares/mcp/authorization-2026-07-28.mdx), líneas 194 a 209): el
   servidor de autorización debería enviarlo y, si lo envía, tiene que anunciarlo en sus metadatos. Se
   corrige el cambio 12.

**El hallazgo nuevo.** El servidor OAuth del MCP de VIRTEX ya envía `iss` en sus respuestas de autorización
(`ai/mcp/mcp-oauth.controller.ts`, líneas 108 a 114), pero sus metadatos (`ai/mcp/mcp-urls.ts`,
`oauthMetadata`) no traen `authorization_response_iss_parameter_supported: true`. Es el hallazgo 6 del
[README](README.md#hallazgos-en-el-código). Se corrige junto con los otros cinco, cuando lo permitan los
verticales.

**Dónde se corrigió:**

- en este documento: la respuesta corta y los cambios 6, 8 y 12;
- en [01](01-propuesta-corregida.md): la línea de 8.2 y las notas C6, C8 y C12;
- en [03](03-analisis-inicial.md): la tabla de estándares y las fuentes;
- en [ADR-0033](../../arquitectura/adr/0033-virtex-api-platform.md): el contexto, el punto 7 y el estado en el
  código;
- en el [README](README.md) y el [plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md):
  el hallazgo 6;
- en el [registro de búsquedas](../busquedas-web-api-platform-2026-12-20.md): el uso de las búsquedas 13, 17 y
  22, que ahora dice qué corrigieron las copias, y el de las 24 y 28, que dice qué confirmaron. Sus resúmenes
  se conservan tal como los dio el buscador.

Lo demás se mantiene: las cabeceras y el secreto `whsec_` de Standard Webhooks, los atributos obligatorios de
CloudEvents, los diez riesgos del OWASP API Security Top 10 de 2023 y lo que MCP pide sobre el RFC 8707 y los
documentos de metadatos de cliente coinciden con las copias. Y dos datos que venían solo del buscador quedaron
confirmados: CloudEvents es un proyecto graduado de la CNCF desde el 25-01-2024, y el comando
`oasdiff breaking --fail-on ERR` es el de la documentación oficial de oasdiff (búsquedas 24 y 28).

## Lo que se mantiene igual

Se mantiene la mayor parte: las secciones 1 a 23, salvo los puntos que cambian abajo. Es decir:

- la visión de una plataforma de integración, no una API suelta, con portal, ecosistema y marketplace;
- la regla de exponer solo lo implementado y habilitado, y de que la API no acceda a las tablas sino a los
  servicios de negocio (introducción y 1);
- los nueve dominios funcionales y sus operaciones, con el inventario como libro de movimientos inmutable
  (2.3) y los permisos financieros separados por consulta, creación, aprobación, contabilización y reversión
  (2.7);
- una capa de plataforma independiente en lugar de controladores conectados directamente al ERP, y el
  monolito modular en lugar de microservicios (3);
- el aislamiento entre empresas como uno de los aspectos más críticos, con pruebas automatizadas de que no
  exista acceso cruzado (3.4);
- OAuth 2.0 con *client credentials* y *authorization code* con PKCE, sin el flujo de contraseña ni
  credenciales incrustadas, y la combinación de RBAC y ABAC (4);
- los tres tipos de aplicación: privadas, públicas y de socios certificados (4.4);
- los webhooks firmados, con entrega al menos una vez, procesamiento idempotente, reintentos, registro de
  entregas y reenvío (5);
- las convenciones de la API: versionado, errores estandarizados, paginación, filtros y ordenamiento,
  idempotencia y operaciones masivas (6);
- la seguridad en capas (7.1 a 7.5) y la auditoría de negocio, que no depende solo de los registros técnicos
  (7.4);
- el portal de desarrolladores, la documentación generada del contrato, el sandbox y los SDK generados (8);
- las cuotas configurables (por organización, aplicación, endpoint, tipo de operación, ventana, plan,
  consumo mensual y operaciones concurrentes), con valores que se fijan por pruebas de capacidad, y la
  analítica de consumo (9);
- la escalabilidad horizontal, la caché con invalidación por eventos de negocio, el procesamiento
  asíncrono, el aislamiento de cargas y la bandeja de salida transaccional en lugar de transacciones
  distribuidas (10);
- la observabilidad, la restauración probada antes que la multirregión, la matriz de pruebas y el gobierno
  de la API (11 a 14);
- el ecosistema de integraciones, el programa de partners y los adaptadores por país (15 y 16);
- las diez decisiones innegociables de la sección 22.

**Por qué se mantiene:**

- Coincide con decisiones aceptadas de VIRTEX: API pública y marketplace gobernado (ADR-0017), monolito
  modular (ADR-0003), autorización en una sola función (ADR-0007), bandeja de salida y entrega al menos una
  vez (ADR-0009), confiabilidad y observabilidad (ADR-0016), seguridad desde el diseño (ADR-0012) y el
  capítulo 10 de arquitectura, que ya fija la mayoría de estas reglas.
- Coincide con lo que hacen las API de referencia del mercado (Stripe, Shopify, Xero, Business Central,
  QuickBooks y Square): versionado y deprecación explícitos, idempotencia, webhooks firmados, alcances y
  límites por aplicación. La comparación está en [03](03-analisis-inicial.md#3-qué-hace-la-competencia).
- Varias cosas que podrían parecer cambios ya estaban en la propuesta:
  - no prometer entrega exactamente una vez (5.2);
  - no intentar resolver todos los procesos con transacciones distribuidas, sino con la bandeja de salida
    (10.5);
  - no tomar los valores de las cuotas como definitivos sin pruebas de capacidad (9.1);
  - no activar una arquitectura multirregión activa-activa desde el primer día (12);
  - no dar a un agente de IA acceso directo e ilimitado a toda la API (19.5).

## Lo que cambia

### Cambio 1 · El API Gateway (1, 3.1, 3.2, 3.3, 9.1, 17, 21 y 22)

- **Dice:**
  - «API Gateway, WAF, protección DDoS, CDN cuando corresponda y balanceadores» (3.1);
  - «Kong, Apigee o AWS API Gateway» (3.2);
  - «Es una pieza obligatoria de la propuesta» y «Todas las solicitudes externas deberían pasar por el
    gateway» (3.3);
  - y lo repite en 1, 21 y en la decisión 7 de 22.
- **Cambia a:**
  - se mantienen todas las funciones del gateway, sin un producto de API management aparte;
  - el borde de AWS (CloudFront y AWS WAF, ADR-0020) hace lo que no necesita saber quién llama: TLS, WAF,
    DDoS, límites de tamaño, límites de frecuencia gruesos y el enrutamiento a la celda de la empresa;
  - el módulo de la API pública, dentro del monolito, hace lo que sí: autenticar, autorizar con la función
    única (ADR-0007), resolver la empresa de la petición, aplicar las cuotas por instalación y plan, la
    idempotencia, los errores y la auditoría;
  - una tabla en 3.3 dice dónde vive cada una de las diez responsabilidades de la lista;
  - si algún día hace falta un producto de gateway, entra con su propio ADR.
- **Por qué:**
  - AWS dice en su documentación que las claves y los planes de uso de API Gateway no deben usarse para
    autenticar ni autorizar, y que sus límites se aplican en la medida de lo posible. La autorización tiene
    que estar donde están los permisos.
  - ADR-0007 exige una sola función que decide. Un gateway con sus propias políticas sería un segundo sitio
    que autoriza, y dos sitios que autorizan terminan contestando distinto.
  - Portabilidad razonable (ADR-0020): CloudFront y WAF ya están entre los servicios administrados que ese
    ADR eligió; Apigee es de Google Cloud; Kong es un componente más, con su propio estado, que operar; y
    AWS API Gateway no está en esa lista y su configuración (planes de uso, autorizadores) no se lleva tal
    cual a otro proveedor.
  - Un salto más suma latencia en cada llamada sin aportar una función que el borde y el módulo no cubran.
- **En la versión corregida:** notas en 1 y 3.1; la fila de 3.2; la tabla nueva de 3.3; notas en 9.1, 17,
  21 y 22.

### Cambio 2 · Las tecnologías ya decididas (1, 3.2 y 21)

- **Dice:** «Sin conocer el stack actual, esta sería mi selección de referencia», con «OAuth 2.0 / OIDC»,
  «RabbitMQ o Kafka», «PostgreSQL o tecnología actual del ERP», «Kubernetes cuando la escala lo justifique»
  y «Terraform u OpenTofu»; y lo mismo en 21.
- **Cambia a:** las decisiones ya aceptadas:
  - Keycloak (ADR-0021);
  - RabbitMQ (Amazon MQ) detrás del puerto `MessageBus` (ADR-0022), con Kafka solo por un ADR nuevo;
  - PostgreSQL (ADR-0004);
  - Kubernetes cuando la arquitectura y la operación lo justifiquen, con un ADR (ADR-0011);
  - Terraform (ADR-0011 y ADR-0020).

  La «Event Platform» de 1 es la bandeja de salida y la de entrada, con RabbitMQ (ADR-0009).
- **Por qué:**
  - La propuesta se escribió sin conocer el stack, y lo dice en 3.2 y en 23. Ya se conoce.
  - Cada una de esas piezas tiene un ADR aceptado. Una decisión aceptada se cambia con un ADR que la
    reemplace, no en una especificación.
  - Dejar alternativas abiertas («o Kafka», «u OpenTofu») en una especificación deja la decisión a quien
    implemente.
  - Hecho comprobado en el código: los 19 eventos de negocio se emiten hoy dentro del proceso, sin bandeja
    de salida, y el propio código advierte que si el proceso cae entre el commit y el envío, el efecto se
    pierde (`shared/after-commit/after-commit.service.ts`: «It is not a transactional outbox»). La bandeja
    de salida es requisito de los webhooks.
- **En la versión corregida:** nota en 1; cinco filas y una nota en 3.2; cuatro viñetas y una nota en 21.

### Cambio 3 · La empresa de cada petición (3.4)

- **Dice:** «El backend obtiene el tenant del contexto autenticado, nunca de un valor arbitrario enviado
  por el usuario» y «La base de datos incorpora políticas de seguridad por fila cuando resulte compatible».
- **Cambia a:**
  - una nota de terminología: en VIRTEX la frontera de aislamiento es la empresa (entidad legal), y el
    tenant es dónde viven los datos;
  - la petición nombra la empresa con la cabecera `X-Virtex-Organization`, obligatoria en las rutas de una
    empresa, y el servidor solo la acepta si está entre las empresas concedidas a la instalación y, cuando
    la aplicación actúa por un usuario, también entre las de ese usuario;
  - una empresa ajena se contesta igual que una inexistente;
  - la seguridad por fila se aplica siempre;
  - la capa centralizada que pide la propuesta ya existe (`ActiveCompanyResolver`) y se extiende a las
    instalaciones, sin copiarla.
- **Por qué:**
  - Una instalación puede tener concedidas varias empresas, por ejemplo las razones sociales de un grupo. Si
    el servidor eligiera la empresa por su cuenta, una escritura podría caer en otra empresa del grupo sin
    que el cliente lo pidiera. Obligar a nombrarla elimina ese error, y validarla contra lo concedido
    elimina el riesgo del «valor arbitrario».
  - La seguridad por fila de VIRTEX está en las 190 tablas protegidas y se prueba con el rol restringido de
    la aplicación ([doc 02](../../arquitectura/02-tenencia-y-datos.md)). «Cuando resulte compatible» la
    volvería opcional, y es la última barrera cuando una consulta olvida su filtro.
  - `shared/tenancy/active-company.ts` ya resuelve la empresa de cada ventana con la misma cabecera, valida
    la forma del valor antes de buscarlo, trata igual hacia fuera una empresa que no existe y una ajena, y
    explica por qué no debe existir una segunda copia: «Dos copias de la regla serían dos sitios donde
    olvidar una mitad».
  - Contestar igual a una empresa ajena que a una inexistente impide usar la API para averiguar qué
    empresas existen (autorización por objeto, API1:2023 del OWASP API Security Top 10).
- **En la versión corregida:** 3.4: nota inicial, dos viñetas y nota final.

### Cambio 4 · Una dirección pública y los nombres de VIRTEX (2.1 a 2.9, 6.1, 6.4 y 6.5)

- **Dice:** `/api/v1/...` en los ejemplos de 2 y `https://api.virtex.com/v1/...` desde 6.1;
  `GET /api/v1/organizations` para la empresa; `/sales` y `/sales/{id}/returns` para las ventas.
- **Cambia a:**
  - una sola dirección pública, `https://api.virtex.com/v1/...`, servida por un proceso aparte de la misma
    imagen, sin cookies, con CORS sin credenciales y con reglas de WAF y límites propios; `/api/v1` sigue
    siendo la API interna de las aplicaciones de VIRTEX;
  - un contrato propio, con controladores propios que llaman a los mismos servicios de negocio, en lugar
    de marcar como públicas las rutas internas;
  - `GET /v1/organization` (el suscriptor) y `GET /v1/companies` (las empresas concedidas);
  - la venta confirmada es la factura: `/v1/invoices`, `POST /v1/invoices/{id}/issue` y
    `POST /v1/invoices/{id}/credit-note`; las cotizaciones, en `/v1/quotes`.
- **Por qué:**
  - La propia propuesta usa dos direcciones: `/api/v1` en 2 y `api.virtex.com/v1` en 6.1, 6.4 y 6.5. Hace
    falta una.
  - Un host propio permite reglas distintas para el tráfico de máquinas: sin cookies no hay falsificación
    de peticiones entre sitios que cuidar, CORS va sin credenciales, y el WAF y los límites son propios.
    La tabla de subdominios del capítulo 08 (que desarrolla ADR-0014) ya tiene `developers.` y `status.`;
    `api.` se añade a ella cuando se acepte ADR-0033, y lo confirma el responsable del producto, que es quien
    decide ADR-0014.
  - Las rutas internas tienen nombres pensados para las pantallas: los productos están en
    `/api/v1/inventory` y los almacenes en `/api/v1/wms/warehouses`. Publicarlas congelaría esos nombres y
    cada cambio de pantalla rompería a los integradores. La propuesta ya lo pide en 3: «No diseñaría VIRTEX
    API como un conjunto de controladores conectados directamente al ERP». El capítulo 10 pide que la API
    pública sea «un subconjunto declarado y estable de la API»: se cumple con controladores propios, que
    solo existen si se declaran.
  - En VIRTEX la organización es el suscriptor y la empresa es la entidad legal (ADR-0005 y
    [glosario](../../arquitectura/glosario.md)).
  - VIRTEX no tiene una «venta» aparte de la factura: la factura se crea como borrador, se emite y se
    corrige con notas de crédito y de débito, y la devolución es una nota de crédito que devuelve la
    mercancía al inventario (`SALE_RETURN` en el kárdex). Los estados reales de la factura son borrador,
    pendiente, cobrada, cobrada en parte, anulada y nota de crédito (`InvoiceStatus`).
- **En la versión corregida:** los ejemplos de 2.1, 2.2, 2.3, 2.4, 2.5, 2.9, 6.1, 6.4 y 6.5, cada uno con su
  nota.

### Cambio 5 · Importes, identificadores, fechas y errores (6.2 y 6.3)

- **Dice:** «fechas ISO 8601 en UTC»; `"id": "prd_01JXYZ"`; `"price": 1500.00`; y
  `"type": "https://api.virtex.com/problems/validation-error"`.
- **Cambia a:**
  - instantes en RFC 3339 y UTC, y fechas de negocio y fiscales como fecha sola, en la zona de la
    jurisdicción de la empresa;
  - importes y cantidades como texto decimal exacto, con la moneda en ISO 4217;
  - los UUID que VIRTEX ya usa;
  - el `type` del error en `developers.virtex.com`, y `message_key`, la clave localizable de VIRTEX.
- **Por qué:**
  - Un número JSON con decimales se lee como coma flotante en JavaScript y en la mayoría de los clientes, y
    al sumar importes se pierden centavos. VIRTEX redondea con una regla única (`common/money`, ADR-0030) y
    no admite diferencia entre el e-CF y la venta; el texto decimal lleva ese valor exacto. Sirve también
    para las cantidades, que en VIRTEX tienen hasta 6 decimales (`stock_movements.quantity` es
    `decimal(18,6)`).
  - Una fecha fiscal no es un instante. República Dominicana está en UTC−4: el 31 de diciembre a las 21:00
    en Santo Domingo es el 1 de enero a la 01:00 en UTC, otro período fiscal. VIRTEX ya guarda la fecha de
    emisión de la factura como fecha sola (`issueDate`, columna `date`).
  - Los UUID ya son opacos y únicos. Un identificador nuevo obligaría a mantener un mapa por recurso y a
    traducirlo en cada llamada y en cada evento.
  - RFC 9457 recomienda que el `type` lleve a documentación legible, y la documentación vive en
    `developers.virtex.com` (capítulos 08 y 10). La clave localizable la pide el capítulo 10 y ya la devuelve el
    filtro de errores (`messageKey`).
- **En la versión corregida:** 6.2 (texto, ejemplo y nota) y 6.3 (ejemplo y nota).

### Cambio 6 · El contrato y su ciclo de vida (3.2, 8.2, 14.2 y 14.3)

- **Dice:** «OpenAPI 3.x» (3.2); «La especificación OpenAPI 3.2.1 es una referencia vigente…» (8.2); el
  diseño primero de 14.2, sin decir cómo se hace cumplir; e «Incluir cabeceras de deprecación cuando
  proceda» (14.3).
- **Cambia a:**
  - OpenAPI 3.1 ahora, como fija el capítulo 10, con conversión y validación en la integración continua, y
    3.2 cuando las herramientas la soporten;
  - el contrato como código: `openapi.public.json` en el repositorio, cada cambio revisado como diferencia
    en el pull request con dueños obligatorios (CODEOWNERS), Spectral para las convenciones,
    `oasdiff breaking --fail-on ERR` contra los cambios incompatibles y pruebas generadas desde el contrato
    (Schemathesis);
  - una definición de compatible: solo añadir, con clientes que toleran campos y valores nuevos;
  - siempre las cabeceras `Deprecation` (RFC 9745) y `Sunset` (RFC 8594), con 12 meses de convivencia.
- **Por qué:**
  - La propuesta cita bien la versión vigente: la 3.2.1 es un parche de la 3.2 publicado el 10-09-2026, y la
    3.2.0 es del 19-09-2025, según el historial de revisiones de la especificación
    ([copia](evidencias/estandares/openapi/3.2.1.md), líneas 4830 a 4838). Lo que se corrige es la versión
    en la que VIRTEX publica, por la razón siguiente, y la cita «OpenAPI Initiative Publications +1» que dejó
    el buscador. (Hasta el 21-12-2026 este punto decía que la 3.2.1 no se podía verificar; ver la
    [actualización del 21-12-2026](#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones).)
  - El generador del proyecto, `@nestjs/swagger` 11.4.7, escribe `openapi: '3.0.0'`, y su
    `setOpenAPIVersion` solo cambia ese texto, no el formato. Declarar 3.1 sin convertir ni validar
    publicaría un contrato que dice ser lo que no es.
  - El diseño primero sin un mecanismo es una intención. Con el contrato en el repositorio, el cambio se ve
    y se revisa antes de llegar a producción, y `oasdiff` impide romper a los integradores, como ya exige el
    capítulo 10.
  - «Cuando proceda» deja el aviso a criterio de cada equipo. RFC 9745 (marzo de 2025) estandarizó la
    cabecera `Deprecation`, y el capítulo 10 ya fija los 12 meses.
- **En la versión corregida:** la fila de 3.2, 8.2, la nota de 14.2 y 14.3.

### Cambio 7 · Los alcances son los permisos de VIRTEX (4.2)

- **Dice:** `products:read`, `products:write`, `inventory:read`, `sales:read`, `sales:create`,
  `sales:cancel`, `customers:read`, `customers:write`, `finance:read`, `finance:payments:create`,
  `accounting:read`, `accounting:entries:create` y `reports:read`.
- **Cambia a:** los nombres del catálogo de permisos de VIRTEX. `inventory:adjust` e `inventory:transfer` ya
  existen y se quedan; `webhooks:manage` se queda como permiso nuevo del catálogo.

  | Decía | Cambia a |
  |---|---|
  | `products:read` | `products:view` |
  | `products:write` | `products:create` y `products:edit` |
  | `inventory:read` | `inventory:view_stock` |
  | `sales:read` | `invoices:view` |
  | `sales:create` | `invoices:create` |
  | `sales:cancel` | `invoices:void` |
  | `customers:read` | `customers:view` |
  | `customers:write` | `customers:create` y `customers:edit` |
  | `finance:read` | `accounts_receivable:view` y `treasury:view` |
  | `finance:payments:create` | `accounts_receivable:collect` (cobros) y `accounts_payable:pay` (pagos) |
  | `accounting:read` | `accounting:view` y `journal_entries:view` |
  | `accounting:entries:create` | `journal_entries:create` |
  | `reports:read` | `reports:view_sales` y `reports:view_financial` |

- **Por qué:**
  - El capítulo 10 ya lo manda: alcances «por recurso y acción», «del mismo vocabulario que los permisos».
    Un segundo vocabulario obligaría a traducir y a mantener dos listas que acaban separándose.
  - Un alcance amplio crece solo: si mañana se añade un permiso nuevo, una aplicación aprobada con `write`
    o con `finance:read` lo ganaría sin que nadie lo apruebe. Con los nombres exactos, la aprobación cubre
    solo lo que se vio.
  - Xero hizo este mismo cambio: las aplicaciones creadas desde el 2 de marzo de 2026 deben usar alcances
    granulares (`accounting.transactions` se dividió en facturas, pagos, transacciones bancarias y
    asientos manuales) y las existentes tienen hasta el 13 de septiembre de 2027.
  - Los nombres de ejemplo del capítulo 10 (`invoices:read`, `inventory:write`) tampoco existen en el
    catálogo; se corrigen cuando se acepte ADR-0033.
- **En la versión corregida:** 4.2: el bloque, el párrafo siguiente y la nota.

### Cambio 8 · Cabeceras de Standard Webhooks y cuerpo CloudEvents (5.2)

- **Dice:** `X-Virtex-Event`, `X-Virtex-Event-Id`, `X-Virtex-Timestamp` y `X-Virtex-Signature: sha256=...`.
- **Cambia a:** `webhook-id`, `webhook-timestamp` y `webhook-signature: v1,…` (Standard Webhooks), con
  secreto `whsec_` y dos firmas durante la rotación. Como opción, la firma asimétrica `v2a`: Ed25519 sobre el
  SHA-256 de `endpoint_id.msg_id.timestamp.payload`, con un par de claves por entorno guardado en un KMS
  (la variante anterior, `v1a`, quedó obsoleta en la especificación). El cuerpo es un evento CloudEvents 1.0
  en JSON, fino (adición 5).
- **Por qué:**
  - Cumple el capítulo 10 sin inventar un formato: HMAC-SHA256 de `id.timestamp.cuerpo`, un identificador
    único que sirve para no procesar dos veces y una marca de tiempo para la ventana contra la repetición.
  - Hay bibliotecas de verificación en muchos lenguajes. Con cabeceras propias, cada integrador escribiría
    su verificador, y un verificador mal hecho (una comparación que no es de tiempo constante, o sin
    ventana) es una falla de seguridad.
  - Las dos firmas separadas por un espacio permiten rotar el secreto sin corte, como pide el capítulo 10:
    «rotable con dos secretos vigentes durante la transición».
  - CloudEvents está en la tabla de 3.2 de la propia propuesta y es un proyecto graduado de la CNCF desde
    enero de 2024. Sus atributos obligatorios (`id`, `source`, `specversion` y `type`) llevan lo que llevaban
    las cabeceras `X-Virtex-Event*`.
  - Stripe (`Stripe-Signature`), Shopify (`X-Shopify-Hmac-Sha256`), Square (`x-square-hmacsha256-signature`)
    y Xero (`x-xero-signature`) firman cada uno con su cabecera propia, y cada integrador tiene que aprender
    cada esquema. Standard Webhooks reúne esa práctica en una especificación abierta. El RFC 6648, que
    desaconseja el prefijo `X-` en cabeceras nuevas, es un argumento secundario.
- **En la versión corregida:** 5.2: ejemplo de cabeceras, ejemplo de cuerpo y nota.

### Cambio 9 · El comprobante fiscal y la simulación (2.8 y 19.3)

- **Dice:** «Generación de documentos fiscales cuando esté habilitada» (2.8) y «endpoints específicos de
  simulación» (19.3), sin decir cómo.
- **Cambia a:**
  - el comprobante fiscal solo se emite desde un documento de VIRTEX ya validado
    (`POST /v1/invoices/{id}/issue`), nunca desde datos sueltos;
  - fuera de producción solo se usa TesteCF, el ambiente de pruebas de la DGII;
  - la simulación es un cálculo puro, como los `preview` que ya existen, que no reserva números fiscales ni
    contabiliza, y nunca la operación real deshecha.
- **Por qué:**
  - Lo emitido es inmutable y el e-CF no puede diferir de la venta ni en un centavo (ADR-0010 y ADR-0030).
    Si la API emitiera desde datos sueltos, no habría un documento de VIRTEX detrás del comprobante.
  - Emitir por cuenta de terceros es otro papel ante la DGII (proveedor de servicios de facturación
    electrónica), con su trámite y sus obligaciones: es una decisión de producto y legal, a verificar con
    contador o abogado local.
  - `POST /invoices/preview` y `POST /invoices/{id}/issue/preview` ya existen y no guardan nada
    (`invoices/invoices.controller.ts`).
  - Emitir toma el rango de numeración fiscal de la empresa con `SELECT … FOR UPDATE`
    (`einvoicing/services/fiscal-range.service.ts`). Una simulación que ejecuta y deshace bloquearía las
    emisiones reales de esa empresa mientras dura, y un fallo al deshacer dejaría un comprobante real.
  - Los ambientes de la DGII son TesteCF (pre-certificación), CerteCF (certificación) y producción
    (`markets/do/einvoicing.ts`). CerteCF es para certificar al emisor, así que el sandbox de los
    integradores usa TesteCF.
- **En la versión corregida:** 2.8 (viñeta y nota) y 19.3 (nota).

### Cambio 10 · Objetivos de servicio y SLA (9.2 y 11.4)

- **Dice:** «Disponibilidad mensual API pública 99.95%», «RTO de 60 minutos» y «RPO de 5 minutos» (11.4), y
  «SLA contractual» (9.2).
- **Cambia a:**
  - disponibilidad medida en ventanas de 28 días;
  - RTO de 60 minutos, y de 30 para el nivel 0;
  - RPO de 5 minutos, y 0 para lo emitido a la autoridad fiscal;
  - el SLA contractual solo con meses de medición y la aprobación del responsable del producto.
- **Por qué:**
  - ADR-0016 mide en ventanas de 28 días, que son todas iguales a diferencia de los meses, y no permite un
    SLA comercial sin la evidencia operativa que lo respalde.
  - El capítulo 09 §4 ya fija la tabla de criticidad: el nivel 0 (autenticación, venta en el POS, emisión y
    transmisión fiscal) tiene un RTO de 30 minutos, y su RPO es cero para lo emitido ante la autoridad. Un
    comprobante que la DGII aceptó y VIRTEX pierde es un problema fiscal, no solo técnico.
  - El capítulo 09 §3 llama a estos objetivos «de ingeniería, no promesas comerciales», y los planes y los
    precios los decide el responsable del producto (ADR-0026).
- **En la versión corregida:** 9.2 y 11.4.

### Cambio 11 · Fases por dependencias (17)

- **Dice:** «Meses 1–3» a «Meses 16–18»; «Event Bus» en la fase 4; la seguridad en la fase 5.
- **Cambia a:**
  - cada fase dice de qué depende, y el calendario lo decide el responsable del producto;
  - la bandeja de salida y el bus de eventos pasan a la fase 2, y en la fase 4 queda el catálogo público de
    eventos;
  - la fase 3 es el entregable 1.5 de la hoja de ruta y recibe una primera versión de webhooks, portal,
    sandbox y SDK, que la fase 4 completa;
  - el modelo de amenazas, la evaluación de privacidad y la opinión legal van en la fase 1.
- **Por qué:**
  - Los meses suponían un equipo dedicado y empezar ya. VIRTEX tiene otra prioridad aprobada, los
    verticales (ADR-0027), y el calendario es del responsable del producto (ADR-0026). Lo que no cambia con
    el calendario es qué necesita qué.
  - La [hoja de ruta](../../arquitectura/12-hoja-de-ruta.md) ya define el entregable 1.5 (API pública) con
    dependencias en 1.2 (identidad) y 1.6 (bandeja de salida), y su criterio de aceptación incluye que el
    integrador de prueba «recibe un webhook firmado y verificable»: la fase 3 no se puede cerrar sin
    webhooks.
  - Los webhooks y la sincronización necesitan la bandeja de salida, que hoy no existe para los eventos de
    negocio (cambio 2). No pueden esperar a la fase 4.
  - La seguridad que se añade al final se paga en rediseño. ADR-0012 la pide desde el diseño.
  - La hoja de ruta lo dice así: «Investigar y diseñar la fase siguiente no espera a que termine la
    anterior; construir sobre algo que la fase anterior aún no garantiza, sí».
- **En la versión corregida:** 17: seis líneas «Depende de», tres viñetas nuevas, una reescrita y la nota.

### Cambio 12 · Extender lo que ya existe (15.1, 19.5 y 21)

- **Dice:** «Crearía un marketplace donde los clientes puedan descubrir integraciones disponibles» (15.1) y
  «prepararía interfaces para que los agentes autorizados puedan consultar información» (19.5), como
  piezas nuevas.
- **Cambia a:** un solo marketplace, el de extensiones, ampliado con las aplicaciones de la API, y un solo
  servidor de autorización, Keycloak, para las aplicaciones y los agentes. El servidor OAuth propio del MCP
  pasa a Keycloak cuando Keycloak cubra lo que MCP exige.
- **Por qué:**
  - El marketplace gobernado ya existe ([docs/extensions.md](../../extensions.md)): admisión con SBOM,
    políticas OPA, análisis estático y de dependencias, firma, ejecución aislada, consentimiento y
    medición. Dos catálogos tendrían dos procesos de revisión y dos formas de revocar.
  - El servidor MCP ya tiene su OAuth (`ai/mcp/`): descubrimiento por RFC 8414 y RFC 9728, registro
    dinámico de clientes públicos (RFC 7591), PKCE S256, tokens opacos de los que solo se guarda el hash
    SHA-256 y tokens de refresco rotativos (si uno se usa dos veces, se revoca toda su familia). Dos
    servidores de autorización son dos políticas de tokens que mantener.
  - Lo que MCP pide y el servidor propio todavía no tiene:
    - leer el parámetro `resource` del RFC 8707, que los clientes MCP están obligados a enviar desde la
      especificación del 25-11-2025 ([copia](evidencias/estandares/mcp/authorization-2025-11-25.mdx),
      línea 402);
    - el registro de clientes por documento de metadatos, que esa especificación recomienda (líneas 57 y
      213);
    - anunciar en sus metadatos el `iss` del RFC 9207, que ya envía en sus respuestas de autorización. La
      revisión del 28-07-2026 exige ese anuncio a quien envía `iss`, y prevé hacer obligatorio el envío
      ([copia](evidencias/estandares/mcp/authorization-2026-07-28.mdx), líneas 194 y 209). Es el
      hallazgo 6 del [README](README.md#hallazgos-en-el-código).

    Keycloak tiene que cubrir todo eso antes de la migración. (Hasta el 21-12-2026 este punto decía, con una
    fuente que no era oficial, que la revisión del 28-07-2026 hacía obligatorio el RFC 8707; ya lo era.)
  - ADR-0018 ya fija que la IA asiste y nunca contabiliza, aprueba ni emite sin aprobación humana, que es
    lo que pide 19.5.
  - Cobrar comisiones por aplicaciones de pago implica cobros, ITBIS, contratos y acuerdos de tratamiento
    de datos: lo deciden el responsable del producto y un abogado local.
- **En la versión corregida:** 15.1, 19.5 y la nota de 21.

### Cambio 13 · Los pedidos de venta (2.4, 17 y 19.5)

- **Dice:** «Crear pedidos», «Consultar pedidos», `GET /api/v1/orders`, `POST /api/v1/orders`, «Pedidos» en
  la fase 3 y «Crear pedidos» en 19.5.
- **Cambia a:** se mantienen, pero solo se exponen cuando exista el pedido de venta en el dominio de ventas,
  que hoy no existe. Lo mismo vale para los eventos `order.*` de 5.1, que la propia propuesta presenta como
  ejemplos de nomenclatura que deben corresponder a un hecho real del negocio.
- **Por qué:** VIRTEX tiene oportunidades, cotizaciones y facturas, pero ninguna entidad de pedido de venta:
  buscar `SalesOrder`, `sales_orders` o `sales-order` en el código no da ningún resultado. La propia
  propuesta exige exponer solo lo implementado: «La API deberá exponer únicamente funcionalidades realmente
  implementadas y habilitadas» (introducción). Construir el pedido dentro de la API pondría reglas de
  negocio fuera de su dominio, contra la separación entre la API y las reglas de negocio de 21.
- **En la versión corregida:** notas en 2.4, 17 y 19.5.

### Cambio 14 · Los restos de la conversación (inicio, 4.3, 5.3, 8, 8.2, 11.3, 13, 14.4, 15, 15.1 y 23)

- **Dice:** «Procesó durante 1m 8s»; 11 imágenes de `images.openai.com`; las citas «OpenAPI Initiative
  Publications +1», «OWASP API Security Top 10 +1» y «rfc-editor.org +1»; y «Enviar diagnóstico técnico».
- **Cambia a:** se quitan. Las citas pasan a ser enlaces a la fuente oficial, y el botón deja su lugar a las
  respuestas del diagnóstico (adición 11).
- **Por qué:** no son parte de la propuesta sino de la interfaz en la que se generó:
  - las imágenes muestran productos de terceros, no VIRTEX, y dependen de un enlace ajeno que puede caducar;
  - «+1» no dice qué fuente es;
  - el original sigue intacto en [00](00-propuesta-original.txt).
- **En la versión corregida:**
  - una nota al inicio;
  - los enlaces oficiales en 8.2 (junto con el cambio 6), 13 y 14.4;
  - las respuestas en el lugar del botón de 23 (adición 11).

  Las imágenes se quitaron sin nota en cada sitio; la lista exacta de líneas está en la tabla del final.

## Lo que se agrega

### Adición 1 · Aplicaciones e instalaciones (4.5, sección nueva)

Registrar una aplicación y darle acceso a los datos de un cliente son dos pasos distintos:

- El registro crea la aplicación con su manifiesto (datos que lee, acciones, eventos y alcances que puede
  pedir), sus direcciones de retorno exactas y sus credenciales.
- La instalación la hace cada organización cliente. Concede empresas, sucursales si quiere y alcances dentro
  del manifiesto.
- Lo que una llamada puede hacer es la intersección de:
  - la instalación;
  - el usuario, cuando la aplicación actúa en su nombre;
  - lo contratado;
  - las reglas por atributos.
- Cada instalación tiene su propia identidad de servicio y su registro, y se revoca desde la petición
  siguiente.
- Los conectores propios de VIRTEX usan esta misma API.

**Por qué:**

- Sin separar aplicación e instalación, una aplicación pública distribuida a muchos clientes tendría una
  sola credencial para todos, o habría que registrarla de nuevo en cada uno. Tampoco habría dónde guardar
  qué concedió cada cliente ni cómo revocarlo por separado.
- Es el modelo de las aplicaciones de GitHub (los tokens de instalación duran una hora), de Xero y de
  Shopify.
- El [capítulo 05](../../arquitectura/05-seguridad-y-cumplimiento.md) ya pide «credenciales de cliente OAuth
  por integración, sin cuentas humanas compartidas», y ADR-0007, que nadie delegue un permiso que no tiene.
- Que los conectores propios usen la misma API demuestra que alcanza para integraciones reales.

**En la versión corregida:** sección nueva 4.5.

### Adición 2 · Credenciales según el riesgo (4.1)

- `private_key_jwt` (RFC 7523) entre servidores.
- Tokens de vida corta dirigidos a `api.virtex.com` (RFC 8707).
- DPoP (RFC 9449) o mTLS, y el perfil FAPI 2.0, para los alcances de riesgo alto: pagos, contabilidad y
  fiscal.
- Claves de API solo para riesgo bajo y medio, con estas reglas:
  - prefijo `vtx_live_` o `vtx_test_`, registrable en los escáneres de secretos;
  - se muestran una sola vez y se guardan con hash;
  - caducan, y admiten dos activas durante la rotación;
  - registran su último uso, y aceptan una lista de IP opcional.

**Por qué:**

- La propuesta pide OAuth y no depender de claves estáticas (22), pero no dice cómo se protege cada
  credencial.
- El RFC 9700 recomienda tres cosas:
  - atar los tokens al cliente que los presenta (*sender-constrained*);
  - limitarlos a su audiencia;
  - autenticar a los clientes con claves asimétricas.
- Keycloak 26.4 ya soporta DPoP por completo y los perfiles FAPI 2.0 en sus políticas de cliente.
- Un prefijo propio permite que los escáneres de secretos detecten una clave publicada por error.
- La capacidad de Keycloak con muchos clientes se mide antes de abrir la API.

**En la versión corregida:** 4.1.

### Adición 3 · Despliegue y aislamiento (10.4)

- La API pública corre en su propio proceso de la misma imagen.
- Ese proceso tiene su propio grupo de conexiones, sus tiempos de espera y un límite de concurrencia por
  instalación.
- El borde lleva cada petición a la celda de la empresa con un mapa en caché, y la celda vuelve a validar.

**Por qué:**

- ADR-0003 fija «un despliegue, varios procesos de la misma imagen».
- Un proceso propio aísla los recursos: una integración desbocada no le quita conexiones a la caja.
- El capítulo 01 ya lo dice así: «El plano de control no está en el camino de cada petición: la celda guarda
  en caché la ubicación y las licencias y sigue operando si el plano de control cae (ADR-0011)».

**En la versión corregida:** 10.4.

### Adición 4 · Reintentos, concurrencia e integridad (2.3, 6.3 y 6.5)

- **Idempotencia:**
  - la clave vale por (empresa, instalación, clave);
  - el cuerpo se compara en forma canónica (RFC 8785);
  - el servidor contesta 409 mientras la primera petición está en curso, 422 si llega otro cuerpo y 400 si
    falta la clave donde es obligatoria, como dice el borrador del IETF;
  - las claves se guardan durante un plazo declarado de al menos 24 horas, y después las borra el barrido
    que hoy falta.
- `ETag` e `If-Match`, con 412 y 428 añadidos a la tabla de 6.3.
- Reservas explícitas de existencias, y el aviso en el contrato de que, con la caja sin conexión, el
  inventario se pone al día con retraso.
- Que la base de datos impida modificar `stock_movements`, como ya hace con el libro mayor, la auditoría y
  los documentos emitidos.

**Por qué:**

- `idempotency_records` resuelve la carrera con un índice único, pero tiene tres huecos:
  - su clave no incluye la instalación, así que dos aplicaciones que usan la misma clave chocarían;
  - contesta 409 en los dos casos;
  - nadie la limpia: el comentario de la entidad menciona un barrido que no existe en el código, y las
    filas se acumulan sin límite.
- Sin `If-Match`, dos integraciones que editan el mismo recurso se pisan en silencio.
- El kárdex solo es inmutable porque la aplicación no lo modifica. Las migraciones
  `LedgerImmutabilityHardening`, `AuditLogAppendOnly` e `IssuedInvoiceSnapshotImmutable` ponen disparadores
  en otras tablas, y ninguno en `stock_movements`.
- Stripe guarda las claves de idempotencia al menos 24 horas.

**En la versión corregida:** 2.3, 6.3 (dos filas y nota) y 6.5.

### Adición 5 · Sincronización fiable (5.1 y 19.1)

- Los eventos son finos por defecto: llevan el tipo, el identificador y la empresa, y la aplicación pide el
  estado actual por la API con sus alcances.
- El catálogo público parte de los 19 eventos de negocio que VIRTEX ya declara.
- El cursor de cambios es la vía principal:
  - es opaco y firmado;
  - sale del registro de la bandeja de salida;
  - incluye las bajas.

  `updated_since` queda como atajo.
- `GET /v1/events` guarda 30 días, más que las 72 horas de reintentos, para recuperar webhooks perdidos.

**Por qué:**

- Un evento con datos llega a quien quizá ya no tiene permiso para leerlos, y si llega tarde o fuera de
  orden impone un estado viejo. El evento fino evita las dos cosas y reduce los datos personales en tránsito
  (Ley 172-13, a verificar con abogado local). Stripe hace lo mismo con sus eventos finos.
- `updated_since` tiene dos fallos:
  - no ve lo borrado;
  - puede saltarse filas: la fecha se asigna antes del commit, y una transacción lenta puede confirmar una
    fila con fecha anterior a otra que el cliente ya leyó.
- Según una guía de terceros, QuickBooks limita su consulta de cambios a 30 días y 1,000 objetos por
  respuesta.
- Stripe reintenta una entrega fallida hasta 3 días. Guardar 30 días de eventos cubre de sobra cualquier
  ventana de reintentos.

**En la versión corregida:** 5.1 y 19.1.

### Adición 6 · Destinos de webhook seguros (5.3)

- Verificación del destino al registrarlo.
- Solo HTTPS y sin seguir redirecciones.
- Dirección comprobada al registrar y en cada entrega: sin rangos privados, de enlace local ni de la red de
  VIRTEX.
- Proxy de salida propio y tiempos de espera cortos.
- De la respuesta del destino se guarda solo un extracto.
- Desactivación con aviso al administrador tras 72 horas de fallos.

**Por qué:**

- Un webhook es una petición de VIRTEX hacia una dirección que escribe un tercero. Sin estas reglas sirve
  para alcanzar servicios internos, por ejemplo los metadatos de la nube en 169.254.169.254 (SSRF, API7:2023
  del OWASP API Security Top 10).
- Comprobar la dirección también en cada entrega cubre el cambio de DNS después del registro.
- Xero y Business Central verifican el destino antes de activarlo.
- El capítulo 10 ya pide los destinos «protegidas contra SSRF» y el tope de 72 horas.

**En la versión corregida:** 5.3.

### Adición 7 · Quién actuó y desde dónde (7.4)

- `audit_logs` gana estas columnas:
  - tipo de actor: usuario, instalación, servicio o agente de IA;
  - instalación;
  - cliente OAuth;
  - usuario en cuyo nombre se actuó;
  - identificador de la petición;
  - identificador de la traza.
- Los registros técnicos guardan solo metadatos, nunca cuerpos que lleven datos personales.

**Por qué:**

- La auditoría de VIRTEX ya es de solo inserción, pero guarda usuario, empresa, entidad, acción, IP y valores
  (`audit/entities/audit-log.entity.ts`).
- Con una API pública, «el usuario X» no basta. Hay que saber si actuó él o una aplicación en su nombre, y
  cuál.
- También hay que poder seguir la traza hasta el asiento y el webhook, como pide el entregable 1.7 de la hoja
  de ruta.

**En la versión corregida:** 7.4 (dos campos en el ejemplo y nota).

### Adición 8 · Dónde vive el sandbox y cómo se publican los SDK (8.3 y 8.4)

- **El sandbox:**
  - es una celda propia, con datos `QA-`;
  - se conecta solo a TesteCF;
  - usa credenciales `vtx_test_`, que no sirven en producción;
  - permite reiniciar los datos;
  - acepta una cabecera de fallos que solo existe allí.
- **Los SDK:**
  - salen en orden, TypeScript primero;
  - se generan en la integración continua de VIRTEX;
  - se publican con procedencia (npm provenance), SBOM y firma;
  - incluyen la verificación de Standard Webhooks.

**Por qué:**

- Una celda propia evita que una prueba consuma capacidad o datos de clientes, y TesteCF evita emitir un
  comprobante real.
- El capítulo 10 ya fija TypeScript primero.
- Generar dentro de la propia integración continua evita depender de un servicio externo para publicar el
  cliente oficial.
- La procedencia y la firma protegen a quien instala el SDK.

**En la versión corregida:** 8.3 y 8.4.

### Adición 9 · Seguridad desde el diseño (7)

- Un modelo de amenazas STRIDE por superficie.
- La matriz del OWASP API Security Top 10 2023.
- OWASP ASVS: nivel 2, y nivel 3 para identidad, pagos y administración.
- Una prueba de penetración independiente antes de abrir al público, y después una vez al año.
- Un programa de divulgación de vulnerabilidades, con `security.txt` (RFC 9116).

**Por qué:**

- La propuesta pide seguridad en el diseño, pero sin los entregables que la hacen comprobable.
- ADR-0012 ya exige ASVS y el OWASP API Security Top 10 para la API pública.
- El capítulo 05 ya pide «pruebas de penetración independientes antes del lanzamiento y una vez al año».
- El modelo de amenazas por superficie y el programa de divulgación se agregan aquí, porque la API abre a
  terceros superficies que hoy no existen.

**En la versión corregida:** 7.

### Adición 10 · Privacidad en la instalación (16)

- Consentimiento registrado por instalación: quién, cuándo, qué alcances y qué empresas. Se puede consultar y
  revocar.
- Términos y acuerdo de tratamiento de datos para las aplicaciones públicas.
- Obligaciones de datos al desinstalar.
- La Ley 172-13 se verifica con un abogado antes de abrir la API.

**Por qué:**

- La instalación es el momento en que un cliente entrega datos a un tercero.
- La Ley 172-13 hace ilícita la cesión de datos personales sin el consentimiento «libre, expreso y
  consciente» del titular.
- En la investigación no se encontraron reglas dominicanas específicas sobre los encargados del
  tratamiento, así que queda a verificar con abogado local.

**En la versión corregida:** 16.

### Adición 11 · Respuestas al diagnóstico (23 y «Mi siguiente recomendación»)

Las siete preguntas del formulario de 23 contestadas, cada una con la decisión que la respalda, y la
indicación de que la especificación técnica ya empezó en esta carpeta.

**Por qué:** la propuesta pedía estos datos antes de convertirse en especificación (23). Todos tienen
respuesta en decisiones aceptadas:

- Node.js / NestJS (ADR-0002);
- PostgreSQL (ADR-0004);
- monolito modular (ADR-0003);
- AWS (ADR-0020);
- la API la usarán ambos, clientes y desarrolladores o partners (ADR-0017);
- núcleo inicial con expansión progresiva (entregable 1.5). Qué dominios van primero lo decide el
  responsable del producto.

**En la versión corregida:** 23 y «Mi siguiente recomendación».

## Cómo quedan las fases

Las fases de la propuesta se mantienen, con su contenido y en el mismo orden. Cambia lo que cada una necesita
antes de empezar, y la bandeja de salida se adelanta.

| Fase | Contenido | Depende de | Por qué va en ese lugar |
|---|---|---|---|
| 1. Fundamentos y arquitectura | La de la propuesta, más el modelo de amenazas, la evaluación de impacto en la privacidad y la opinión legal | Nada: empieza ya, en documentos | Investigar y diseñar no espera (hoja de ruta), y la seguridad empieza en el diseño (ADR-0012) |
| 2. Plataforma central | La de la propuesta, más la bandeja de salida y el bus de eventos | Fase 1 y, de la hoja de ruta, 1.2 (identidad), 1.6 (bandeja de salida), 1.7 (observabilidad) y 1.9 (seguridad) | Los webhooks, la sincronización y la trazabilidad necesitan estas piezas |
| 3. API empresarial | La de la propuesta (los pedidos, cuando existan), más una primera versión de webhooks firmados, portal, sandbox y SDK de TypeScript | Fase 2 | Es el entregable 1.5, cuyo criterio de aceptación incluye un webhook firmado y verificable |
| 4. Eventos y experiencia del desarrollador | La de la propuesta, con el catálogo público de eventos en lugar del bus | Fase 3 | Completa lo que la fase 3 abrió |
| 5. Seguridad y certificación | La de la propuesta | Fase 4; la seguridad empezó en la fase 1 | La auditoría externa y la prueba de penetración se hacen sobre lo construido |
| 6. Ecosistema y expansión | La de la propuesta | Fase 5 y el marketplace ampliado (fase 8 de la hoja de ruta) | Necesita la API certificada y un marketplace que admita aplicaciones |

El calendario lo decide el responsable del producto. Hoy la prioridad son los verticales (ADR-0027). Cómo
encajan estas fases con las de Business Network está en el
[plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

Cada fase se cierra con pruebas reales y evidencia en vivo (capturas), como el resto del producto.

## Lo que se escribió de más al aplicar los cambios

Al llevar los cambios al texto de la propuesta hubo que escribir frases y ejemplos que los cambios implican
pero no decían palabra por palabra. Se listan aquí para que nada entre sin decirlo:

| Dónde | Qué se escribió | De qué cambio sale |
|---|---|---|
| 2.1 | `GET /v1/companies` además de `GET /v1/organization` | Cambio 4 |
| 2.4 | `GET /v1/quotes`, `POST /v1/quotes`, `POST /v1/invoices/{id}/issue` y `POST /v1/invoices/{id}/credit-note` | Cambio 4 |
| 3.3 | La tabla «Dónde vive en VIRTEX» con las diez responsabilidades | Cambio 1 |
| 5.2 | Un ejemplo completo de cuerpo CloudEvents, con identificadores inventados y la hora que corresponde a la marca de tiempo del ejemplo original (`1797768000` es 2026-12-20T12:00:00Z) | Cambio 8 |
| 6.2 | Un UUID inventado en el ejemplo, y el precio como texto (`"1500.00"`) | Cambio 5 |
| 6.3 | `message_key` en el ejemplo, con la clave `products.invalid_price` | Cambio 5 |
| 6.3 | Las filas 412 y 428 de la tabla de estados | Adición 4 |
| 6.4 | `status=paid` en lugar de `status=completed` | Cambio 4 |
| 7.4 | `installation_id` y `trace_id` en el ejemplo de auditoría | Adición 7 |
| 17 | La viñeta de la fase 1 con el modelo de amenazas, la privacidad y la opinión legal | Cambio 11 y adiciones 9 y 10 |
| 17 | «Catálogo público de eventos sobre el bus de la fase 2» en la fase 4 | Cambio 11 |
| 21 | «con las funciones del gateway (3.3)» | Cambio 1 |
| 23 | La respuesta 7, que remite a los ADR, a los capítulos de arquitectura y al análisis | Adición 11 |

## Líneas de la versión original que cambiaron

Estas son las únicas líneas de [00-propuesta-original.txt](00-propuesta-original.txt) que no aparecen tal
cual en la versión corregida. El resto de las 2,517 líneas está igual. La herramienta
[herramientas/generar-propuesta-corregida.py](herramientas/generar-propuesta-corregida.py) obtiene esta
lista de los reemplazos y la comprueba de dos formas más: contando todas las líneas y comparando las dos
versiones línea por línea. Si esta tabla no coincide exactamente con lo que calcula, la herramienta falla.

| Línea en 00 | Sección | Texto original |
|---:|---|---|
| 1 | Inicio | `Procesó durante 1m 8s` |
| 118 | 2.1. API de empresas y organizaciones | `GET /api/v1/organizations` |
| 119 | 2.1. API de empresas y organizaciones | `GET /api/v1/branches` |
| 120 | 2.1. API de empresas y organizaciones | `GET /api/v1/warehouses` |
| 121 | 2.1. API de empresas y organizaciones | `GET /api/v1/settings/currencies` |
| 122 | 2.1. API de empresas y organizaciones | `GET /api/v1/settings/taxes` |
| 170 | 2.2. API de productos y catálogo | `GET    /api/v1/products` |
| 171 | 2.2. API de productos y catálogo | `GET    /api/v1/products/{id}` |
| 172 | 2.2. API de productos y catálogo | `POST   /api/v1/products` |
| 173 | 2.2. API de productos y catálogo | `PATCH  /api/v1/products/{id}` |
| 174 | 2.2. API de productos y catálogo | `DELETE /api/v1/products/{id}` |
| 210 | 2.3. API de inventario | `GET /api/v1/inventory/stock` |
| 211 | 2.3. API de inventario | `GET /api/v1/inventory/availability` |
| 212 | 2.3. API de inventario | `GET /api/v1/inventory/movements` |
| 213 | 2.3. API de inventario | `POST /api/v1/inventory/adjustments` |
| 214 | 2.3. API de inventario | `POST /api/v1/inventory/transfers` |
| 280 | 2.4. API de ventas | `GET  /api/v1/sales` |
| 281 | 2.4. API de ventas | `POST /api/v1/sales` |
| 282 | 2.4. API de ventas | `GET  /api/v1/sales/{id}` |
| 283 | 2.4. API de ventas | `POST /api/v1/sales/{id}/returns` |
| 284 | 2.4. API de ventas | `GET  /api/v1/orders` |
| 285 | 2.4. API de ventas | `POST /api/v1/orders` |
| 331 | 2.5. API de clientes y proveedores | `GET  /api/v1/customers` |
| 332 | 2.5. API de clientes y proveedores | `POST /api/v1/customers` |
| 333 | 2.5. API de clientes y proveedores | `GET  /api/v1/customers/{id}` |
| 334 | 2.5. API de clientes y proveedores | `GET  /api/v1/customers/{id}/transactions` |
| 336 | 2.5. API de clientes y proveedores | `GET  /api/v1/suppliers` |
| 337 | 2.5. API de clientes y proveedores | `POST /api/v1/suppliers` |
| 414 | 2.8. API fiscal y e-CF | `* Generación de documentos fiscales cuando esté habilitada.` |
| 461 | 2.9. API de reportes y analítica | `POST /api/v1/reports` |
| 462 | 2.9. API de reportes y analítica | `GET  /api/v1/reports/{id}` |
| 463 | 2.9. API de reportes y analítica | `GET  /api/v1/reports/{id}/download` |
| 480 | 3.1. Arquitectura por capas | `API Gateway, WAF, protección DDoS, CDN cuando corresponda y balanceadores.` |
| 513 | 3.2. Tecnologías | `\| Contrato        \| OpenAPI 3.x                               \|` |
| 514 | 3.2. Tecnologías | `\| Autenticación   \| OAuth 2.0 / OIDC                          \|` |
| 518 | 3.2. Tecnologías | `\| Mensajería      \| RabbitMQ o Kafka                          \|` |
| 520 | 3.2. Tecnologías | `\| Base de datos   \| PostgreSQL o tecnología actual del ERP    \|` |
| 521 | 3.2. Tecnologías | `\| API Gateway     \| Kong, Apigee o AWS API Gateway            \|` |
| 523 | 3.2. Tecnologías | `\| Orquestación    \| Kubernetes cuando la escala lo justifique \|` |
| 528 | 3.2. Tecnologías | `\| Infraestructura \| Terraform u OpenTofu                      \|` |
| 588 | 3.4. Multi-tenant: aislamiento entre empresas | `* El backend obtiene el tenant del contexto autenticado, nunca de un valor arbitrario enviado por el usuario.` |
| 592 | 3.4. Multi-tenant: aislamiento entre empresas | `* La base de datos incorpora políticas de seguridad por fila cuando resulte compatible.` |
| 633 | 4.2. Scopes y permisos granulares | `products:read` |
| 634 | 4.2. Scopes y permisos granulares | `products:write` |
| 636 | 4.2. Scopes y permisos granulares | `inventory:read` |
| 640 | 4.2. Scopes y permisos granulares | `sales:read` |
| 641 | 4.2. Scopes y permisos granulares | `sales:create` |
| 642 | 4.2. Scopes y permisos granulares | `sales:cancel` |
| 644 | 4.2. Scopes y permisos granulares | `customers:read` |
| 645 | 4.2. Scopes y permisos granulares | `customers:write` |
| 647 | 4.2. Scopes y permisos granulares | `finance:read` |
| 648 | 4.2. Scopes y permisos granulares | `finance:payments:create` |
| 650 | 4.2. Scopes y permisos granulares | `accounting:read` |
| 651 | 4.2. Scopes y permisos granulares | `accounting:entries:create` |
| 653 | 4.2. Scopes y permisos granulares | `reports:read` |
| 657 | 4.2. Scopes y permisos granulares | `` No basta con comprobar si el token tiene acceso a `sales:create`. `` |
| 681 | 4.3. Portal de administración de aplicaciones | `![IDPFlare - Identity Provider for Cloudflare](https://images.openai.com/static-rsc-4/QKi_iq3VqfU3gGDRhd18XhQdzd_IkW3Aoz-xs3OVmUOlMPvlnHiOk3rdqIVXc9NGkVi4IiV_1UoMtfP02fyPTmyKAN4cNT62LjBE5wlQvqAQ2C2UoDY_oTeQLdPN4gWqPLiHJ5HVQWCFYXj1F79zcrEt2CDtBEegcV-n377aXnslJT0MA6bf8dNdKmrf5Six?purpose=fullsize)` |
| 803 | 5.2. Características técnicas de los webhooks | `X-Virtex-Event: inventory.stock_changed` |
| 804 | 5.2. Características técnicas de los webhooks | `X-Virtex-Event-Id: evt_123456` |
| 805 | 5.2. Características técnicas de los webhooks | `X-Virtex-Timestamp: 1797768000` |
| 806 | 5.2. Características técnicas de los webhooks | `X-Virtex-Signature: sha256=...` |
| 813 | 5.3. Gestión de webhooks desde el portal | `![Software Development Services by Freelance Programmers \| Fiverr](https://images.openai.com/static-rsc-4/ga6tBukuFOCsF8_g4ZAZxThlfgk8fkg4nBhq8ZtvJZESYNN6TWzaAzZNCyjmLkR16ZzjYKLY8zx3dAFsRdRTwYo2X0oxF8z_4y4NqJ6tIl7tAH-I7WIRmYtnwFLgpv35frWR92AW93C_ktd78R7V1VJxpTy5Qwz_WR85U9sPe54kMjrdyh1j_XkjAQinyDDo?purpose=fullsize)` |
| 845 | 6.1. Versionado | `https://api.virtex.com/v1/sales` |
| 872 | 6.2. Formato de respuestas | `Utilizaría JSON, nombres de campos consistentes y fechas ISO 8601 en UTC.` |
| 879 | 6.2. Formato de respuestas | `    "id": "prd_01JXYZ",` |
| 882 | 6.2. Formato de respuestas | `    "price": 1500.00,` |
| 900 | 6.3. Errores estandarizados | `  "type": "https://api.virtex.com/problems/validation-error",` |
| 949 | 6.4. Paginación, filtros y ordenamiento | `GET /v1/sales?status=completed` |
| 950 | 6.4. Paginación, filtros y ordenamiento | `GET /v1/sales?created_after=2026-12-01T00:00:00Z` |
| 969 | 6.5. Idempotencia | `POST /v1/sales` |
| 1156 | 8. Developer Portal: el centro del ecosistema | `![Automated API Documentation \| Postman API Platform](https://images.openai.com/static-rsc-4/LvuZYSUG8wZny5IUqnwYfMflLlvZdNaDIKxyQzXhzR-V9tHXJ3QZQlyCOUFmMHUSeBEehvcqrY-zQjNSjhmK5JvXbnt9SoV4lPfHElt6EGeUqy1lE7PbledS08ZN8YTwPBDEPIHFcVa3_d4yohp2Hv9JbRuq58aNskOxYRXBJG_KH-7dS8cad23Ba5bN4PM-?purpose=fullsize)` |
| 1207 | 8.2. Documentación interactiva | `La especificación OpenAPI 3.2.1 es una referencia vigente para describir contratos HTTP, generar documentación y producir herramientas de integración. OpenAPI Initiative Publications +1` |
| 1386 | 9.2. Planes comerciales | `* SLA contractual.` |
| 1584 | 11.3. Dashboard interno de VIRTEX | `![Go Observability: Complete Guide for Production Applications \| Tracekit Blog](https://images.openai.com/static-rsc-4/J-R-o3s5GihJbBsiS5uK0d7DD1JHKjRza5coqI7F6z-sN1eTqm5ElseT4nxgXbjMEckzuRdSOhco_fI0RknO1bZmiK8_jHKF6f8jF-zJEbeq6BFOHS3kvxGL8i5RGL1ChC1hlsMRvuzdeI_tPwk7ejKpjp_njUIAhggVs6-DrUReZhej7ToRsBWKZvSChA-M?purpose=fullsize)` |
| 1614 | 11.4. Objetivos de servicio (SLO/SLA) | `\| Disponibilidad mensual API pública \| 99.95%            \|` |
| 1618 | 11.4. Objetivos de servicio (SLO/SLA) | `\| Recuperación ante incidente grave  \| RTO de 60 minutos \|` |
| 1619 | 11.4. Objetivos de servicio (SLO/SLA) | `\| Pérdida máxima de datos            \| RPO de 5 minutos  \|` |
| 1708 | Casos de prueba específicos | `La matriz de pruebas debe cubrir explícitamente los riesgos del OWASP API Security Top 10, especialmente autorización por objeto, autenticación, autorización por propiedades, consumo de recursos y flujos de negocio sensibles. OWASP API Security Top 10 +1` |
| 1782 | 14.3. Deprecación | `* Incluir cabeceras de deprecación cuando proceda.` |
| 1794 | 14.4. Seguridad OAuth | `Seguiría las recomendaciones del RFC 9700, publicado por el IETF en enero de 2025, como referencia de seguridad para OAuth 2.0. rfc-editor.org +1` |
| 1804 | 15. Ecosistema de integraciones de VIRTEX | `![Redora Tech \| Premium Software Company & Digital Solutions](https://images.openai.com/static-rsc-4/CxeqNEL7RsRQNnB9Geku82OVAjWSm1MNWNPNduOGALXIx3YRPRT0koyz5bB6lB1uZ7zeXMGiqFQ2ePzI-RZPw9FRBdGtBsv1Hmo8mM4HGdZZ051x0wBgbHlIFY227NCEnHiWP1MWeSv3APv4Kuzs0bwzT4tnFFql3A5rGhFk-dx8UAZW95bD3DKuwDcLYxiH?purpose=fullsize)` |
| 1812 | 15. Ecosistema de integraciones de VIRTEX | `![Seller Dashboard designs, themes, templates and downloadable graphic elements on Dribbble](https://images.openai.com/static-rsc-4/JOv_xyUTr6IKZ_iBX6WymIuJCjxjWK-5oBRz3Mv98SvSxIezMDnPy4RgjzV8pXEpYirOP7NfW5cWkeCX5wv5s90nDxgzcUcAvEd3zAznpUfE3d5KtYAiLYryYHTqWscnIqi1MWi0qq5OPKjDuKYiosJHK5nr-cM26NatHuPwCMVvkcQOBAIfP7qjB4i3VkeW?purpose=fullsize)` |
| 1820 | 15. Ecosistema de integraciones de VIRTEX | `![Softbridge](https://images.openai.com/static-rsc-4/NxlwF6-QLi_Xrz1Ppk3Kdm0dgfUFgt-YOwSdK1E6vixg2Ao0-3DF7gImZO9RUnlPgb-CBFyo_W8w-IrAvzhzF48JZKMz8zmRJPRMbl-frPyVET9OjFgWuR5ShKBuxc6_nr7kujfT_B1Z3VaFdcOyz_JhwhOdq2Y7f3qEwXWwqxSZYAOHdgR3_dTigbb_lXAx?purpose=fullsize)` |
| 1828 | 15. Ecosistema de integraciones de VIRTEX | `![General Business Accounting & Fractional CFO — TaskAura Global](https://images.openai.com/static-rsc-4/K3gtgx5xztn6GzZLdZmTZ81oXKJrT-iEqFNNIGa2D8s9fitJz52rho1SSF92kacjrkqpEtdbWxpJifhZTAG3TWswoBkVrwBIeRJVOe2TqHDfU9NxIFp4dv-gc2_68tiflDj03cn7HsD_ms9w9NF3U2wBOti9RhCWCdoxF1y1qjoYKBKkU-GNg7Ta2EThW4e0?purpose=fullsize)` |
| 1836 | 15. Ecosistema de integraciones de VIRTEX | `![Stord Reviews Sep 2026: Pricing & Features \| SoftwareWorld](https://images.openai.com/static-rsc-4/B27fdE1LxI0J4C7RPrecL9LjyVKqCrk_aJ4FAnmCJuW2Zf8bhcTbS8gB5dQlK3MLxs3jYyDStd1OlOcCXKLuOyumCpcbnozHeArVRT00eJaUuQSsF9ZwS_6fcPEhTEc2hOnODSmyLOMG6A7Qd1ObGFepyGMAF1g5goECfhyw9pA3cnH-dxyyN01PQSk5Z_VN?purpose=fullsize)` |
| 1844 | 15. Ecosistema de integraciones de VIRTEX | `![CRM Software for Manufacturing & Trading \| RexoERP](https://images.openai.com/static-rsc-4/favoy84ZT44ekIS4vRoRdDnf_oo1IV_qdqFmJAVX0h5x_i4OPAt7apPURnBRPi5aMjnHLKrNfu19uI6X0bOLdQJvhvM38qigUeRGTVqEM3Rzn0StW6BQ3rEQ4fw0Rq7TBbmUGwQKMrFkZXDyS6_dZ6jwpVEoddzBFynndXdBblqrxLBuDUAch6iKXFJZs9d9?purpose=fullsize)` |
| 1856 | 15.1. Marketplace de aplicaciones VIRTEX | `![In-App Integrations Marketplace - Partner Fleet](https://images.openai.com/static-rsc-4/1np2O_c--b7Y-AzdHznGreBTE92KjzF7cHvmmK5F5LjKRM2TePP87sHQG4qqlXO9W_RJGbuA7gwQbhLej8MZ7xSYP1OBjnh6K1oIMkFUsbkiqAkzy2N62bWPUWJ-ABxl3SifgSnfm9_2pMy8GADGkNQIA4tabthD_VCQdWL__jS2E7nhf6LLgNVr4hSHcS06?purpose=fullsize)` |
| 2002 | 17. Roadmap de implementación | `Meses 1–3` |
| 2028 | 17. Roadmap de implementación | `Meses 4–6` |
| 2052 | 17. Roadmap de implementación | `Meses 7–9` |
| 2076 | 17. Roadmap de implementación | `Meses 10–12` |
| 2080 | 17. Roadmap de implementación | `* Event Bus.` |
| 2098 | 17. Roadmap de implementación | `Meses 13–15` |
| 2118 | 17. Roadmap de implementación | `Meses 16–18` |
| 2297 | VIRTEX API Platform | `* API Gateway.` |
| 2341 | VIRTEX API Platform | `* PostgreSQL o base de datos actual del ERP.` |
| 2353 | VIRTEX API Platform | `* Kubernetes según necesidad operativa.` |
| 2355 | VIRTEX API Platform | `* Terraform / OpenTofu.` |
| 2487 | Diagnóstico técnico de VIRTEX | `Enviar diagnóstico técnico` |

## Evidencia

- Cómo se regenera la versión corregida y se comprueba que no omite nada: [README](README.md#cómo-se-garantiza-que-la-versión-corregida-no-omite-nada).
- Las 36 búsquedas web de este análisis, con sus resúmenes y enlaces:
  [../busquedas-web-api-platform-2026-12-20.md](../busquedas-web-api-platform-2026-12-20.md).
- Las copias de OpenAPI, Standard Webhooks, CloudEvents, el OWASP API Security Top 10 y la autorización de
  MCP, con su licencia y su huella SHA-256: [evidencias/](evidencias/README.md).
- Las fuentes oficiales que no se pudieron descargar desde la sesión:
  [../fuentes-por-descargar.md, sección 7](../fuentes-por-descargar.md#7-virtex-api-platform).
- Los documentos de arquitectura citados: capítulos [01](../../arquitectura/01-c4-contexto-y-contenedores.md),
  [02](../../arquitectura/02-tenencia-y-datos.md), [05](../../arquitectura/05-seguridad-y-cumplimiento.md),
  [08](../../arquitectura/08-aplicaciones-y-experiencia.md), [09](../../arquitectura/09-calidad-y-confiabilidad.md),
  [10](../../arquitectura/10-apis-e-integraciones.md) y [12](../../arquitectura/12-hoja-de-ruta.md), y los
  ADR del [registro](../../arquitectura/adr/README.md).
- El código citado, en `apps/backend/api/src/app/`:
  - `shared/tenancy/active-company.ts` (la empresa de cada petición);
  - `shared/after-commit/after-commit.service.ts` (los eventos sin bandeja de salida);
  - `contracts/business-events/` (los 19 eventos);
  - `shared/idempotency/` (la tabla sin barrido);
  - `audit/entities/audit-log.entity.ts` (las columnas de la auditoría);
  - `supply-chain/entities/stock-movement.entity.ts` (el kárdex);
  - `einvoicing/services/fiscal-range.service.ts` (el bloqueo del rango fiscal);
  - `markets/do/einvoicing.ts` (los tres ambientes de la DGII);
  - `i18n/i18n-exception.filter.ts` (la forma de los errores);
  - `invoices/invoices.controller.ts` y `invoices/entities/invoice.entity.ts` (rutas, `preview` y estados
    de la factura);
  - `inventory/inventory.controller.ts` y `supply-chain/supply-chain.controller.ts` (rutas internas de
    productos y almacenes);
  - `ai/mcp/` (el servidor OAuth del MCP: `mcp-oauth.controller.ts` envía `iss` y `mcp-urls.ts` no lo
    anuncia en los metadatos);
  - el catálogo de permisos, hoy en `libs/shared/types/src/lib/permissions/`.
- La versión de `@nestjs/swagger` y su `setOpenAPIVersion`: `node_modules/@nestjs/swagger/dist/document-builder.js`.
