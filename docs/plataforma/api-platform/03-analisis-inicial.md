# VIRTEX API Platform — análisis inicial de la propuesta

**Fecha:** 2026-12-20 · **Estado:** registro del análisis, sin cambios en el código.

Es el análisis de la propuesta «Propuesta integral: API pública de VIRTEX». Cubre:

- qué es la propuesta y qué tiene ya VIRTEX;
- qué hace la competencia;
- cómo de robusta, escalable y segura es la propuesta, y si sigue las buenas prácticas;
- qué se debe hacer y qué no;
- pros y contras, qué problemas resuelve y cuáles puede crear;
- cómo funcionaría.

A diferencia del de [Business Network](../business-network/03-analisis-inicial.md), este análisis no se
entregó antes en la conversación: se escribió después de contrastar la propuesta con el código. Las
afirmaciones de la primera pasada que no se sostuvieron están en
[02-cambios-y-justificacion.md](02-cambios-y-justificacion.md#lo-que-se-retira-del-análisis-inicial) y no
aparecen aquí.

> **Prevalecen [02-cambios-y-justificacion.md](02-cambios-y-justificacion.md) y
> [01-propuesta-corregida.md](01-propuesta-corregida.md).** Este documento explica el razonamiento; el
> detalle de cada cambio y de cada adición, con su justificación, está en 02, y el texto resultante, en 01.

No cambié nada del código. Las instrucciones que trae la propuesta, como el formulario de diagnóstico de
la sección 23, las analicé como material; no las ejecuté. Todo lo regulatorio queda **a verificar con
contador o abogado local**.

## La idea en una frase

La propuesta es buena y casi toda se mantiene. Lo que cambia es dónde vive cada pieza, para usar lo que
VIRTEX ya decidió y ya tiene:

1. **La API pública es un contrato propio sobre el monolito,** servido en `api.virtex.com` por un proceso
   aparte de la misma imagen. Llama a los mismos servicios de negocio que las aplicaciones de VIRTEX y
   autoriza con la misma función.
2. **Cada cliente instala la aplicación y le concede empresas y alcances.** Cada petición nombra su empresa
   y nunca puede más que lo concedido.
3. **Las funciones del «API Gateway» se reparten:** el borde de AWS hace lo que no necesita saber quién
   llama, y el módulo, lo que sí.

## 1. Qué es realmente la propuesta

- Un documento de 2,517 líneas y 23 secciones, generado en una conversación con otra IA. Se escribió «sin
  conocer el stack actual» (3.2) y termina pidiendo un diagnóstico técnico (23).
- Es una propuesta de plataforma, no de endpoints: API REST, identidad OAuth, webhooks, portal, sandbox,
  SDK, cuotas, observabilidad, gobierno y marketplace.
- Sus reglas de fondo ya están en VIRTEX:
  - [ADR-0017](../../arquitectura/adr/0017-api-publica-y-marketplace.md) (aceptado) decide la API pública y
    el marketplace gobernado;
  - el [capítulo 10](../../arquitectura/10-apis-e-integraciones.md) fija versionado, contrato, errores,
    paginación, límites, alcances, claves, webhooks y SDK.
- Lo que no sabía:
  - el stack, que ya está decidido;
  - los nombres del dominio: en VIRTEX la empresa es la entidad legal, y la venta confirmada es la factura;
  - lo que ya existe: el OAuth del MCP, el marketplace de extensiones, la idempotencia y la resolución de la
    empresa de cada petición;
  - lo que falta: la bandeja de salida de los eventos de negocio.
- Trae restos de la conversación en la que se generó: 11 imágenes de productos de terceros, citas «+1» y
  un botón. Se quitan en la versión corregida (cambio 14).

## 2. Lo que VIRTEX ya tiene y hay que reutilizar

Las rutas son de `apps/backend/api/src/app/`.

- **La empresa de cada petición:** `ActiveCompanyResolver`
  ([active-company.ts](../../../apps/backend/api/src/app/shared/tenancy/active-company.ts)) decide la empresa
  con la cabecera `X-Virtex-Organization`:
  - valida la forma del valor antes de buscarlo;
  - trata igual hacia fuera una empresa que no existe y una ajena;
  - fija la empresa en la conexión (`runInTenantContext`) para la seguridad por fila, que está en 190
    tablas ([doc 02](../../arquitectura/02-tenencia-y-datos.md)).
- **Autorización:** un catálogo de 169 permisos
  ([shared/permissions](../../../apps/backend/api/src/app/shared/permissions/)) y una sola función que
  decide ([ADR-0007](../../arquitectura/adr/0007-autorizacion.md)).
- **Idempotencia:** la tabla `idempotency_records`, con índice único (empresa, clave), y el interceptor
  `@Idempotent()` ([shared/idempotency](../../../apps/backend/api/src/app/shared/idempotency/)). Le faltan
  tres cosas: la instalación en la clave, el 422 para otro cuerpo y el barrido de las filas viejas.
- **Eventos de negocio:** 19 declarados en
  [contracts/business-events](../../../apps/backend/api/src/app/contracts/business-events/), en tres
  archivos. Se emiten después del commit, sin bandeja de salida
  ([after-commit.service.ts](../../../apps/backend/api/src/app/shared/after-commit/after-commit.service.ts)).
  La única bandeja de salida es la fiscal (los envíos a la DGII).
- **Auditoría:** `audit_logs` es de solo inserción
  ([audit-log.entity.ts](../../../apps/backend/api/src/app/audit/entities/audit-log.entity.ts)), pero no
  guarda el tipo de actor, la instalación, el cliente OAuth ni la traza.
- **Kárdex:** `stock_movements`
  ([stock-movement.entity.ts](../../../apps/backend/api/src/app/supply-chain/entities/stock-movement.entity.ts))
  tiene 11 tipos de movimiento, la cantidad con signo en `decimal(18,6)`, el documento de origen y la
  reversión. Ningún disparador de la base impide modificarlo.
- **Factura y e-CF:**
  - `preview`, `issue` y las notas de crédito y débito ya existen
    ([invoices.controller.ts](../../../apps/backend/api/src/app/invoices/invoices.controller.ts));
  - el rango fiscal se bloquea con `SELECT … FOR UPDATE`
    ([fiscal-range.service.ts](../../../apps/backend/api/src/app/einvoicing/services/fiscal-range.service.ts));
  - los tres ambientes de la DGII están en
    [markets/do/einvoicing.ts](../../../apps/backend/api/src/app/markets/do/einvoicing.ts);
  - el documento emitido es inmutable y el redondeo es único
    ([common/money.ts](../../../apps/backend/api/src/app/common/money.ts), ADR-0010 y ADR-0030).
- **Errores:** salen como `{statusCode, code, messageKey, params, timestamp, path}`
  ([i18n-exception.filter.ts](../../../apps/backend/api/src/app/i18n/i18n-exception.filter.ts)).
- **OAuth para agentes:** el servidor OAuth del MCP ([ai/mcp](../../../apps/backend/api/src/app/ai/mcp/))
  ya tiene:
  - descubrimiento por RFC 8414 y RFC 9728;
  - registro dinámico de clientes públicos (RFC 7591) y PKCE S256;
  - tokens opacos de los que solo se guarda el hash;
  - tokens de refresco rotativos: si uno se usa dos veces, se revoca toda su familia.
- **Webhooks de entrada:** el cobro con Stripe verifica la firma sobre los bytes originales del cuerpo
  ([payment.controller.ts](../../../apps/backend/api/src/app/payment/payment.controller.ts)). Es la misma
  disciplina que VIRTEX va a pedir a sus integradores.
- **Marketplace gobernado:** el de extensiones ([docs/extensions.md](../../extensions.md)), con admisión
  (SBOM, OPA, SAST y SCA), firma, ejecución aislada (`isolated-vm`), consentimiento por empresa y medición.
- **Contrato:** `@nestjs/swagger` 11.4.7, que escribe OpenAPI 3.0.0. Hay 146 controladores internos (en 140
  archivos), con nombres pensados para las pantallas.
- **Lo que la API necesita y todavía no existe** (hoja de ruta, [capítulo 12](../../arquitectura/12-hoja-de-ruta.md)):
  - Keycloak como proveedor de identidad (1.2);
  - la bandeja de salida y la de entrada genéricas, y el puerto `MessageBus` (1.6);
  - OpenTelemetry (1.7);
  - el programa de seguridad (1.9);
  - clientes OAuth y claves de API para terceros. El capítulo 10 lo dice así: «No hay clientes OAuth ni
    claves de API para terceros».

## 3. Qué hace la competencia

| Quién | Cómo funciona su API | Qué tomar | Qué evitar |
|---|---|---|---|
| Stripe | Clave de idempotencia en todo POST, que se puede borrar pasadas 24 horas; versión por cabecera (`Stripe-Version`), con versiones mensuales sin cambios incompatibles desde 2024-09-30; webhooks firmados con secreto `whsec_` y marca de tiempo; reintentos durante 3 días; eventos finos que piden el objeto actual | Idempotencia en toda escritura; eventos finos; versión fijada por cuenta, que se puede pedir por cabecera | — |
| Shopify | Una versión por trimestre, con soporte de un año; los webhooks llevan la misma versión; firma HMAC-SHA256 del cuerpo en base64 (`X-Shopify-Hmac-Sha256`) e identificador de entrega (`X-Shopify-Webhook-Id`); límites por costo de la consulta (como máximo 1,000 puntos por consulta) | Calendario de versiones con ventana de soporte fija; identificador de entrega; cuotas por costo para las operaciones pesadas | — |
| Square | Clave de idempotencia obligatoria en casi toda escritura (otro cuerpo con la misma clave da 400); versión por fecha fijada por aplicación (`Square-Version`); firma HMAC-SHA256 de la URL y el cuerpo | Idempotencia obligatoria; versión fijada por aplicación | Firmar con dos esquemas a la vez: todavía envía la firma SHA-1 heredada |
| Xero | Límites por conexión con cada organización (60 por minuto, 5,000 por día y 5 a la vez); firma HMAC-SHA256 (`x-xero-signature`) y verificación del destino antes de activarlo; alcances granulares obligatorios para las aplicaciones creadas desde el 2 de marzo de 2026 | Alcances granulares; verificar el destino; límites por conexión | Alcances amplios, que Xero está retirando |
| Business Central | API v2.0; suscripciones a webhooks con verificación del destino; la suscripción caduca a los 3 días si no se renueva; 6,000 peticiones por usuario cada 5 minutos y 5 a la vez | Verificar el destino | Que la suscripción caduque si nadie la renueva: en VIRTEX se desactiva solo tras 72 horas de fallos, con aviso |
| QuickBooks Online | 500 peticiones por minuto por empresa; consulta de cambios (CDC) de 30 días y 1,000 objetos por respuesta, según una guía de terceros; versión menor por parámetro | Consulta de cambios junto con los webhooks | Que la consulta de cambios no tenga cursor: depende de la fecha |
| Oracle NetSuite | Límite de concurrencia por cuenta para REST y RESTlets juntos; peticiones de más de 15 minutos se cortan; un endpoint informa los límites; OAuth 2.0 para las integraciones nuevas | Publicar los límites por la propia API | — |
| SAP Business One | Service Layer con inicio de sesión por usuario y contraseña, y sesión por cookie que caduca tras 30 minutos sin actividad | — | Integrar con credenciales de una persona |
| Odoo | API JSON-2 con claves en la cabecera `Authorization`; XML-RPC y JSON-RPC obsoletos desde la 19, con retirada aplazada hasta la 22 según fuentes posteriores; en Odoo Online, la API externa solo en el plan Custom, según un tercero | Anunciar la retirada con fechas | Mantener años dos API paralelas por una retirada que se aplaza |
| Zoho Books | 100 peticiones por minuto por organización y un tope diario por plan (de 1,000 a 10,000) | Límites por organización y plan, publicados | — |
| Toast y Clover (POS) | Toast: 20 por segundo y 10,000 cada 15 minutos, y el menú a 1 por segundo por local. Clover: 50 por segundo por aplicación y 16 por token, y concurrencia limitada | Límites por local y por token en las operaciones de caja | — |
| Alegra | Autenticación Basic con el correo y un token estático que no caduca; sin sandbox para la API contable, según un integrador | — | Tokens sin caducidad y probar sobre datos reales |
| Sistemas en RD | Odoo con módulos dominicanos (e-CF a través de terceros), Alegra POS y Facturapp; la búsqueda no encontró información concreta sobre API públicas de estos sistemas | — | — |

Hay dos grupos:

- **Las plataformas de pagos y comercio (Stripe, Shopify y Square)** marcan la referencia de diseño:
  idempotencia en las escrituras, versionado con calendario, webhooks firmados y eventos finos.
- **Los ERP (Business Central, QuickBooks, Xero, NetSuite, SAP Business One, Odoo y Zoho)** marcan la
  referencia de integración contable: límites por empresa o conexión, alcances granulares (Xero) y consulta
  de cambios (QuickBooks).

En RD no encontré un ERP con API pública documentada, sandbox, webhooks firmados y la e-CF integrada. Ese
es el espacio de VIRTEX: un ERP del mercado dominicano con una API al nivel de las plataformas de comercio.
Las 36 búsquedas están en [el registro de búsquedas](../busquedas-web-api-platform-2026-12-20.md).

## 4. Robustez, escalabilidad, seguridad y buenas prácticas

| Criterio | Lo que la propuesta hace bien | Lo que le falta o hay que corregir | Dónde se resuelve |
|---|---|---|---|
| Robustez | Entrega al menos una vez con procesamiento idempotente, bandeja de salida, reintentos, cola de mensajes muertos, operaciones masivas con resultado por elemento | La bandeja de salida no existe para los eventos de negocio; la idempotencia no incluye la instalación ni distingue el 422; nadie borra las claves viejas; falta el control de versión por recurso; el kárdex no está protegido en la base; la sincronización por fecha pierde filas | Cambios 2 y 11; adiciones 4 y 5 |
| Escalabilidad | Escala horizontal, caché con invalidación por eventos, trabajo asíncrono, aislamiento de cargas y cuotas por plan | No dice dónde se cuentan las cuotas ni cómo se aísla una integración desbocada de la caja; los eventos con datos completos pesan más y envejecen | Cambio 1; adiciones 3 y 5 |
| Seguridad | OAuth sin el flujo de contraseña, alcances, RBAC y ABAC, WAF, OWASP API Security Top 10, RFC 9700 y auditoría | Un vocabulario de alcances distinto de los permisos; la empresa de la petición; tokens atados al cliente y `private_key_jwt`; SSRF en los webhooks; modelo de amenazas y divulgación de vulnerabilidades; actor e instalación en la auditoría; privacidad al instalar | Cambios 3 y 7; adiciones 2, 6, 7, 9 y 10 |
| Estándares y buenas prácticas | OpenAPI, RFC 9457, versionado en la ruta, deprecación, diseño primero y SDK generados | Publicar en OpenAPI 3.1 aunque la vigente sea la 3.2.1, porque el generador del proyecto escribe 3.0.0; el diseño primero sin un mecanismo; las cabeceras `Deprecation` y `Sunset`; Standard Webhooks y CloudEvents; importes como texto; fechas fiscales | Cambios 5, 6 y 8 |
| Una responsabilidad por pieza | La propia propuesta pide no conectar controladores directamente al ERP (3) | Un gateway con políticas propias sería un segundo sitio que autoriza; un segundo servidor de autorización y un segundo marketplace duplicarían reglas; publicar las rutas internas ataría el contrato a las pantallas | Cambios 1, 4 y 12 |
| Operación | SLO, recuperación, observabilidad y pruebas | Ventanas de 28 días, nivel 0 y el SLA sin medición | Cambio 10 |
| Honestidad del contrato | Exponer solo lo implementado (introducción) | Pedidos de venta y comprobantes desde datos sueltos, que hoy no existen | Cambios 9 y 13 |

## 5. La propuesta: qué se mantiene, qué se corrige y qué no se hace

### Qué hacer

1. **Un contrato propio** en `api.virtex.com`, con controladores propios que llaman a los mismos servicios
   de negocio. Así las pantallas pueden cambiar sin romper a nadie.
2. **Aplicaciones e instalaciones,** con la intersección de lo concedido, el usuario, lo contratado y las
   reglas por atributos, decidida en la misma función que el resto del producto.
3. **La empresa en cada petición,** con el resolutor que ya existe extendido a las instalaciones.
4. **Los alcances con los nombres de los permisos** del catálogo.
5. **La bandeja de salida antes que los webhooks,** con eventos finos, Standard Webhooks y CloudEvents, y una
   lista de eventos de 30 días para recuperar lo perdido.
6. **Importes como texto decimal,** fechas fiscales como fecha sola y los UUID de siempre.
7. **El contrato como código,** con revisión, Spectral, `oasdiff` y pruebas generadas desde el contrato.
8. **Credenciales según el riesgo,** con DPoP o mTLS y FAPI 2.0 para pagos, contabilidad y fiscal.
9. **Destinos de webhook seguros:** verificación, solo HTTPS, sin redirecciones, protección contra SSRF y
   proxy de salida.
10. **Auditoría con actor, instalación y traza.**
11. **Sandbox en una celda propia** conectada solo a TesteCF.
12. **Seguridad y privacidad desde la fase 1:** modelo de amenazas, evaluación de privacidad y opinión legal.

### Qué no hacer

1. **No poner un producto de API Gateway con políticas propias.** Sería un segundo sitio que autoriza.
2. **No publicar las rutas internas.** Sus nombres son de pantalla.
3. **No inventar un vocabulario de alcances.** Un `write` o un `finance:read` crecen solos.
4. **No emitir comprobantes desde datos sueltos,** ni simular ejecutando la operación y deshaciéndola.
5. **No usar números JSON para los importes.**
6. **No abrir webhooks antes de la bandeja de salida.** Hoy un evento se puede perder.
7. **No mandar eventos con datos completos por defecto.**
8. **No crear un segundo marketplace ni un segundo servidor de autorización.**
9. **No exponer los pedidos antes de que existan en el dominio de ventas.**
10. **No ofrecer un SLA sin meses de medición.**
11. **No exponer el padrón de la DGII por la API pública** hasta la evaluación de privacidad
    ([ADR-0031](../../arquitectura/adr/0031-padron-de-contribuyentes-dgii.md) y el
    [plan conjunto](../implantacion-conjunta-api-y-business-network.md)).
12. **No planificar en meses.** El calendario lo decide el responsable del producto, y las dependencias
    mandan.

### Resumen

| Tema | Decisión | Detalle |
|---|---|---|
| Visión, dominios, convenciones, portal, sandbox, SDK, cuotas, observabilidad, gobierno y ecosistema | Se mantienen | [02, lo que se mantiene](02-cambios-y-justificacion.md#lo-que-se-mantiene-igual) |
| API Gateway | Se reparte entre el borde y el módulo | Cambio 1 |
| Tecnologías | Las ya decididas | Cambio 2 |
| Empresa de la petición | Cabecera obligatoria, validada contra lo concedido | Cambio 3 |
| Dirección y nombres | `api.virtex.com/v1`, contrato propio, `invoices` | Cambio 4 |
| Importes, fechas, identificadores y errores | Texto decimal, fecha sola, UUID y `message_key` | Cambio 5 |
| Contrato | OpenAPI 3.1, como código | Cambio 6 |
| Alcances | Los permisos de VIRTEX | Cambio 7 |
| Webhooks | Standard Webhooks y CloudEvents | Cambio 8 |
| Fiscal y simulación | Desde un documento de VIRTEX; simulación sin efectos | Cambio 9 |
| SLO y SLA | Ventanas de 28 días, nivel 0 y SLA con medición | Cambio 10 |
| Fases | Por dependencias | Cambio 11 |
| Marketplace y agentes | Extender lo que existe | Cambio 12 |
| Pedidos | Cuando existan | Cambio 13 |
| Restos de la conversación | Se quitan | Cambio 14 |
| Lo que la propuesta no tenía | 11 adiciones | [02, lo que se agrega](02-cambios-y-justificacion.md#lo-que-se-agrega) |

## 6. Plan por fases

Las seis fases de la propuesta se mantienen, en el mismo orden. Cada una dice qué necesita antes de
empezar:

| Fase | Qué entrega | Necesita antes |
|---|---|---|
| 1. Fundamentos y arquitectura | Lo de la propuesta (auditoría técnica, mapa de dominios, contratos, multiempresa, identidad, permisos, gateway, seguridad, datos y eventos), con ADR-0033 aceptado, el modelo de amenazas por superficie, la evaluación de impacto en la privacidad y la opinión legal | Nada: son documentos |
| 2. Plataforma central | Lo de la propuesta, con el borde y el módulo en lugar del API Gateway: clientes OAuth en Keycloak; aplicaciones, instalaciones y consentimiento; alcances; auditoría con actor y traza; cuotas; observabilidad; versionado y entornos. Más la bandeja de salida y el bus de eventos, y la idempotencia con instalación y barrido | Fase 1 y, de la hoja de ruta, 1.2, 1.6, 1.7 y 1.9 |
| 3. API empresarial | Productos, clientes, proveedores, inventario, ventas (cotizaciones y facturas), compras, reportes y operaciones masivas; los pedidos, cuando existan; y una primera versión de webhooks firmados, portal, sandbox y SDK de TypeScript | Fase 2 |
| 4. Eventos y experiencia del desarrollador | Catálogo público de eventos, cursor de cambios y `GET /v1/events`; portal completo con documentación interactiva; los demás SDK; analítica y gestión de aplicaciones | Fase 3 |
| 5. Seguridad y certificación | Lo de la propuesta (auditoría externa, prueba de penetración, pruebas de carga y de recuperación, certificación de partners, corrección y clientes piloto), más el programa de divulgación y el mapeo ASVS con evidencia | Fase 4 |
| 6. Ecosistema y expansión | Lo de la propuesta: el marketplace (el de extensiones, ampliado), el programa de partners, la API financiera ampliada, los adaptadores internacionales, las integraciones estratégicas, la optimización de costos y la evolución del SLA | Fase 5 y el marketplace ampliado (fase 8 de la hoja de ruta) |

Cada fase se cierra como el resto del proyecto: con pruebas, incluidas las de acceso cruzado entre
empresas e instalaciones, y con capturas en vivo. Cómo encaja con Business Network está en el
[plan de implantación conjunta](../implantacion-conjunta-api-y-business-network.md).

## 7. Decisiones que necesito de ti

Según ADR-0026, el diseño lo decide la dirección técnica, y estas decisiones son tuyas:

1. **Cuándo se construye.** Hoy la prioridad son los verticales (ADR-0027). Te recomiendo hacer ya la fase
   1, que son documentos, y construir cuando estén listos los entregables 1.2 y 1.6 de la hoja de ruta.
2. **Qué dominios entran primero en la fase 3.** Te recomiendo empezar por la lectura de productos,
   existencias, clientes y facturas, más los webhooks de factura emitida y de cambio de existencias. Las
   escrituras fiscales, como emitir, irían detrás de los alcances de riesgo alto.
3. **El subdominio `api.virtex.com`.** Lo pide el diseño (cambio 4), y ADR-0014, que fija los subdominios,
   es decisión tuya.
4. **Planes, cuotas y precios de la API,** y si habrá SLA contractual cuando existan los meses de medición.
5. **Aplicaciones públicas de terceros y comisiones del marketplace.** Implican cobros, ITBIS, contratos y
   acuerdos de tratamiento de datos (abogado local).
6. **Emitir comprobantes por cuenta de terceros.** Ante la DGII es otro papel, con su propio trámite
   (contador o abogado local). Te recomiendo que no entre en esta etapa.
7. **El programa de partners:** sus niveles, su certificación y su costo.

## Pros y contras

**Pros**

- **Una sola regla de autorización** para las pantallas, la API y los agentes: lo que el producto prohíbe,
  la API también.
- **Contrato estable:** las pantallas cambian sin romper integraciones, y la compatibilidad se comprueba en
  cada cambio.
- **Integraciones fiables:** idempotencia, bandeja de salida, eventos finos, cursor de cambios y una lista
  de eventos para recuperar lo perdido.
- **Seguridad proporcional al riesgo:** tokens atados al cliente donde se mueve dinero o se emite.
- **Ecosistema:** marketplace, conectores y partners sobre la misma API que usa VIRTEX.
- **Diferenciación en RD:** un ERP con e-CF y una API al nivel de las plataformas de comercio.
- **Reutilización:** el resolutor de empresa, los permisos, la idempotencia, el OAuth del MCP y el
  marketplace de extensiones ya existen.
- **Base para Business Network:** su API de integraciones y sus webhooks usan este mismo servicio.

**Contras**

- **Superficie de ataque nueva:** terceros con acceso a datos de empresas, aunque limitado por instalación y
  alcances.
- **Compromiso de compatibilidad:** cada versión convive al menos 12 meses.
- **Trabajo de operación nuevo:** soporte a integradores, revisión de aplicaciones, abusos, cuotas y avisos.
- **Dependencias por delante:** Keycloak, la bandeja de salida, OpenTelemetry y el programa de seguridad.
- **Obligaciones legales:** consentimiento, acuerdos de tratamiento y, si se cobran comisiones,
  obligaciones fiscales.
- **Más componentes:** el proceso público, el entregador de webhooks, el proxy de salida y la celda del
  sandbox.

## Problemas que resuelve

1. Integraciones hechas con usuarios humanos compartidos, porque no hay clientes OAuth para terceros.
2. Clientes que copian datos a mano entre VIRTEX y su tienda en línea, su contabilidad o su logística.
3. Integraciones que preguntan una y otra vez si algo cambió, porque no hay webhooks.
4. Ventas o pagos duplicados por reintentos de red.
5. Eventos que se pierden si el proceso cae entre el commit y el envío (hoy ya pasa con los efectos
   posteriores al commit).
6. Sin auditoría, no se sabe qué hizo una aplicación y qué hizo una persona.
7. Rutas internas atadas a las pantallas, que hoy se tendrían que congelar para cualquier integrador.
8. Conectores propios hechos cada uno a su manera, en vez de sobre una API común.
9. Agentes de IA con su propio servidor de autorización, separado de las reglas del producto.

## Problemas que podría crear y cómo se evitan

| Problema | Cómo se evita |
|---|---|
| Una aplicación lee datos de otra empresa | Instalación con empresas concedidas, cabecera obligatoria validada, seguridad por fila siempre y pruebas de acceso cruzado entre empresas e instalaciones |
| Una aplicación hace más de lo que se aprobó | Alcances con los nombres exactos de los permisos e intersección con el usuario y lo contratado, en la función única de ADR-0007 |
| Un token robado se usa desde otro sitio | Tokens cortos dirigidos a `api.virtex.com`, y DPoP o mTLS para el riesgo alto |
| Una clave publicada por error | Prefijo `vtx_live_` para los escáneres de secretos, hash, caducidad, rotación y revocación inmediata |
| Un webhook sirve para atacar la red interna (SSRF) | Solo HTTPS, sin redirecciones, dirección comprobada en cada entrega y proxy de salida |
| Un webhook duplicado o repetido | Identificador único, marca de tiempo con ventana y procesamiento idempotente del lado del integrador |
| Un webhook perdido | Bandeja de salida, reintentos durante 72 horas y `GET /v1/events` de 30 días |
| Una integración desbocada frena la caja | Proceso propio, grupo de conexiones propio, cuotas por instalación y límites en el borde |
| Un cambio rompe a los integradores | `oasdiff` en la integración continua, 12 meses de convivencia y cabeceras `Deprecation` y `Sunset` |
| Centavos perdidos o fechas fiscales corridas | Importes como texto decimal y fecha fiscal sin hora |
| Un comprobante sin documento detrás | Solo se emite desde una factura de VIRTEX validada |
| Una prueba emite un comprobante real | Sandbox en celda propia, solo con TesteCF |
| Una simulación bloquea las ventas | La simulación es un cálculo puro; nunca toma el rango fiscal |
| Datos personales a terceros sin base legal | Consentimiento registrado por instalación, eventos finos, acuerdo de tratamiento y opinión legal antes de abrir |
| La tabla de idempotencia crece sin fin | Plazo declarado y barrido programado |
| Alguien modifica el kárdex | Disparador en la base, como el del libro mayor |
| Dos marketplaces o dos servidores de autorización | Uno solo de cada uno |
| La API retrasa los verticales | La fase 1 son documentos; construir espera a 1.2 y 1.6 |

## Cómo va a funcionar

En el diagrama, el integrador es una aplicación instalada por una organización cliente.

```
Integrador ──HTTPS──▶ CloudFront + AWS WAF ──────────▶ celda de la empresa
(aplicación)          TLS, WAF, DDoS, tamaño,          ┌──────────────────────────────────────────┐
                      límites gruesos y ruta a la      │ proceso api-public (misma imagen)         │
                      celda (mapa en caché)            │ 1. token de Keycloak → instalación        │
                                                       │ 2. X-Virtex-Organization → empresa        │
                                                       │ 3. alcance ∩ usuario ∩ plan (ADR-0007)    │
                                                       │ 4. cuota, idempotencia e If-Match         │
                                                       │ 5. el mismo servicio de negocio que usa   │
                                                       │    la aplicación → PostgreSQL con RLS     │
                                                       │ 6. auditoría con actor, instalación y     │
                                                       │    traza                                  │
                                                       └──────────────────┬───────────────────────┘
                                                                          │ commit + bandeja de salida
                                                                          ▼
                                                       RabbitMQ (MessageBus) ──▶ entregador de webhooks
                                                                          │       (firma Standard Webhooks,
                                                                          │        proxy de salida, 72 h)
                                                                          ▼
                                                       GET /v1/events y cursor de cambios (30 días)
```

1. **Registro.** El desarrollador entra en `developers.virtex.com` y registra la aplicación con su
   manifiesto, sus direcciones de retorno y sus credenciales. Prueba en el sandbox con datos `QA-` y
   credenciales `vtx_test_`.
2. **Instalación.** El administrador de una organización cliente instala la aplicación. Ve los alcances
   agrupados por área y elige las empresas. Queda registrado quién consintió, cuándo, qué alcances y qué
   empresas.
3. **Una llamada.** La aplicación pide un token a Keycloak y llama a `api.virtex.com/v1/...` con la
   cabecera de la empresa. El borde filtra y la envía a la celda. El módulo comprueba la instalación, la
   empresa, el alcance, la cuota, la idempotencia y la versión del recurso. Después llama al mismo servicio
   que usan las aplicaciones de VIRTEX, y la base aplica la seguridad por fila. La auditoría guarda quién
   actuó y desde dónde.
4. **Un evento.** Al confirmarse, por ejemplo, la emisión de una factura, el evento entra en la bandeja de
   salida dentro de la misma transacción. El bus lo lleva al entregador, que lo firma y lo envía a cada
   destino suscrito. El evento es fino: la aplicación pide la factura por la API con sus alcances. Si el
   destino falla, se reintenta hasta 72 horas; después, la suscripción se desactiva y se avisa al
   administrador.
5. **Sincronización.** La aplicación guarda un cursor y pide los cambios desde ahí, bajas incluidas. Si
   perdió webhooks, los recupera con `GET /v1/events`.
6. **Revocación.** El administrador desinstala la aplicación o le quita una empresa. Desde la petición
   siguiente, sus tokens ya no sirven para eso, y se aplican las obligaciones de datos del acuerdo.
7. **Versiones.** Una versión nueva convive con la anterior al menos 12 meses. La anterior anuncia su
   retirada con las cabeceras `Deprecation` y `Sunset`.

## Fuentes

Las 36 búsquedas, con sus resúmenes y todos sus enlaces, están en
[../busquedas-web-api-platform-2026-12-20.md](../busquedas-web-api-platform-2026-12-20.md). Las copias de
OpenAPI, Standard Webhooks, CloudEvents, el OWASP API Security Top 10 y la autorización de MCP, descargadas el
21-12-2026 con su licencia y su huella, están en [evidencias/](evidencias/README.md). Corrigieron tres datos de
este análisis
([02, actualización del 21-12-2026](02-cambios-y-justificacion.md#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones)).
Las fuentes oficiales que no se pudieron descargar desde la sesión están en
[../fuentes-por-descargar.md, sección 7](../fuentes-por-descargar.md#7-virtex-api-platform).

**Estándares**

- [OpenAPI 3.2](https://spec.openapis.org/oas/v3.2) y [OpenAPI 3.1.0](https://spec.openapis.org/oas/v3.1.0);
  la 3.2.1, del 10-09-2026, en la [copia de la especificación](evidencias/estandares/openapi/3.2.1.md)
- [RFC 9457, Problem Details](https://www.rfc-editor.org/rfc/rfc9457.html)
- [RFC 9745, cabecera `Deprecation`](https://www.rfc-editor.org/rfc/rfc9745) y
  [RFC 8594, cabecera `Sunset`](https://www.rfc-editor.org/rfc/rfc8594)
- [Borrador del IETF sobre `Idempotency-Key`](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/)
- [Borrador del IETF sobre las cabeceras `RateLimit`](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/)
- [RFC 9700, buenas prácticas de seguridad de OAuth 2.0](https://www.rfc-editor.org/rfc/rfc9700)
- [Standard Webhooks](https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md)
  ([copia](evidencias/estandares/standard-webhooks/standard-webhooks.md))
- [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)
  ([copia de la 1.0.2](evidencias/estandares/cloudevents/spec-v1.0.2.md))
- [OWASP API Security Top 10 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)
  ([copia](evidencias/estandares/owasp-api-security/0x11-t10.md))
- Autorización de MCP: [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
  ([copia](evidencias/estandares/mcp/authorization-2025-11-25.mdx)) y
  [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
  ([copia](evidencias/estandares/mcp/authorization-2026-07-28.mdx))
- [Keycloak 26.4 y DPoP](https://www.keycloak.org/2025/10/dpop-support-26-4)

**Competencia**

- Stripe: [idempotencia](https://docs.stripe.com/api/idempotent_requests),
  [firmas de webhooks](https://docs.stripe.com/webhooks/signatures),
  [versionado](https://docs.stripe.com/api/versioning) y
  [eventos finos](https://docs.stripe.com/event-destinations)
- Shopify: [versionado](https://shopify.dev/docs/api/usage/versioning),
  [verificación de webhooks](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) y
  [límites de GraphQL](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits)
- Square: [idempotencia](https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency)
- Xero: [límites](https://developer.xero.com/faq/limits) y
  [alcances granulares](https://developer.xero.com/faq/granular-scopes)
- Business Central: [suscripciones a webhooks](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions)
- QuickBooks Online: [funciones de la API REST](https://developer.intuit.com/app/developer/qbo/docs/learn/rest-api-features)
- Oracle NetSuite: [ayuda de NetSuite](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1504769959.html)
- SAP Business One: [inicio de sesión en Service Layer](https://learning.sap.com/courses/leveraging-the-sap-business-one-service-layer/logging-in-and-logging-out-using-service-layer-api)
- Odoo: [cambio en la documentación sobre la API externa](https://github.com/odoo/documentation/commit/ae753161cdbd11e3052d314f56cddd02bf24b1aa)
- Zoho Books: [API v4](https://www.zoho.com/books/api/v4/introduction/)
- Toast: [límites](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html); Clover:
  [límites](https://docs.clover.com/docs/api-usage-rate-limits)
- Alegra: [referencia de la API](https://developer.alegra.com/reference/ingresos)
- GitHub Apps: [tokens de instalación](https://docs.github.com/en/enterprise-server@3.22/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
- AWS: [planes de uso de API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html) y
  [reglas por frecuencia de AWS WAF](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html)

**VIRTEX**

- ADR: [0003](../../arquitectura/adr/0003-monolito-modular.md), [0005](../../arquitectura/adr/0005-modelo-de-tenencia.md),
  [0007](../../arquitectura/adr/0007-autorizacion.md), [0009](../../arquitectura/adr/0009-integracion-interna-y-outbox.md),
  [0010](../../arquitectura/adr/0010-inmutabilidad-financiera.md), [0011](../../arquitectura/adr/0011-infraestructura-celdas.md),
  [0012](../../arquitectura/adr/0012-seguridad-zero-trust.md), [0014](../../arquitectura/adr/0014-aplicaciones-por-vertical.md),
  [0016](../../arquitectura/adr/0016-confiabilidad-y-observabilidad.md), [0017](../../arquitectura/adr/0017-api-publica-y-marketplace.md),
  [0018](../../arquitectura/adr/0018-datos-analitica-e-ia.md), [0020](../../arquitectura/adr/0020-aws-proveedor-cloud.md),
  [0021](../../arquitectura/adr/0021-keycloak-proveedor-de-identidad.md), [0022](../../arquitectura/adr/0022-rabbitmq-broker-inicial.md),
  [0026](../../arquitectura/adr/0026-delegacion-de-decisiones-tecnicas.md), [0027](../../arquitectura/adr/0027-prioridad-de-los-verticales.md),
  [0030](../../arquitectura/adr/0030-documento-emitido-inmutable-y-redondeo-unico.md) y
  [0033](../../arquitectura/adr/0033-virtex-api-platform.md)
- Capítulos: [01](../../arquitectura/01-c4-contexto-y-contenedores.md), [02](../../arquitectura/02-tenencia-y-datos.md),
  [05](../../arquitectura/05-seguridad-y-cumplimiento.md), [08](../../arquitectura/08-aplicaciones-y-experiencia.md),
  [09](../../arquitectura/09-calidad-y-confiabilidad.md), [10](../../arquitectura/10-apis-e-integraciones.md) y
  [12](../../arquitectura/12-hoja-de-ruta.md)
