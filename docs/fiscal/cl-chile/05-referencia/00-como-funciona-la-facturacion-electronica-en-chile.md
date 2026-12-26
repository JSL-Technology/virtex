# Cómo funciona la facturación electrónica en Chile (SII – DTE)

> Esquemas en `02-xsd/`, instructivo en `03-instructivos/`.

## Modelo
- Autoridad: **SII** (Servicio de Impuestos Internos).
- Documento: **DTE** (Documento Tributario Electrónico). Formato: **XML propio del SII** (no UBL), firma **XML-DSig**.
- Modelo con **folios CAF**: el emisor solicita al SII un **CAF** (Código de Autorización de Folios) que autoriza rangos de folios por tipo de documento; cada DTE se firma y se timbra con el CAF (**TED** – Timbre Electrónico).
- Envío de **EnvioDTE** al SII; respuesta de aceptación/rechazo. Intercambio directo emisor↔receptor también (acuse, aceptación/reclamo).

## Tipos de DTE (códigos SII)
| Código | Documento |
|---|---|
| 33 | Factura Electrónica |
| 34 | Factura Exenta Electrónica |
| 39 | Boleta Electrónica |
| 43 | Liquidación-Factura Electrónica |
| 46 | Factura de Compra Electrónica |
| 52 | Guía de Despacho Electrónica |
| 56 | Nota de Débito Electrónica |
| 61 | Nota de Crédito Electrónica |
| 110/111/112 | Factura/Nota de Exportación |

## Esquemas (`02-xsd/schema_dte_extraido/`)
- `EnvioDTE_v10.xsd` — esquema raíz del envío (incluye los demás).
- `DTE_v10.xsd` — estructura del documento.
- `SiiTypes_v10.xsd` — tipos de datos.
- `xmldsignature_v10.xsd` — firma electrónica.

## Documentación
- `03-instructivos/Instructivo_Tecnico_Factura_Electronica.pdf` — instructivo técnico oficial del SII.
- Formato DTE vigente **v2.5 (feb-2026)**. (Boletas electrónicas y Consumo de Folios usan esquemas adicionales del SII; descargar si se implementa boleta.)

## Ciclo
1. Solicitar **CAF** por tipo de documento (rango de folios).
2. Generar DTE XML + **TED** (timbre con el CAF) + firma XML-DSig del documento.
3. Firmar el **EnvioDTE** (carátula) y enviar al SII (upload/Web Service).
4. Consultar estado; gestionar **acuse de recibo** y **aceptación/reclamo** del receptor (Ley 19.983 / registro de compras y ventas).
5. Representación impresa con **PDF417** (timbre).

## A implementar
Gestión de CAF/folios, generador DTE, cálculo del TED y PDF417, firma XML-DSig (documento + envío), cliente de envío SII, intercambio y acuse, libro de compras/ventas (RCV).
