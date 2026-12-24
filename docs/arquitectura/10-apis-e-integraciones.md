# 10 · APIs, integraciones y marketplace

Decisión: [ADR-0017](adr/0017-api-publica-y-marketplace.md). VIRTEX es una plataforma extensible:
una API pública versionada y documentada, integraciones con permisos acotados y un marketplace
gobernado. Ninguna extensión accede libremente a la base de datos.

## 1. Estado actual

| Elemento | Estado |
|---|---|
| API REST | `/api/v1` (`API_PREFIX`), DTO validados, respuestas de error con clave localizable (`{ statusCode, code, messageKey, params }`) |
| OpenAPI | Generado con `@nestjs/swagger` y publicado en `/api/docs` **solo** en entornos de desarrollo, tras autenticación básica |
| Idempotencia | `Idempotency-Key` en las escrituras (`idempotency_records`) |
| API pública | `/api/v1/public`: clientes, productos y facturas, en controladores aparte (`*.public.controller.ts`). Contrato OpenAPI 3.1 en [`docs/api/public-api-v1.openapi.json`](../api/public-api-v1.openapi.json), publicado por la propia API en `/api/v1/public/openapi.json`; errores Problem Details; listas por cursor. `verify:public-api-compat` rechaza un cambio que rompa integraciones y `verify:public-api` recorre el caso completo contra el contrato |
| Claves de API | `integrations/api-keys`: de una empresa, con permisos elegidos, caducidad obligatoria, rotación con solape y revocación inmediata. Se muestran una vez y se guardan con hash. Solo abren la API pública, y nunca pueden más que quien las emitió |
| Clientes OAuth | No los hay para terceros. El servidor OAuth existente (con PKCE y descubrimiento RFC 8414/9728) sirve solo a agentes MCP (`ai/mcp`) |
| Administración | **Configuración › Integraciones** (`apps/core/client-web/src/app/features/settings/system/integrations/`): emitir, renovar y revocar claves; crear, probar, pausar, cambiar la clave de firma y eliminar webhooks; registro de entregas con reenvío. La abre `settings:edit_company` o `integrations:manage`; crear y cambiar credenciales pide verificar la identidad |
| Guía para quien integra | [`docs/api/guia-de-integracion.md`](../api/guia-de-integracion.md): primeros pasos, facturar un pedido, repetir sin duplicar, errores y límites, y recibir webhooks. Una prueba ejecuta su código y compara sus cifras con el producto (`apps/backend/api/src/app/integrations/integration-guide.spec.ts`) |
| Webhooks salientes | `integrations/webhooks`: cada empresa registra hasta diez direcciones HTTPS y elige qué eventos recibe cada una. El evento se escribe en la transacción que lo produce y se entrega después, firmado, con diez intentos en unas 72 horas, registro de 30 días y reenvío. Los eventos están en el mismo contrato OpenAPI (`webhooks`) |
| Extensiones | Marketplace con admisión (SBOM, OPA, SAST, SCA), firma, sandbox `isolated-vm`, consentimiento por empresa y medición (`docs/extensions.md`) |

## 2. API pública

| Regla | Detalle |
|---|---|
| Superficie separada | La API pública es un subconjunto declarado y estable de la API; lo que no se declara público no se documenta ni se garantiza |
| Versionado | En la ruta (`/api/v1`). Dentro de una versión solo cambios compatibles; una versión nueva convive con la anterior al menos 12 meses, anunciada con las cabeceras `Deprecation` y `Sunset` |
| Contrato | OpenAPI 3.1 generado del código y publicado en `developers.virtex.com`; la diferencia que rompe la compatibilidad falla la integración |
| Errores | Problem Details (RFC 9457) con la clave localizable del producto |
| Paginación y filtros | Por cursor en las colecciones públicas; filtros declarados |
| Límites | Por cliente y por organización, con las cabeceras `RateLimit` y respuestas 429 con `Retry-After` |
| Trazabilidad | Cada respuesta lleva el identificador de traza; cada llamada queda en el registro del cliente |

## 3. Autenticación de integraciones

| Mecanismo | Uso |
|---|---|
| OAuth 2.0 *authorization code* + PKCE | Aplicaciones de terceros que actúan en nombre de un usuario, con su consentimiento por organización |
| OAuth 2.0 *client credentials* | Integraciones de servidor a servidor de la propia organización |
| Claves de API con scopes | Integraciones sencillas: se muestran una sola vez, se guardan con hash, tienen prefijo identificable, caducidad, rotación sin corte y registro de último uso |
| Scopes | Por recurso y acción (`invoices:read`, `inventory:write`…), del mismo vocabulario que los permisos; un token nunca puede más que el usuario o la organización que lo concedió |

Todo según RFC 9700 (OAuth 2.0 Security Best Current Practice): sin flujo implícito, tokens de vida
corta, refresh tokens rotados y ligados al cliente, redirecciones exactas.

## 4. Webhooks

| Propiedad | Cómo |
|---|---|
| Origen | Eventos de integración del outbox (ADR-0009), escritos en la transacción que los produce (`publishIntegrationEvent`); nunca una llamada HTTP desde el código de un servicio. El estado ante la autoridad lo publica la propia base de datos, en el único punto por el que pasan todos sus cambios |
| Firma | [Standard Webhooks](https://www.standardwebhooks.com): HMAC-SHA256 de `id.timestamp.cuerpo` en `webhook-signature`; secreto por dirección, rotable con dos secretos vigentes durante la transición |
| Protección contra repetición | `webhook-timestamp` en lo firmado, y `webhook-id` único por evento |
| Reintentos | A 1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h, 20 h y 20 h (±10 %): diez intentos en unas 72 horas. A las 24 horas de fallos se avisa a los administradores; agotados los intentos sin que nada haya llegado, o si el servidor responde 410, la dirección se detiene y se avisa |
| Idempotencia | El mismo `webhook-id` en cada reintento y en cada reenvío; se entrega al menos una vez y sin orden garantizado |
| Destinos | Solo HTTPS por el puerto 443; el nombre se resuelve una sola vez, al conectar, y se rechaza cualquier dirección que no sea pública (`common/net`). No se siguen redirecciones |
| Registro | Cada entrega con todos sus intentos y la respuesta, visible para la organización y reenviable durante 30 días |
| Permisos | Quien la crea solo puede suscribirla a eventos de lo que esa persona puede consultar; crear, editar y rotar exigen verificar la identidad |

## 5. SDK y portal de desarrolladores

SDK generados del OpenAPI (TypeScript primero), un **sandbox** con organizaciones y datos `QA-`,
ejemplos versionados, y el registro de llamadas y entregas de cada cliente.

## 6. Marketplace gobernado

Cada extensión declara en su manifiesto qué datos lee, qué acciones ejecuta, qué eventos consume y
qué scopes pide. La organización consiente esos scopes y nada más. La admisión vigente (SBOM, OPA,
SAST, SCA, firma, sandbox) se conserva y se completa con:

- Revisión de seguridad humana antes de publicar y en cada versión mayor.
- Ejecución con los scopes concedidos: la extensión llama a la API pública, no a la base.
- Revocación inmediata por organización y retiro global por la plataforma, ambos auditados
  (hallazgo PLTB-EXT-02 de la auditoría).
- Medición de uso y límites por extensión.
