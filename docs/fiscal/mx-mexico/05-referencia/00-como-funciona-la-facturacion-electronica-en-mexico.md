# Cómo funciona la facturación electrónica en México (SAT – CFDI 4.0)

> Especificaciones exactas en `01-estandar-anexo20/`, `02-xsd/` y `03-catalogos/`.

## Modelo
- Autoridad: **SAT** (Servicio de Administración Tributaria).
- Documento: **CFDI** (Comprobante Fiscal Digital por Internet), versión **4.0** vigente.
- Formato: **XML** con el estándar del **Anexo 20**. Firma con el **CSD** (Certificado de Sello Digital) del emisor.
- **Timbrado obligatorio por un PAC** (Proveedor Autorizado de Certificación): el PAC valida, asigna el **Timbre Fiscal Digital** (UUID/folio fiscal) y el sello del SAT. El emisor NO envía directo al SAT.

## Componentes técnicos (`02-xsd/`)
| Archivo | Rol |
|---|---|
| `cfdv40.xsd` | Esquema raíz CFDI 4.0 |
| `tdCFDI.xsd` | Tipos de datos |
| `catCFDI.xsd` | Catálogos (esquema) |
| `TimbreFiscalDigitalv11.xsd` | Complemento de timbrado del PAC |
| `complementos/Pagos20.xsd` | Complemento de Recepción de Pagos 2.0 |
| `complementos/nomina12.xsd` | Complemento de Nómina 1.2 |

> Otros complementos (Carta Porte, Comercio Exterior, etc.) se añaden según el giro; descargar del SAT cuando se requieran.

## Catálogos y estándar
- `01-estandar-anexo20/Anexo20_2022_estandar.pdf` — estándar técnico oficial (DOF 2022).
- `03-catalogos/catCFDI_V_4_20261204.xls` — **catálogos CFDI 4.0** (actualizados 04/12/2026): c_UsoCFDI, c_RegimenFiscal, c_FormaPago, c_MetodoPago, c_ClaveProdServ, c_ClaveUnidad, c_Impuesto, c_ObjetoImp, c_CodigoPostal, etc.
- `04-guias/` — **Guía de llenado del CFDI** (Anexo 20), guía CFDI global, guía CFDI DPA.
- `05-referencia/` — preguntas frecuentes, **Matriz de errores** del timbrado.

## Tipos de CFDI
Ingreso (factura), Egreso (nota de crédito), Traslado, Nómina, Pago (complemento de pagos). Hay **cancelación con acuse** (flujo de solicitud/aceptación desde 2022).

## A implementar
Generador XML CFDI 4.0, sellado con CSD, **integración con un PAC** para timbrado (UUID), validación XSD + reglas del Anexo 20, catálogos del SAT, complementos (Pagos 2.0, Nómina 1.2), representación impresa con QR y cadena original del complemento de certificación, flujo de cancelación.

## Diferencia clave
México NO es validación directa con la autoridad: el **PAC** es obligatorio como intermediario de timbrado.
