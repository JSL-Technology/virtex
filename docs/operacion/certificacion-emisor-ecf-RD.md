# Certificación de un emisor e-CF en República Dominicana: qué se puede probar en cada ambiente

Esta guía recoge dos decisiones de la auditoría del 13-dic-2026 (`docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD/INFORME.md`):

- **A-04:** en CerteCF no hay Directorio de receptores.
- **A-07:** el momento de la entrega al comprador.

Es para quien acompaña a una empresa en la certificación ante la DGII.

## 1. Los tres ambientes

| Ambiente | En el producto | Para qué sirve | Entrega al comprador electrónico |
|---|---|---|---|
| **TesteCF** (pre-certificación) | `TEST` | Probar sin tocar el set de certificación | **Sí**: la DGII publica el Directorio |
| **CerteCF** (certificación) | `CERTIFICATION` | Las pruebas del proceso de certificación | **No**: ver el apartado 2 |
| **eCF** (producción) | `PRODUCTION` | Documentos con efecto legal | **Sí** |

El ambiente se cambia en **Configuración › Comprobantes fiscales**, en la tarjeta de la autoridad tributaria. El cambio pide volver a autenticarse, y para pasar a producción hay que confirmarlo (F-01).

## 2. CerteCF no publica el Directorio de receptores (A-04)

La *Descripción Técnica de Servicios DGII* documenta la «Consulta Directorio de Servicios» para TesteCF y para producción, pero **no da URL para CerteCF**. En `dgii-endpoints.ts` el campo `directory` vale `null` en CerteCF, salvo que se fije un host propio, como un simulador.

**Consecuencias:**

- En CerteCF, cada entrega al comprador queda en `SKIPPED` con el motivo `einvoicing.delivery.directory_unavailable`. No es un fallo: es lo que la DGII publica.
- El ambiente declara su limitación en el contrato del mercado: `environmentLimitations` en `markets/do/einvoicing.ts`.
  - La API la devuelve en `GET /einvoicing/regime/environment` como `limitations`.
  - La tarjeta de la autoridad la muestra mientras la empresa está en ese ambiente (`einvoicing.do.certification_no_directory`).
- **El flujo emisor→receptor se prueba en TesteCF o en producción.** Si la DGII publica el Directorio en CerteCF, basta con dar la URL en `dgii-endpoints.ts` y quitar la limitación de `markets/do/einvoicing.ts`. *No verificado (NV):* la DGII no ha confirmado si lo publicará.

## 3. La entrega espera la aceptación de la DGII (A-07)

El Informe Técnico e-CF (§8) sitúa la entrega al receptor después del Track ID. El producto entrega **cuando la DGII acepta** el e-CF (`ACCEPTED` o `ACCEPTED_WITH_OBSERVATIONS`). La decisión es deliberada:

- La aprobación comercial (ACECF) solo cabe sobre un e-CF que la DGII aceptó. Entregar uno que luego se rechaza obligaría al comprador a deshacer lo que registró.
- La razón completa está en la documentación de la clase `DgiiCounterpartyDeliveryService`.

**Lo que cambió en la remediación (F-04):**

- **Ya no hay ventana de días.** Antes, un e-CF aceptado más de 30 días después de enviarse nunca se entregaba.
- Cada presentación aceptada se marca **una sola vez** (`fiscal_submissions.counterparty_swept_at`) al encolar su entrega.
- El barrido recorre solo las que faltan, con un índice parcial, en lotes de 500 y con `SKIP LOCKED`. Por eso un documento que sigue «En proceso» semanas se entrega en cuanto la DGII lo acepta.

## 4. Lista de comprobación para certificar

1. Pon la empresa en **TesteCF** y emite cada tipo del set, incluida una entrega gratuita E32 si la empresa la usa (F-07).
2. Comprueba en TesteCF que se entrega a un comprador electrónico de prueba y que llega su ARECF.
3. Pasa a **CerteCF** para el set oficial. La tarjeta te avisa de que allí no hay entregas; no es un fallo.
4. Después de la certificación, pasa a **producción**. Desde ese momento cada documento tiene efecto legal.
