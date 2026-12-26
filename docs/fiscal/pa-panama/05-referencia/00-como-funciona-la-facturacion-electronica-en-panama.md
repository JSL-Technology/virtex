# Cómo funciona la facturación electrónica en Panamá (DGI – SFEP)

> Especificación completa en `01-ficha-tecnica/` (Ficha Técnica PAC V1.00, Nov-2024). Marco legal en `03-marco-legal/`.

## Modelo
- Autoridad: **DGI** (Dirección General de Ingresos, Ministerio de Economía y Finanzas).
- Sistema: **SFEP** (Sistema de Facturación Electrónica de Panamá).
- Documento: **Factura Electrónica (FE)** en **XML**; firma electrónica; se genera el **CUFE** (Código Único de Factura Electrónica).
- Dos modalidades de validación:
  - **PAC** (Proveedor de Autorización Calificado): un tercero autorizado valida y autoriza la FE (modelo principal; la ficha descargada es la de PAC).
  - **Facturador gratuito** de la DGI para pequeños contribuyentes.
- Tras autorización se entrega el **CAFE** (Comprobante Auxiliar de Factura Electrónica, representación impresa/PDF con QR).

## Esquemas XML (definidos en la Ficha Técnica)
| Schema | Rol |
|---|---|
| `FE_v1.00.xsd` | Factura Electrónica (nº 23) |
| `xmldsig-core-schema_v1.00.xsd` | Firma XML |
| `feDescFE_v1.00.xsd` | Consulta de facturas por criterio |
| `evAnulaFE_v1.00.xsd` | Evento de anulación de FE |
| `evManifRecep_v1.00.xsd` | Evento de manifestación del receptor |

> **XSD descargados** en `02-xsd/` desde `dgi.mef.gob.pa/_7facturaelectronica/source/` (`Individual.rar` + `Eventos.rar`, públicos): `FE_v1.00.xsd` (factura), catálogos `FE_BienesServicios/UnidadesMedida/incoterms/monedas/paises/ubicaciones`, `ProtAutoFE_v1.00` (protocolo de autorización), `feRecepDGI_v1.00` (recepción), y eventos `evAnulaFE`, `evManifRecep`, `feRecepEventoFeDGI`. Ficha Técnica vigente **V1.00-Abril-2025**.

## Marco legal (`03-marco-legal/`)
Decretos y resoluciones publicados en la **Gaceta Oficial** (29205-A de 2021 y 28460-A de 2018) que crean y regulan el SFEP.

## Ciclo
1. Generar FE XML según `FE_v1.00.xsd` + firma.
2. Enviar al **PAC** → validación y autorización (CUFE).
3. Emitir **CAFE** (PDF con QR) al receptor.
4. Eventos: anulación (`evAnulaFE`), manifestación del receptor (`evManifRecep`).

## A implementar
Generador FE XML, cálculo del CUFE, firma XML, integración con un **PAC** autorizado, generación del CAFE con QR, eventos de anulación/manifestación.
