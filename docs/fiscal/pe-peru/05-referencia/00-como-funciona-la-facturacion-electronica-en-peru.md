# Cómo funciona la facturación electrónica en Perú (SUNAT – SEE)

> Guías oficiales en `01-guias-ubl/`, esquemas en `02-xsd/`. **Nota de descarga:** el portal `cpe.sunat.gob.pe` bloquea descargas automatizadas (anti-bot); las guías se obtuvieron vía Wayback Machine y los XSD canónicos UBL 2.1 desde OASIS. Catálogos de códigos: ver sección final.

## Modelo
- Autoridad: **SUNAT**. Sistema: **SEE** (Sistema de Emisión Electrónica), modalidades: SEE-Del contribuyente, SEE-SOL (portal), SEE-OSE y SEE-Facturador.
- Formato: **XML UBL 2.1** (OASIS) con extensiones SUNAT (`UBLExtensions`), firma **digital enveloped (XML-DSig)** dentro del `ext:ExtensionContent`.
- Validación: la SUNAT (o un **OSE** – Operador de Servicios Electrónicos) valida y devuelve el **CDR** (Constancia de Recepción): ACEPTADO / RECHAZADO / OBSERVADO.

## Documentos del SEE
Factura, Boleta de Venta, Nota de Crédito, Nota de Débito, Comprobante de Retención, Comprobante de Percepción, Guía de Remisión, Recibo por Honorarios, Resumen Diario (de boletas), Comunicación de Baja.

## Guías oficiales (`01-guias-ubl/`)
- **Guía XML Factura UBL 2.1**, **Boleta**, **Nota de Crédito**, **Nota de Débito**.
- **Manual del Programador** (web services: envío, consulta de CDR, estado).

## Esquemas (`02-xsd/ubl-2.1-oasis/`)
Perú usa los **maindoc OASIS UBL 2.1** sin alterar el modelo base:
- `maindoc/`: `UBL-Invoice-2.1.xsd` (factura/boleta), `UBL-CreditNote-2.1.xsd`, `UBL-DebitNote-2.1.xsd`.
- `common/`: componentes agregados/básicos, firma, tipos de dato, XAdES.
> Resumen Diario, Baja, Retención y Percepción usan esquemas SUNAT propios (`SummaryDocuments`, `VoidedDocuments`, `Retention`, `Perception`) definidos en las guías.

## Ciclo
1. XML UBL 2.1 con `UBLExtensions` + firma XML-DSig.
2. Empaquetar en ZIP con nomenclatura `RUC-TIPO-SERIE-CORRELATIVO.xml`.
3. Enviar al WS SUNAT/OSE → obtener **CDR** (ZIP con `ApplicationResponse`).
4. Representación impresa con **código QR** y hash.
- Endpoints: beta `e-beta.sunat.gob.pe`, producción `e-factura.sunat.gob.pe` (y el OSE respectivo).

## Catálogos de códigos (`04-catalogos/`)
**Catálogos SUNAT – Anexo N.º 8** descargados de `sunat.gob.pe/legislacion` (RS 117-2017 y 318-2017), + Anexo 1 (campos de la factura): tipo de documento (01 factura, 03 boleta, 07 NC, 08 ND…), tipo de moneda (ISO 4217), unidad de medida (UN/ECE Rec. 20), tipos de tributo (IGV 1000, ISC, etc.), código de leyenda, etc. (El muro anti-bot afecta solo a `cpe.sunat.gob.pe`, no al sitio legislativo.)

## A implementar
Generador UBL 2.1 + extensiones SUNAT, firma XML-DSig, empaquetado ZIP, cliente SOAP SUNAT/OSE, lectura de CDR, QR, catálogos SUNAT.
