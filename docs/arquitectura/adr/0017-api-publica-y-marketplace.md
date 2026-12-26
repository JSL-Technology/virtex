# ADR-0017 · API pública versionada, webhooks firmados y marketplace gobernado

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [10](../10-apis-e-integraciones.md), [ADR-0009](0009-integracion-interna-y-outbox.md), `docs/extensions.md`

## Contexto

Un sistema cerrado no compite con plataformas que integran bancos, comercio electrónico, logística y
software sectorial. Una integración con acceso ilimitado a los datos, en cambio, es un riesgo para
cada cliente.

## Decisión

1. API pública versionada (en la ruta), documentada con OpenAPI 3.1, con política de obsolescencia y
   errores Problem Details.
2. OAuth 2.0 (código con PKCE y credenciales de cliente), claves de API con scopes y rotación, todo
   según RFC 9700.
3. Webhooks desde el outbox, firmados con HMAC y marca de tiempo, con reintentos, idempotencia,
   protección contra SSRF y registro de entregas.
4. SDK, sandbox y portal de desarrolladores.
5. Marketplace gobernado: cada extensión declara datos, acciones, eventos y scopes; la organización
   consiente; revisión de seguridad antes de publicar; revocación auditada; ninguna extensión accede a
   la base.

## Consecuencias

La superficie pública es un compromiso: lo que se publica se mantiene compatible durante la vida de
su versión.

## Estado en el código

API pública `/api/v1/public` (clientes, productos y facturas) con contrato OpenAPI 3.1, claves de API
con permisos y webhooks firmados; idempotencia en escrituras; servidor OAuth solo para MCP;
marketplace con admisión, firma, sandbox y consentimiento. Sin clientes OAuth para terceros, SDK,
sandbox de integradores ni portal.

## Cómo se verifica

`verify:public-api-compat`: una diferencia del contrato que rompe la compatibilidad bloquea la
integración. `verify:public-api`: un integrador que no puede más que sus permisos, y que verifica la
firma de cada webhook.
