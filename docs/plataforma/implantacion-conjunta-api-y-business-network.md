# Implantación conjunta de VIRTEX API Platform y VIRTEX Business Network

**Fecha:** 2026-12-21 · **Estado:** `planned` · plan en cola desde el 2026-12-27, sin cambios en el código ·
**Decisiones:** [ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md) (padrón),
[ADR-0032](../arquitectura/adr/0032-virtex-business-network.md) (red) y
[ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) (API). Las dos últimas están aceptadas; el padrón se
trabaja aparte

La API pública ([VIRTEX API Platform](api-platform/README.md)) y la red empresarial
([VIRTEX Business Network](business-network/README.md)) son dos capacidades distintas que necesitan las
mismas bases:

- la identidad;
- la bandeja de salida de eventos;
- la entrega de webhooks;
- la autorización y la empresa de cada petición;
- la auditoría, la idempotencia y las cuotas;
- el contrato, el portal y el sandbox;
- las trazas y el programa de seguridad.

Este plan dice qué se construye una sola vez, en qué orden, qué reglas comparten las dos y cómo se cierra
cada paso. Las especificaciones siguen siendo las propuestas corregidas de cada una
([API](api-platform/01-propuesta-corregida.md) y [red](business-network/01-propuesta-corregida.md)), que
ya recogen este plan. Todo lo regulatorio queda **a verificar con contador o abogado local**.

## Respuesta corta

- Las bases comunes se construyen una sola vez y antes que lo que las usa.
- El orden lo fijan las dependencias:
  1. decidir y diseñar las dos a la vez;
  2. las bases comunes, y en paralelo el padrón y el pedido de venta;
  3. el núcleo de la API;
  4. la red, fase a fase, mientras la API se completa al lado.
- La API de la red es parte de la API pública: una dirección, un contrato y un servicio de webhooks.
- Una conexión de la red no es una instalación de una aplicación, y ninguna de las dos da acceso a los datos
  de otra empresa.
- Hace falta el pedido de venta en el dominio de ventas, que hoy no existe. Lo necesitan las dos: la API
  para exponer pedidos y la red para recibir órdenes.
- El calendario lo decide el responsable del producto, y hoy la prioridad son los verticales
  ([ADR-0027](../arquitectura/adr/0027-prioridad-de-los-verticales.md)). Este plan ordena por dependencias,
  no por fechas.

## Por qué juntas

- **Las dos lo piden.**
  - La red exige no duplicar lo que ya existe (sección 2.10 de su propuesta).
  - Sus fases 4 a 6 dependen de la bandeja de eventos, del inicio de sesión para usuarios de fuera y de la
    API pública, en lugar de crear las suyas (sus «bases en paralelo»).
  - La API necesita las mismas piezas para sus webhooks, su sincronización y su portal (fase 2 de su
    propuesta).
- **Por separado habría dos de cada cosa:** dos servicios de webhooks, dos sitios que autorizan, dos formas
  de revocar y dos registros de quién hizo qué. Dos copias de una regla terminan contestando distinto.
- **Las bases ya están en la hoja de ruta.** Son los entregables 1.2 (identidad), 1.5 (API pública), 1.6
  (bandeja de salida y de entrada), 1.7 (trazas) y 1.9 (seguridad) de la
  [fase 1](../arquitectura/12-hoja-de-ruta.md).

## Lo que se construye una sola vez

