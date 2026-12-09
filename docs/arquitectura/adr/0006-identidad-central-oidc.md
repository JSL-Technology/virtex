# ADR-0006 · Proveedor de identidad central OIDC, sustituible

**Estado:** Aceptada · 2026-11-29 · proveedor elegido: Keycloak autogestionado ([ADR-0021](0021-keycloak-proveedor-de-identidad.md))
**Decide:** responsable del producto
**Relacionados:** [05](../05-seguridad-y-cumplimiento.md), [08](../08-aplicaciones-y-experiencia.md), [ADR-0007](0007-autorizacion.md)

## Contexto

Hoy el inicio de sesión vive en el mismo origen que cada aplicación y el POS comparte la sesión
porque está en `/pos/`. Con productos en subdominios propios hace falta SSO sin compartir cookies, y
la seguridad de la identidad no se debe construir desde cero.

## Decisión

1. Un **Identity Provider central** en `auth.virtex.com` con OpenID Connect y OAuth 2.0: una cuenta
   VIRTEX, SSO entre productos, MFA, passkeys, sesiones revocables, recuperación segura, identidades
   de servicio, federación empresarial (OIDC y SAML) y SCIM.
2. No se desarrollan desde cero los mecanismos criptográficos ni los protocolos: se usa un proveedor
   OIDC maduro, administrado o desplegado bajo control de VIRTEX según residencia, disponibilidad y
   operación.
3. El proveedor es **sustituible**: la integración con NestJS pasa por un puerto `IdentityProvider`
   (validar tokens, resolver la persona, iniciar y cerrar sesión, aprovisionar) con adaptadores. Ningún
   módulo depende del SDK del proveedor.
4. Cumplimiento de RFC 9700 (OAuth 2.0 Security BCP): código de autorización con PKCE, sin flujo
   implícito, tokens de vida corta, refresh tokens rotados, redirecciones exactas.
5. El IdP **autentica**; VIRTEX **autoriza** (ADR-0007). Tener una cuenta no da ningún permiso.

## Consecuencias

Cada aplicación es un cliente OIDC con su sesión de host; el cierre de sesión se propaga por
*back-channel logout*. La autenticación actual (cookies de host, CSRF `__Host-`, MFA, WebAuthn,
step-up, revocación por versión) se conserva detrás del puerto hasta la migración.

## Estado en el código

VIRTEX es cliente OIDC de Google, Microsoft y el IdP de cada empresa (`oidc-provider.service.ts`,
`enterprise-sso.service.ts`, `organization_domains`); tiene MFA TOTP y SMS, WebAuthn, step-up y
revocación. El único servidor OAuth es el de los agentes MCP. No hay IdP central ni SSO entre
productos.

## Cómo se verifica

`verify:auth-contract`, `verify:session-revocation`, `verify:step-up-coverage` hoy; en la fase 1, una
prueba del flujo completo (alta, SSO entre dos productos, MFA, federación, revocación propagada) contra
el puerto.
