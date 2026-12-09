# Cómo funciona la facturación electrónica en Argentina (ARCA, ex-AFIP)

> Manuales del desarrollador en `01-manuales-desarrollador/`.

## Modelo
- Autoridad: **ARCA** (Agencia de Recaudación y Control Aduanero; antes **AFIP**).
- A diferencia de los demás países, Argentina **NO define un XML de documento fiscal**: la factura se autoriza vía **Web Service SOAP** enviando los datos del comprobante y recibiendo un **CAE** (Código de Autorización Electrónico) + su fecha de vencimiento.
- El contribuyente arma su propia representación (PDF) con los datos + CAE + **código QR** (RG 4892).
- Autenticación: **WSAA** (Web Service de Autenticación y Autorización) con certificado X.509 → ticket de acceso (TA) para consumir los WS de negocio.

## Web services principales (`02-web-services/` doc en manuales)
| WS | Uso |
|---|---|
| **WSFEv1** | Factura Electrónica mercado interno (RG 4291) — comprobantes A/B/C/M |
| WSFEX | Factura de Exportación |
| WSBFE | Bonos fiscales |
| WSMTXCA | Factura con detalle (ítems) |
| WSAA | Autenticación (ticket de acceso) |

## Tipos de comprobante
Factura **A** (responsables inscriptos), **B** (consumidor final/exento), **C** (monotributo), **M** (sujetos observados), **E** (exportación); notas de crédito/débito A/B/C/E.

## Documentación (`01-manuales-desarrollador/`)
- **Manual del Desarrollador WSFEv1 – RG 4291** (estructura de request/response, métodos `FECAESolicitar`, `FECompUltimoAutorizado`, `FEParamGet*`).
- **Manual del Desarrollador ARCA – COMPG v4.0**.
- **WSFEv1 – COMPG** (especificación detallada, ~166 pág).

## Ciclo
1. Autenticar en **WSAA** (firmar TRA con certificado) → **TA**.
2. Obtener último comprobante autorizado (`FECompUltimoAutorizado`).
3. Solicitar CAE (`FECAESolicitar`) con los datos del comprobante.
4. Recibir **CAE** + vencimiento; emitir PDF con CAE y **QR**.
- Endpoints: homologación `wswhomo.afip.gov.ar`, producción `servicios1.afip.gov.ar`.

## A implementar
Cliente **WSAA** (firma CMS del TRA, cache del TA), cliente **WSFEv1** (SOAP), numeración por punto de venta, generación de PDF + QR AFIP/ARCA, parámetros (`FEParamGetTiposCbte`, alícuotas IVA, monedas).