| Base | La usa la API | La usa la red | Entregable o decisión | Se acepta cuando |
|---|---|---|---|---|
| Identidad: Keycloak como único servidor de autorización | Clientes OAuth de las aplicaciones, cuentas de desarrolladores, DPoP y FAPI 2.0 para lo de riesgo alto (4.1) | Usuarios de fuera de VIRTEX en el portal externo (15.4) y representantes de las empresas | 1.2, [ADR-0021](../arquitectura/adr/0021-keycloak-proveedor-de-identidad.md) | Se cumple el criterio de 1.2. Un usuario de fuera de VIRTEX entra al portal y solo ve lo de su empresa |
| Bandeja de salida y de entrada, con el puerto `MessageBus` y RabbitMQ | Webhooks, cursor de cambios y `GET /v1/events` (5 y 19.1) | Publicación del intercambio (13.4 y 16.10) | 1.6, [ADR-0009](../arquitectura/adr/0009-integracion-interna-y-outbox.md) y [ADR-0022](../arquitectura/adr/0022-rabbitmq-broker-inicial.md) | Se cumple el criterio de 1.6: los eventos de negocio se entregan al menos una vez, sin duplicar efectos. Los 19 eventos de hoy pasan por ella |
| Servicio de entrega de webhooks: Standard Webhooks, CloudEvents, destinos protegidos contra SSRF, 72 horas de reintentos | 5.2 y 5.3 | Webhooks de la red (14.5) | Parte de 1.5 | Un integrador de prueba recibe un webhook firmado y verificable (criterio de 1.5), y un webhook falsificado se rechaza (pruebas de la red, 25.8) |
| Función única de autorización ([ADR-0007](../arquitectura/adr/0007-autorizacion.md)) | Intersección de la instalación, el usuario, lo contratado y las reglas por atributos (4.5) | La conexión y el consentimiento como condiciones de las reglas (10.1) | Módulo de permisos | Ninguna llamada puede más que su alcance (criterio de 1.5). Una revocación, de una instalación o de una conexión, vale desde la petición siguiente |
| La empresa de cada petición y la seguridad por fila | `X-Virtex-Organization` validada contra lo concedido (3.4) | Las mismas reglas de aislamiento (17.2) | `ActiveCompanyResolver` y [doc 02](../arquitectura/02-tenencia-y-datos.md) | Pruebas como `virtex_app`. Una empresa ajena se contesta igual que una inexistente |
| Auditoría con actor y traza | Quién actuó: usuario, instalación, servicio o agente de IA (7.4) | Operaciones y consentimientos de la red en el módulo de auditoría (16.10) | Módulo de auditoría | Cada operación guarda el tipo de actor, la instalación o la conexión, la petición y la traza. Para la red, el tipo de actor incluye al usuario de fuera del portal |
| Idempotencia con barrido | Escrituras (6.5) | Envío de documentos (14.4) | `shared/idempotency/` | La clave vale por empresa, instalación y clave. Las claves vencidas se borran |
| Cuotas y límites | Por instalación y plan (9.1) | Límites de consumo (14.4) | Borde de AWS y módulo de la API | Se devuelve 429 con `Retry-After` y las cabeceras `RateLimit`. Una integración desbocada no frena la caja |
| Contrato como código | OpenAPI 3.1, Spectral, `oasdiff` y pruebas generadas desde el contrato (14.2) | Versionado y validación de esquemas (14.4) y contratos (21.3) | ADR-0033 | Un cambio incompatible falla la integración continua |
| Portal de desarrolladores y sandbox | `developers.virtex.com`, una celda propia con datos `QA-`, TesteCF y SDK (8) | La documentación de sus APIs, y escenarios con dos empresas `QA-` conectadas | ADR-0033 | Un integrador prueba la API y la red de punta a punta sin tocar datos de clientes ni la DGII real |
| Trazas con OpenTelemetry | 11.2 | Identificadores de correlación (14.4) | 1.7 | Se cumple el criterio de 1.7: una venta trazada desde el navegador hasta el asiento, el e-CF y el webhook con un mismo identificador |
| Programa de seguridad y modelos de amenazas | 7 | 17.6 y 17.8 | 1.9 y [ADR-0012](../arquitectura/adr/0012-seguridad-zero-trust.md) | Se cumple el criterio de 1.9. Hay un modelo de amenazas por superficie, de la API y de la red |
| Registro de archivos y documento emitido (agregado el 2026-12-28) | Descargar un documento emitido y el aviso de que está listo | El archivo que se intercambia, con su huella (13 y 14) | [Plataforma documental](plataforma-documental/README.md), etapas 2 y 4, y [ADR-0048](../arquitectura/adr/0048-plataforma-documental.md) | El archivo que descarga una aplicación, el que recibe la otra empresa y el que ve quien lo emitió son el mismo, byte por byte |
| Pedido de venta en el dominio de ventas | `/v1/orders` y los eventos `order.*` (cambio 13 de la API) | Una orden de compra recibida crea un pedido de venta en borrador (11.4) | Dominio de ventas | Un pedido se crea en borrador, se confirma, se despacha y se factura, con pruebas y evidencia en vivo |

