# Registro de búsquedas web de VIRTEX API Platform (20-12-2026)

**Fecha:** 2026-12-20. Son las búsquedas que respaldan el análisis de la API pública de VIRTEX:
[VIRTEX API Platform](api-platform/README.md), [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) y el
[plan de implantación conjunta con Business Network](implantacion-conjunta-api-y-business-network.md).

## Cómo leer este registro

- Están las 36 búsquedas en el orden en que se hicieron, con la hora (UTC), la consulta exacta, el resumen
  y los enlaces que devolvió el buscador: 662 en total. Ninguna terminó con error.
- **El resumen es automático.** Lo escribe la herramienta de búsqueda a partir de fragmentos de las
  páginas, y se copia tal como vino, sin traducir ni corregir. Por eso la mayoría está en inglés y algunos
  en español, y algunos hablan en primera persona o le hablan a quien buscaba.
- **Un resumen no es una fuente.** Las fuentes son los documentos. Los que no se pudieron abrir desde la
  sesión están en la [lista de fuentes por descargar](fuentes-por-descargar.md). Cuando un documento usa
  un dato que solo da un tercero, lo dice («según un tercero», «según una guía de terceros» o «según una
  fuente que no es oficial»).
- **Los enlaces se copian como los devolvió el buscador.** Solo se codificaron los espacios, los paréntesis
  y los caracteres que no son ASCII. No se abrieron todos, y la mayoría de los dominios de los proveedores
  (por ejemplo `docs.stripe.com`, `shopify.dev` y `developer.xero.com`) no están en la lista de red
  permitida de la sesión.
- **Sin datos personales.** Se revisó que no haya cédulas, RNC de personas, teléfonos ni correos de
  personas. Los números largos que aparecen son identificadores dentro de URL (un commit, secciones de la
  documentación de NetSuite, documentos de vLex y un artículo de ayuda), y las arrobas son rutas de versión
  de la documentación de GitHub.

## Índice

