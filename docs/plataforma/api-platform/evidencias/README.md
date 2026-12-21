# Evidencias de VIRTEX API Platform

**Fecha:** 2026-12-21. Respaldan [los cambios](../02-cambios-y-justificacion.md), [el análisis](../03-analisis-inicial.md),
[la propuesta corregida](../01-propuesta-corregida.md) y
[ADR-0033](../../../arquitectura/adr/0033-virtex-api-platform.md).

Son copias de especificaciones públicas y de la documentación de oasdiff, descargadas el 21/12/2026 de forma
anónima desde `raw.githubusercontent.com`, del repositorio oficial de cada una. Cada una va con su licencia, y
sus huellas están en [SHA256SUMS.txt](SHA256SUMS.txt). Ninguna copia se modificó.

Ninguna trae datos personales. Las claves que aparecen en la de Standard Webhooks (`whsk_…` y `whpk_…`, línea
226) son los ejemplos de la propia especificación. Los únicos correos son listas de correo de los proyectos
(`lists.cncf.io`) y direcciones de ejemplo (`example.com`).

## Qué hay y qué respalda cada archivo

| Archivo | Fuente | Licencia | Qué respalda |
|---|---|---|---|
| [estandares/openapi/3.2.1.md](estandares/openapi/3.2.1.md) | https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/versions/3.2.1.md | Apache 2.0 | El apéndice A, historial de revisiones (líneas 4830 a 4838): la 3.2.1 es del 10-09-2026, la 3.2.0 y la 3.1.2 son del 19-09-2025, la 3.1.1 es del 24-10-2024 y la 3.1.0 es del 15-02-2021. Respalda el cambio 6 |
| [estandares/openapi/LICENSE](estandares/openapi/LICENSE) | https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/LICENSE | Apache 2.0 | Su licencia |
| [estandares/standard-webhooks/standard-webhooks.md](estandares/standard-webhooks/standard-webhooks.md) | https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md | Apache 2.0 | Las cabeceras `webhook-id`, `webhook-timestamp` y `webhook-signature` (líneas 254 a 256); varias firmas separadas por un espacio, para rotar el secreto sin corte (258 a 260); HMAC-SHA256 de `msg_id.timestamp.payload` con un secreto que empieza por `whsec_` (176 a 180 y 205); la firma asimétrica `v2a`, Ed25519 sobre el SHA-256 de `endpoint_id.msg_id.timestamp.payload` (176 a 180 y 215); que `v1a` quedó obsoleta (236); y la comparación en tiempo constante, la ventana de tiempo y el `webhook-id` como clave para no procesar dos veces (274 a 279). Respalda el cambio 8 |
| [estandares/standard-webhooks/LICENSE](estandares/standard-webhooks/LICENSE) | https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/LICENSE | Apache 2.0 | Su licencia |
| [estandares/cloudevents/spec-v1.0.2.md](estandares/cloudevents/spec-v1.0.2.md) | https://raw.githubusercontent.com/cloudevents/spec/v1.0.2/cloudevents/spec.md | Apache 2.0 | Los atributos obligatorios `id`, `source`, `specversion` y `type` (líneas 244 a 326). Respalda el cambio 8 y la adición 5 |
| [estandares/cloudevents/json-format-v1.0.2.md](estandares/cloudevents/json-format-v1.0.2.md) | https://raw.githubusercontent.com/cloudevents/spec/v1.0.2/cloudevents/formats/json-format.md | Apache 2.0 | Cómo se escribe un evento en JSON. Respalda el cambio 8 |
| [estandares/cloudevents/README.md](estandares/cloudevents/README.md) | https://raw.githubusercontent.com/cloudevents/spec/main/README.md | Apache 2.0 | Que CloudEvents es un proyecto graduado de la CNCF desde el 25-01-2024 (líneas 24 a 29). Respalda el cambio 8 |
| [estandares/cloudevents/LICENSE](estandares/cloudevents/LICENSE) | https://raw.githubusercontent.com/cloudevents/spec/v1.0.2/LICENSE | Apache 2.0 | Su licencia |
| [estandares/owasp-api-security/0x11-t10.md](estandares/owasp-api-security/0x11-t10.md) | https://raw.githubusercontent.com/OWASP/API-Security/master/editions/2023/en/0x11-t10.md | CC BY-SA 4.0 | Los diez riesgos de 2023, de API1 a API10 (líneas 5 a 14). Respalda la adición 9 y el punto 15 de ADR-0033 |
| [estandares/owasp-api-security/LICENSE](estandares/owasp-api-security/LICENSE) | https://raw.githubusercontent.com/OWASP/API-Security/master/LICENSE | CC BY-SA 4.0 | Su licencia |
| [estandares/mcp/authorization-2025-11-25.mdx](estandares/mcp/authorization-2025-11-25.mdx) | https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/docs/specification/2025-11-25/basic/authorization.mdx | La de las especificaciones de MCP (ver su LICENSE) | Que el RFC 8707 ya era obligatorio para los clientes en esta versión (líneas 400 a 402); los documentos de metadatos de cliente, recomendados (57 y 213); y el RFC 9728, obligatorio para los servidores (63). No menciona el RFC 9207. Respalda el cambio 12 |
| [estandares/mcp/authorization-2026-07-28.mdx](estandares/mcp/authorization-2026-07-28.mdx) | https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/docs/specification/2026-07-28/basic/authorization/index.mdx | La de las especificaciones de MCP (ver su LICENSE) | La revisión del 28-07-2026: añade el RFC 9207 (línea 42); el servidor de autorización debería enviar `iss` y, si lo envía, tiene que anunciarlo con `authorization_response_iss_parameter_supported` (194); el cliente tiene que validarlo (196); una revisión futura lo hará obligatorio (209); y el RFC 8707 sigue obligatorio para los clientes (217). Respalda el cambio 12 y el hallazgo 6 del [README](../README.md#hallazgos-en-el-código) |
| [estandares/mcp/LICENSE](estandares/mcp/LICENSE) | https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/LICENSE | Transición de MIT a Apache 2.0: las especificaciones y el código nuevos van con Apache 2.0, y el resto de la documentación con CC BY 4.0 | Su licencia |
| [terceros/oasdiff/BREAKING-CHANGES.md](terceros/oasdiff/BREAKING-CHANGES.md) | https://raw.githubusercontent.com/oasdiff/oasdiff/main/docs/BREAKING-CHANGES.md | Apache 2.0 | El comando `oasdiff breaking --fail-on ERR` (línea 18), que termina con código 1 si hay un cambio incompatible, y los niveles `ERR`, `WARN` e `INFO` (20 a 22). Respalda el cambio 6 y el punto 8 de ADR-0033. La búsqueda 28 lo había tomado de una guía de terceros |
| [terceros/oasdiff/LICENSE](terceros/oasdiff/LICENSE) | https://raw.githubusercontent.com/oasdiff/oasdiff/main/LICENSE | Apache 2.0 | Su licencia |

Las ramas `main` y `master` cambian. Para comparar con la misma versión, la huella de lo descargado tiene que
coincidir con la de [SHA256SUMS.txt](SHA256SUMS.txt). La especificación de CloudEvents y su formato JSON se
descargaron de la etiqueta `v1.0.2`, que no cambia; su README, de `main`.

Dos datos que el análisis tomó del buscador quedaron confirmados con estas copias: que CloudEvents es un
proyecto graduado de la CNCF desde enero de 2024, y el comando `oasdiff breaking --fail-on ERR`.

## Descargados y no copiados

Se descargaron para comparar, pero no se copian. El historial de revisiones de la 3.2.1 ya trae sus fechas, y
no respaldan nada más.

| Archivo | Fuente | Bytes | SHA-256 |
|---|---|---:|---|
| OpenAPI 3.2.0 | https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/versions/3.2.0.md | 296,276 | `5282d73cdedf7019be39d58e4763ee3294cb0ecbbc336de1ffb1d7ae67850397` |
| OpenAPI 3.1.2 | https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/versions/3.1.2.md | 221,889 | `7e30126d65acad53523f420e522d34edb3717af225aae727e73a522abc227da7` |
| OpenAPI 3.1.0 | https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/versions/3.1.0.md | 130,288 | `ee99bcc50c7610f4876ce77b2f746036d4095e0909968bb6839259f955bac022` |

## Lo que corrigieron estas copias

El análisis del 20/12/2026 se hizo con búsquedas web, y tres datos no se sostuvieron al leer las
especificaciones. Las correcciones se aplicaron el 21/12/2026 en todos los documentos. Están explicadas en
[02, «Actualización del 21-12-2026»](../02-cambios-y-justificacion.md#actualización-del-21-12-2026--lo-que-corrigieron-las-copias-de-las-especificaciones).

1. **OpenAPI 3.2.1 sí existe.** Es del 10-09-2026, y la propuesta original tenía razón al citarla. La
   búsqueda 13 solo la había encontrado en un agregador. La 3.2.0 es del 19-09-2025, según el historial de la
   especificación; el 23-09-2025 es la fecha del anuncio.
2. **La firma asimétrica de Standard Webhooks es `v2a`.** La `v1a` que encontró la búsqueda 17 quedó
   obsoleta.
3. **El RFC 8707 ya era obligatorio para los clientes MCP el 25-11-2025.** Lo que añade la revisión del
   28-07-2026 es el `iss` del RFC 9207. El servidor OAuth del MCP de VIRTEX ya envía `iss`
   (`ai/mcp/mcp-oauth.controller.ts`, líneas 108 a 114), pero no lo anuncia en sus metadatos
   (`ai/mcp/mcp-urls.ts`, `oauthMetadata`), y esa revisión exige anunciarlo a quien lo envía. Es el hallazgo 6
   del [README](../README.md#hallazgos-en-el-código).

## Cómo comprobar las huellas

```bash
cd docs/plataforma/api-platform/evidencias
sha256sum -c SHA256SUMS.txt
```

## Lo que no está aquí

- **Los RFC, los borradores del IETF y la documentación de la competencia, de Keycloak y de AWS.** Sus sitios
  no están entre los que permite la red de la sesión. Están en la
  [lista de fuentes por descargar, sección 7](../../fuentes-por-descargar.md#7-virtex-api-platform).
- **Las búsquedas web**, en [busquedas-web-api-platform-2026-12-20.md](../../busquedas-web-api-platform-2026-12-20.md).