Los números entre paréntesis son secciones de la propuesta corregida de cada capacidad.

## El orden

| Paso | Qué | Capacidad | Depende de | Se cierra cuando |
|---|---|---|---|---|
| 1 | Decidir y diseñar: fase 1 de la API y fase 0 de la red | Las dos | Nada: empieza ya, en documentos | El responsable del producto decide sobre ADR-0047, ADR-0032 y ADR-0033. Hay un modelo de amenazas por superficie, una evaluación de impacto en la privacidad que cubre la API, la red y el padrón, y la solicitud de opinión legal enviada. La opinión se exige antes de producción, no antes de desarrollar con datos `QA-` |
| 2 | Registro oficial de contribuyentes: fase 1 de la red ([ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md)) | La red y el mercado RD | Paso 1 | VIRTEX contrasta un RNC o una cédula con la versión vigente del padrón, cita su fecha y no rechaza a ningún contribuyente que el padrón tenga |
| 3 | Bases comunes: fase 2 de la API y las «bases en paralelo» de la red | Las dos | Paso 1 y los entregables 1.2, 1.6, 1.7 y 1.9 | Cada base cumple su criterio en la tabla anterior |
| 4 | Pedido de venta | Las dos | Paso 1 | Se cumple el criterio de la tabla anterior |
| 5 | Núcleo de la API: fase 3, que es el entregable 1.5, con una primera versión de webhooks, portal, sandbox y SDK de TypeScript | API | Paso 3, y el paso 4 para los pedidos | Se cumple el criterio de 1.5 y las pruebas de la sección 13 de la API |
| 6 | Identidad de las empresas: fase 2 de la red | Red | Paso 2 | Las organizaciones reconocen una identidad empresarial sin fusionar sus registros locales ni exponer datos privados |
| 7 | Directorio y conexiones: fase 3 de la red | Red | Pasos 6 y 3 (la función única de autorización) | Las empresas establecen conexiones sin adquirir acceso automático a información privada |
| 8 | Eventos y experiencia del desarrollador: fase 4 de la API | API | Paso 5 | El catálogo público de eventos, el portal, el sandbox y los SDK están completos |
| 9 | Intercambio entre empresas de VIRTEX: fase 4 de la red | Red | Pasos 7 y 3 (la bandeja), y el paso 4 para las órdenes | Dos organizaciones intercambian documentos de forma segura, verificable e independiente. En RD, la factura viaja por la e-CF de la DGII |
| 10 | Portal externo: fase 5 de la red | Red | Pasos 9 y 3 (usuarios de fuera) | Una empresa externa opera documentos autorizados sin contratar un ERP completo de VIRTEX |
| 11 | Seguridad y certificación: fase 5 de la API, que cubre también las superficies de la red ya construidas | Las dos | Paso 8, y el paso 10 para la red | Hay auditoría externa, prueba de penetración independiente, pruebas de carga y de recuperación, y vulnerabilidades corregidas, con la opinión legal recibida |
| 12 | Integraciones externas: fase 6 de la red, sobre la API pública | Red | Pasos 9 y 5 para construir; paso 11 para abrir a terceros | Una contraparte externa intercambia documentos sin depender de la interfaz interna de VIRTEX |
| 13 | Ecosistema: fase 6 de la API y fase 7 de la red, con el marketplace ampliado | Las dos | Pasos 10, 11 y 12, y la fase 8 de la hoja de ruta | El marketplace admite aplicaciones, y la red soporta un ecosistema de intercambio extensible y gobernado |

Los pasos sin dependencia entre sí van en paralelo: el 2, el 3 y el 4 empiezan a la vez, y la red avanza
por sus fases mientras la API se completa. Cada paso se cierra con pruebas reales y evidencia en vivo
(capturas de las pruebas), como el resto del producto.

## Las reglas que comparten

