# ADR-0033 · VIRTEX API Platform: contrato propio en `api.virtex.com`, con instalaciones, la empresa de cada petición y sin un producto de API management

**Estado:** Aceptada · 2026-12-27 (propuesta el 2026-12-21). En cola, sin construir: detrás de las correcciones de las auditorías y de los verticales ([hoja de ruta](../12-hoja-de-ruta.md))
**Decide:** responsable del producto (si se construye, cuándo, lo comercial y el subdominio `api.`, [ADR-0026](0026-delegacion-de-decisiones-tecnicas.md) y [ADR-0014](0014-aplicaciones-por-vertical.md)); dirección técnica (el diseño)
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0007](0007-autorizacion.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [ADR-0010](0010-inmutabilidad-financiera.md), [ADR-0011](0011-infraestructura-celdas.md), [ADR-0012](0012-seguridad-zero-trust.md), [ADR-0016](0016-confiabilidad-y-observabilidad.md), [ADR-0017](0017-api-publica-y-marketplace.md), [ADR-0018](0018-datos-analitica-e-ia.md), [ADR-0020](0020-aws-proveedor-cloud.md), [ADR-0021](0021-keycloak-proveedor-de-identidad.md), [ADR-0022](0022-rabbitmq-broker-inicial.md), [ADR-0027](0027-prioridad-de-los-verticales.md), [ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md), [ADR-0032](0032-virtex-business-network.md), [10](../10-apis-e-integraciones.md), [VIRTEX API Platform](../../plataforma/api-platform/README.md), [plan de implantación conjunta con Business Network](../../plataforma/implantacion-conjunta-api-y-business-network.md)

## Contexto

[ADR-0017](0017-api-publica-y-marketplace.md) ya decidió que VIRTEX tendrá una API pública versionada,
webhooks firmados, SDK, sandbox, portal de desarrolladores y un marketplace gobernado, y el
[capítulo 10](../10-apis-e-integraciones.md) fija sus reglas. El responsable del producto presentó una
propuesta de 23 secciones que lo desarrolla en detalle. Abarca:

- lo que la API debe permitir hacer, dominio por dominio;
- la arquitectura técnica, el gateway y el aislamiento entre empresas;
- la autenticación, la autorización y los alcances;
- los webhooks y los eventos;
- el diseño de los contratos, la seguridad y el portal de desarrolladores;
- el consumo, el rendimiento, la observabilidad y la continuidad;
- la gobernanza, el ecosistema, lo regulatorio y la hoja de ruta.

Se guardó palabra por palabra en [00](../../plataforma/api-platform/00-propuesta-original.txt).

Se comparó con el código, con la competencia (Stripe, Shopify, Square, Xero, Business Central, QuickBooks,
NetSuite, SAP Business One, Odoo, Zoho Books, Toast, Clover y Alegra) y con los estándares publicados
([análisis](../../plataforma/api-platform/03-analisis-inicial.md)). La propuesta coincide con las decisiones
aprobadas en casi todo, salvo en estos puntos:

- **Pone un producto de API management delante de todo** (Kong, Apigee o AWS API Gateway). Sería un segundo
  sitio que autoriza, contra ADR-0007, y AWS dice en su documentación que las claves de API Gateway no deben
  usarse para autenticar ni autorizar.
- **Deja abiertas tecnologías ya decididas:** «RabbitMQ o Kafka», «Terraform u OpenTofu» y un OAuth sin
  proveedor.
- **Usa dos direcciones** (`/api/v1` y `api.virtex.com/v1`) y nombres que no son los de VIRTEX: la
  organización por la empresa, una «venta» aparte de la factura y alcances que no están en el catálogo de
  permisos.
- **Vuelve opcional la seguridad por fila** («cuando resulte compatible») y no dice cómo se elige la empresa
  de una petición cuando una aplicación tiene concedidas varias.
- **Envía los importes como números JSON y las fechas fiscales como instantes UTC.**
- **Cita OpenAPI 3.2.1**, la versión vigente (del 10-09-2026), sin decir en qué versión se publica el
  contrato, cuando el generador del proyecto escribe 3.0.0 y el capítulo 10 fija 3.1.
- **Inventa cabeceras de webhook** en lugar de usar un estándar abierto.
- **No separa la aplicación de su instalación** en cada cliente.
- **Deja los eventos para la fase 4**, cuando los webhooks y la sincronización necesitan la bandeja de
  salida, que hoy no existe para los eventos de negocio.
- **Plantea un marketplace y un acceso para agentes nuevos**, cuando VIRTEX ya tiene el marketplace de
  extensiones y el servidor OAuth del MCP.
- **Expone pedidos de venta**, que VIRTEX no tiene.

## Decisión

1. **La API Platform es una capacidad compartida de la plataforma, en `planned`.** Su especificación es la
   propuesta corregida, que está en [01](../../plataforma/api-platform/01-propuesta-corregida.md): la
   original completa, con 14 cambios y 11 adiciones marcados en su sitio. La justificación de cada uno está
   en [02](../../plataforma/api-platform/02-cambios-y-justificacion.md). Esta decisión desarrolla ADR-0017;
   no lo reemplaza.
2. **No hay un producto de API management.** Las funciones del gateway se mantienen todas y se reparten:
   - el borde de AWS (CloudFront y AWS WAF, [ADR-0020](0020-aws-proveedor-cloud.md)) hace lo que no necesita
     saber quién llama: TLS, WAF, protección DDoS, límites de tamaño, límites de frecuencia gruesos y el
     enrutamiento a la celda de la empresa;
   - el módulo de la API pública, dentro del monolito, hace lo que sí: autenticar, autorizar con la función
     única ([ADR-0007](0007-autorizacion.md)), resolver la empresa de la petición, aplicar las cuotas por
     instalación y plan, la idempotencia, los errores y la auditoría.

   Un producto de gateway entra solo con su propio ADR.
3. **Un contrato propio, en una dirección propia.**
   - La dirección es `https://api.virtex.com/v1/...`. La sirve un proceso aparte de la misma imagen
     ([ADR-0003](0003-monolito-modular.md)), sin cookies, con CORS sin credenciales y con reglas de WAF y
     límites propios. El subdominio `api.` lo confirma el responsable del producto, que decide los
     subdominios ([ADR-0014](0014-aplicaciones-por-vertical.md)).
   - El contrato tiene controladores propios que llaman a los mismos servicios de negocio. Las rutas internas
     `/api/v1` no se publican.
   - Denegado por defecto: en la API pública solo existe lo que su contrato declara.
   - Los nombres son los de VIRTEX: la organización es el suscriptor y la empresa es la entidad legal
     ([ADR-0005](0005-modelo-de-tenencia.md)); la venta confirmada es la factura. Los pedidos de venta y los
     eventos `order.*` se exponen cuando el pedido exista en el dominio de ventas.
4. **La empresa de cada petición.**
   - La petición nombra la empresa con la cabecera `X-Virtex-Organization`, obligatoria en las rutas de una
     empresa.
   - El servidor la acepta solo si está entre las empresas concedidas a la instalación y, cuando la
     aplicación actúa por un usuario, también entre las de ese usuario.
   - Una empresa ajena se contesta igual que una inexistente.
   - La seguridad por fila se aplica siempre.
   - Se extiende `ActiveCompanyResolver` a las instalaciones; no se copia.
5. **Aplicaciones e instalaciones.**
   - El registro crea la aplicación con su manifiesto: los datos que lee, las acciones, los eventos y los
     alcances que puede pedir.
   - Cada organización la instala y concede empresas, sucursales si quiere y alcances dentro del manifiesto.
   - Lo que una llamada puede hacer es la intersección de la instalación, el usuario cuando la aplicación
     actúa en su nombre, lo contratado y las reglas por atributos.
   - Cada instalación tiene su identidad de servicio y su registro, y se revoca desde la petición siguiente.
   - Los conectores propios de VIRTEX usan esta misma API.
6. **Los alcances son los permisos del catálogo de VIRTEX**, con sus nombres, como pide el capítulo 10. No
   hay un segundo vocabulario.
7. **Un solo servidor de autorización: Keycloak ([ADR-0021](0021-keycloak-proveedor-de-identidad.md)).**
   - OAuth 2.0 según RFC 9700: código con PKCE para actuar por un usuario y `private_key_jwt` (RFC 7523)
     entre servidores.
   - Tokens de vida corta dirigidos a la API (RFC 8707).
   - DPoP (RFC 9449) o mTLS, con el perfil FAPI 2.0, para los alcances de pagos, contabilidad y fiscal.
   - Claves de API solo para riesgo bajo y medio: prefijo `vtx_live_` o `vtx_test_`, se muestran una vez,
     se guardan con hash, caducan y rotan sin corte.
   - El servidor OAuth propio del MCP pasa a Keycloak cuando Keycloak cubra lo que exige MCP, incluidos el
     parámetro `resource` del RFC 8707, el registro de clientes por documento de metadatos y el `iss` del
     RFC 9207 en las respuestas de autorización, anunciado en los metadatos (revisión de MCP del 28-07-2026).
8. **El contrato es código.**
   - OpenAPI 3.1, como fija el capítulo 10, en el repositorio, convertido y validado en la integración
     continua; OpenAPI 3.2 cuando las herramientas la soporten.
   - Spectral para las convenciones, `oasdiff breaking --fail-on ERR` contra los cambios incompatibles,
     pruebas generadas desde el contrato y dueños obligatorios del archivo.
   - Compatible significa solo añadir. Las versiones que se retiran llevan `Deprecation` (RFC 9745) y
     `Sunset` (RFC 8594) y conviven 12 meses.
9. **El formato de los datos.**
   - Importes y cantidades como texto decimal exacto, con la moneda en ISO 4217
     ([ADR-0030](0030-documento-emitido-inmutable-y-redondeo-unico.md)).
   - Instantes en RFC 3339 y UTC; fechas de negocio y fiscales como fecha sola, en la zona de la
     jurisdicción de la empresa.
   - Los UUID que VIRTEX ya usa.
   - Errores en RFC 9457, con un `code` estable y la clave localizable `message_key`.
10. **Eventos y webhooks.**
    - Primero la bandeja de salida ([ADR-0009](0009-integracion-interna-y-outbox.md) y
      [ADR-0022](0022-rabbitmq-broker-inicial.md)): no hay webhooks ni cursor de cambios antes de ella.
    - Eventos finos en CloudEvents 1.0. El catálogo público parte de los 19 eventos de negocio que VIRTEX ya
      declara.
    - Entrega con las cabeceras de Standard Webhooks, secreto `whsec_` y dos firmas durante la rotación, y
      como opción la firma asimétrica `v2a` de la especificación (Ed25519, con la clave en un KMS);
      reintentos durante 72 horas; destinos verificados y protegidos contra SSRF; desactivación con aviso al
      administrador.
    - Un solo servicio de entrega de webhooks para toda la plataforma, incluida Business Network.
    - El cursor de cambios, opaco y firmado, es la vía principal de sincronización; `GET /v1/events` guarda
      30 días.
11. **Integridad.**
    - Idempotencia por empresa, instalación y clave, con el cuerpo comparado en forma canónica (RFC 8785):
      409 mientras la primera está en curso, 422 con otro cuerpo, 400 sin clave donde es obligatoria, y un
      barrido que borra las claves vencidas.
    - `ETag` e `If-Match`, con 412 y 428.
    - Reservas explícitas de existencias.
    - La base de datos impide modificar `stock_movements`, como ya hace con el libro mayor, la auditoría y los
      documentos emitidos.
12. **Lo fiscal.**
    - El comprobante fiscal solo se emite desde un documento de VIRTEX ya validado, nunca desde datos
      sueltos ([ADR-0010](0010-inmutabilidad-financiera.md) y ADR-0030).
    - Fuera de producción solo se usa TesteCF, el ambiente de pruebas de la DGII.
    - La simulación es un cálculo puro, como los `preview` que ya existen. Nunca es la operación real deshecha.
    - Emitir por cuenta de terceros, como proveedor de servicios de facturación electrónica, no se decide
      aquí: lo deciden el responsable del producto y un abogado local.
13. **Auditoría y trazas.**
    - `audit_logs` gana el tipo de actor, la instalación, el cliente OAuth, el usuario en cuyo nombre se actuó,
      la petición y la traza.
    - Las trazas usan OpenTelemetry (entregable 1.7 de la hoja de ruta).
    - Los registros técnicos guardan solo metadatos, nunca cuerpos con datos personales.
14. **Despliegue y aislamiento.** La API pública corre en su propio proceso, con su grupo de conexiones,
    sus tiempos de espera y un límite de concurrencia por instalación. El borde lleva cada petición a la
    celda de la empresa con un mapa en caché, y la celda vuelve a validar
    ([ADR-0011](0011-infraestructura-celdas.md)).
15. **Seguridad y privacidad desde el diseño.**
    - Un modelo de amenazas STRIDE por superficie y la matriz del OWASP API Security Top 10 2023.
    - OWASP ASVS nivel 2, y nivel 3 para identidad, pagos y administración
      ([ADR-0012](0012-seguridad-zero-trust.md)).
    - Una prueba de penetración independiente antes de abrir al público, y después una vez al año.
    - Un programa de divulgación de vulnerabilidades, con `security.txt` (RFC 9116).
    - Consentimiento registrado por instalación, acuerdo de tratamiento de datos para las aplicaciones
      públicas y obligaciones al desinstalar. La Ley 172-13 se verifica con un abogado local antes de abrir.
16. **Sandbox y SDK.**
    - El sandbox es una celda propia, con datos `QA-`, conectada solo a TesteCF y con credenciales
      `vtx_test_`.
    - Los SDK salen en orden, TypeScript primero, se generan en la integración continua de VIRTEX y se
      publican con procedencia, SBOM y firma.
17. **Un solo marketplace:** el de extensiones, ampliado con las aplicaciones de la API. Las comisiones las
    deciden el responsable del producto y un abogado local.
18. **Objetivos de servicio.** Disponibilidad medida en ventanas de 28 días
    ([ADR-0016](0016-confiabilidad-y-observabilidad.md)); RTO de 60 minutos, y de 30 para el nivel 0; RPO de
    5 minutos, y 0 para lo emitido ante la autoridad fiscal. Un SLA contractual solo con meses de medición y
    la aprobación del responsable del producto.
19. **Las fases conservan el contenido y el orden de la propuesta, ordenadas por dependencias.**
    - La fase 1 empieza ya, en documentos, e incluye el modelo de amenazas, la evaluación de impacto en la
      privacidad y la opinión legal.
    - La fase 2 incluye la bandeja de salida y el bus de eventos, y depende de los entregables 1.2, 1.6, 1.7
      y 1.9 de la hoja de ruta.
    - La fase 3 es el entregable 1.5, con una primera versión de webhooks firmados, portal, sandbox y SDK de
      TypeScript.
    - Siguen los eventos y la experiencia del desarrollador, la seguridad y la certificación, y el ecosistema.

    El calendario lo decide el responsable del producto; hoy la prioridad son los verticales
    ([ADR-0027](0027-prioridad-de-los-verticales.md)). Cada fase se cierra con pruebas reales y evidencia en
    vivo.
20. **Se implanta junto con Business Network** ([ADR-0032](0032-virtex-business-network.md)), según el
    [plan de implantación conjunta](../../plataforma/implantacion-conjunta-api-y-business-network.md):
    - las bases que las dos necesitan se construyen una sola vez;
    - la API y los webhooks de la red son parte de esta API: misma dirección, mismo contrato, mismas
      instalaciones y mismo servicio de entrega;
    - una conexión de la red no es una instalación de una aplicación, y ninguna de las dos da acceso a los
      datos de la otra empresa.

## Consecuencias

- Un integrador ve una sola API, con estándares que ya conoce: OAuth, Standard Webhooks, CloudEvents y
  Problem Details.
- No hay un segundo sitio que autoriza ni un segundo servidor de autorización. Una revocación vale desde la
  petición siguiente.
- Las pantallas pueden cambiar sus rutas internas sin romper a ningún integrador. A cambio, cada recurso
  público necesita su controlador y su entrada en el contrato.
- Depende de bases que faltan: la identidad con Keycloak (1.2), la bandeja de salida y de entrada con el
  puerto `MessageBus` (1.6), OpenTelemetry (1.7) y el programa de seguridad (1.9). Sin ellas la API no se
  abre.
- Seis hallazgos del análisis conviene corregirlos aunque la API no se construya todavía: el barrido de
  `idempotency_records`, el disparador de `stock_movements`, las columnas de `audit_logs`, la bandeja de
  salida de los eventos de negocio, el comentario de cabecera del filtro de errores y el anuncio del `iss`
  en los metadatos del servidor OAuth del MCP.
- Al aceptarse:
  - el capítulo 10 se actualiza: la dirección `api.virtex.com/v1`, que el «subconjunto declarado» es el
    contrato propio, los nombres de los alcances de ejemplo (`invoices:read` e `inventory:write` no están en
    el catálogo) y las cabeceras de Standard Webhooks;
  - la tabla de subdominios del capítulo 08 gana la fila `api.`;
  - el registro anota en ADR-0017 que esta decisión lo desarrolla.
- Lo comercial queda del responsable del producto: planes, cuotas, precios, SLA, aplicaciones públicas,
  comisiones y el programa de partners. También el calendario y qué dominios entran primero.

## Estado en el código

Nada de la API pública existe. El capítulo 10 lo dice: «No hay clientes OAuth ni claves de API para
terceros». Existen las piezas que reutiliza, en `apps/backend/api/src/app/`:

- la empresa de cada petición (`shared/tenancy/active-company.ts`) y la seguridad por fila
  ([02](../02-tenencia-y-datos.md));
- la función de autorización y el catálogo de permisos (`libs/shared/types/src/lib/permissions/`);
- la idempotencia de las escrituras (`shared/idempotency/`), sin la instalación en la clave y sin barrido;
- los 19 eventos de negocio (`contracts/business-events/`), que hoy se emiten después del commit, sin bandeja
  de salida (`shared/after-commit/after-commit.service.ts`);
- los errores con `code`, `messageKey` y `params` (`i18n/i18n-exception.filter.ts`);
- los `preview` de la factura, que no guardan nada (`invoices/invoices.controller.ts`);
- el servidor OAuth del MCP (`ai/mcp/`), que envía `iss` en sus respuestas de autorización
  (`mcp-oauth.controller.ts`) pero no lo anuncia en sus metadatos (`mcp-urls.ts`);
- el marketplace de extensiones (`docs/extensions.md`);
- 146 controladores internos bajo `/api/v1`, con OpenAPI solo en desarrollo. `@nestjs/swagger` escribe
  `openapi: '3.0.0'`.

## Cómo se verifica

- La sección 13 de la propuesta corregida fija las pruebas obligatorias y los casos de prueba de la API, y la
  sección 17, el entregable de cada fase.
- El criterio de aceptación del entregable 1.5 de la [hoja de ruta](../12-hoja-de-ruta.md): un integrador de
  prueba se autentica, lee con su alcance y recibe un webhook firmado y verificable, y ninguna llamada puede
  más que su alcance.
- Pruebas de que una instalación no alcanza una empresa que no tiene concedida, y de que la respuesta es la
  misma que para una empresa inexistente.
- `oasdiff` bloquea en la integración continua cualquier cambio incompatible del contrato.
- Cada webhook se verifica con las bibliotecas de Standard Webhooks.
- `verify:rls-runtime` y las pruebas de aislamiento como `virtex_app`.
- `generar-propuesta-corregida.py` regenera la propuesta corregida y comprueba que no omite nada.
- Las copias de OpenAPI, Standard Webhooks, CloudEvents, el OWASP API Security Top 10 y la autorización de
  MCP en [las evidencias](../../plataforma/api-platform/evidencias/README.md) se comprueban con
  `sha256sum -c SHA256SUMS.txt`.
- `verify:architecture-docs`: este ADR y el registro dicen lo mismo.
