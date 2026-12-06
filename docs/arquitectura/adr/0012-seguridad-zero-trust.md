# ADR-0012 · Seguridad Zero Trust y ruta de cumplimiento

**Estado:** Aceptada · 2026-11-29
**Decide:** responsable del producto
**Relacionados:** [05](../05-seguridad-y-cumplimiento.md), [ADR-0006](0006-identidad-central-oidc.md), [ADR-0007](0007-autorizacion.md)

## Contexto

Un módulo de permisos y un inicio de sesión con MFA no son una arquitectura de seguridad. NIST SP
800-207 plantea que ninguna confianza se concede por la ubicación de la conexión o la red; se evalúa
el usuario, el dispositivo y el recurso.

## Decisión

1. **Zero Trust** como modelo: autenticación fuerte, autorización por petición con contexto, mínimo
   privilegio, segmentación y registro de todo acceso privilegiado.
2. Controles obligatorios de identidad, datos, aplicación y operación de
   [05](../05-seguridad-y-cumplimiento.md).
3. **OWASP ASVS** como requisitos (nivel 2 general, nivel 3 en identidad, pagos y administración) y
   **OWASP API Security Top 10** para la API pública.
4. Ruta de cumplimiento: programa de seguridad y riesgos, SOC 2 Tipo I y luego Tipo II, ISO/IEC
   27001, 27017 y 27018 según alcance, protección de datos por país (**verificar con abogado local**),
   HIPAA solo para VIRTEX Health cuando corresponda.
5. Ninguna certificación se afirma sin el informe del auditor independiente.

## Consecuencias

La seguridad es criterio de salida de cada capacidad ([09 §2](../09-calidad-y-confiabilidad.md)) y
parte de la evidencia del programa de cumplimiento.

## Estado en el código

FORCE RLS, rol sin privilegios, MFA, WebAuthn, step-up, revocación, CSRF de host, cifrado de campos,
auditoría solo inserción, CodeQL, la puerta `verify:security` y el SCA de npm con umbral
(`verify:dependency-advisories`). Faltan KMS, SIEM, SAST con umbral, SCA de Python, DAST, pruebas de
penetración y el programa de cumplimiento.

## Cómo se verifica

Las puertas de seguridad en CI, las pruebas de aislamiento como `virtex_app` y, desde la fase 1, el
mapeo ASVS con evidencia por requisito.