1. **Nada se construye dos veces.** Ninguna de las dos crea su propia identidad, bandeja, servicio de
   webhooks, sitio que autoriza, auditoría, idempotencia, cuotas, portal ni trazas.
2. **Una sola API.**
   - Las APIs de la red (14.4 y 21.2 de su propuesta) son parte de la API pública: misma dirección
     (`api.virtex.com/v1`), mismo contrato y versionado, aplicaciones e instalaciones, la empresa de cada
     petición, errores, idempotencia y cuotas.
   - Sus recursos van en su propio grupo del contrato, por ejemplo `/v1/network/...`.
   - Sus alcances son permisos nuevos del catálogo de VIRTEX, con el mismo vocabulario.
3. **Un solo servicio de webhooks.**
   - Los webhooks de la red los entrega el servicio común.
   - `business_webhook_subscription` (16.9 de la red) no se crea como tabla aparte: es una suscripción de ese
     servicio, filtrada a los eventos de la red.
   - Los eventos de la red entran en el mismo catálogo público, en CloudEvents.
4. **Una conexión no es una instalación.**
   - Una conexión es la relación entre dos empresas que consienten intercambiar documentos.
   - Una instalación es el acceso de una aplicación a los datos de la organización que la instaló.
   - Ninguna da acceso a los datos de la otra empresa. Una aplicación que instaló la empresa A ve lo que A
     recibió por la red, porque vive en A, y solo con sus alcances.
5. **La empresa de cada petición.** La misma cabecera, el mismo `ActiveCompanyResolver` y la seguridad por
   fila por `organization_id`, siempre.
6. **El padrón.**
   - No se expone por la API pública hasta la evaluación de privacidad y la opinión legal.
   - Nunca se muestra como directorio de la red.
   - Una persona nunca aparece en una lista: solo se encuentra por su número exacto
     ([ADR-0047](../arquitectura/adr/0047-padron-de-contribuyentes-dgii.md) y
     [ADR-0032](../arquitectura/adr/0032-virtex-business-network.md)).
7. **Lo fiscal.**
   - El comprobante solo sale de un documento de VIRTEX ya validado.
   - En RD la factura viaja por la e-CF de la DGII, y la red solo la relaciona con la orden y el despacho.
   - Fuera de producción solo se usa TesteCF.
   - Ni la API ni la red emiten por cuenta de terceros sin la decisión del responsable del producto y de un
     abogado local.
8. **Lo que llega entra en borrador.** Una orden recibida por la red crea un pedido de venta en borrador, y
   una factura, una factura de compra en borrador. Lo que una aplicación crea por la API también nace en
   borrador, y emitirlo es un paso aparte. Nada se contabiliza solo.
9. **Las pruebas.** Se hacen como `virtex_app` y con datos `QA-`, sin efectos externos en desarrollo.

## Lo que decide quién

Según [ADR-0026](../arquitectura/adr/0026-delegacion-de-decisiones-tecnicas.md):

- **El responsable del producto** decide:
  - si se construye cada capacidad, y cuándo;
  - qué dominios de la API van primero;
  - el subdominio `api.` ([ADR-0014](../arquitectura/adr/0014-aplicaciones-por-vertical.md));
  - lo comercial: planes, cuotas, precios, SLA, aplicaciones públicas, comisiones, el programa de partners
    y los precios de la red (sección 22 de su propuesta);
  - emitir por cuenta de terceros;
  - cualquier uso del padrón fuera de verificar y sugerir.
- **La dirección técnica** decide el diseño, dentro de lo que fijan ADR-0047, ADR-0032 y ADR-0033.
- **Un contador o un abogado local** verifica:
  - la Ley 172-13 y la cesión de datos a terceros;
  - los datos personales del padrón;
  - el papel de proveedor de servicios de facturación electrónica;
  - las comisiones y su ITBIS;
  - los términos y los acuerdos de tratamiento de datos.

## Lo que se puede corregir ya

Estos hallazgos del análisis de la API no dependen de aceptar ningún ADR y benefician a las dos. Quedan
pendientes, detrás de los verticales:

- `idempotency_records` nunca se limpia: el comentario de la entidad menciona un barrido que no existe.
  Además, su clave no incluye la instalación.
