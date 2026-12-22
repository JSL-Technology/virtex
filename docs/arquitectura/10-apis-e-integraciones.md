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
| Webhooks salientes | No existen (la tabla del esquema base se retiró sin uso) |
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
| Origen | Eventos de integración del outbox (ADR-0009); nunca desde el código de un servicio |
| Firma | HMAC-SHA256 del cuerpo con marca de tiempo, en una cabecera; secreto por suscripción, rotable con dos secretos vigentes durante la transición |
| Protección contra repetición | Ventana de tiempo en la verificación y un identificador de entrega único |
| Reintentos | Espera exponencial con tope durante 72 horas; después, suscripción marcada y aviso al administrador |
| Idempotencia | El mismo identificador de entrega en cada reintento |
| Destinos | Solo HTTPS; resolución y conexión protegidas contra SSRF (sin direcciones privadas ni metadatos de la nube) |
| Registro | Cada entrega con su respuesta, visible para la organización y reenviable |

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
