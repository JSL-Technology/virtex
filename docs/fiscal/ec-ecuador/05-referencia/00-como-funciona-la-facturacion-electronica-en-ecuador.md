# Cómo funciona la facturación electrónica en Ecuador (SRI)

> Especificaciones exactas en `01-ficha-tecnica/` (Ficha Técnica v2.34, jul-2026) y los XSD en `02-xsd/`.

## Modelo
- Autoridad: **SRI** (Servicio de Rentas Internas).
- Esquema vigente: **OFFLINE** — el emisor genera, firma y envía el XML; el SRI responde con **autorización** (número de autorización = la clave de acceso).
- Formato: **XML propio del SRI** (NO UBL), firma **XAdES-BES**.
- **Clave de acceso de 49 dígitos** (fecha, tipo comprobante, RUC, ambiente, serie, secuencial, código numérico, tipo emisión + dígito verificador módulo 11). Es el identificador único.

## Tipos de comprobante y XSD (`02-xsd/`)
| Documento | XSD (versiones) |
|---|---|
| Factura | `factura_V1.0.0 / V1.1.0 / V2.0.0 / V2.1.0` |
| Nota de Crédito | `NotaCredito_V1.0.0 / V1.1.0` |
| Nota de Débito | `NotaDebito_V1.0.0` |
| Comprobante de Retención | `ComprobanteRetencion_V1.0.0 / V2.0.0` |
| Guía de Remisión | `GuiaRemision_V1.0.0 / V1.1.0` |
| Liquidación de Compra | `LiquidacionCompra_V1.0.0 / V1.1.0` |

## Documentación y normativa
- `01-ficha-tecnica/` — **Ficha Técnica Comprobantes Electrónicos Esquema Offline v2.34** (manual, catálogos, especificaciones). Documento maestro.
- `03-marco-legal/` — resoluciones **NAC-DGERCGC…** (obligatoriedad, esquema offline, anulación), Ley y Reglamento de Comercio Electrónico.
- `05-referencia/` — guías de emisión, solicitud de autorización, anulación, factura comercial negociable, preguntas frecuentes.

## Ciclo (offline)
1. Generar XML según XSD + **clave de acceso (49)**.
2. Firmar **XAdES-BES** (certificado de entidad certificadora acreditada, p. ej. Security Data, BCE, ANF).
3. Enviar al WS de **recepción** (`.../comprobantes-electronicos-ws/RecepcionComprobantesOffline`).
4. Consultar **autorización** (`.../AutorizacionComprobantesOffline`): RECIBIDA → AUTORIZADA / NO AUTORIZADA.
5. Entregar XML + **RIDE** (Representación Impresa del Documento Electrónico, PDF).
- Ambientes: pruebas `celcer.sri.gob.ec`, producción `cel.sri.gob.ec`.

## A implementar
Generador XML SRI, cálculo de clave de acceso (módulo 11), firma XAdES-BES, clientes SOAP recepción/autorización, RIDE con clave de acceso y barra/QR, catálogos de la ficha técnica.