- La base de datos no impide modificar `stock_movements`, como sí hace con el libro mayor, la auditoría y los
  documentos emitidos.
- `audit_logs` no guarda el tipo de actor, la instalación, el cliente OAuth ni la traza.
- Los 19 eventos de negocio se emiten sin bandeja de salida: si el proceso cae entre el commit y el envío, se
  pierden. Es el entregable 1.6.
- El comentario de cabecera de `i18n/i18n-exception.filter.ts` describe el error con `message`, y el filtro
  devuelve `messageKey` y `params`.
- El servidor OAuth del MCP envía el `iss` del RFC 9207 en sus respuestas de autorización, pero no lo anuncia
  en sus metadatos (`authorization_response_iss_parameter_supported`), como exige la revisión de MCP del
  28-07-2026 a quien lo envía.

## Riesgos de implantarlas juntas

| Riesgo | Cómo se evita |
|---|---|
| Un retraso en una base frena a las dos | Cada base tiene su propio criterio de aceptación, y lo que no depende de ella avanza: el padrón y el pedido de venta van en paralelo con las bases |
| Un cambio pensado para una rompe a la otra | El contrato está en el repositorio, con `oasdiff` y dueños obligatorios, y la integración continua corre las pruebas de las dos |
| Una debilidad de una se hereda en la otra | Un modelo de amenazas por superficie, y una prueba de penetración que cubre las dos antes de abrir |
| Confundir una conexión con una instalación | La regla 4, y pruebas de que ninguna da acceso a los datos de otra empresa |
| Exponer el padrón por la API | La regla 6, y una prueba de que ninguna ruta pública devuelve datos de personas del padrón |
| Desviar la prioridad de los verticales | Este plan no cambia ADR-0027: ordena por dependencias, y el calendario lo pone el responsable del producto |

## Cómo se ve funcionando

Un ejemplo con dos clientes de VIRTEX: una distribuidora (A) y un supermercado (B), ya conectados por la red,
con datos `QA-`.

1. B tiene instalada una aplicación de reposición, con el alcance `procurement:manage`. La aplicación crea
   por la API una orden de compra en borrador, nombrando la empresa con `X-Virtex-Organization`.
2. Una persona de B con `procurement:approve` la aprueba y la envía a A por la red.
3. En A la orden llega como pedido de venta en borrador. La auditoría registra la conexión por la que llegó
   y la traza.
4. La bandeja de salida de A publica el evento, y el servicio común entrega un webhook firmado a la
   aplicación de almacén que A instaló. Si esa entrega falla, la aplicación se pone al día con el cursor de
   cambios.
5. A confirma, despacha y factura. En RD el e-CF va a la DGII, y la red relaciona la factura con la orden y
   el despacho.
6. En B la factura llega como factura de compra en borrador. Su aplicación contable la lee por la API con
   `accounts_payable:view`.

En ningún paso una aplicación ve datos de la otra empresa, y cada acción queda con su actor y su traza.

## Evidencia

- API: [README](api-platform/README.md), [cambios y justificación](api-platform/02-cambios-y-justificacion.md),
  [análisis](api-platform/03-analisis-inicial.md) y las [copias de las especificaciones](api-platform/evidencias/README.md).
- Red: [README](business-network/README.md) y
  [cambios y justificación](business-network/02-cambios-y-justificacion.md), incluida la actualización del
  21-12-2026 que aplica este plan.
- Que no existe el pedido de venta: en `apps/` y `libs/` no hay ninguna entidad ni referencia a
  `SalesOrder`, `sales_orders`, `sales-order`, `SaleOrder` ni `sale_orders`. Las órdenes que existen son las
  de producción (`manufacturing`) y las de compra (`procurement`).
- Los nombres de los permisos del ejemplo: `procurement:manage` y `procurement:approve`, en
  `libs/shared/types/src/lib/permissions/sales.permissions.ts`, y `accounts_payable:view`, en
  `finance.permissions.ts` de la misma carpeta.
- La hoja de ruta y sus criterios de aceptación: [capítulo 12](../arquitectura/12-hoja-de-ruta.md).