| # | Hora (UTC) | Consulta | Enlaces | Dónde se usa |
|---:|---|---|---:|---|
| [1](#búsqueda-1) | 19:18:47 | Odoo 19 external JSON-2 API keys XML-RPC JSON-RPC deprecated removal Odoo 20 | 14 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Odoo) |
| [2](#búsqueda-2) | 19:18:48 | Microsoft Dynamics 365 Business Central API v2.0 webhooks subscriptions API limits per user requests | 16 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Business Central); [cambios](api-platform/02-cambios-y-justificacion.md), adición 6 |
| [3](#búsqueda-3) | 19:18:49 | QuickBooks Online Accounting API rate limit 500 requests per minute realm webhooks CDC change data capture minorversion | 20 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila QuickBooks Online); [cambios](api-platform/02-cambios-y-justificacion.md), adición 5 («según una guía de terceros») |
| [4](#búsqueda-4) | 19:18:49 | Xero API rate limits 60 calls per minute 5000 per day tenant webhooks x-xero-signature intent to receive | 20 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Xero); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adición 6 |
| [5](#búsqueda-5) | 19:18:50 | Oracle NetSuite REST web services concurrency governance limits OAuth 2.0 client credentials SuiteQL | 18 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Oracle NetSuite) |
| [6](#búsqueda-6) | 19:18:51 | SAP Business One Service Layer REST OData API authentication session | 16 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila SAP Business One) |
| [7](#búsqueda-7) | 19:19:00 | Shopify API versioning quarterly release supported 12 months webhooks HMAC X-Shopify-Hmac-Sha256 GraphQL Admin API rate limit cost | 15 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 |
| [8](#búsqueda-8) | 19:19:01 | Square API idempotency_key required create endpoints Square-Version header webhooks signature verification | 53 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Square); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 |
| [9](#búsqueda-9) | 19:19:01 | Stripe API idempotency keys 24 hours versioning Stripe-Version thin events webhook signature Stripe-Signature timestamp tolerance | 19 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Stripe); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adiciones 4 y 5 |
| [10](#búsqueda-10) | 19:19:02 | Toast POS API partner integration access rate limits webhooks; Clover REST API rate limits App Market approval | 16 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Toast y Clover) |
| [11](#búsqueda-11) | 19:19:03 | Alegra API documentación autenticación token webhooks República Dominicana facturación | 18 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Alegra) |
| [12](#búsqueda-12) | 19:19:03 | Siigo API integración partners; Bsale API; Bind ERP API documentación límites | 18 | No se cita: no encontró la documentación oficial de las API de Siigo, Bsale ni Bind ERP |
| [13](#búsqueda-13) | 19:19:13 | OpenAPI Specification 3.2.0 release September 2025 latest version 3.2.1 patch | 18 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6; [propuesta corregida](api-platform/01-propuesta-corregida.md), 8.2. La 3.2.1, que esta búsqueda solo encontró en un agregador, se confirmó el 21-12-2026 en la [copia de la especificación](api-platform/evidencias/estandares/openapi/3.2.1.md): es del 10-09-2026, y la 3.2.0 es del 19-09-2025 (el 23 es la fecha del anuncio) |
| [14](#búsqueda-14) | 19:19:14 | RFC 9745 Deprecation HTTP response header field March 2025 Sunset RFC 8594 | 20 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) |
| [15](#búsqueda-15) | 19:19:15 | draft-ietf-httpapi-idempotency-key-header status 2026 Idempotency-Key HTTP header field | 5 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 4 (los códigos 409, 422 y 400 del borrador del IETF) |
| [16](#búsqueda-16) | 19:19:15 | draft-ietf-httpapi-ratelimit-headers RateLimit RateLimit-Policy header fields status 2026 | 18 | [propuesta corregida](api-platform/01-propuesta-corregida.md), nota de 9.1; [análisis](api-platform/03-analisis-inicial.md), fuentes |
| [17](#búsqueda-17) | 19:19:16 | Standard Webhooks specification webhook-id webhook-timestamp webhook-signature v1 v1a ed25519 secret rotation | 19 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). La variante `v1a` que encontró esta búsqueda quedó obsoleta: la [copia de la especificación](api-platform/evidencias/estandares/standard-webhooks/standard-webhooks.md), descargada el 21-12-2026, define la firma asimétrica `v2a` |
| [18](#búsqueda-18) | 19:19:17 | OWASP API Security Top 10 2023 list BOLA broken object property level authorization unrestricted resource consumption sensitive business flows | 18 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 3 (API1:2023) y adiciones 6 (API7:2023) y 9; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) |
| [19](#búsqueda-19) | 19:19:27 | RFC 9700 Best Current Practice for OAuth 2.0 Security January 2025 BCP 240 sender-constrained tokens refresh token rotation | 19 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 2; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) |
| [20](#búsqueda-20) | 19:19:28 | Keycloak 26 DPoP support standard token exchange RFC 8693 FAPI 2.0 client policies organizations feature | 17 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 2 (DPoP y FAPI 2.0 en Keycloak 26.4) |
| [21](#búsqueda-21) | 19:19:29 | GitHub Apps installation access token expires one hour JWT private key fine-grained permissions user access token intersection | 16 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 1 (los tokens de instalación duran una hora) |
| [22](#búsqueda-22) | 19:19:29 | Model Context Protocol authorization specification 2025-11-25 OAuth 2.1 RFC 9728 protected resource metadata client ID metadata documents RFC 8707 resource indicators | 12 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 12; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). Esta búsqueda atribuía a la revisión del 28-07-2026 el RFC 8707 obligatorio para los clientes; según las [copias de la especificación](api-platform/evidencias/README.md), descargadas el 21-12-2026, ya lo era el 25-11-2025, y lo nuevo de esa revisión es el `iss` del RFC 9207 |
| [23](#búsqueda-23) | 19:19:30 | Ley 172-13 República Dominicana protección de datos personales cesión a terceros consentimiento transferencia internacional encargado del tratamiento | 16 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 10 (el consentimiento de la Ley 172-13; nada específico sobre los encargados) |
| [24](#búsqueda-24) | 19:19:31 | CloudEvents specification 1.0.2 CNCF graduated JSON format required attributes id source specversion type | 17 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 (proyecto graduado de la CNCF y atributos obligatorios). Las dos cosas se confirmaron el 21-12-2026 en las [copias de CloudEvents](api-platform/evidencias/README.md) |
| [25](#búsqueda-25) | 19:19:51 | Shopify webhook X-Shopify-Hmac-Sha256 verify base64 HMAC; GraphQL Admin API calculated query cost leaky bucket 1000 points restore rate | 19 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8; [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify) |
| [26](#búsqueda-26) | 19:19:52 | Xero webhooks x-xero-signature HMACSHA256 intent to receive validation events batched | 19 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adición 6 |
| [27](#búsqueda-27) | 19:19:53 | Stripe API versioning Stripe-Version header monthly releases twice yearly major acacia basil; thin events event destinations v2 | 15 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Stripe); [cambios](api-platform/02-cambios-y-justificacion.md), adición 5 |
| [28](#búsqueda-28) | 19:19:54 | oasdiff breaking changes OpenAPI CI; Spectral OpenAPI linting ruleset; SDK generation Stainless Speakeasy Fern OpenAPI Generator comparison | 18 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6 (oasdiff y Spectral); [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). La comparación de generadores de SDK no se cita. El comando `oasdiff breaking --fail-on ERR` se confirmó el 21-12-2026 en la [documentación de oasdiff](api-platform/evidencias/terceros/oasdiff/BREAKING-CHANGES.md) |
| [29](#búsqueda-29) | 19:19:55 | AWS WAF rate-based rule custom aggregation key header; Amazon API Gateway usage plans API keys throttling quotas not for authorization | 34 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 1; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md) |
| [30](#búsqueda-30) | 19:19:56 | RFC 9457 Problem Details for HTTP APIs obsoletes RFC 7807 application/problem+json type title status detail instance | 20 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 5 |
| [31](#búsqueda-31) | 19:20:07 | Stripe thin events v2 event destinations fetch related object instead of snapshot payload | 17 | [cambios](api-platform/02-cambios-y-justificacion.md), adición 5 (los eventos finos de Stripe) |
| [32](#búsqueda-32) | 19:20:07 | Shopify GraphQL Admin API rate limits calculated query cost bucket size restore rate points per second | 18 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify) |
| [33](#búsqueda-33) | 19:20:08 | SDK generation from OpenAPI Stainless Speakeasy Fern OpenAPI Generator which companies use generated SDKs | 19 | No se cita: los datos vienen de comparaciones de los propios proveedores, sin una fuente independiente |
| [34](#búsqueda-34) | 19:20:09 | software ERP punto de venta República Dominicana API integraciones tienda en línea facturación electrónica e-CF proveedor | 14 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila «Sistemas en RD») |
| [35](#búsqueda-35) | 19:20:10 | Zoho Books API rate limit per organization per day by plan 100 requests per minute | 14 | [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Zoho Books) |
| [36](#búsqueda-36) | 19:31:46 | Xero API granular scopes new apps 2026 accounting.transactions deprecated | 17 | [cambios](api-platform/02-cambios-y-justificacion.md), cambio 7 (los alcances granulares de Xero); [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Xero) |

---

## Búsqueda 1

**Consulta:** `Odoo 19 external JSON-2 API keys XML-RPC JSON-RPC deprecated removal Odoo 20`

**Hora:** 2026-12-20 19:18:47 UTC · **Enlaces:** 14 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Odoo)

**Resumen automático del buscador** (copia literal):

> The search turned up a conflict on the removal date. Early Odoo docs said the XML-RPC and JSON-RPC endpoints would be removed in Odoo 20, but later sources say that was pushed back to Odoo 22.
>
> - **Original plan (Odoo 20):** An Odoo documentation commit marked the external RPC API as deprecated in 19.0 and said both the XML-RPC and JSON-RPC endpoints were slated for removal in Odoo 20.0 (fall 2026), with JSON-2 as the replacement. An n8n bug report repeats that timeline.
> - **Revised plan (Odoo 22):** An Odoo documentation pull request says the removal was postponed to Odoo 21.1/22, and a table in it lists Odoo 20.0 as still having the RPC services active but deprecated. A Xyphen knowledge-base article and an Apideck guide both give Odoo 22 (fall 2028) for general removal, and Odoo Online 21.1 (winter 2027).
> - **What's already changed in Odoo 20:** Cybrosys reports that the RPC `db` service was discontinued in Odoo 20, while the `common` and `object` services are still planned for removal in Odoo 22.
> - **JSON-2 API keys:** Keys go in a bearer `Authorization` header, and the login isn't used. Odoo 19 added programmatic generation and revocation through `res.users.apikeys/generate` and `/revoke`, which by default only Settings administrators can call. Keys have expired since Odoo 18.
> - **Access:** On Odoo Online, the external API (JSON-2 and the old RPC APIs) is limited to the Custom plan, according to Xyphen.
>
> Bottom line: the Odoo 20 date appears in the earliest documentation, but the most recent sources point to Odoo 22 for full removal. Check the current official Odoo external API documentation before relying on either date.

**Enlaces devueltos:**

1. [Bug Description](https://github.com/n8n-io/n8n/issues/21545)
2. [github.com](https://github.com/odoo/documentation/commit/ae753161cdbd11e3052d314f56cddd02bf24b1aa)
3. [how to migrate xml rpc and json rpc integrations to json 2 in odoo 20](https://www.cybrosys.com/blog/how-to-migrate-xml-rpc-and-json-rpc-integrations-to-json-2-in-odoo-20)
4. [odoo rpc to json 2](https://apps.odoo.com/apps/modules/18.0/odoo_rpc_to_json_2)
5. [github.com](https://github.com/odoo/documentation/commit/e990922392f70da5cd1a1c3aa9323f27c5de0502)
6. [Knowledge baseOdoo](https://xyphen-it.nl/en/knowledge-base/odoo-19-xml-rpc-deprecated)
7. [odoo rpc to json 2](https://apps.odoo.com/apps/modules/17.0/odoo_rpc_to_json_2)
8. [how to use the odoo 20 external api with json 2 xml rpc deprecation and api keys](https://www.cybrosys.com/blog/how-to-use-the-odoo-20-external-api-with-json-2-xml-rpc-deprecation-and-api-keys)
9. [odoo rpc to json 2](https://apps.odoo.com/apps/modules/16.0/odoo_rpc_to_json_2)
10. [github.com](https://github.com/odoo/documentation/commit/f87ee684b970cdbcd794d07d07a84eea2759a3ea)
11. [mergebot.odoo.com](https://mergebot.odoo.com/odoo/documentation/pull/16765)
12. [github.com](https://github.com/odoo/documentation/issues/14091)
13. [External JSON-2 API¶](https://www.odoo.com/documentation/19.0/es_419/developer/reference/external_api.html)
14. [How to Integrate with the Odoo API (JSON-2 and XML-RPC)](https://www.apideck.com/blog/how-to-integrate-with-the-odoo-api)

---

## Búsqueda 2

**Consulta:** `Microsoft Dynamics 365 Business Central API v2.0 webhooks subscriptions API limits per user requests`

**Hora:** 2026-12-20 19:18:48 UTC · **Enlaces:** 16 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Business Central); [cambios](api-platform/02-cambios-y-justificacion.md), adición 6

**Resumen automático del buscador** (copia literal):

> The search turned up useful but partly conflicting information. Microsoft's own pages cover the mechanics, while the per-user rate limit and subscription cap figures come from Microsoft's service-scalability and API-limits pages and a third-party blog.
>
> - **Rate limits (per user):** Microsoft's scalability page lists a speed limit of 6,000 requests per 5-minute sliding window per user, with 5 concurrent requests, plus 95 queued per user. It also states that Payload size | 350 MB per request.
> - **Throttling response:** An HTTP Status Code 429 will be returned when throttling occurs. The client must handle this, since the client will need to handle this.
> - **Subscription cap:** The conflicting figures are the main issue. A German-locale Microsoft page says the maximum number of subscriptions that can be created per tenant is controlled by the ApiSubscriptionMaxNumberOfSubscriptions setting. A third-party guide (knowledgelib.io) instead gives 200 subscriptions/env. I could not confirm the 200 figure against Microsoft's own docs, so verify it before relying on it.
> - **Expiry and renewal:** Subscriptions expire after three days, if not renewed before. Subscriptions are renewed by issuing a PATCH request to the subscription.
> - **Creating a subscription:** The endpoint is POST https://{businesscentralPrefix}/api/v2.0/subscriptions. Business Central then sends a handshake request to the notification URL with a validation token.
> - **Notification delivery:** Microsoft says with Business Central version 19, all webhook notifications sent from Business Central will no longer contain the byte order mark (BOM).
>
> I did not find a documented per-user cap on webhook subscriptions specifically. For exact current numbers, check Microsoft's "Operational limits for Business Central online" page directly, since the third-party figures are dated and may not match it.

**Enlaces devueltos:**

1. [Working with Webhooks in Dynamics 365 Business Central](https://docs.microsoft.com/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions)
2. [dynamics subscriptions](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions)
3. [devenv connect apps delta](https://learn.microsoft.com/en-in/dynamics365/business-central/dev-itpro/developer/devenv-connect-apps-delta)
4. [dynamics subscriptions](https://learn.microsoft.com/de-de/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions)
5. [Working with API limits in Dynamics 365 Business Central](https://learn.microsoft.com/hu-hu/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-rate-limits)
6. [dynamics subscriptions](https://learn.microsoft.com/ko-kr/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-subscriptions)
7. [Working with API limits in Dynamics 365 Business Central](https://learn.microsoft.com/es-es/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-rate-limits)
8. [dynamics rate limits](https://learn.microsoft.com/fr-ca/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-rate-limits)
9. [Work with API limits](https://learn.microsoft.com/ar-sa/training/modules/work-with-api/4-limits)
10. [Microsoft Business Central API v2.0: OData REST Capabilities, Rate Limits, and Integration Patterns](https://knowledgelib.io/business/erp-integration/business-central-api-v2/2026)
11. [How Do You Integrate with the Dynamics 365 Business Central API?](https://unified.to/blog/how_do_you_integrate_with_the_dynamics_365_business_central_api)
12. [dynamics subscription](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v1.0/resources/dynamics_subscription)
13. [subscriptions resource type](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/api-reference/v2.0/resources/dynamics_subscriptions)
14. [subscriptions resource type](https://learn.microsoft.com/en-sg/dynamics365/business-central/dev-itpro/api-reference/v2.0/resources/dynamics_subscriptions)
15. [dynamics subscriptions](https://learn.microsoft.com/it-it/dynamics365/business-central/dev-itpro/api-reference/v2.0/resources/dynamics_subscriptions)
16. [service scalability](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/service-scalability)

---

## Búsqueda 3

**Consulta:** `QuickBooks Online Accounting API rate limit 500 requests per minute realm webhooks CDC change data capture minorversion`

**Hora:** 2026-12-20 19:18:49 UTC · **Enlaces:** 20 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila QuickBooks Online); [cambios](api-platform/02-cambios-y-justificacion.md), adición 5 («según una guía de terceros»)

**Resumen automático del buscador** (copia literal):

> The search turned up consistent support for the 500-requests-per-minute limit, with a few caveats.
>
> **Rate limits:** Several sources put the limit at 500 requests per minute per company (realm ID). One guide adds a second cap of 10 requests per second per realm and app. QuickBooks Online enforces API rate limits of 500 requests per minute per realm ID and 10 requests per second per realm ID and app. Exceeding a limit returns HTTP 429 with error code 003001 (ThrottleExceeded), and sandbox and production share the same limits. The 10-per-second figure comes from only one source, so check Intuit's official docs before relying on it.
>
> **CDC:** Intuit's own blog describes Change Data Capture as the way to get changed entities since a given datetime rather than polling each entity type. Limits reported by a third-party guide: a 30-day lookback window and at most 1,000 objects per response.
>
> **Webhooks:** Intuit's publishing requirements suggest that apps relying only on CDC should use webhooks to monitor all changes. Intuit's blog also recommends webhooks for automatic notification when data changes.
>
> **Minorversion:** The API uses the `minorversion` query parameter to add incremental changes without breaking existing clients. Intuit's release notes say that from August 1, 2025, requests default to minor version 75 unless set otherwise.
>
> **Caveats:** Most of this comes from third-party guides (Zuplo, Integrate.io, Truto, DEV Community), not Intuit's reference docs. Intuit's developer documentation should be the source of truth for exact limits and the current default minor version.

**Enlaces devueltos:**

1. [DEV Community](https://dev.to/zuplo/quickbooks-api-complete-developers-guide-2026-3l77)
2. [quickbooks api](https://zuplo.com/blog/2025/05/20/quickbooks-api)
3. [blogs.intuit.com](https://blogs.intuit.com/?p=30011)
4. [how to integrate with the quickbooks online api 2026 guide](https://www.truto.one/blog/how-to-integrate-with-the-quickbooks-online-api-2026-guide)
5. [quickbooks api](https://zuplo.com/learning-center/quickbooks-api)
6. [rest api features](https://developer.intuit.com/app/developer/qbo/docs/learn/rest-api-features)
7. [- Understanding QuickBooks Online API Capabilities](https://www.integrate.io/blog/quickbooks-api/)
8. [rest api features](https://developers.intuit.com/app/developer/qbo/docs/learn/rest-api-features)
9. [DEV Community](https://dev.to/ilshadyx/quickbooks-api-integration-guide-for-developers-11m5)
10. [QuickBooks Online API Release Notes](https://developer.intuit.com/app/developer/qbo/docs/release-notes/platform-release-notes)
11. [# QuickBooks API Changes and Limitations](https://developers.apideck.com/connectors/quickbooks/docs/application_owner+api_changes)
12. [# QuickBooks API in 2027: How to Pull Accounting Data at Scale](https://www.integrate.io/blog/quickbooks-api.md)
13. [Publishing requirements and guidelines](https://developer.intuit.com/app/developer/qbo/docs/go-live/publish-app/platform-requirements)
14. [# QuickBooks — Accounting API: overview](https://developers.apideck.com/apis/accounting/quickbooks/overview)
15. [blogs.a.intuit.com](https://blogs.a.intuit.com/?p=35118)
16. [QuickBooks Online Release Notes](https://developers.intuit.com/app/developer/qbo/docs/release-notes/general-release-notes)
17. [developer tools](https://blogs.a.intuit.com/category/developer-tools)
18. [quickbooks api](https://blogs.a.intuit.com/category/quickbooks-api)
19. [blogs.a.intuit.com](https://blogs.a.intuit.com/?p=35161)
20. [blogs.intuit.com](https://blogs.intuit.com/?p=34635)

---

## Búsqueda 4

**Consulta:** `Xero API rate limits 60 calls per minute 5000 per day tenant webhooks x-xero-signature intent to receive`

**Hora:** 2026-12-20 19:18:49 UTC · **Enlaces:** 20 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Xero); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adición 6

**Resumen automático del buscador** (copia literal):

> The search confirmed the rate limits but did not return anything on webhooks, the `x-xero-signature` header, or the intent-to-receive check.
>
> **Rate limits (per tenant):** Xero's developer FAQ lists a 5 concurrent-call limit, a 60-calls-per-minute limit, and a 5,000-calls-per-day limit for each tenant. It also sets a 10,000-calls-per-minute limit across all tenants for an app, and exceeding either limit returns HTTP 429. Xero says its rate limits are the same for all apps connecting to the API, and rate limits apply to each connection.
>
> **Plan-dependent daily limit:** Xero's pricing and policy page gives a different daily figure for starter plans. It lists a daily limit of 1,000 calls per day for starter, 5,000 calls per day for higher plans, so the 5,000 figure may not apply to every app.
>
> **Third-party connector docs:** CData's connector documentation repeats the 60-per-minute and 5,000-per-day figures, and says they apply per application and per organization.
>
> **Not covered:** The results say nothing about webhook signature verification (`x-xero-signature`) or the intent-to-receive handshake. Those would need a separate search of Xero's webhooks documentation.

**Enlaces devueltos:**

1. [developer.xero.com](https://developer.xero.com/faq/limits)
2. [Xero API Limits](https://cdn.cdata.com/help/DXJ/ado/pg_xeroapilimits.htm)
3. [Excel Add-In for Xero](https://cdn.cdata.com/help/DXH/xls/pg_xeroapilimits.htm)
4. [JDBC Driver for Xero](https://cdn.cdata.com/help/DXH/jdbc/pg_xeroapilimits.htm)
5. [CData Python Connector for Xero](https://cdn.cdata.com/help/DXJ/py/pg_xeroapilimits.htm)
6. [CData Python Connector for Xero](https://cdn.cdata.com/help/DXN/py/pg_xeroapilimits.htm)
7. [Power BI Connector for Xero](https://cdn.cdata.com/help/DXN/powerbi/pg_xeroapilimits.htm)
8. [CData Python Connector for Xero](https://cdn.cdata.com/help/DXM/py/pg_xeroapilimits.htm)
9. [TDV Adapter for Xero](https://cdn.cdata.com/help/DXN/cis/pg_xeroapilimits.htm)
10. [JDBC Driver for Xero](https://cdn.cdata.com/help/DXJ/jdbc/pg_xeroapilimits.htm)
11. [Excel Add-In for Xero](https://cdn.cdata.com/help/DXN/xls/pg_xeroapilimits.htm)
12. [SSIS Components for Xero](https://cdn.cdata.com/help/DXN/rssis/pg_xeroapilimits.htm)
13. [Tableau Connector for Xero](https://cdn.cdata.com/help/DXN/tableau/pg_xeroapilimits.htm)
14. [Code Assist MCP for Xero](https://cdn.cdata.com/help/DXN/mcp/pg_xeroapilimits.htm)
15. [ADO.NET Provider for Xero](https://cdn.cdata.com/help/DXN/ado/pg_xeroapilimits.htm)
16. [ODBC Driver for Xero](https://cdn.cdata.com/help/DXN/odbc/pg_xeroapilimits.htm)
17. [ADO.NET Provider for Xero](https://cdn.cdata.com/help/DXK/ado/pg_xeroapilimits.htm)
18. [JDBC Driver for Xero](https://cdn.cdata.com/help/DXN/jdbc/pg_xeroapilimits.htm)
19. [JDBC Driver for Xero](https://cdn.cdata.com/help/DXK/jdbc/pg_xeroapilimits.htm)
20. [Pricing and Policy Updates](https://developer.xero.com/faq/pricing-and-policy-updates)

---

## Búsqueda 5

**Consulta:** `Oracle NetSuite REST web services concurrency governance limits OAuth 2.0 client credentials SuiteQL`

**Hora:** 2026-12-20 19:18:50 UTC · **Enlaces:** 18 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Oracle NetSuite)

**Resumen automático del buscador** (copia literal):

> The search turned up Oracle's official NetSuite docs on concurrency, plus several third-party guides. It did not turn up a page confirming the OAuth 2.0 client credentials flow specifically, or a SuiteQL-specific governance page.
>
> **Concurrency governance (official Oracle docs)**
> - Concurrency for REST web services is governed by an account limit, where each request counts toward the account limit. The account governance limit applies to the combined total of web services and RESTlet requests.
> - If a request takes more than 15 minutes to complete, it automatically times out.
> - To check limits, Oracle's documentation describes a REST governanceLimits operation to retrieve information about concurrency limits, available at a `/services/rest/system/v1/governanceLimits` endpoint.
> - Oracle's own sample response shows an "accountConcurrencyLimit": 5, which is an example value, not a default.
>
> **Authentication**
> - Oracle says all newly built integrations should use REST web services with OAuth 2.0 for authentication.
> - Oracle's FAQ says you should use token-based authentication (TBA). This eliminates the need to designate a concurrent web service user. This points to TBA rather than OAuth 2.0 client credentials, so check which flow applies to your setup.
>
> **Default limits and SuiteQL (third-party, verify against Oracle)**
> - Coefficient states default tier: 15 concurrent requests per account (REST and SOAP combined), and lists SuiteQL queries: 100,000 rows per query maximum.
> - Oracle's own sample scenario refers to SuiteCloud Plus license to get support for 15 web services concurrent requests. Oracle's page on service tiers and licenses should confirm the actual default.
> - Activepieces gives the SuiteQL endpoint as POST https://<account-host>/services/rest/query/v1/suiteql.
>
> **Bottom line:** Oracle's docs confirm the account-wide shared concurrency pool and the `governanceLimits` endpoint. The 15-request default and the 100,000-row SuiteQL cap come only from third-party sources, so confirm them in Oracle's current limits pages before relying on them.

**Enlaces devueltos:**

1. [Concurrency Governance and Session Management](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/subsect_1559222360.html)
2. [Frequently Asked Questions](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1504769959.html)
3. [NetSuite Concurrency Limits](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_164095787873.html)
4. [concurrency governance](https://docs.jitterbit.com/integration-studio/design/connectors/netsuite/netsuite-troubleshooting/concurrency-governance/)
5. [# NetSuite API: Limits and Permissions (2026 Guide)](https://www.activepieces.com/blog/netsuite-api-limits-and-permissions-2026-guide.md)
6. [SOAP Web Services Governance Overview](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N3418637.html)
7. [article 0815123622](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_0815123622.html)
8. [Monitoring Web Services and RESTlet Concurrency](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1526956019.html)
9. [Articles in this section](https://docs.celigo.com/hc/en-us/articles/360034522472)
10. [netsuite admin tip understanding the governance changes for concurrent web service users](https://community.oracle.com/Netsuite/english/discussion/4504480/netsuite-admin-tip-understanding-the-governance-changes-for-concurrent-web-service-users)
11. [article 0729100620](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_0729100620.html)
12. [reminder upcoming change to web services and restlet concurrency governance](https://community.oracle.com/Netsuite/english/discussion/4233672/reminder-upcoming-change-to-web-services-and-restlet-concurrency-governance)
13. [netsuite api governance guide 6f9440c9b39e5c38](https://www.houseblend.io/articles/pdfs/netsuite-api-governance-guide-6f9440c9b39e5c38.pdf)
14. [NetSuite AI Connector Service And Concurrency Governance](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_0827103226.html)
15. [Sample Scenario](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_1525253248.html)
16. [community.oracle.com](https://community.oracle.com/Netsuite/english/discussion/comment/15216506)
17. [SuiteTalk Web Services Integration](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N3950559.html)
18. [NetSuite API Rate Limits & How to Prevent Hitting Them](https://coefficient.io/use-cases/netsuite-api-limits-excel-automation)

---

## Búsqueda 6

**Consulta:** `SAP Business One Service Layer REST OData API authentication session`

**Hora:** 2026-12-20 19:18:51 UTC · **Enlaces:** 16 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila SAP Business One)

**Resumen automático del buscador** (copia literal):

> The search turned up consistent guidance on session-based login for the Service Layer, with a few practical gotchas.
>
> - **Auth model:** Service Layer supports two types of authentication schemes: Basic Authentication and OAuth Authentication. Basic auth is the common choice, and it is simple to implement and good for internal or low-security applications.
> - **Login flow:** A client must log in before any other operation. Per one community answer, the login is an HTTP POST to the `/Login` endpoint with the company database, username, and password in the body, and that will open a session for your user and get a ConnectionString. Sources show both `/b1s/v1/` and `/b1s/v2/` paths.
> - **Session tracking:** Later requests reuse the session via cookies. One source names the B1SESSION cookie, and another names unique SessionID and ROUTEID cookies. A Python `requests.Session()` keeps the cookie automatically.
> - **Expiry:** The session expires after 30 minutes of inactivity by default. A backend should cache the session and re-login only when it lapses. A WSO2 connector, for example, re-logs in automatically when the session expires.
> - **Common errors:** "Invalid session" 401 responses appear in several community threads and in SAP KBA 3383703, which covers "Invalid session or session already timeout." Browsers can't easily call the service directly, since the Login command requires an http POST command with a body containing the credentials for login.
> - **Other options:** SSO via `ssob1s` exists, and one SAP KBA notes it can fail. Concurrent logins can also cause intermittent failures, per KBA 3663692.
>
> Caveat: the Apideck guide is the most practical walkthrough, but its code snippet in the search results is garbled, so verify the exact endpoint and cookie names against SAP's official Service Layer documentation for your version.

**Enlaces devueltos:**

1. [Logging In and Out Using Basic Authentication with Service Layer API](https://learning.sap.com/courses/leveraging-the-sap-business-one-service-layer/logging-in-and-logging-out-using-service-layer-api)
2. [Working with SAP Business One Service Layer](https://help.sap.com/doc/fc2f5477516c404c8bf9ad1315a17238/10.0/en-US/Working_with_SAP_Business_One_Service_Layer.pdf)
3. [Showing results for](https://answers.sap.com/questions/545695/problem-connecting-to-b1-service-layer.html)
4. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3663692)
5. [‎2017 Dec 03 8:30 AM - edited ‎2024 Feb 04 1:02 AM](https://community.sap.com/t5/enterprise-resource-planning-q-a/sap-business-one-service-layer-remote-server-ask-for-credentials/qaq-p/523693)
6. [SAP Business One API Integration Guide: Authentication, Endpoints, and OData Queries](https://www.apideck.com/blog/sap-business-one-api-integration-guide)
7. [SAP Business One API Integration Guide: Authentication, Endpoints, and OData Queries](https://radar.apideck.com/blog/sap-business-one-api-integration-guide)
8. [community.sap.com](https://community.sap.com/t5/enterprise-resource-planning-q-a/problem-connecting-to-b1-service-layer/qaq-p/622407)
9. [sap business one service layer sso with ui api](https://blogs.sap.com/2016/07/01/sap-business-one-service-layer-sso-with-ui-api/)
10. [sap business one api integration guide](https://www.apideck.com/blog/sap-business-one-api-integration-guide.md)
11. [on 03-05-2018 3:30 PM](https://answers.sap.com/questions/451761/hana-b1-user-logindbgetconnection-expects-an-authe.html)
12. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3467688)
13. [4932 sap service layer login](https://n8n.io/workflows/4932-sap-service-layer-login/)
14. [on 10-13-2017 3:09 PM](https://community.sap.com/t5/enterprise-resource-planning-q-a/401-unauthorized-when-i-tried-to-list-users-via-sapb1-hana-service-layer/qaq-p/525722)
15. [setup guide](https://wso2.com/integration-platform/docs/connectors/catalog/erp-business/sap.businessone.sales/setup-guide)
16. [SAP Knowledge Base Article - Preview](https://userapps.support.sap.com/sap/support/knowledge/en/3383703)

---

## Búsqueda 7

**Consulta:** `Shopify API versioning quarterly release supported 12 months webhooks HMAC X-Shopify-Hmac-Sha256 GraphQL Admin API rate limit cost`

**Hora:** 2026-12-20 19:19:00 UTC · **Enlaces:** 15 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8

**Resumen automático del buscador** (copia literal):

> The search covered the versioning side of your question but not the HMAC signature or GraphQL cost-based rate limits.
>
> **Versioning:** Shopify ships a new API version each quarter. Shopify releases a new API version every three months at the beginning of the quarter, at 5pm UTC. Each version is supported for about a year, per API versioning explains how Shopify releases a new version each quarter and supports each one for a year. Stable versions are the ones to use in production, and they are guaranteed not to change for its supported lifetime.
>
> **Webhooks:** Webhook payloads are versioned the same way as API responses. You choose the version used for webhooks, and that choice applies to every webhook sent to your app. When your selected API version becomes unsupported, Shopify falls forward to using the next supported stable version. Webhooks carry an `X-Shopify-Api-Version` header, which confirms the version used.
>
> **Not covered:** The results did not describe the `X-Shopify-Hmac-Sha256` signature verification process. They also did not give the GraphQL Admin API cost-based rate limit details. The Shopify docs page on limits is the place to look for rate limiting, since Limits covers input array size, pagination depth, how rate limiting works, and where to find the rate limit figures for each API. A follow-up search on HMAC verification and GraphQL query cost would fill those gaps.

**Enlaces devueltos:**

1. [About Shopify API versioning](https://shopify.dev/docs/api/usage/versioning/index)
2. [shopify.dev](https://shopify.dev/docs/api/usage/versioning..md)
3. [About Shopify API versioning](https://shopify.dev/api/usage/versioning)
4. [About Shopify API versioning](https://shopify.dev/docs/api/usage/versioning)
5. [shopify.dev](https://shopify.dev/docs/api/usage/versioning.md)
6. [About Shopify API versioning](https://shopify.dev/concepts/about-apis/versioning)
7. [Shopify API versioning](https://help.shopify.com/api/versioning)
8. [About Shopify API versioning](https://shopify.dev/tutorials/update-your-app-to-a-new-api-version)
9. [Shopify APIs, libraries, and tools](https://shopify.dev/docs/apps/tools)
10. [Shopify APIs, libraries, and tools](https://shopify.dev/docs/api?vendor=shopify)
11. [api versioning at shopify](https://www.shopify.com/au/partners/blog/api-versioning-at-shopify)
12. [api versioning at shopify](https://www.shopify.com/partners/blog/api-versioning-at-shopify)
13. [developer digest april 2019](https://www.shopify.com/ph/partners/blog/developer-digest-april-2019)
14. [developer digest april 2019](https://www.shopify.com/za/partners/blog/developer-digest-april-2019)
15. [api deprecation](https://www.shopify.com/partners/blog/api-deprecation)

---

## Búsqueda 8

**Consulta:** `Square API idempotency_key required create endpoints Square-Version header webhooks signature verification`

**Hora:** 2026-12-20 19:19:01 UTC · **Enlaces:** 53 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Square); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8

**Resumen automático del buscador** (copia literal):

> Square's docs cover all three areas, though the search didn't settle how long idempotency keys are retained.
>
> **Idempotency:** Most Square create, update, and delete APIs require an idempotency key. Most Square APIs that modify data (create, update, or delete) require you to provide an idempotency key that uniquely identifies the request. Retrying with the same key and same request details returns the original resource with a 200. Changing the details while reusing the key returns a 400 error. Square notes that this behavior might vary depending on the API. A forum question about how long keys are retained for CreatePayment went unanswered in these results.
>
> **Square-Version header:** The version uses a YYYY-MM-DD format. The default API version is pinned to the application and used for all API requests unless overridden in the Square-Version header. Requesting an API version that does not exist returns an error. Responses echo the version used, so you can confirm it.
>
> **Webhook signatures:** Each is signed with an x-square-hmacsha256-signature header: a base64 (not hex) HMAC-SHA256. The signed input is the notification URL followed by the raw request body. The notification URL is part of the signed content, so it must exactly match the URL configured in your Square subscription. Always verify the raw body — never JSON.parse first. Square also still sends a legacy SHA-1 header, x-square-signature, so verify the SHA-256 header and treat the SHA-1 one as deprecated. Forum threads show that header names are case-sensitive in some frameworks, so check how your server exposes them.

**Enlaces devueltos:**

1. [developer.squareup.com](https://developer.squareup.com/docs/working-with-apis/idempotency?preview=true)
2. [developer.squareup.com](https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency?preview=true)
3. [developer.squareup.com](https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency)
4. [developer.squareup.com](https://developer.squareup.com/docs/working-with-apis/idempotency)
5. [developer.squareup.com](https://developer.squareup.com/docs/working-with-apis/idempotency?q=sandbox)
6. [using rest api](https://developer.squareup.com/docs/build-basics/using-rest-api)
7. [Square Business (Independent Publisher) (Preview)](https://learn.microsoft.com/zh-cn/connectors/squarebusinessip)
8. [idempotency key](https://square.github.io/mobile-payments-sdk-android/-mobile%20-payments%20-s-d-k%20-android%20-technical%20-reference/com.squareup.sdk.mobilepayments.payment/-payment-parameters/idempotency-key.html)
9. [Using the REST API](https://developer.squareup.com/docs/build-basics/general-considerations/using-rest-api)
10. [common square api patterns](https://developer.squareup.com/docs/sdks/nodejs/common-square-api-patterns?train=2020-05-28)
11. [common square api patterns](https://developer.squareup.com/docs/sdks/ruby/common-square-api-patterns)
12. [# How long are idempotency keys retained for the CreatePayment endpoint?](https://developer.squareup.com/forums/t/how-long-are-idempotency-keys-retained-for-the-createpayment-endpoint/28303.md)
13. [common square api patterns](https://developer.squareup.com/docs/sdks/php/common-square-api-patterns)
14. [create booking](https://developer.squareup.com/explorer/square/bookings-api/create-booking)
15. [Understanding the Essentials: Idempotency](https://developer.squareup.com/blog/understanding-the-essentials-idempotency)
16. [\<- Payments API](https://developer.squareup.com/reference/square/payments-api/CreatePayment)
17. [developer.squareup.com](https://developer.squareup.com/docs/webhooks/step3validate?preview=true)
18. [validate notifications](https://developer.squareup.com/docs/webhooks-api/validate-notifications)
19. [developer.squareup.com](https://developer.squareup.com/docs/webhooks/step3validate)
20. [DEV Community](https://dev.to/eventdock/how-to-verify-square-webhook-signatures-and-the-notification-url-trap-32go)
21. [Square Production Webhooks Returning 401 — Signature Mismatch](https://developer.squareup.com/forums/t/square-production-webhooks-returning-401-signature-mismatch/28223)
22. [Why is the signature not computing correctly?](https://developer.squareup.com/forums/t/why-is-the-signature-not-computing-correctly/20298)
23. [# Square Production Webhooks Returning 401 — Signature Mismatch](https://developer.squareup.com/forums/t/square-production-webhooks-returning-401-signature-mismatch/28223.md)
24. [developer.squareup.com](https://developer.squareup.com/forums/t/webhook-signature-validation/11517)
25. [Webhook Signature Mismatch for oauth.authorization.revoked Event](https://developer.squareup.com/forums/t/webhook-signature-mismatch-for-oauth-authorization-revoked-event/20267)
26. [Gareth Wilson Gareth Wilson](https://hookdeck.com/webhooks/platforms/guide-to-square-webhooks-features-and-best-practices)
27. [# Guide to Square Webhooks: Features and Best Practices](https://hookdeck.com/webhooks/platforms/guide-to-square-webhooks-features-and-best-practices.md)
28. [www.mintlify.com](https://www.mintlify.com/square/square-go-sdk/core-concepts/webhooks)
29. [# 403 error - mismatch webhook signatures](https://developer.squareup.com/forums/t/403-error-mismatch-webhook-signatures/18830.md)
30. [Verification is not working for my URL](https://developer.squareup.com/forums/t/verification-is-not-working-for-my-url/7642)
31. [# Verification is not working for my URL](https://developer.squareup.com/forums/t/verification-is-not-working-for-my-url/7642.md)
32. [jsr.io](https://jsr.io/@bates-solutions/squareup/doc/server/~/verifySignatureAsync)
33. [# Square Webhooks](https://hookdeck.com/webhooks/skills/square-webhooks.md)
34. [jsr.io](https://jsr.io/@bates-solutions/squareup/doc/server/web/)
35. [# Webhook after subscription - error and no key "X-Square-HmacSha256-Signature"](https://developer.squareup.com/forums/t/webhook-after-subscription-error-and-no-key-x-square-hmacsha256-signature/19363.md)
36. [Versioning in the Square API](https://developer.squareup.com/docs/build-basics/versioning)
37. [Versioning in the Square API](https://developer.squareup.com/docs/build-basics/versioning-overview)
38. [Versioning in the Square API](https://developer.squareup.com/docs/build-basics/versioning-overview?preview=true)
39. [API Versioning for Connect v2](https://developer.squareup.com/blog/api-versioning-for-connect-v2/)
40. [- Square Version:](https://developer.squareup.com/docs/changelog/connect-logs/2018-07-12)
41. [Support for API versions](https://developer.squareup.com/forums/t/support-for-api-versions/2896)
42. [DEV Community](https://dev.to/squaredev/square-api-versioning-for-connect-v2-4l91)
43. [Richard Moot](https://medium.com/p/2a4fb7298efd)
44. [2018-07-12 Changelog](https://developer.squareup.com/docs/changelog/connect-logs/2018-07-12?preview=true)
45. [# Support for API versions](https://developer.squareup.com/forums/t/support-for-api-versions/2896.md)
46. [Latest version: v2.20190724.1](https://pyup.io/packages/pypi/squareconnect/changelog?page=4)
47. [Connect API Basics](https://developer.squareup.com/docs/api/connect/v2/2019-02-13)
48. [github.com](https://github.com/square/connect-csharp-sdk/blob/4325b642b7b264e9ced84ffdef0cd099251b9788/CHANGES.md)
49. [# API Versions and Deprecation to Retired Timeframe](https://developer.squareup.com/forums/t/api-versions-and-deprecation-to-retired-timeframe/3846.md)
50. [What does the Square API version setting do?](https://developer.squareup.com/forums/t/what-does-the-square-api-version-setting-do/18589)
51. [- Square Version:](https://developer.squareup.com/docs/changelog/connect-logs/2025-03-19?preview=true)
52. [Square API Lifecycle](https://developer.squareup.com/docs/build-basics/api-lifecycle)
53. [- Square Version:](https://developer.squareup.com/docs/changelog/connect-logs/2025-01-23)

---

## Búsqueda 9

**Consulta:** `Stripe API idempotency keys 24 hours versioning Stripe-Version thin events webhook signature Stripe-Signature timestamp tolerance`

**Hora:** 2026-12-20 19:19:01 UTC · **Enlaces:** 19 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Stripe); [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adiciones 4 y 5

**Resumen automático del buscador** (copia literal):

> The search covered idempotency keys, webhook signatures, and timestamp tolerance, but returned nothing on `Stripe-Version` or thin events.
>
> - **Idempotency keys:** Stripe's own docs say keys can be pruned automatically once they are at least 24 hours old, and reusing a pruned key creates a new request. All POST requests accept idempotency keys. A third-party guide says the window is a client can safely retry a request with the same idempotency key as long as the retry happens inside that window. Another source adds that the key alone shouldn't be relied on to prevent duplicates across days, so store your own record of the resulting object.
>
> - **Webhook signatures:** The Stripe-Signature header is checked against the JSON payload and the whsec_ signing secret, and if verification fails, you get an error.
>
> - **Timestamp tolerance:** The signed timestamp is what enables the freshness check. One source says most provider libraries, including Stripe's and Svix's, ship with five minutes as the default. A Stripe-specific example passes a tolerance value explicitly to the constructor, which is a community post rather than official docs, so verify the default against Stripe's SDK source. Because the timestamp is part of the signed content, an attacker who rewrites the timestamp to the present invalidates the signature, because the signed bytes changed.
>
> - **Retries (related):** In live mode, Stripe retries failed deliveries on an exponential schedule, immediately, then after 5 minutes, 30 minutes, 2 hours, 5 hours and 10 hours, then every 12 hours, for up to 3 days. That makes a deduplication window of at least 3 days a safer choice for webhook handlers.
>
> Not covered by these results: what `Stripe-Version` does and how thin events differ from standard event payloads. A follow-up search on those would be needed.

**Enlaces devueltos:**

1. [DEV Community](https://dev.to/nishilbhave/idempotency-key-guide-for-apis-webhooks-and-retries-7b3)
2. [Idempotent requests](https://docs.stripe.com/api/idempotent_requests?lang=node)
3. [# Receive Stripe events in your webhook endpoint](https://docs.stripe.com/webhooks/signatures?locale=en-GB)
4. [# Stripe webhooks in production: duplicates, ordering, retries and timeouts](https://hookdeck.com/webhooks/stripe/guide-duplicates-ordering-retries-timeouts.md)
5. [# Receive Stripe events in your webhook endpoint](https://docs.stripe.com/webhooks?lang=cli)
6. [14846270 agent payment idempotency webhooks](https://eco.com/support/en/articles/14846270-agent-payment-idempotency-webhooks)
7. [DEV Community](https://dev.to/iurii_rogulia/stripe-webhooks-idempotency-retries-and-queue-setup-33bf)
8. [DEV Community](https://dev.to/whoffagents/stripe-webhooks-in-production-the-idempotency-guide-nobody-writes-513k)
9. [How long are idempotency keys retained for the CreatePayment endpoint?](https://developer.squareup.com/forums/t/how-long-are-idempotency-keys-retained-for-the-createpayment-endpoint/28303)
10. [DEV Community](https://dev.to/whoffagents/webhooks-security-verifying-signatures-and-handling-retries-5g5n)
11. [DEV Community](https://dev.to/johalputt/postmortem-how-a-stripe-webhook-misconfiguration-caused-100-duplicate-payments-5ggf)
12. [Stripe Idempotency Keys, Webhooks and Duplicate Customers](https://vallettasoftware.com/blog/post/stripe-duplicate-customers-webhooks)
13. [replay attack](https://www.svix.com/resources/glossary/replay-attack/)
14. [timestamp tolerance](https://www.svix.com/resources/glossary/timestamp-tolerance/)
15. [# Guide to Stripe Webhooks: Features and Best Practices](https://hookdeck.com/webhooks/platforms/guide-to-stripe-webhooks-features-and-best-practices.md)
16. [What looks wrong?](https://www.activepieces.com/blog/webhook-idempotency-keys-how-to-stop-duplicate-runs)
17. [DevelopmentFramework12 min readPublished May 28, 2026](https://www.digitalapplied.com/blog/webhook-reliability-idempotency-retries-engineering-reference-2026)
18. [DEV Community](https://dev.to/uaslimcreate/stripe-webhook-idempotency-in-fastapi-handling-duplicate-events-without-double-charging-saas-5gbe)
19. [Webhooks processing best practices](https://360learning.readme.io/docs/webhooks-processing-best-practices)

---

## Búsqueda 10

**Consulta:** `Toast POS API partner integration access rate limits webhooks; Clover REST API rate limits App Market approval`

**Hora:** 2026-12-20 19:19:02 UTC · **Enlaces:** 16 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Toast y Clover)

**Resumen automático del buscador** (copia literal):

> Here's what the search turned up. Toast's partner access and App Market approval details didn't come back, so I have nothing on those.
>
> **Toast**
> - Toast's documentation says requests over a rate limit get HTTP 429 responses. The global limit is 20 requests per second and 10,000 per 15 minutes, with per-API defaults that are currently the same. ([doc.toasttab.com](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html))
> - The menus endpoint has its own limit of one request per second per location. ([doc.toasttab.com](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html))
> - Integrators that span many locations may get account-specific limits, which Toast sets up after contacting the provider directly. ([doc.toasttab.com](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html))
> - Toast's integration guide recommends throttling requests to stay within limits. ([doc.toasttab.com](https://doc.toasttab.com/doc/cookbook/apiIntegrationChecklistGeneral.html))
> - I found a Toast announcement titled as updating error rate limits for webhook subscriptions, but its body had no details. ([api-updates.toasttab.com](https://api-updates.toasttab.com/announcements/ann_DTL7aTQojC4Ur))
>
> **Clover**
> - Clover's current documented limits are 50 requests per second per app and 16 per token, plus concurrency caps of 10 per app and 5 per token. A 429 response means you must pause one second before retrying. ([docs.clover.com](https://docs.clover.com/docs/api-usage-rate-limits))
> - Clover's developer FAQ says limits apply per merchant, per app, and per endpoint, and that higher limits can be requested from Developer Relations with your app ID, merchant volume, and use case. ([docs.clover.com](https://docs.clover.com/dev/docs/oauth-and-tokens-faqs))
> - A Clover blog post gives the 50 and 16 figures but is dated March 2018, so it may be outdated. ([medium.com](https://medium.com/clover-platform-blog/conquering-api-rate-limiting-dcac5552714d))
> - Clover's developer site has a webhooks guide, and a third-party guide says webhooks are tied to Clover apps and that creating one requires an approval process that can take up to 8 weeks. That guide is unofficial, so verify the timeline. ([rollout.com](https://rollout.com/integration-guides/clover/api-essentials))
> - Clover's docs include an app submission and approval process, including an App Market listing step, but the page content returned here didn't include its requirements. ([docs.clover.com](https://docs.clover.com/docs/app-submission))
>
> The Clover webhook and approval details come from a third-party guide, and the App Market approval requirements weren't retrieved. Check the official Clover and Toast partner documentation for current specifics.

**Enlaces devueltos:**

1. [Work with API usage and rate limits](https://docs.clover.com/docs/api-usage-rate-limits)
2. [Rate limiting](https://doc.toasttab.com/doc/devguide/apiRateLimiting.html)
3. [Conquering API Rate Limiting](https://medium.com/clover-platform-blog/conquering-api-rate-limiting-dcac5552714d)
4. [Standard API access resources](https://doc.toasttab.com/doc/devguide/devApiAccessResources.html)
5. [OAuth and tokens FAQs](https://docs.clover.com/dev/docs/oauth-and-tokens-faqs)
6. [community.clover.com](https://community.clover.com/answers/36965/view.html)
7. [How to build a Toast integration](https://doc.toasttab.com/doc/cookbook/apiIntegrationChecklistGeneral.html)
8. [Authentication rate limit](https://doc.toasttab.com/doc/devguide/apiAuthenticationRateLimit.html)
9. [community.clover.com](https://community.clover.com/answers/24021/view.html)
10. [app submission](https://docs.clover.com/docs/app-submission)
11. [api essentials](https://rollout.com/integration-guides/clover/api-essentials)
12. [How to build a Toast integration](https://doc.toasttab.com/doc/devguide/portalHowToBuildAToastIntegration.html)
13. [ann DTL7aTQojC4Ur](https://api-updates.toasttab.com/announcements/ann_DTL7aTQojC4Ur)
14. [community.clover.com](https://community.clover.com/answers/34336/view.html)
15. [go sdk reference](https://docs.clover.com/dev/docs/go-sdk-reference)
16. [Frequently asked questions (FAQs)](https://docs.clover.com/docs/faqs)

---

## Búsqueda 11

**Consulta:** `Alegra API documentación autenticación token webhooks República Dominicana facturación`

**Hora:** 2026-12-20 19:19:03 UTC · **Enlaces:** 18 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Alegra)

**Resumen automático del buscador** (copia literal):

> Los resultados cubren la autenticación de la API de Alegra, pero no los webhooks ni la facturación electrónica de República Dominicana.
>
> **Autenticación:** La API usa autenticación HTTP Basic. El usuario es el correo de la cuenta y la contraseña es un token de API. Un integrador de Apideck indica que Alegra utiliza autenticación HTTP Basic, por lo que no hay redirección de autorización ni un paso de callback. Según una guía de CLI de terceros, el esquema es base64(email:token) (Auth is HTTP Basic (base64(email:token))). El token se obtiene en Configuración → API / Integraciones con otros sistemas (en la esquina superior derecha, "Configuración" y luego "API - Integraciones con otros sistemas").
>
> **Vigencia del token:** Según Apideck, el token es estático y de larga duración; no caduca según un calendario. Solo cambia cuando el titular de la cuenta pulsa Renovar token, lo que invalida el anterior de inmediato.
>
> **Entorno de pruebas:** Según la misma guía, Alegra no tiene un sandbox ni un entorno de prueba separado para la API de contabilidad; las llamadas siempre operan sobre datos reales.
>
> **Webhooks:** Un directorio de APIs menciona una sección de webhooks en la documentación de Alegra, pero los resultados no incluyen su contenido, así que no puedo confirmar el procedimiento de configuración ni el formato de los eventos.
>
> **Documentación oficial:** El portal oficial es developer.alegra.com. Una de sus páginas indica que hay un índice de todas las páginas en Markdown y de los endpoints en OpenAPI en developer.alegra.com/llms.txt. Según Jentic, Alegra no publica una especificación OpenAPI.
>
> **Facturación en República Dominicana:** Los resultados no traen información sobre la facturación electrónica de la DGII ni sobre requisitos fiscales dominicanos en la API. Un fragmento de código de Zapier muestra campos como Tipo de identificación, Provincia y Condición del IVA, lo que sugiere que la API maneja datos fiscales locales, pero no lo documenta.
>
> Para completar la consulta, habría que revisar developer.alegra.com directamente (sección de webhooks y referencia de facturas) y la normativa de la DGII.

**Enlaces devueltos:**

1. [Alegra – Configuration Guide](https://developers.apideck.com/apis/accounting/alegra/configuration)
2. [Alegra – Connection Guide](https://developers.apideck.com/apis/accounting/alegra/connection)
3. [Alegra API Documentation](https://mindcloud.co/docs/universal/rest/alegra/0.0.11)
4. [canonical: https://jentic.com/apis/alegra.com/alegra](https://jentic.com/apis/alegra.com/alegra.md)
5. [apitracker.io](https://apitracker.io/a/alegra)
6. [Alegra API Documentation](https://mindcloud.co/docs/universal/rest/alegra/latest)
7. [For Agents](https://jentic.com/apis/alegra)
8. [apps.make.com](https://apps.make.com/alegra)
9. [mindcloud.co](https://mindcloud.co/docs/universal/rest/alegra/latest/introduction/authentication)
10. [apps.make.com](https://apps.make.com/alegra.md)
11. [make.com](https://www.make.com/en/help/app/alegra)
12. [← HTTP / Webhook + Alegra integrations](https://pipedream.com/integrations/create-invoice-with-alegra-api-on-new-requests-from-http-webhook-api-int_avsjpp4L)
13. [developer.alegra.com](https://developer.alegra.com/reference/ingresos)
14. [# Alegra — Accounting API](https://developers.apideck.com/apis/accounting/alegra)
15. [docs.boost.space](https://docs.boost.space/?p=15780)
16. [jjuanrivvera.github.io](https://jjuanrivvera.github.io/alegra-cli/reference/faq/)
17. [alegra auth](https://jjuanrivvera.github.io/alegra-cli/commands/alegra_auth/)
18. [zapier.com](https://zapier.com/apps/alegra/integrations.md)

---

## Búsqueda 12

**Consulta:** `Siigo API integración partners; Bsale API; Bind ERP API documentación límites`

**Hora:** 2026-12-20 19:19:03 UTC · **Enlaces:** 18 · **Dónde se usa:** No se cita: no encontró la documentación oficial de las API de Siigo, Bsale ni Bind ERP

**Resumen automático del buscador** (copia literal):

> Esta búsqueda no encontró documentación oficial de ninguna de las tres APIs, así que no puedo confirmar sus límites de uso.
>
> - **Siigo:** No encontré la documentación oficial de la API de partners. Apideck, un agregador de integraciones, menciona personal tokens, OAuth 2.0, scopes, pagination y rate limits para otras APIs, pero en su página de Siigo solo aparece como "On our radar" sin soporte confirmado. Zapier sí lista integraciones de Siigo con Zoho Books, Odoo y Google Sheets.
> - **Bsale:** No hay resultados sobre Bsale. El único resultado de límites de uso corresponde a SalesBinder, que es un producto distinto. Ese resultado indica que los límites se aplican de forma independiente a cada API key, pero no aplica necesariamente a Bsale.
> - **Bind ERP:** Apideck indica que Bind ERP todavía no está soportado. Un directorio de APIs muestra secciones de documentación, referencia, webhooks, sandbox y "API rate limits", pero sin el contenido de esas páginas.
>
> Para obtener cifras concretas, conviene revisar directamente los portales de desarrolladores de cada proveedor (Siigo, Bsale y Bind ERP) o solicitar la documentación a sus equipos comerciales. Si quieres, puedo hacer búsquedas separadas para cada una.

**Enlaces devueltos:**

1. [bind erp](https://apitracker.io/a/bind-erp)
2. [rate limits](https://www.salesbinder.com/api/v3/rate-limits/)
3. [# Siigo API \| On the Apideck integration radar](https://www.apideck.com/accounting-software/siigo.md)
4. [On our radar](https://www.apideck.com/accounting-software/bind-erp)
5. [On our radar](https://www.apideck.com/accounting-software/siigo)
6. [# Bind ERP API \| On the Apideck integration radar](https://www.apideck.com/accounting-software/bind-erp.md)
7. [# Integraciones contables en Colombia](https://www.apideck.com/integrations/country/colombia/lang/es.md)
8. [rate limiting](https://docs.ramp.com/llms-guides/rate-limiting.txt)
9. [Rate Limits](https://developer.vismaonline.com/docs/rate-limits-copy)
10. [rate limits](https://doc.bunq.com/basics/rate-limits)
11. [Rate Limits](https://developers.burodeingresos.com/docs/rate-limits)
12. [API rate limits](https://developer.bill.com/docs/api-rate-limits)
13. [Rate limit in effect](https://developer.dinero.dk/news/rate-limit-in-effect/)
14. [rate limits](https://www.mintlify.com/pakomercado0517/tresa-contafy-api/guides/rate-limits)
15. [Working with API limits in Dynamics 365 Business Central](https://learn.microsoft.com/es-es/dynamics365/business-central/dev-itpro/api-reference/v2.0/dynamics-rate-limits)
16. [Need Help?](https://api-docs.omnisend.com/v3/reference/rate-limit-timeouts-errors)
17. [aerospike.com](https://aerospike.com/docs/cloud/manage-apis/limitations/)
18. [zapier.com](https://zapier.com/apps/siigo/integrations.md)

---

## Búsqueda 13

**Consulta:** `OpenAPI Specification 3.2.0 release September 2025 latest version 3.2.1 patch`

**Hora:** 2026-12-20 19:19:13 UTC · **Enlaces:** 18 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6; [propuesta corregida](api-platform/01-propuesta-corregida.md), 8.2. La 3.2.1, que esta búsqueda solo encontró en un agregador, se confirmó el 21-12-2026 en la [copia de la especificación](api-platform/evidencias/estandares/openapi/3.2.1.md): es del 10-09-2026, y la 3.2.0 es del 19-09-2025 (el 23 es la fecha del anuncio)

**Resumen automático del buscador** (copia literal):

> The search confirms v3.2.0 was released in September 2025, and it points to a 3.2.1 patch, though the 3.2.1 evidence is thin.
>
> - **3.2.0 release:** The OpenAPI Initiative announced v3.2.0 on September 23, 2025, and it is a feature release over 3.1.
> - **3.2.1 patch:** A release aggregator lists an "OAS 3.2.1 Released!" entry, saying it brings no significant changes, with text clarifications such as how paths are matched when a template variable contains a "/". The page shows only a relative timestamp ("3 hours ago"), so I could not confirm its date from this result. The official spec site I found still labels 3.2.0 as the version under its "This version" heading, so I could not verify 3.2.1 from the official source either.
> - **Tooling:** Swagger says it launched general support for OpenAPI 3.2.0, with a blog post dated April 10, 2026.
>
> Bottom line: 3.2.0 is well documented as the September 2025 release. 3.2.1 exists according to one release aggregator, but I'd treat it as unverified until checked against the official GitHub release page (github.com/OAI/OpenAPI-Specification/releases) or spec.openapis.org.

**Enlaces devueltos:**

1. [The Linux Foundation Projects](https://www.openapis.org/?p=4078)
2. [Swagger launches support for OpenAPI 3.2.0](https://swagger.io/blog/swagger-launches-support-for-openapi-3-2-0/)
3. [OpenAPI Specification v3.2.0](https://spec.openapis.org/oas/v3.2)
4. [THE LINUX FOUNDATION PROJECTS](https://www.openapis.org/tag/overlay)
5. [OpenAPI release notes](https://speakeasy.com/openapi/release-notes)
6. [What's New in OpenAPI Specification v3.2.0?](https://nordicapis.com/?p=22980)
7. [# OpenAPI Release Notes](https://www.speakeasy.com/openapi/release-notes.md)
8. [What's New in OpenAPI Specification v3.2.0?](https://nordicapis.com/whats-new-in-openapi-specification-v3-2-0/)
9. [November 13th, 2025](https://devblogs.microsoft.com/openapi/openapi-net-release-announcements/)
10. [November 13th, 2025](https://devblogs.microsoft.com/openapi/?p=144)
11. [openapis.org](https://openapis.org/author/sensiblewood)
12. [Upgrading from OpenAPI 3.1 to 3.2](https://learn.openapis.org/upgrading/v3.1-to-v3.2.html)
13. [Download Latest Version OAS 3.2.0 Released! source code.tar.gz (544.2 kB)](https://www.sourceforge.net/projects/openapi-specification.mirror/files/3.0.4)
14. [How AI is applied across API Evangelist and APIs.io. Read my AI disclosure →](https://blogs.apievangelist.com/blogs/openapi-2025-09-23-announcing-openapi-v32/)
15. [The Linux Foundation Projects](https://openapis.org/news-faq/blog)
16. [github OAI/OpenAPI-Specification 3.2.1](https://newreleases.io/project/github/OAI/OpenAPI-Specification/release/3.2.1)
17. [openapi 3 2](https://redocly.com/blog/openapi-3-2)
18. [openapis.org](https://openapis.org/?p=3546)

---

## Búsqueda 14

**Consulta:** `RFC 9745 Deprecation HTTP response header field March 2025 Sunset RFC 8594`

**Hora:** 2026-12-20 19:19:14 UTC · **Enlaces:** 20 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md)

**Resumen automático del buscador** (copia literal):

> RFC 9745, "The Deprecation HTTP Response Header Field," was published in March 2025 as a Standards Track document by S. Dalal and E. Wilde. It defines a response header that tells clients a resource is, or will be, deprecated, which the search results describe as signal to consumers of a resource (identified by a URI) that the resource will be deprecated.
>
> The header applies to the specific resource that returned the response. it announces the upcoming deprecation of that specific resource.
>
> On your Sunset question, RFC 9745 relies on RFC 8594 as a companion. The Sunset header from RFC 8594 can be used in addition to the Deprecation header field. There is one ordering rule: The timestamp given in the Sunset HTTP header field MUST NOT be earlier than the one given in the Deprecation header field.
>
> The RFC also describes a companion link relation. Servers can point clients to deprecation documentation using a Link header with rel="deprecation"; type="text/html".
>
> Sources: the RFC Editor page (rfc-editor.org/rfc/rfc9745.html), the IETF Datatracker entry, and the RFC text mirrored at ftp.nic.ad.jp.

**Enlaces devueltos:**

1. [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9745.html)
2. [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9745)
3. [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9745/)
4. [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc9745)
5. [www.rfc-editor.org](https://www.rfc-editor.org/info/rfc9745)
6. [ftp.ripe.net](https://ftp.ripe.net/rfc/rfc9745.pdf)
7. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-deprecation-header/01/)
8. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-deprecation-header/07/)
9. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-deprecation-header/02/)
10. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-deprecation-header/09/)
11. [ftp.nic.ad.jp](https://ftp.nic.ad.jp/rfc/authors/rfc9745.pdf)
12. [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9745/bibtex/)
13. [\<?xml version='1.0' encoding='utf-8'?\>](https://mirror.ircam.fr/pub/rfc/prerelease/rfc9745.notprepped.xml)
14. [draft ietf httpapi deprecation header 05](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-deprecation-header-05)
15. [RFC 9745: The Deprecation HTTP Response Header Field](https://tagteam.harvard.edu/hub_feeds/3876/feed_items/13338981/about)
16. [\<?xml version='1.0' encoding='utf-8'?\>](https://ftp.fau.de/ripe.net/rfc/authors/rfc9745-xmldiff1.html)
17. [HTTPAPI S. Dalal](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-deprecation-header)
18. [ftp.nic.ad.jp](https://ftp.nic.ad.jp/rfc/rfc9745.txt)
19. [Internet Engineering Task Force (IETF) S. Dalal](https://pike.lysator.liu.se/docs/ietf/rfc/97/rfc9745.xml)
20. [rfc9745.original.xml \| rfc9745.xml \| \|\|\|](https://ftp.fau.de/ripe.net/rfc/authors/rfc9745-xmldiff2.html)

---

## Búsqueda 15

**Consulta:** `draft-ietf-httpapi-idempotency-key-header status 2026 Idempotency-Key HTTP header field`

**Hora:** 2026-12-20 19:19:15 UTC · **Enlaces:** 5 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 4 (los códigos 409, 422 y 400 del borrador del IETF)

**Resumen automático del buscador** (copia literal):

> The latest version I found is draft -09, which is still a working group document, not an RFC.
>
> - **Latest version:** The datatracker page lists draft -09, last updated 2026-11-21, with authors Jayadeba Jena, Sanjay Dalal, and Dmitrii Tishkin. Its document type is Active Internet-Draft in the httpapi WG, with the stream WG state set to WG Document and the IESG state set to I-D Exists. No intended RFC status is listed yet.
> - **Expiry:** The -09 text says it expires 25 May 2027. An -08 copy also circulating is dated October 2026 and expires 25 April 2027.
> - **Earlier versions:** The -07 draft is dated October 15, 2025, and its expiry was April 18, 2026. The httpapi working group's milestone page lists no date for this draft.
> - **Content:** The draft describes the header as a unique value generated by the client which the resource uses to recognize subsequent retries of the same request. Its stated purpose is to make non-idempotent HTTP methods such as POST or PATCH fault-tolerant. Under the -07 text, Idempotency-Key is an Item Structured Header, and its value MUST be a String.
> - **Error handling:** The -07 draft says that reusing a key with a different payload should get an HTTP 422 response. The -08 draft says a missing key on an operation that requires one should get an HTTP 400 response.
>
> The search results have inconsistent dates for -08 and -09, so treat the exact dates as approximate. I did not find any news of the draft being approved or published as an RFC. The datatracker page is the authoritative status source.

**Enlaces devueltos:**

1. [Internet-Draft The Idempotency-Key HTTP Header Field October 2026](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-08.html)
2. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/09/)
3. [Network Working GroupJ. Jena](https://greenbytes.de/tech/specs/draft-ietf-httpapi-idempotency-key-header-07.html)
4. [Network Working Group J. Jena](https://www2.greenbytes.de/tech/specs/draft-ietf-httpapi-idempotency-key-header-07.html)
5. [Building Blocks for HTTP APIs (httpapi) Internet Drafts](https://iab.potaroo.net/ietf/html/ids-wg-httpapi.html)

---

## Búsqueda 16

**Consulta:** `draft-ietf-httpapi-ratelimit-headers RateLimit RateLimit-Policy header fields status 2026`

**Hora:** 2026-12-20 19:19:15 UTC · **Enlaces:** 18 · **Dónde se usa:** [propuesta corregida](api-platform/01-propuesta-corregida.md), nota de 9.1; [análisis](api-platform/03-analisis-inicial.md), fuentes

**Resumen automático del buscador** (copia literal):

> The latest revision I found is **draft-ietf-httpapi-ratelimit-headers-12**. Its datatracker page lists it as an Active Internet-Draft (httpapi WG), with a WG state of "WG Document" and an IESG state of "I-D Exists." It has no telechat date and no responsible AD listed, and it expires 24 May 2027. Nothing in these results shows an RFC number or IESG approval, so it is still a work in progress.
>
> The draft defines the two header fields. RateLimit-Policy describes a server-defined quota policy that client requests consume, and RateLimit reports the quota still available under a given policy. Both can appear in successful and non-successful responses, and the draft says they are not meant to support authorization or other kinds of access controls.
>
> Revision 11 was dated 23 May 2026 and is marked Intended status: Standards Track. An early HTTP Directorate review of revision 10 by Lucas Pardue returned Not ready, which the working-group list also reported.
>
> The search did not return the -12 changelog, so I can't say what changed between -11 and -12.

**Enlaces devueltos:**

1. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/12/)
2. [draft ietf httpapi ratelimit headers 11](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-11.txt)
3. [draft ietf httpapi ratelimit headers](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/)
4. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/10/)
5. [draft ietf httpapi ratelimit headers 10](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-10.txt)
6. [Internet-Draft RateLimit header fields for HTTP May 2026](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-11)
7. [Internet-Draft RateLimit header fields for HTTP May 2026](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers)
8. [Internet-Draft RateLimit header fields for HTTP May 2026](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-11.html)
9. [Internet-Draft RateLimit header fields for HTTP September 2025](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-10.html)
10. [Internet-Draft RateLimit header fields for HTTP September 2025](https://www.ietf.org/ietf-ftp/internet-drafts/draft-ietf-httpapi-ratelimit-headers-10.html)
11. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/11/bibtex/)
12. [datatracker.ietf.org](https://datatracker.ietf.org/doc/review-ietf-httpapi-ratelimit-headers-10-httpdir-early-pardue-2026-01-16/00/)
13. [draft ietf httpapi ratelimit headers 11](https://www.greenbytes.de/tech/specs/draft-ietf-httpapi-ratelimit-headers-11.txt)
14. [RateLimit header fields for HTTP](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/history/)
15. [Internet-Draft RateLimit header fields for HTTP March 2025](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-09)
16. [review ietf httpapi ratelimit headers 10 httpdir early pardue 2026 01 16](https://datatracker.ietf.org/doc/review-ietf-httpapi-ratelimit-headers-10-httpdir-early-pardue-2026-01-16)
17. [\<?xml version="1.0" encoding="UTF-8"?\>](https://datatracker.ietf.org/doc/bibxml3/draft-ietf-httpapi-ratelimit-headers-11.xml)
18. [draft-ietf-httpapi-ratelimit-headers-10 early Httpdir review](https://lists.w3.org/Archives/Public/ietf-http-wg/2026JanMar/0017.html)

---

## Búsqueda 17

**Consulta:** `Standard Webhooks specification webhook-id webhook-timestamp webhook-signature v1 v1a ed25519 secret rotation`

**Hora:** 2026-12-20 19:19:16 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). La variante `v1a` que encontró esta búsqueda quedó obsoleta: la [copia de la especificación](api-platform/evidencias/estandares/standard-webhooks/standard-webhooks.md), descargada el 21-12-2026, define la firma asimétrica `v2a`

**Resumen automático del buscador** (copia literal):

> The search turned up mostly third-party implementation notes rather than the canonical spec text, so treat these as secondhand.
>
> - **Headers and signing:** Standard Webhooks sends three headers: webhook-id, webhook-timestamp, and webhook-signature. The signed content is built from the id, timestamp, and body. One Go library describes the signature as a version tag followed by a base64 value, and a Webhook Relay guide describes the scheme as HMAC-SHA256 with a whsec_ secret format. It defines three headers, webhook-id, webhook-timestamp and webhook-signature, an HMAC-SHA256 signing scheme over the id, timestamp and body, a whsec_ secret format and a way to rotate secrets.
> - **Ed25519 (v1a):** One source says the spec defines an asymmetric v1a scheme using Ed25519, aimed at senders who don't want receivers to hold a signing key. A Go implementation lists ED25519 as v1a and HMAC-SHA256 as v1. I didn't find the exact key-format or byte-level details for v1a in these results.
> - **Secret format:** One Svix glossary says the symmetric secret is base64-encoded key material of 24 to 64 random bytes with a whsec_ prefix. Another, from OWASP's cheat sheet, notes that the spec allows that same 24 to 64 byte range.
> - **Rotation:** During rotation, the header carries multiple space-separated signatures, one per active secret, and a receiver accepts the message if any one verifies. Several sources agree on this, including a Prividium doc and a 360Learning doc. For Ed25519 keys specifically, Cerby says rotation takes effect immediately with a new public key. Webhook Relay says each delivery carries signatures from both the new and previous secret for 24 hours after rotation. That window is a vendor choice, not something I could confirm as a spec requirement.
> - **Replay protection:** One Go library enforces a 5-minute timestamp tolerance. That is the library's behavior, not a value I could confirm from the spec. Receivers are also advised to deduplicate by webhook-id.
>
> For authoritative details, the spec's markdown file lives in the standard-webhooks GitHub repository (spec/standard-webhooks.md), which these results pointed to but did not summarize.

**Enlaces devueltos:**

1. [standard webhooks](https://hookdeck.com/changelog/standard-webhooks)
2. [# Standard Webhooks](https://hookdeck.com/changelog/standard-webhooks.md)
3. [std webhooks go](https://pkg.go.dev/github.com/krofort/std-webhooks-go)
4. [webhook signatures](https://www.jivochat.com.br/docs/webhook-signatures/)
5. [std webhooks go](https://github.com/krofort/std-webhooks-go)
6. [Webhook Security Cheat Sheet¶](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html)
7. [What is Standard Webhooks? Headers, signing and examples](https://webhookrelay.com/glossary/standard-webhooks/)
8. [secret rotation](https://www.svix.com/resources/glossary/secret-rotation/)
9. [How do I rotate a webhook secret without downtime?](https://bird.com/explained/platform/how-do-i-rotate-a-webhook-secret-without-downtime)
10. [standard webhooks](https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md)
11. [docs.rs](https://docs.rs/forge-core/0.9.0/src/forge_core/webhook/signature.rs.html)
12. [docs.rs](https://docs.rs/modo-rs/0.7.0/src/modo/webhook/signature.rs.html)
13. [verifying signatures](https://docs.prividium.zksync.io/developers/webhooks/verifying-signatures)
14. [docs.rs](https://docs.rs/modo-rs/0.11.0/src/modo/webhook/signature.rs.html)
15. [standard webhooks](https://github.com/dndx/standard-webhooks)
16. [Webhooks security and signature verification](https://360learning.readme.io/docs/security-and-signature-verification)
17. [webhook secret](https://www.svix.com/resources/glossary/webhook-secret/)
18. [dwctl 8.41.0](https://docs.rs/crate/dwctl/8.41.0/source/src/webhooks/signing.rs)
19. [rotate a webhook signing key](https://help.cerby.com/setup-and-admin/workspace-settings/webhooks/rotate-a-webhook-signing-key)

---

## Búsqueda 18

**Consulta:** `OWASP API Security Top 10 2023 list BOLA broken object property level authorization unrestricted resource consumption sensitive business flows`

**Hora:** 2026-12-20 19:19:17 UTC · **Enlaces:** 18 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 3 (API1:2023) y adiciones 6 (API7:2023) y 9; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md)

**Resumen automático del buscador** (copia literal):

> The search confirmed the core items in your query, though it didn't return the full ranked list.
>
> - **BOLA is #1.** One source says it remains in the #1 position in the OWASP API Top 10 2023 list. Akamai describes it as an API that does not properly restrict access to certain objects based on user permissions.
> - **Broken Object Property Level Authorization** wasn't covered in the results. From my own knowledge, it is API3:2023, which merges the 2019 excessive data exposure and mass assignment categories. Treat that as unverified here.
> - **Unrestricted Resource Consumption** is the renamed version of an earlier category. One source notes that Lack of Resources and Rate Limiting has been renamed to Unrestricted Resource Consumption in OWASP API Top 10 2023.
> - **Unrestricted Access to Sensitive Business Flows** is new in 2023 and ranks #6. Per one source, it has ranked #6 in the OWASP API Top 10 2023 list. That source adds that its threats can be effectively mitigated by implementing rate-limiting measures.
> - **Other items:** Broken Authentication is #2, per one source. SSRF is #7 and Broken Function Level Authorization is listed as unchanged from 2019. From my own knowledge, the rest are Security Misconfiguration (#8), Improper Inventory Management (#9), and Unsafe Consumption of APIs (#10). Those three weren't confirmed in the results.
> - **Official source:** The OWASP API Security Project page lists the 2023 version as stable version was publicly released on June 5, 2023. The official list at owasp.org is the authoritative reference for the full ranking.

**Enlaces devueltos:**

1. [Application Security](https://www.securityweek.com/owasps-2023-api-security-top-10-refines-view-of-api-risks/amp/)
2. [What is the OWASP API Security Top 10?](https://www.cloudflare.com/learning/security/api/owasp-api-security-top-10)
3. [owasp top 10 api security risks 2023](https://blog.barracuda.com/2023/03/17/owasp-top-10-api-security-risks-2023)
4. [what is the owasp api security top 10](https://www.scmagazine.com/resource/what-is-the-owasp-api-security-top-10)
5. [What is the OWASP API Security Top 10?](https://www.cloudflare.com/ru-ru/learning/security/api/owasp-api-security-top-10/)
6. [OWASP API Security Project](https://owasp.org/www-project-api-security/)
7. [What is the OWASP API Security Top 10?](https://www.cloudflare.com/en-gb/learning/security/api/owasp-api-security-top-10/)
8. [owasp top 10 api security risks 2023](https://www.rapid7.com/blog/post/2023/06/08/owasp-top-10-api-security-risks-2023/)
9. [Application security, Security Staff Acquisition & Development, DevSecOps](https://www.scworld.com/resource/application-security/what-is-the-owasp-api-security-top-10)
10. [Application security, Security Staff Acquisition & Development, DevSecOps](https://www.scmagazine.com/resource/the-owasp-api-security-top-10-whats-new-for-2023)
11. [what is owasp api top 10](https://akamai.com/glossary/what-is-owasp-api-top-10)
12. [OWASP Top 10 API Security Risks: The 2023 Edition Is Finally Here](https://akamai.com/blog/security/owasp-top-10-api-security-risks-2023-edition)
13. [Application security, Security Staff Acquisition & Development, DevSecOps](https://scworld.com/resource/what-is-the-owasp-api-security-top-10)
14. [www.veracode.com](https://www.veracode.com/?p=6915)
15. [owasp api security top 10 2023 whats missing](https://www.invicti.com/de/blog/web-security/owasp-api-security-top-10-2023-whats-missing)
16. [owasp top 10 api security risks 2023 edition](https://www.akamai.com/de/blog/security/owasp-top-10-api-security-risks-2023-edition)
17. [owasp api top 10](https://www.indusface.com/learning/owasp-api-top-10/)
18. [BREAKING No Signs of Cyberattack in FAA Ground Stop as FBI Probes Incident](https://www.securityweek.com/owasps-2023-api-security-top-10-refines-view-of-api-risks/)

---

## Búsqueda 19

**Consulta:** `RFC 9700 Best Current Practice for OAuth 2.0 Security January 2025 BCP 240 sender-constrained tokens refresh token rotation`

**Hora:** 2026-12-20 19:19:27 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 2; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md)

**Resumen automático del buscador** (copia literal):

> The search confirmed the document's basic identity but did not return the sender-constrained token or refresh token rotation sections, so I can't report what RFC 9700 says on those topics.
>
> - **Identity and status:** RFC 9700 also known as BCP 240, a Best Current Practice (January 2025) from the IETF, with authors Lodderstedt, Bradley, Labunets, and Fett.
> - **Purpose:** It updates and extends the threat model and security advice given in RFCs 6749, 6750, and 6819 and deprecates some modes of operation that are deemed less secure or even insecure.
> - **Draft lineage:** The RFC grew from the Internet-Draft series. A later draft, which has not been finalized, proposes extending the security advice given in RFC 6749, RFC 6750, and RFC 9700 to cover newer threats.
>
> Nothing in these results addresses sender-constrained tokens (such as DPoP or mTLS) or refresh token rotation. For those specifics, the RFC text itself at rfc-editor.org/rfc/rfc9700 is the next place to check.

**Enlaces devueltos:**

1. [RFC 9700: BCP 240: Best Current Practice for OAuth 2.0 Security](https://www.rfc-editor.org/info/rfc9700)
2. [www.rfc-editor.org](https://www.rfc-editor.org/info/bcp240/)
3. [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9700/)
4. [RFC 9700: BCP 240: Best Current Practice for OAuth 2.0 Security](https://rfc-editor.org/rfc/rfc9700)
5. [RFC 9700 OAuth 2.0 Security BCP January 2025](https://rfc-editor.org/rfc/rfc9700.html)
6. [RFC 9700 OAuth 2.0 Security BCP January 2025](https://www.rfc-editor.org/rfc/rfc9700.html?lang=ar)
7. [RFC 9700 OAuth 2.0 Security BCP January 2025](https://www.rfc-editor.org/rfc/rfc9700.html?lang=en)
8. [ftp.ripe.net](https://ftp.ripe.net/rfc/authors/rfc9700.pdf)
9. [RFC 9700 OAuth 2.0 Security BCP January 2025](https://datatracker.ietf.org/doc/html/rfc9700)
10. [www.ietf.org](https://www.ietf.org/ietf-ftp/rfc/bcp/bcp240.txt)
11. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-oauth-security-topics/25/)
12. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-oauth-security-topics/26/)
13. [datatracker.ietf.org](https://datatracker.ietf.org/doc/bcp240/)
14. [Internet-Draft Updates to OAuth 2.0 Security BCP June 2025](https://www.ietf.org/archive/id/draft-wuertele-oauth-security-topics-update-01.html)
15. [Internet-Draft OAuth 2.0 Security BCP May 2024](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-security-topics-27)
16. [Internet-Draft Updates to OAuth 2.0 Security BCP July 2026](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-security-topics-update)
17. [\<?xml version='1.0' encoding='utf-8'?\> encoding='UTF-8'?\>](https://ftp.ripe.net/rfc/authors/rfc9700-xmldiff1.html)
18. [\<?xml version='1.0' encoding='UTF-8'?\>](https://mirror.ircam.fr/pub/rfc/prerelease/rfc9700.notprepped.xml)
19. [OAuth 2.0 Security Best Current Practice](https://datatracker.ietf.org/doc/draft-ietf-oauth-security-topics)

---

## Búsqueda 20

**Consulta:** `Keycloak 26 DPoP support standard token exchange RFC 8693 FAPI 2.0 client policies organizations feature`

**Hora:** 2026-12-20 19:19:28 UTC · **Enlaces:** 17 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 2 (DPoP y FAPI 2.0 en Keycloak 26.4)

**Resumen automático del buscador** (copia literal):

> Keycloak's DPoP, standard token exchange, and FAPI 2 support has matured across the 26.x line, with one important limitation between DPoP and token exchange. The search turned up little on organizations specifically.
>
> - **DPoP:** Keycloak 26.4.0 moved DPoP from preview to full support, and improvements include the ability to bind only refresh tokens for public clients, and securing all Keycloak endpoints with DPoP tokens. A related option requires the `dpop_jkt` parameter on the OIDC authentication request (Possibility to require the dpop_jkt parameter in the OIDC authentication request.).
> - **Standard token exchange (RFC 8693):** Support arrived in 26.2.0, though for now, this is limited to exchanging the Internal token to internal token compliant with the Token exchange specification. It does not yet cover use cases related to identity brokering or subject impersonation. Red Hat's 26.6 docs list RFC 8693 as only partially supported, since token exchange V2 only supports the internal to internal use-case.
> - **DPoP with token exchange:** This is the key constraint. Standard Token Exchange does not support DPoP-bound tokens (as defined in RFC 7800) as the subject_token parameter. Only Bearer access tokens can be exchanged. However, you can obtain DPoP-bound tokens as output, which makes token exchange useful for upgrading a Bearer token to a DPoP-bound token.
> - **FAPI 2:** Keycloak 26.4.0 reports that Keycloak now supports the final specifications of FAPI 2.0 Security Profile and FAPI 2.0 Message Signing. It also says the final versions and corresponding client profiles for FAPI 2 are passing the FAPI conformance test suite. Red Hat's build adds DPoP-specific client profiles, fapi-2-dpop-security-profile and fapi-2-dpop-message-signing.
> - **Organizations:** The results had little detail. Red Hat's 26.4 release notes list an optional email domain for organizations, and a 26.5.x changelog includes organization-related fixes, such as disabled organizations still resolving in login flows. I found no details on how organizations interact with DPoP, FAPI client policies, or token exchange.
>
> Sources are mixed on whether the 26.x features are complete, so check the current Keycloak release notes and the Red Hat docs for the exact version you're targeting.

**Enlaces devueltos:**

1. [Official Support for DPoP in Keycloak 26.4](https://www.keycloak.org/2025/10/dpop-support-26-4)
2. [Keycloak 26.4.0 released](https://www.keycloak.org/2025/09/keycloak-2640-released)
3. [docs.redhat.com](https://docs.redhat.com/de/documentation/red_hat_build_of_keycloak/26.4/html/release_notes/newfeatures)
4. [docs.redhat.com](https://docs.redhat.com/it/documentation/red_hat_build_of_keycloak/26.4/html/release_notes/newfeatures)
5. [Keycloak 26.6.0 released](https://www.keycloak.org/2026/04/keycloak-2660-released)
6. [Chapter 17. Specifications implemented](https://docs.redhat.com/en/documentation/red_hat_build_of_keycloak/26.6/html/securing_applications_and_services_guide/specifications-)
7. [Chapter 13. Specifications implemented](https://docs.redhat.com/en/documentation/red_hat_build_of_keycloak/26.4/html/securing_applications_and_services_guide/specifications-)
8. [Update Keycloak packages to v26.6.0 #14](https://git.hamburg.ccc.de/CCCHH/keycloak-attribute-endpoints-provider/pulls/14)
9. [Keycloak 26.2.0 released](https://www.keycloak.org/2025/04/keycloak-2620-released.html)
10. [第2章 リリース固有の変更](https://docs.redhat.com/ja/documentation/red_hat_build_of_keycloak/26.2/html/upgrading_guide/migration-changes)
11. [Keycloak 26.8.0 released](https://www.keycloak.org/2026/10/keycloak-2680-released.html)
12. [Securing applications with Demonstrating Proof-of-Possession (DPoP)](https://www.keycloak.org/securing-apps/dpop)
13. [keeping a ctry0mq](https://fosdem.org/2026/events/attachments/ZRDQYN-keep-applications-secure-by-evolving-oidc-oauth2/slides/266176/keeping_a_ctry0mq.pdf)
14. [Keycloak 26.2.0 released](https://www.keycloak.org/2025/04/keycloak-2620-released)
15. [Keycloak 26.7.0 released](https://www.keycloak.org/2026/07/keycloak-2670-released)
16. [Using Token Exchange with Red Hat Build of Keycloak 26.2+](https://access.redhat.com/node/7119304)
17. [Draft: Update All Maven dependencies (major)](https://gitlab.suub.uni-bremen.de/public-projects/folio/keycloak/-/merge_requests/19)

---

## Búsqueda 21

**Consulta:** `GitHub Apps installation access token expires one hour JWT private key fine-grained permissions user access token intersection`

**Hora:** 2026-12-20 19:19:29 UTC · **Enlaces:** 16 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 1 (los tokens de instalación duran una hora)

**Resumen automático del buscador** (copia literal):

> The search covered the installation token and JWT parts of your query but not the user-access-token intersection, so that part is still open.
>
> **What the results say:**
> - **One-hour expiry:** Installation access tokens will expire after 1 hour. The response that issues one will include an installation access token, the time that the token expires, the permissions that the token has, and the repositories that the token can access.
> - **JWT step:** The JWT is signed with the app's private key using RS256. Generate a private key in PEM format and download it to your local machine. You'll use this key to sign a JSON Web Token (JWT) and encode it using the RS256 algorithm. One older doc says JWT expiration time (10 minute maximum). A community discussion gives the same ten-minute maximum (has a maximum expiration time of ten minutes).
> - **Exchange:** The JWT is sent as a Bearer token to the endpoint that creates the installation token, --url "http(s)://HOSTNAME/api/v3/app/installations/INSTALLATION_ID/access_tokens", which is a POST endpoint.
> - **Automatic renewal:** Octokit SDKs handle this for you. The SDK will take care of generating an installation access token for you and will regenerate the token once it expires.
> - **Permissions and scope:** Installation tokens have the permissions configured by the GitHub App and expire after one hour. By default they are scoped to all the repositories that an installation can access.
> - **Recent change:** One GitHub doc notes that starting April 27, 2026, GitHub began a staged rollout of a stateless format (ghs_APPID_JWT) to all newly minted GitHub App installation tokens. Code that assumes a particular token format may need checking.
>
> **What's missing:** None of the results explain how user access tokens combine with an app's fine-grained permissions (the intersection behavior). A follow-up search on that specific topic would be needed.

**Enlaces devueltos:**

1. [authenticating as a github app installation](https://docs.github.com/en/enterprise-server@3.22/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
2. [authenticating as a github app installation](https://docs.github.com/zh/enterprise-server@3.5/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
3. [generating an installation access token for a github app](https://docs.github.com/en/enterprise-server@3.22/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
4. [generating an installation access token for a github app](https://docs.github.com/en/enterprise-server@3.20/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
5. [authenticating as a github app installation](https://docs.github.com/en/enterprise-server@3.21/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
6. [authenticating as a github app installation](https://docs.github.com/ru/enterprise-server@3.14/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
7. [authenticating with github apps](https://docs.github.com/en/enterprise-server@3.3/developers/apps/building-github-apps/authenticating-with-github-apps)
8. [Generating a private key](https://docs.github.com/en/enterprise-server@3.0/developers/apps/building-github-apps/authenticating-with-github-apps)
9. [generating an installation access token for a github app](https://docs.github.com/es/enterprise-server@3.21/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
10. [generating an installation access token for a github app](https://docs.github.com/es/enterprise-server@3.18/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
11. [generating an installation access token for a github app](https://docs.github.com/en/enterprise-server@3.18/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
12. [authenticating with github apps](https://docs.github.com/en/enterprise-server@2.21/developers/apps/building-github-apps/authenticating-with-github-apps)
13. [authenticating with github apps](https://docs.github.com/en/enterprise/2.18/user/developers/apps/authenticating-with-github-apps)
14. [generating an installation access token for a github app](https://docs.github.com/es/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
15. [GitHub App Installation Token and Authenticating as a GitHub App #48186](https://github.com/orgs/community/discussions/48186)
16. [authenticating as a github app installation](https://docs.github.com/de/enterprise-server@3.7/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)

---

## Búsqueda 22

**Consulta:** `Model Context Protocol authorization specification 2025-11-25 OAuth 2.1 RFC 9728 protected resource metadata client ID metadata documents RFC 8707 resource indicators`

**Hora:** 2026-12-20 19:19:29 UTC · **Enlaces:** 12 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 12; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). Esta búsqueda atribuía a la revisión del 28-07-2026 el RFC 8707 obligatorio para los clientes; según las [copias de la especificación](api-platform/evidencias/README.md), descargadas el 21-12-2026, ya lo era el 25-11-2025, y lo nuevo de esa revisión es el `iss` del RFC 9207

**Resumen automático del buscador** (copia literal):

> Here's what the search turned up for the 2025-11-25 MCP authorization spec and its related standards.
>
> **Scope and base standards:** Authorization is optional, and it applies to HTTP-based transports. This specification defines the authorization flow for HTTP-based transports. Authorization is OPTIONAL for MCP implementations. The spec builds on OAuth 2.1 (as draft-ietf-oauth-v2-1-13), RFC 8414 for authorization server metadata, and RFC 7591 for dynamic client registration, and implements a selected subset of their features.
>
> **Protected Resource Metadata (RFC 9728):** This is mandatory for servers. MCP servers MUST implement the OAuth 2.0 Protected Resource Metadata (RFC9728) specification to indicate the locations of authorization servers. The metadata document must list at least one authorization server in its `authorization_servers` field. The Protected Resource Metadata document returned by the MCP server MUST include the authorization_servers field containing at least one authorization server.
>
> **Client ID Metadata Documents:** These are recommended, not required. MCP clients and authorization servers SHOULD support OAuth Client ID Metadata Documents. The client_id must be an HTTPS URL with a path component, for example https://example.com/client.json.
>
> **Resource Indicators (RFC 8707):** The 2025-11-25 results are sparse on this point, so I'm relying on the later drafts for it. In the 2025-06-18 spec, MCP servers MUST validate that access tokens were issued specifically for them as the intended audience, according to RFC 8707 Section 2. In the draft spec, the client side is stricter: the resource parameter MUST be included in both authorization requests and token requests. The canonical server URI is the resource identifier as specified in RFC 8707 Section 2 and aligns with the resource parameter in RFC 9728.
>
> **Caveat on versions:** Several results come from later revisions, not 2025-11-25. One vendor source notes that the MCP authorization spec has since been revised several times, most significantly on July 28, 2026. Those later pages add requirements, such as MCP authorization servers MUST provide at least one of the following discovery mechanisms, and MCP clients MUST implement Resource Indicators for OAuth 2.0 as defined in RFC 8707. Check the 2025-11-25 page directly before relying on any of these details for that version.

**Enlaces devueltos:**

1. [\> ## Documentation Index](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization.md)
2. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
3. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/draft/basic/authorization)
4. [\> ## Documentation Index](https://modelcontextprotocol.io/specification/latest/basic/authorization.md)
5. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/index)
6. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
7. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/latest/basic/authorization)
8. [modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)
9. [\> ## Documentation Index](https://modelcontextprotocol.io/specification/draft/basic/authorization/index.md)
10. [tower-mcp 0.17.1](https://docs.rs/crate/tower-mcp/0.17.1/source/src/guides/oauth.rs)
11. [\> ## Documentation Index](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/index.md)
12. [mcp auth spec](https://www.descope.com/blog/post/mcp-auth-spec)

---

## Búsqueda 23

**Consulta:** `Ley 172-13 República Dominicana protección de datos personales cesión a terceros consentimiento transferencia internacional encargado del tratamiento`

**Hora:** 2026-12-20 19:19:30 UTC · **Enlaces:** 16 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 10 (el consentimiento de la Ley 172-13; nada específico sobre los encargados)

**Resumen automático del buscador** (copia literal):

> No encontré en los resultados nada específico sobre **transferencia internacional** ni sobre la figura del **encargado del tratamiento**, así que esos puntos quedan sin respaldo en esta búsqueda.
>
> Lo que sí aparece:
>
> - **Objeto de la ley:** la Ley 172-13 busca la protección integral de datos personales asentados en archivos, registros y bancos de datos, sean públicos o privados (protección integral de los datos personales asentados en archivos, registros públicos, bancos de datos u otros medios técnicos de tratamiento de datos destinados a dar informes, sean estos públicos o privados).
> - **Consentimiento para cesión:** el tratamiento y la cesión de datos son ilícitos si el titular no dio un consentimiento libre, expreso y consciente, que debe constar por escrito u otro medio equivalente (el titular de los datos no hubiere prestado su consentimiento libre, expreso y consciente, que deberá constar por escrito o por otro medio que permita que se le equipare).
> - **Derechos del titular:** acceso, rectificación y cancelación, esta última con excepciones cuando la ley lo exige o existen razones legítimas de terceros (Derechos del titular de los datos... Acceder a sus datos personales... Rectificarlos si son inexactos o incompletos... Cancelarlos, salvo que se requieran por ley o por razones legítimas de terceros.).
> - **Exclusiones:** los archivos de los organismos de investigación e inteligencia encargados de prevenir y castigar delitos quedan fuera del régimen general (A los archivos de datos personales establecidos por los organismos de investigación y de inteligencia de la República Dominicana encargados de la prevención, persecución y castigo de los crímenes y delitos.).
> - **Registro ante la agencia:** según una versión del texto, el responsable debe comunicar previamente la existencia de sus archivos a la Agencia Dominicana de Protección de Datos (responsable de los archivos de datos personales comunicará previamente la existencia del mismo, sus características generales y su finalidad a la Agencia Dominicana de Protección de Datos.). Esta fuente parece ser un documento del Senado, así que conviene verificar el texto vigente.
> - **Reformas:** hay al menos un proyecto de modificación de la ley analizado en 2018 (Opinión sobre proyecto Ley que modifica la ley 172-13), pero no encontré su estado actual.
>
> Fuentes recomendadas para verificar: el texto oficial publicado en la Gaceta Oficial No. 10737 (15 de diciembre de 2013), y la guía de EY sobre protección de datos en LATAM, que incluye una sección sobre República Dominicana, aunque su contenido no apareció en los resultados. Para transferencias internacionales y encargados del tratamiento habría que consultar directamente el articulado completo de la ley o el reglamento correspondiente.

**Enlaces devueltos:**

1. [RD Ley 172 13%20](https://pwc.com/ia/es/servicios/Regulacion-Legal/RD-Ley-172-13%20.pdf)
2. [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/1700cd03-9087-4c67-9ec5-76ce13c57ea9/download)
3. [ley sobre proteccion datos caracter personal](https://bdi.com.do/media/lx0bzgfe/ley-sobre-proteccion-datos-caracter-personal.pdf)
4. [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/dc76167d-92a5-4fee-859f-9f8b84f2624c/download)
5. [www.bioethics.miami.edu](https://www.bioethics.miami.edu/international/pan-american-bioethics-initiative/latam-privacy/dominican-republic/index.html)
6. [\> Leyes \> Ley 172-13 sobre Protección de Datos Personales](https://phlaw.com/es/ley-172-13-sobre-proteccion-de-datos-personales/)
7. [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/445f26e6-9f59-465b-9a0a-280de564f5be/download)
8. [Ley 172-13 sobre Protección de Datos Personales](https://phlaw.com/ley-172-13-sobre-proteccion-de-datos-personales/)
9. [La legislación dominicana sobre protección de datos personales: principios, consentimiento y el proceso de habeas data](https://do.vlex.com/vid/legislacion-dominicana-proteccion-datos-916588345)
10. [EL CONGRESO NACIONAL](https://drlawyer.com/espanol/leyes/ley-172-13-sobre-proteccion-de-datos-de-caracter-personal/)
11. [www.refworld.org](https://www.refworld.org/sites/default/files/2025-01/14871.pdf)
12. [ey guia consulta rapida proteccion de datos personales latam 2024](https://www.ey.com/content/dam/ey-unified-site/ey-com/latam/insights/law/documents/ey-guia-consulta-rapida-proteccion-de-datos-personales-latam-2024.pdf)
13. [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/4216761e-6d12-48ed-ad4e-f8261b427c85/download)
14. [memoriahistorica.senadord.gob.do](https://memoriahistorica.senadord.gob.do/bitstreams/c6b9cd0e-5bbf-4e97-a6c6-ac1fc7069725/download)
15. [PROTECCIÓN DE DATOS PERSONALES, BURÓS DE INFORMACIÓN CREDITICIA Y RESPONSABILIDAD CIVIL](https://do.vlex.com/vid/proteccion-datos-personales-buros-839612147)
16. [ey guia consulta rapida proteccion de datos personales latam 2025](https://www.ey.com/content/dam/ey-unified-site/ey-com/latam/insights/law/documents/ey-guia-consulta-rapida-proteccion-de-datos-personales-latam-2025.pdf)

---

## Búsqueda 24

**Consulta:** `CloudEvents specification 1.0.2 CNCF graduated JSON format required attributes id source specversion type`

**Hora:** 2026-12-20 19:19:31 UTC · **Enlaces:** 17 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 (proyecto graduado de la CNCF y atributos obligatorios). Las dos cosas se confirmaron el 21-12-2026 en las [copias de CloudEvents](api-platform/evidencias/README.md)

**Resumen automático del buscador** (copia literal):

> The search turned up good support for the core points, though most of the required-attribute detail comes from secondary sources rather than the official 1.0.2 text.
>
> - **Graduation:** CloudEvents is hosted by the CNCF, moved from sandbox to incubator, and was graduated on Jan 25, 2024. A repository README gives the same date.
> - **Required attributes:** A third-party API schema that says it aligns with v1.0.2 lists id, source, specversion, type as the required context attributes, with datacontenttype, dataschema, subject, and time as optional. The schema also says producers must ensure that the source and id combination is unique for each distinct event.
> - **specversion:** The same schema constrains specversion to the value 1.0 for the current stable release.
> - **JSON format:** The v1.0.2 JSON format spec maps the type, specversion, source, subject, and id attributes to JSON strings, and all required attributes and non-omitted optional attributes become members of the JSON object.
> - **Version caveat:** Some results were work-in-progress mirrors labeled 1.0.2-wip, and one tutorial's sample used "1.0.2" as the specversion value. That contradicts the stable-release constraint, so treat it as an error in that example.
>
> I did not reach the official v1.0.2 spec text directly. The required-attribute list should be confirmed at https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md before it is relied on.

**Enlaces devueltos:**

1. [github.com](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)
2. [raw.githubusercontent.com](https://raw.githubusercontent.com/cloudevents/spec/6eb8b9f4bfe92a332ad93dda56090f917e44602d/spec.md)
3. [github.com](https://github.com/cloudevents/spec/blob/v0.3/spec.md)
4. [json format](https://github.com/cloudevents/spec/blob/main/cloudevents/formats/json-format.md)
5. [# CloudEvents](https://opentelemetry.io/docs/specs/semconv/registry/attributes/cloudevents/index.md)
6. [json format](https://github.com/cloudevents/spec/blob/70823088e52b393b4251abd1ab03b6cfa233d427/json-format.md)
7. [github.com](https://github.com/cloudevents/spec)
8. [spec 1](https://github.com/dret/spec-1)
9. [github.com](https://github.com/cloudevents/spec/blob/a12b6b618916c89bfa5595fc76732f07f89219b5/spec.md)
10. [what is cloudevents](https://github.com/iamgbsmith/til/blob/master/integration/what-is-cloudevents.md)
11. [Events · Schema](https://apis.io/schemas/events/events-cloudevent/)
12. [Top Related Projects](https://best-of-web.builder.io/library/cloudevents/spec)
13. [# CloudEvents](https://cdn.jsdelivr.net/gh/cloudevents/spec@main/README.md)
14. [raw.githubusercontent.com](https://raw.githubusercontent.com/cloudevents/spec/main/cloudevents/spec.md)
15. [raw.githubusercontent.com](https://raw.githubusercontent.com/cloudevents/spec/v0.3/spec.md)
16. [# Semantic conventions for CloudEvents spans](https://opentelemetry.io/docs/specs/semconv/cloudevents/cloudevents-spans/index.md)
17. [cloud events schema](https://github.com/linux-china/cloud-events-java-api/blob/master/cloud-events-schema.json)

---

## Búsqueda 25

**Consulta:** `Shopify webhook X-Shopify-Hmac-Sha256 verify base64 HMAC; GraphQL Admin API calculated query cost leaky bucket 1000 points restore rate`

**Hora:** 2026-12-20 19:19:51 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8; [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify)

**Resumen automático del buscador** (copia literal):

> The search covered only the webhook half of your query. It returned nothing on the GraphQL cost or leaky-bucket question, so that part is unanswered.
>
> **Webhook HMAC verification:**
> - Shopify's docs say each HTTPS delivery carries a base64-encoded HMAC signature, generated with your app's client secret and the raw request body. Verify this signature before processing to confirm the delivery came from Shopify.
> - The usual pattern is an HMAC-SHA256 digest of the raw body, encoded as base64 and compared to the header value. Shopify's example uses Node's `digest('base64')` on the raw body (crypto.createHmac('sha256', appClientSecret).update(req.body).digest('base64')).
> - The common failure is parsing the body before hashing, or using hex output. One developer write-up notes the header is base64, not hex, and the body must be the unparsed raw bytes (The signature is base64 — not hex).
> - Shopify also provides a delivery ID you can use to detect duplicates, via the X-Shopify-Webhook-Id header.
>
> **Not covered:** The GraphQL Admin API calculated query cost, the 1000-point leaky bucket, and the restore rate. These need a separate search, and I'd recommend checking Shopify's GraphQL rate-limit documentation directly for the current figures.

**Enlaces devueltos:**

1. [Verify Shopify webhooks](https://hookdeck.com/webhooks/shopify/verify)
2. [# Verify Shopify webhooks](https://hookdeck.com/webhooks/shopify/verify.md)
3. [verify deliveries](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries)
4. [shopify.dev](https://shopify.dev/docs/apps/webhooks/configuration/https%5C)
5. [shopify.dev](https://shopify.dev/docs/apps/build/webhooks/subscribe/https)
6. [shopify.dev](https://shopify.dev/apps/webhooks/configuration/https)
7. [verify deliveries](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries.md)
8. [# Shopify HMAC Verification](https://community.shopify.dev/t/shopify-hmac-verification/19654.md)
9. [Deliver webhooks through HTTPS](https://shopify.dev/apps/webhooks/https)
10. [App failing hmac verification for webhook](https://community.shopify.com/t/app-failing-hmac-verification-for-webhook/331634/1)
11. [# Hmac doesn't match (python)](https://community.shopify.dev/t/hmac-doesnt-match-python/11525.md)
12. [DEV Community](https://dev.to/prateek32177/why-shopify-webhook-hmac-verification-keeps-failing-33ch)
13. [DEV Community](https://dev.to/masadashraf/how-to-verify-shopify-webhooks-correctly-and-stop-getting-it-wrong-1mbm)
14. [shopify-sdk 1.0.0](https://docs.rs/crate/shopify-sdk/latest/source/src/auth/oauth/hmac.rs)
15. [docs.rs](https://docs.rs/shopify_api/0.8.2/src/shopify_api/webhooks/verify.rs.html)
16. [community.shopify.com](https://community.shopify.com/c/Shopify-APIs-SDKs/Webhook-verification-hmac-problems/m-p/589636/highlight/true)
17. [community.shopify.com](https://community.shopify.com/c/shopify-apis-and-sdks/verifying-shopify-webhooks-for-public-apps/m-p/1076273)
18. [HMAC Webhook Verification Failing - Need Technical Assistance](https://community.shopify.dev/t/hmac-webhook-verification-failing-need-technical-assistance/18871)
19. [github.com](https://gist.github.com/jamiemtdwyer/1750512a364707de9c77ed359d049bf3)

---

## Búsqueda 26

**Consulta:** `Xero webhooks x-xero-signature HMACSHA256 intent to receive validation events batched`

**Hora:** 2026-12-20 19:19:52 UTC · **Enlaces:** 19 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 8 y adición 6

**Resumen automático del buscador** (copia literal):

> The search turned up consistent third-party descriptions of Xero's signature and validation scheme, but no official Xero documentation.
>
> - **Signature:** Xero signs the raw request body with HMAC-SHA256 using the app's webhook signing key, base64-encodes the result, and sends it in the `x-xero-signature` header. Several sources agree on this, including an AsyncAPI description that calls it a base64-encoded HMAC-SHA256 of the raw request body. Your code must hash the raw bytes before any JSON parsing, and the sources recommend a constant-time comparison.
> - **Intent to Receive (ITR):** Xero sends a series of POSTs to your URL, and the endpoint must answer 200 for correctly signed requests and 401 for incorrectly signed ones. One forum post quotes that rule directly (the receiving url must respond with status: 200 Ok for all correctly signed payloads and respond with status: 401 Unauthorized for all incorrectly signed payloads). A MuleSoft write-up reports that Xero will respond with 3 incorrect HTTP 401 and one correct HTTP 200 on the first attempt. Treat that as one developer's observation, not a documented guarantee.
> - **Batching:** Payloads contain an array of events, and the Hookdeck guide describes them as batched events; retries with backoff. Each event carries fields such as the resource URL, resource ID, event type, category, and tenant ID.
> - **Caveats:** The Hookdeck guide is written by a vendor that sells a webhook gateway, so it has a commercial interest. Community forum threads report that validation often fails because of wrong status codes or response bodies, and the header name is case-insensitive.
>
> For authoritative details, check Xero's developer docs on configuring your server and webhook overview.

**Enlaces devueltos:**

1. [# Guide to Xero Webhooks: Features and Best Practices](https://hookdeck.com/webhooks/platforms/guide-to-xero-webhooks-features-and-best-practices.md)
2. [Gareth Wilson Gareth Wilson](https://hookdeck.com/webhooks/platforms/guide-to-xero-webhooks-features-and-best-practices)
3. [Setting up Xero's intent to recieve workflow for webhooks](https://community.retool.com/t/setting-up-xeros-intent-to-recieve-workflow-for-webhooks/61033)
4. [Xero webhook: Intent to receive](https://forum.bubble.io/t/xero-webhook-intent-to-receive/202483)
5. [# Validate Webhooks from external party for Workflows](https://community.hubspot.com/t/validate-webhooks-from-external-party-for-workflows/132914.md)
6. [gist.github.com](https://gist.github.com/constantm/3ad8d31fd8fc2e1f00eff1246fd591ba)
7. [github.com](https://gist.github.com/wzul/bef65257e4f9142298cda7d0f1d5fb00)
8. [# Xero Webhooks](https://hookdeck.com/webhooks/skills/xero-webhooks.md)
9. [Validate Webhooks from external party for Workflows](https://community.hubspot.com/t/validate-webhooks-from-external-party-for-workflows/132914)
10. [Help setting up a Mendix app to consume Xero webhook events](https://community.mendix.com/link/spaces/integrations/questions/145947)
11. [Webhook Xero: Intent to receive](https://forum.bubble.io/t/webhook-xero-intent-to-receive/227206)
12. [How to Set Up Xero Webhooks: Quick Integration Guide](https://coefficient.io/xero-api/xero-webhooks)
13. [XERO Webhook Signature Validation in MuleSoft](https://medium.com/cloudwerx/xero-webhook-signature-validation-in-mulesoft-24ca977a3c9a)
14. [Event Handling](https://docs.wise.com/api-docs/features/webhooks-notifications/event-handling)
15. [Xero · AsyncAPI Specification](https://apis.io/asyncapis/xero/xero-webhooks-asyncapi/)
16. [receive xero webhook](https://developer.sku.io/docs/api/receive-xero-webhook)
17. [Receive Xero Webhook](https://developer.sku.io/docs/api/post-domain-api-webhooks-xero-instanceuuid)
18. [From xero-webhooks](https://www.claudepluginhub.com/skills/hookdeck-xero-webhooks-skills-xero-webhooks/xero-webhooks)
19. [github.com](https://gist.github.com/rjaus/2dd34906cfa6fac9c5a0181404d14850)

---

## Búsqueda 27

**Consulta:** `Stripe API versioning Stripe-Version header monthly releases twice yearly major acacia basil; thin events event destinations v2`

**Hora:** 2026-12-20 19:19:53 UTC · **Enlaces:** 15 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Stripe); [cambios](api-platform/02-cambios-y-justificacion.md), adición 5

**Resumen automático del buscador** (copia literal):

> The search covered the header and versioning model but not the "twice yearly" cadence or thin events and event destinations v2.
>
> - **Header:** Stripe selects an API version for each request from the `Stripe-Version` header if set, otherwise from the SDK's pinned version, otherwise from the account's default version. The `Stripe-Version` header on the request, if you set one. The API version pinned by your server-side SDK, if you use an SDK. If your API requests don't specify an API version with the Stripe-Version header, Stripe uses your account's default API version.
> - **Monthly releases:** Starting with the 2024-09-30.acacia release, Stripe follows a new API release process where new API versions are released monthly with no breaking changes.
> - **Major releases:** Major releases such as Acacia include changes that aren't backward-compatible with previous releases. Upgrading to a new major release can require updates to existing code. The results don't confirm a twice-yearly cadence for these.
> - **SDKs:** Each SDK version uses the API version that is current at the time of its release to make API requests. A major SDK update can coincide with a monthly API update when breaking changes need shipping, per a major SDK version update coincide with a monthly API version update when the SDKs need to ship a breaking change.
> - **Current version:** The docs list 2026-09-30.endive as current. An upgrade guide example uses 2026-11-18.endive, which is newer, so the cached pages may be inconsistent. Check the live changelog before relying on either.
> - **Webhooks and events:** Event payloads follow the account default version at the time the event occurred, and webhook endpoints can also pin their own API version. If an endpoint has an explicit version, Stripe always sends events to that endpoint using that version.
>
> Not covered: thin events and event destinations (v2). A follow-up search would be needed for those.

**Enlaces devueltos:**

1. [docs.stripe.com](https://docs.stripe.com/api/versioning.md)
2. [APIs as infrastructure: future-proofing Stripe with versioning](https://stripe.com/jp/blog/api-versioning)
3. [# How API versioning works](https://docs.stripe.com/api-versions)
4. [APIs as infrastructure: future-proofing Stripe with versioning](https://stripe.com/cn/blog/api-versioning)
5. [docs.stripe.com](https://docs.stripe.com/api/versioning?lang=curl)
6. [APIs as infrastructure: future-proofing Stripe with versioning](https://stripe.com/fr/blog/api-versioning)
7. [# Versioning](https://docs.stripe.com/api/versioning?lang=dotnet)
8. [APIs as infrastructure: future-proofing Stripe with versioning](https://stripe.com/se/blog/api-versioning)
9. [APIs as infrastructure: future-proofing Stripe with versioning](https://stripe.com/it/blog/api-versioning)
10. [docs.stripe.com](https://docs.stripe.com/docs/libraries/versioning)
11. [# Stripe versioning and support policy](https://docs.stripe.com/sdks/versioning.md)
12. [docs.stripe.com](https://docs.stripe.com/sdks/versioning)
13. [docs.stripe.com](https://docs.stripe.com/api/versioning)
14. [# Upgrade your integration](https://docs.stripe.com/upgrades)
15. [docs.stripe.com](https://docs.stripe.com/sdks/versioning?lang=ruby)

---

## Búsqueda 28

**Consulta:** `oasdiff breaking changes OpenAPI CI; Spectral OpenAPI linting ruleset; SDK generation Stainless Speakeasy Fern OpenAPI Generator comparison`

**Hora:** 2026-12-20 19:19:54 UTC · **Enlaces:** 18 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 6 (oasdiff y Spectral); [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md). La comparación de generadores de SDK no se cita. El comando `oasdiff breaking --fail-on ERR` se confirmó el 21-12-2026 en la [documentación de oasdiff](api-platform/evidencias/terceros/oasdiff/BREAKING-CHANGES.md)

**Resumen automático del buscador** (copia literal):

> The search returned results only on the first topic, oasdiff in CI. I ran one search as instructed, so the Spectral and SDK generator comparison results are missing.
>
> **oasdiff in CI**
> - oasdiff is a command-line tool and Go package for comparing OpenAPI specs. Its `breaking` subcommand reports only the incompatible changes, and it detects over 100 kinds of them. (Source: tufin/oasdiff BREAKING-CHANGES.md; repo README)
> - For gating, a common pattern is `oasdiff breaking base-openapi.yaml openapi.yaml --fail-on ERR`, which exits non-zero on error-level changes. Severity tiers are ERR, WARN, and INFO. (Source: DEV Community / Apidog guide)
> - The CI job needs the base branch's spec as well as the PR's, so the checkout must include full history (`fetch-depth: 0`). (Source: Apidog guide)
> - Intentional breaks can be allowed through an ignore config file. (Source: tufin/oasdiff BREAKING-CHANGES.md)
> - Output comes in text, JSON, YAML, Markdown, and HTML, and a Docker image (`tufin/oasdiff`) is available for CI without a Go toolchain. (Source: tessl.io openapi-contract-diff)
>
> **Not covered by this search**
> - Spectral OpenAPI linting rulesets.
> - Comparison of Stainless, Speakeasy, Fern, and OpenAPI Generator for SDK generation.
>
> I can run separate searches on those two topics if you want them.

**Enlaces devueltos:**

1. [BREAKING CHANGES](https://github.com/tufin/oasdiff/blob/v1.10.16/BREAKING-CHANGES.md)
2. [DEV Community](https://dev.to/hassann/how-to-diff-openapi-specs-and-block-breaking-changes-in-ci-3a4p)
3. [chapter 4](https://www.manning.com/preview/automating-api-delivery/chapter-4)
4. [github.com](https://github.com/tibulca/oasdiff)
5. [Add oasdiff breaking change detection#1](https://github.com/oasdiff/demo/pull/1)
6. [www.github.com](https://www.github.com/Tufin/oasdiff)
7. [github.com](https://github.com/TuFin/oasdiff)
8. [github.com](https://github.com/shani-lavii/oasdiff)
9. [How to Diff OpenAPI Specs and Block Breaking Changes in CI](https://apidog.com/blog/openapi-diff/)
10. [Using oasdiff to Detect Breaking Changes in APIs](https://nordicapis.com/using-oasdiff-to-detect-breaking-changes-in-apis/)
11. [OpenAPI仕様の差分を比較し、CIで破壊的変更をブロックする方法](https://apidog.com/jp/blog/openapi-diff)
12. [\> ## Documentation Index](https://docs.coderabbit.ai/tools/oasdiff.md)
13. [nordicapis.com](https://nordicapis.com/?p=19076)
14. [docs.coderabbit.ai](https://docs.coderabbit.ai/tools/oasdiff)
15. [tessl.io](https://tessl.io/registry/testland/openapi-contract-diff/files)
16. [Como Comparar Especificações OpenAPI e Bloquear Quebras na CI](https://apidog.com/pt/blog/openapi-diff/)
17. [tessl.io](https://tessl.io/registry/testland/openapi-contract-diff/1.1.9/files)
18. [Cara Membandingkan Spesifikasi OpenAPI dan Mencegah Perubahan yang Merusak di CI](https://apidog.com/id/blog/openapi-diff/)

---

## Búsqueda 29

**Consulta:** `AWS WAF rate-based rule custom aggregation key header; Amazon API Gateway usage plans API keys throttling quotas not for authorization`

**Hora:** 2026-12-20 19:19:55 UTC · **Enlaces:** 34 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 1; [ADR-0033](../arquitectura/adr/0033-virtex-api-platform.md)

**Resumen automático del buscador** (copia literal):

> Both searches returned relevant official AWS documentation.
>
> **AWS WAF rate-based rules with a header key:** Custom aggregation keys let a rule count requests by something other than the default IP address. One option is a header's value: the value of a header in the request serves as an aggregate key, and each distinct value creates its own aggregation instance. A request missing any component of the aggregation keys is skipped by the rule. All of the request components that you specify in the aggregation key must be present in a web request for the request to be evaluated or rate limited by the rule. AWS also warns about header-based keys: headers can be handled inconsistently by proxies and they can be modified to bypass inspection. AWS's security blog describes pairing an IP address with a custom header such as Authorization in two rules, with separate limits for each. It also notes that JWTs are not decrypted by AWS WAF, and AWS WAF only aggregates requests with the same token.
>
> **API Gateway usage plans and API keys:** The documentation is clear that these are not an authorization mechanism. Don't use API keys for authentication or authorization to control access to your APIs. The same page says usage plan throttling and quotas are not hard limits, and are applied on a best-effort basis. AWS also advises against relying on them for cost control or access blocking, and suggests Amazon Budgets to monitor costs and Amazon WAF to manage API requests. Throttling is applied in a fixed order: per-client or per-method throttling limits set for an API stage in a usage plan come first, followed by AWS Regional throttling.
>
> The two services serve different purposes. Usage plans meter and throttle per-key traffic on a best-effort basis, while WAF rate-based rules are the documented option for blocking or rate-limiting abusive requests at the edge.

**Enlaces devueltos:**

1. [RateBasedStatementCustomKey - AWS WAFV2](https://docs.aws.amazon.com/es_es/waf/latest/APIReference/API_RateBasedStatementCustomKey.html)
2. [Rate-based rule aggregation options and keys](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html)
3. [API RateBasedStatementCustomKey](https://docs.aws.amazon.com/es_es/waf/latest/APIReference/API_RateBasedStatementCustomKey.md)
4. [API RateBasedStatementCustomKey](https://docs.aws.amazon.com/ja_jp/waf/latest/APIReference/API_RateBasedStatementCustomKey.md)
5. [API RateBasedStatementCustomKey](https://docs.aws.amazon.com/waf/latest/APIReference/API_RateBasedStatementCustomKey.md)
6. [aws properties wafv2 rulegroup ratebasedstatementcustomkey](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-properties-wafv2-rulegroup-ratebasedstatementcustomkey.html)
7. [View a markdown version of this page](https://docs.aws.amazon.com/he_il/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html)
8. [AWS::WAFv2::WebACL RateBasedStatementCustomKey - AWS CloudFormation](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-properties-wafv2-webacl-ratebasedstatementcustomkey.html)
9. [waf rule statement type rate based aggregation options](https://docs.aws.amazon.com/en_us/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html)
10. [waf rule statement type rate based aggregation options](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.md)
11. [RateLimitHeader - AWS WAFV2](https://docs.aws.amazon.com/waf/latest/APIReference/API_RateLimitHeader.html)
12. [AWS Security Blog](https://aws.amazon.com/ko/blogs/security/discover-the-benefits-of-aws-waf-advanced-rate-based-rules/)
13. [AWS Security Blog](https://aws.amazon.com/blogs/security/discover-the-benefits-of-aws-waf-advanced-rate-based-rules)
14. [Show / Hide Table of Contents](https://docs.aws.amazon.com/cdk/api/v2/dotnet/api/Amazon.CDK.AWS.WAFv2.CfnWebACL.RateBasedStatementCustomKeyProperty.html)
15. [interface RateBasedStatementCustomKeyProperty](https://docs.aws.amazon.com/ja_jp/cdk/api/v2/docs/aws-cdk-lib.aws_wafv2.CfnWebACL.RateBasedStatementCustomKeyProperty.html)
16. [waf rate based example limit asn](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rate-based-example-limit-asn.html)
17. [AWS News Blog](https://aws.amazon.com/de/blogs/aws/new-usage-plans-for-amazon-api-gateway/)
18. [Usage plans and API keys for REST APIs in API Gateway - Amazon API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html)
19. [api gateway api usage plans](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.md)
20. [AWS News Blog](https://aws.amazon.com/jp/blogs/aws/new-usage-plans-for-amazon-api-gateway/)
21. [AWS News Blog](https://aws.amazon.com/blogs/aws/new-usage-plans-for-amazon-api-gateway)
22. [View a markdown version of this page](https://docs.amazonaws.cn/en_us/apigateway/latest/developerguide/api-gateway-api-usage-plans.html)
23. [Create, configure, and test usage plans with the API Gateway console - Amazon API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-create-usage-plans-with-console.html)
24. [View a markdown version of this page](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-create-usage-plans.html)
25. [Create, configure, and test usage plans using the API Gateway CLI and REST API](https://docs.amazonaws.cn/en_us/apigateway/latest/developerguide/api-gateway-create-usage-plans-with-rest-api.html)
26. [View a markdown version of this page](https://docs.aws.amazon.com/he_il/apigateway/latest/developerguide/api-gateway-create-usage-plans.html)
27. [Amazon API Gateway UsagePlans](https://www.infoq.com/news/2016/08/Amazon-API-Gateway-UsagePlans/)
28. [Throttle requests to your REST APIs for better throughput in API Gateway](https://docs.aws.amazon.com/en_en/apigateway/latest/developerguide/api-gateway-request-throttling.html)
29. [API Gateway での REST API の使用量プランと API キー - Amazon API Gateway](https://docs.aws.amazon.com/ja_jp/apigateway/latest/developerguide/api-gateway-api-usage-plans.html)
30. [api gateway create usage plans](https://docs.amazonaws.cn/en_us/apigateway/latest/developerguide/api-gateway-create-usage-plans.md)
31. [Amazon API Gateway Usage Plans Now Support Method Level Throttling](https://aws.amazon.com/about-aws/whats-new/2018/07/api-gateway-usage-plans-support-method-level-throttling)
32. [Maintain a usage plan for REST APIs in API Gateway - Amazon API Gateway](https://docs.aws.amazon.com/us_en/apigateway/latest/developerguide/api-gateway-usage-plan-manage-usage.html)
33. [Introducing Amazon API Gateway Usage Plans](https://aws.amazon.com/about-aws/whats-new/2016/08/introducing-amazon-api-gateway-usage-plans)
34. [api gateway create usage plans](https://docs.aws.amazon.com/he_il/apigateway/latest/developerguide/api-gateway-create-usage-plans.md)

---

## Búsqueda 30

**Consulta:** `RFC 9457 Problem Details for HTTP APIs obsoletes RFC 7807 application/problem+json type title status detail instance`

**Hora:** 2026-12-20 19:19:56 UTC · **Enlaces:** 20 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 5

**Resumen automático del buscador** (copia literal):

> RFC 9457, "Problem Details for HTTP APIs," was published in July 2023 and obsoletes RFC 7807. Its authors are M. Nottingham, E. Wilde, and S. Dalal, and it is a Standards Track document. It is a product of the IETF and represents the consensus of the IETF community.
>
> The document defines a "problem detail" that carries machine-readable error information in HTTP response content, so that APIs don't need to invent new error formats. The datatracker lists its status as Proposed Standard with RFC 7807 as the obsoleted document.
>
> The search results confirmed the metadata, the obsoletes relationship, and the abstract. They did not return the full definitions of the type, title, status, detail, and instance members or the application/problem+json media type. The results only showed that a section on "type" exists (index 18-7) and that an "instance" member appears in an example. For those definitions, check the RFC text directly at rfc-editor.org/rfc/rfc9457.

**Enlaces devueltos:**

1. [rfc-editor.org](https://rfc-editor.org/info/rfc9457)
2. [RFC 9457 Problem Details for HTTP APIs July 2023](https://rfc-editor.org/rfc/rfc9457.html)
3. [RFC 9457 Problem Details for HTTP APIs July 2023](https://www.rfc-editor.org/rfc/rfc9457.html?format=txt)
4. [www.rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9457.txt)
5. [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457%5C)
6. [datatracker.ietf.org](https://datatracker.ietf.org/doc/rfc9457/)
7. [RFC 9457 Problem Details for HTTP APIs July 2023](https://www.ietf.org/ietf-ftp/rfc/rfc9457.html)
8. [RFC 9457 Problem Details for HTTP APIs July 2023](https://datatracker.ietf.org/doc/html/rfc9457)
9. [\<?xml version='1.0' encoding='utf-8'?\>](https://www.rfc-editor.org/rfc/rfc9457.xml)
10. [Problem Details for HTTP APIs](https://datatracker.ietf.org/doc/rfc9457/history/)
11. [Problem Details for HTTP APIs](https://www.iana.org/go/draft-ietf-httpapi-rfc7807bis-07)
12. [\[httpapi\] RFC 9457 on Problem Details for HTTP APIs](https://mailarchive.ietf.org/arch/msg/httpapi/AkqT4O7tPw8FT_zzMmT69JM4Z-E/)
13. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-rfc7807bis/06/)
14. [draft ietf httpapi rfc7807bis 07](https://datatracker.ietf.org/doc/draft-ietf-httpapi-rfc7807bis-07)
15. [\[httpapi\] FW: RFC 9457 on Problem Details for HTTP APIs](https://mailarchive.ietf.org/arch/msg/httpapi/DucluZoiJL0Q_8tdCbj_t_GZ_Y0/)
16. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-rfc7807bis/04/)
17. [datatracker.ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-rfc7807bis/00/)
18. [ftp.kaist.ac.kr](https://ftp.kaist.ac.kr/rfc/rfc9457.pdf)
19. [ietf.org](https://datatracker.ietf.org/doc/draft-ietf-httpapi-rfc7807bis/01/)
20. [Internet-Draft Problem Details for HTTP APIs September 2022](https://www.ietf.org/archive/id/draft-ietf-httpapi-rfc7807bis-04.html)

---

## Búsqueda 31

**Consulta:** `Stripe thin events v2 event destinations fetch related object instead of snapshot payload`

**Hora:** 2026-12-20 19:20:07 UTC · **Enlaces:** 17 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), adición 5 (los eventos finos de Stripe)

**Resumen automático del buscador** (copia literal):

> Stripe's docs describe the thin-event pattern you're asking about: the event destination delivers a small notification, and your code fetches the current object afterward.
>
> - **Thin vs. snapshot:** Stripe's guide says thin events are lightweight notifications, while snapshot events carry a point-in-time copy of the related resource (thin events send a notification with the event type and resource ID; snapshot events send the full Event object with a point-in-time snapshot).
> - **Fetching the related object:** The thin payload includes a reference to the related object, and the docs say to use it to get the latest state (use the related_object.url to get the latest version of the resource associated with the event). The v2 events reference says the related object ID in the payload can be used to fetch the API resource (to fetch the API resource of the object associated with the event).
> - **Fetching the full event:** Stripe's guidance is to retrieve the full event object through the v2 Events API when you need more detail (retrieve the event object for additional data about the event). Its migration guide shows calling `stripe.v2.core.events.retrieve(thinNotification.id)` and then fetching the related object, such as a customer, with the v1 API (Fetch full event details; then fetch the related object if needed).
> - **Why not use the payload object:** Stripe warns that the object in an event payload may be stale by processing time, and recommends fetching the latest object from the API (the object definition in the event payload might be outdated by the time you process the event; fetch the latest object from the API or retrieve the complete event from v2/events).
> - **Destination setup:** Event destinations accept both thin and snapshot events (Event destinations support receiving thin events and snapshot events). When creating a destination, the API version field applies only to snapshot events and should not be given for thin events (For snapshot events only, the Stripe API version used to render event objects; do not provide this for thin events).
> - **Availability caveat:** The event-destinations page notes that thin events for API v1 resources are in private preview, so check current availability for v1 resources before relying on them (Thin events for API v1 resources are available in private preview).

**Enlaces devueltos:**

1. [docs.stripe.com](https://docs.stripe.com/api/v2/core/events)
2. [event types](https://docs.stripe.com/api/v2/core/event-destinations/event-types)
3. [event destinations](https://docs.stripe.com/event-destinations.md)
4. [event destinations](https://edge-docs.stripe.com/event-destinations)
5. [event destinations](https://docs.stripe.com/event-destinations)
6. [docs.stripe.com](https://docs.stripe.com/api/v2/events)
7. [event types](https://docs.stripe.com/api/v2/core/events/event-types)
8. [Retrieve an Event object v2](https://docs.stripe.com/api/v2/events/retrieve)
9. [event types](https://docs.stripe.com/api/v2/events/event-types.md)
10. [# How events work](https://docs.stripe.com/events/how-events-work.md)
11. [# The Event Destination object](https://docs.stripe.com/api/v2/core/event-destinations/object.md)
12. [event types](https://docs.stripe.com/api/v2/core/accounts/event-types)
13. [# Migrate from snapshot events to thin events](https://docs.stripe.com/webhooks/migrate-snapshot-to-thin-events.md)
14. [# The Event Destination object](https://docs.stripe.com/api/v2/core/event_destinations/object)
15. [# Create an Event Destination](https://docs.stripe.com/api/v2/event-destinations/create)
16. [event destinations](https://docs.stripe.com/api/v2/core/event-destinations)
17. [File: \_event.py](https://sources.debian.org/src/python-stripe/12.0.0-1/stripe/v2/_event.py)

---

## Búsqueda 32

**Consulta:** `Shopify GraphQL Admin API rate limits calculated query cost bucket size restore rate points per second`

**Hora:** 2026-12-20 19:20:07 UTC · **Enlaces:** 18 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Shopify)

**Resumen automático del buscador** (copia literal):

> Shopify's GraphQL Admin API throttles by calculated query cost, not request count. Under the leaky bucket model, the cost is estimated before the query runs, and the bucket is refunded the gap once the actual cost is known. Each query is capped at 1,000 points, and the bucket size and restore rate depend on plan and API.
>
> - **Requested vs. actual cost:** Requested cost comes from static analysis before execution. Actual cost is measured during execution and can be lower, for example when a connection returns fewer edges than requested (The requested query cost is calculated before executing the query using static analysis. The actual query cost is calculated while we execute the query.).
> - **Per-query cap:** A single query can't exceed 1,000 points, regardless of plan. This is checked against the requested cost before execution (A single query may not exceed a cost of 1,000 points, regardless of plan limits. This limit is enforced before a query is executed based on the query's requested cost.).
> - **Bucket and restore rate:** Each app and store pair gets its own bucket, and the size and restore rate vary by plan (Each combination of app and store is given a bucket size and restore rate based on API and plan tier.). Third-party sources give 1,000 points with 50 points/sec for standard plans and 2,000 points with 100 points/sec for Plus (Standard (Basic, Shopify, Advanced) 1,000 points 50 points/sec; Shopify Plus 2,000 points 100 points/sec). The official limits table lists GraphQL Admin restore rates of 100, 200, 1,000, and 2,000 points/second across tiers, but the snippet doesn't include column headers. I couldn't confirm the mapping from the search results, so check the official page for the exact figures.
> - **Bursts vs. average:** Because the quota refills continuously, short bursts are fine as long as the average cost stays under the restore rate (Limits are enforced with a leaky bucket: your quota refills continuously, so short bursts are fine as long as your average cost stays under the restore rate.).
> - **Measuring cost:** The response includes cost metadata, and adding the X-GraphQL-Cost-Include-Fields: true header returns per-field cost detail. One community guide also recommends checking the throttle status to see how many points remain before sending a query.
> - **Large data pulls:** Bulk operations avoid the per-query cap and the per-query rate limit (To query and fetch large amounts of data, you should use bulk operations instead of single queries. Bulk operations are designed for handling large amounts of data, and they don't have the max cost limits or rate limits that single queries have.).

**Enlaces devueltos:**

1. [rate limits](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits.md)
2. [Graph QL Admin API rate limits](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits)
3. [Shopify API limits](https://shopify.dev/docs/api/usage/limits)
4. [Shopify API limits](https://shopify.dev/api/usage/rate-limits)
5. [Shopify API limits](https://shopify.dev/api/usage/limits)
6. [shopify.dev](https://shopify.dev/docs/api/usage/limits.md)
7. [Shopify API limits](https://shopify.dev/concepts/about-apis/rate-limits)
8. [Shopify API limits](https://shopify.dev/docs/api/usage/rate-limits)
9. [Hi there !\[\]()](https://community.shopify.com/t/api-rate-limits-question/232461/2)
10. [DEV Community](https://dev.to/masadashraf/how-shopifys-graphql-rate-limits-actually-work-and-how-to-stop-getting-429d-3bnb)
11. [rate limits](https://www.shopify.com/au/partners/blog/rate-limits)
12. [rate limiting graphql apis calculating query complexity](https://shopify.engineering/rate-limiting-graphql-apis-calculating-query-complexity)
13. [Canges in costs of requests to the GraphQL Admin API](https://community.shopify.com/t/canges-in-costs-of-requests-to-the-graphql-admin-api/304282)
14. [Can anyone explain the API rate limiting factors?](https://community.shopify.com/t/api-rate-limits-question/232461)
15. [Unexpectedly Low GraphQL Query Cost in Shopify Admin API: Seeking Clarification](https://community.shopify.dev/t/unexpectedly-low-graphql-query-cost-in-shopify-admin-api-seeking-clarification/23101)
16. [Code Assist MCP for Shopify](https://cdn.cdata.com/help/FON/mcp/pg_performanceingraphql.htm)
17. [DEV Community](https://dev.to/masadashraf/shopify-graphql-query-cost-optimization-stop-burning-api-points-2m7c)
18. [SSIS Components for Shopify](https://cdn.cdata.com/help/FON/rssis/pg_performanceingraphql.htm)

---

## Búsqueda 33

**Consulta:** `SDK generation from OpenAPI Stainless Speakeasy Fern OpenAPI Generator which companies use generated SDKs`

**Hora:** 2026-12-20 19:20:08 UTC · **Enlaces:** 19 · **Dónde se usa:** No se cita: los datos vienen de comparaciones de los propios proveedores, sin una fuente independiente

**Resumen automático del buscador** (copia literal):

> Search results name a few companies, but most of the evidence comes from the vendors' own comparison posts, so treat those claims with caution.
>
> - **Stainless:** TechCrunch's 2024 coverage links the company to SDKs for OpenAI, Anthropic, and Meta. The article says companies pay between $250 a month and $30,000 a year for multiple SDKs spanning multiple programming languages. One vendor page says Stainless is founded in 2021 and has strong adoption from AI companies. Another vendor page describes a wind-down-related migration, which I could not verify further.
> - **Fern:** Fern's own blog names Square, Auth0, and ElevenLabs as customers. Fern was acquired by Postman in January 2026, according to a Speakeasy comparison.
> - **Speakeasy:** The results do not name specific customers. A Speakeasy comparison says it is OpenAPI-native and supports SDK generation in ten languages.
> - **OpenAPI Generator:** It is a long-standing open-source project, per TechCrunch. The results name no companies that use it.
> - **APIMatic:** The results name no customers.
>
> On the bigger picture, the Speakeasy comparison notes that only Speakeasy and OpenAPI Generator support fully air-gapped SDK generation. It also says Stainless, Fern, and APIMatic all require connectivity to vendor-hosted services.
>
> The search did not turn up a neutral, independent list of companies using these tools. Most of the customer claims come from vendors promoting themselves, so verify them directly on each vendor's site or in their public case studies.

**Enlaces devueltos:**

1. [comparison sdk generators openapi](https://speakeasy.com/blog/comparison-sdk-generators-openapi)
2. [stainless is helping openai anthropic and others build sdks for their apis](https://techcrunch.com/2024/04/24/stainless-is-helping-openai-anthropic-and-others-build-sdks-for-their-apis)
3. [dev.to](https://dev.to/stainless)
4. [stainless alternatives](https://workos.com/blog/stainless-alternatives.md)
5. [stainless helps build sdks for openai anthropic and meta](https://techcrunch.com/2024/12/10/stainless-helps-build-sdks-for-openai-anthropic-and-meta/?guccounter=1)
6. [\<?xml version="1.0" encoding="UTF-8"?\>](https://dev.to/feed/andy_tate_)
7. [DEV Community](https://dev.to/andy_tate_/generating-building-the-openai-sdk-with-stainless-speakeasy-32nb)
8. [stainless helps build sdks for openai anthropic and meta](https://techcrunch.com/2024/12/10/stainless-helps-build-sdks-for-openai-anthropic-and-meta/?rand=23331)
9. [openapi code generation enterprise](https://buildwithfern.com/post/openapi-code-generation-enterprise)
10. [stainless helps build sdks for openai anthropic and meta](https://techcrunch.com/2024/12/10/stainless-helps-build-sdks-for-openai-anthropic-and-meta)
11. [stainless pricing alternatives](https://buildwithfern.com/post/stainless-pricing-alternatives)
12. [fern vs stainless sdk generator](https://buildwithfern.com/post/fern-vs-stainless-sdk-generator.md)
13. [Speakeasy Logo](https://www.speakeasy.com/blog/choosing-an-sdk-vendor)
14. [alternatives competitors](https://cbinsights.com/company/stainless-1/alternatives-competitors)
15. [Speakeasy's SDK Generator Comparison](https://www.streetinsider.com/PRNewswire/Speakeasys+SDK+Generator+Comparison/26336000.html)
16. [www.stainless.com](https://www.stainless.com/docs/compare/)
17. [speakeasy vs fern](https://speakeasy.com/blog/speakeasy-vs-fern)
18. [speakeasy reviews pricing alternatives](https://buildwithfern.com/post/speakeasy-reviews-pricing-alternatives.md)
19. [speakeasy reviews pricing alternatives](https://buildwithfern.com/post/speakeasy-reviews-pricing-alternatives)

---

## Búsqueda 34

**Consulta:** `software ERP punto de venta República Dominicana API integraciones tienda en línea facturación electrónica e-CF proveedor`

**Hora:** 2026-12-20 19:20:09 UTC · **Enlaces:** 14 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila «Sistemas en RD»)

**Resumen automático del buscador** (copia literal):

> Encontré varias opciones en República Dominicana, aunque la búsqueda no halló información concreta sobre APIs ni integraciones con tiendas en línea.
>
> **Opciones encontradas:**
> - **Odoo con módulos dominicanos:** Hay módulos de e-CF para Odoo. Uno de ellos es de Nexprint, que conecta Odoo con la DGII a través de GAE Digital. Existe también una versión para el punto de venta, con tickets térmicos con el QR de la DGII. Además, la dominicana SOFTEJ indica que cuenta con más de 50 módulos desarrollados y adaptados a la legislación de República Dominicana.
> - **Alegra POS:** Ofrece e-CF y sincronización con la DGII. Sus planes van desde USD$25/mes para emprendedores, y según la propia empresa, la facturación electrónica es gratuita en todos los planes.
> - **Facturapp:** Se presenta como el sistema de facturación electrónica y punto de venta pensado para colmados, ferreterías, farmacias, restaurantes, boutiques.
>
> **Marco legal:** La DGII indica que un emisor puede adquirir el software a través de un proveedor de software de facturación electrónica certificado por Impuestos Internos, en lugar de desarrollarlo internamente. Las fuentes no coinciden sobre la ley aplicable: la DGII cita la Ley no. 32-23 de Facturación Electrónica, mientras que un blog de Alegra menciona la Ley 51-23. Conviene verificar la referencia vigente antes de decidir.
>
> **Lo que falta:** Ninguna fuente confirma si estos proveedores ofrecen API pública ni conectores nativos con tiendas en línea como Shopify o WooCommerce. Para esa parte, habría que consultar directamente la documentación de cada proveedor o hacer una búsqueda específica. Además, los artículos de Alegra son material de marketing, así que conviene contrastarlos con la lista oficial de proveedores certificados de la DGII.

**Enlaces devueltos:**

1. [nexprint l10n do pos ecf](https://apps.odoo.com/apps/modules/18.0/nexprint_l10n_do_pos_ecf)
2. [nexprint l10n do pos ecf](https://apps.odoo.com/apps/modules/17.0/nexprint_l10n_do_pos_ecf)
3. [nexprint l10n do pos ecf](https://apps.odoo.com/apps/modules/19.0/nexprint_l10n_do_pos_ecf)
4. [Ir al contenido](https://www.odoo.com/es/partners/softej-srl-28669955)
5. [Перейти к содержимому](https://www.odoo.com/ru_RU/partners/softej-srl-28669955)
6. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/sistema-erp-para-empresas/)
7. [Ir al contenido](https://www.odoo.com/es_ES/partners/softej-srl-28669955)
8. [Zum Inhalt springen](https://www.odoo.com/de_DE/partners/softej-srl-28669955)
9. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/sistema-para-ferreteria/)
10. [Passa al contenuto](https://www.odoo.com/it_IT/partners/softej-srl-28669955)
11. [nexprint l10n do ecf](https://apps.odoo.com/apps/modules/17.0/nexprint_l10n_do_ecf)
12. [dgii.gov.do](https://dgii.gov.do/publicacionesOficiales/bibliotecaVirtual/contribuyentes/facturacion/Documents/Facturaci%C3%B3n%20Electr%C3%B3nica/FacturacionElectronicaRD.pdf)
13. [www.softwareadvice.co.uk](https://www.softwareadvice.co.uk/software/789070/Facturapp)
14. [¿Eres empresario? Suscríbete a nuestro newsletter y permanece actualizado 💻 🚀](https://blog.alegra.com/republica-dominicana/punto-de-venta/)

---

## Búsqueda 35

**Consulta:** `Zoho Books API rate limit per organization per day by plan 100 requests per minute`

**Hora:** 2026-12-20 19:20:10 UTC · **Enlaces:** 14 · **Dónde se usa:** [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Zoho Books)

**Resumen automático del buscador** (copia literal):

> The search confirms the 100-per-minute limit and gives daily caps by plan, though the sources are mostly Zoho's own pages.
>
> **Per minute:** Zoho's v4 introduction says you can make 100 requests per minute per organization. The v3 docs say an HTTP 429 error is returned when requests per minute per organization exceed 100 (An error with HTTP status code 429 will be returned if the number of requests per minute per organization exceeds 100.).
>
> **Per day, by plan:** Zoho's FAQ says the daily allowance depends on the Zoho Books subscription plan. The listed caps are:
> - Free: 1,000 calls/day
> - Standard: 2,000 calls/day
> - Professional: 5,000 calls/day
> - Premium, Elite, and Ultimate: 10,000 calls/day
>
> These figures come from the regional FAQ pages (e.g., the .com FAQ in index 7 and 8, and the .sa page in index 2), which agree with each other.
>
> **Other limits:** Zoho also enforces a concurrent-call limit that varies by plan; the docs list Free Plan - 5 concurrent calls as one example. Higher daily limits can be requested from support, which can increase the limit from the backend based on your requirement.
>
> The results did not include the concurrent limits for the paid plans, so I can't confirm those.

**Enlaces devueltos:**

1. [per day api limit](https://www.zoho.com/om/books/kb/automation/per-day-api-limit.md)
2. [per day api limit](https://www.zoho.com/sa/books/kb/automation/per-day-api-limit.md)
3. [per day api limit](https://www.zoho.com/qa/books/kb/automation/per-day-api-limit.md)
4. [www.zoho.com](https://www.zoho.com/books/api)
5. [www.zoho.com](https://www.zoho.com/books/api/v3/)
6. [www.zoho.com](https://www.zoho.com/books/api/v4/introduction/)
7. [Zoho books logo FAQ](https://www.zoho.com/books/kb/automation/per-day-api-limit.html)
8. [Zoho books logo FAQ](https://www.zoho.com/en-sg/books/kb/automation/per-day-api-limit.html)
9. [per day api limit](https://www.zoho.com/de-de/books/kb/automation/per-day-api-limit.md)
10. [## Documentation Index](https://zstatic.zohostatic.com/books/kb/automation/per-day-api-limit.md)
11. [## Documentation Index](https://zstatic.zohostatic.com/de-de/books/kb/automation/per-day-api-limit.md)
12. [Is it possible to increase the daily limit of API calls?](https://www.zoho.com/books/kb/automation/increase-daily-limit-api.html)
13. [Zoho books logo FAQ](https://www.zoho.com/en-ng/books/kb/automation/increase-daily-limit-api.html)
14. [increase daily limit api](https://www.zoho.com/es-mx/books/kb/automation/increase-daily-limit-api.md)

---

## Búsqueda 36

**Consulta:** `Xero API granular scopes new apps 2026 accounting.transactions deprecated`

**Hora:** 2026-12-20 19:31:46 UTC · **Enlaces:** 17 · **Dónde se usa:** [cambios](api-platform/02-cambios-y-justificacion.md), cambio 7 (los alcances granulares de Xero); [análisis](api-platform/03-analisis-inicial.md), sección 3 (fila Xero)

**Resumen automático del buscador** (copia literal):

> Yes, the search confirms the change. Xero is replacing the broad `accounting.transactions` and `accounting.reports.read` scopes with granular ones, and the timeline depends on when your app was created.
>
> - **Apps created on or after 2 March 2026:** Xero's changelog says these already use granular scopes, and the broad scopes are not available to them at all. Broad scopes for the Accounting API are being replaced by granular scopes. Apps created on or after 2 March 2026 already use granular scopes.
> - **Replacement mapping:** `accounting.transactions` splits into `accounting.invoices`, `accounting.payments`, `accounting.banktransactions`, and `accounting.manualjournals` (per the Xero changelog). The reports scope is replaced by individual report scopes, such as `accounting.reports.aged.read` for aged payables and receivables by contact (per Apideck's summary).
> - **Existing apps:** Xero's FAQ says these will have until September 2027 to move from broad scopes to granular scopes, however, we recommend updating as soon as possible. The changelog gives 13 September 2027 as the date. Granular scopes became available to existing apps from April 2026, and Apideck reports that granular scopes are not applied to existing tokens automatically.
> - **Custom Connections:** These follow a separate timeline. Per Xero's custom integration FAQ, connections created from 29 April 2026 use new granular scopes, which don't include journal access.
>
> Two caveats. The most detailed scope-mapping and transition coverage comes from third-party vendors (Apideck, Xeroom, CData) rather than Xero itself, so check Xero's developer changelog and scope reference before relying on exact scope names. Also, the sources I found do not establish whether `accounting.transactions` has been formally deprecated in the sense of being removed. Its status is "being replaced" with a 2027 migration deadline for existing apps.

**Enlaces devueltos:**

1. [Granular Scopes](https://developer.xero.com/faq/granular-scopes)
2. [Xero Scopes: What Changed and What It Means for Your Integration](https://www.apideck.com/blog/xero-scopes)
3. [xero scopes](https://www.apideck.com/blog/xero-scopes.md)
4. [xero scopes](https://radar.apideck.com/blog/xero-scopes.md)
5. [Xero: Connecting a new app (created after March 2, 2026)](https://help.apideck.com/en/articles/8647746)
6. [Changes to the API](https://developer.xero.com/changelog)
7. [# Xero — Accounting API: configuration](https://developers.apideck.com/apis/accounting/xero/configuration)
8. [IT Brief Australia - Technology news for CIOs & IT decision-makers](https://itbrief.com.au/story/xero-expands-developer-tools-with-new-webhook-events)
9. [Changes to Xero Accounting API Scopes](https://support.databuzz.com.au/article/741-changes-to-xero-accounting-api-scopes)
10. [Xero in 2026 and what's coming in 2027: AI, APIs and community](https://www.accountantsdaily.com.au/technology/23192-xero-in-2026-and-whats-coming-in-2027-ai-apis-and-community)
11. [ai built accounting integrations maintenance](https://www.apideck.com/blog/ai-built-accounting-integrations-maintenance.md)
12. [The Embedded Finance Index is live: 6,292 companies and 1,383 providers, mapped across the stack. Explore the Index →](https://www.apideck.com/blog/ai-built-accounting-integrations-maintenance)
13. [Add Granular Scopes to Xero Web App](https://support.fivetran.com/hc/en-us/community/posts/40628574936087-Add-Granular-Scopes-to-Xero-Web-App)
14. [Custom Integration](https://developer.xero.com/faq/custom-integration)
15. [Xeroom Version 3.2.9 – Release Notes 14th March, 2026](https://xeroom.freshdesk.com/support/solutions/articles/77000594624-xeroom-version-3-2-9-release-notes-14th-march-2026)
16. [pg changelog](https://cdn.cdata.com/help/DXN/mcp/pg_changelog.htm)
17. [Xero Integration issues following Xero change to granular scope](https://community.activepieces.com/t/xero-integration-issues-following-xero-change-to-granular-scope/12135)
