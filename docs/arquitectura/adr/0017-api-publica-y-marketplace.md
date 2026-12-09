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

REST `/api/v1` con OpenAPI solo en desarrollo; idempotencia en escrituras; servidor OAuth solo para
MCP; marketplace con admisión, firma, sandbox y consentimiento; sin clientes OAuth para terceros,
claves de API ni webhooks.

## Cómo se verifica

Desde la fase 1: diferencia de OpenAPI que rompe la compatibilidad bloquea la integración; prueba de
un integrador que no puede más que su scope; verificación de la firma de cada webhook.
