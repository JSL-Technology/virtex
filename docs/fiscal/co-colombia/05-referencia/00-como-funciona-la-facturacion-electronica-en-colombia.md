# Cómo funciona la facturación electrónica en Colombia (DIAN)

> Contexto para el desarrollo del SaaS. Especificaciones exactas en los anexos técnicos y la Caja de Herramientas descargados aquí.

## Modelo general
- Autoridad: **DIAN** (Dirección de Impuestos y Aduanas Nacionales).
- Modelo: **Factura Electrónica de Venta con validación previa** — el documento se envía a la DIAN **antes** de entregarse al adquirente; la DIAN lo valida y devuelve un *ApplicationResponse*.
- Estándar técnico: **XML UBL 2.1** (extensiones DIAN) firmado con **XAdES-EPES**.
- Identificador único: **CUFE** (Código Único de Factura Electrónica) para facturas; **CUDE** para notas y documento soporte. Se calcula con SHA-384 sobre campos clave + clave técnica.
- **Código QR** y representación gráfica (PDF) obligatorios.

## Documentos electrónicos del sistema
| Documento | Descripción |
|---|---|
| Factura Electrónica de Venta | Venta de bienes/servicios (equivale a B01/E31 de RD) |
| Nota Crédito / Nota Débito | Ajustes (referencian la factura) |
| Documento Equivalente Electrónico (DEE) | Tiquete POS, boleta, etc. (Anexo Técnico DEE v1.0) |
| Documento Soporte en adquisiciones a no obligados a facturar | Compras a quien no factura |
| Instrumentos electrónicos / RADIAN | Registro de la factura como **título valor** (factoring) |
| Nómina Electrónica | Documento soporte de pago de nómina (anexo propio, no incluido aquí) |

## Normativa clave (carpeta `03-marco-legal/`)
- **Resolución 000042 de 2020** — base del sistema de facturación electrónica.
- **Resolución 000165 de 2023** — vigente; adopta **Anexo Técnico FEV v1.9** y **Anexo Técnico DEE v1.0**.
- **Circular 000001 de 2019**.

## Documentación técnica (carpetas `01-anexos-tecnicos/`, `02-xsd/`)
- **Anexo Técnico Factura Electrónica de Venta v1.9** (reglas de generación, validación, CUFE, campos).
- **Anexo Técnico Documento Equivalente Electrónico v1.0**.
- **Anexo Técnico Resolución 000012 de 2021**.
- **Caja de Herramientas FE v1.9 (v2026-2)** extraída en `02-xsd/caja_extraida/`:
  - `XSD/` — 23 esquemas UBL 2.1 + maindoc DIAN (Invoice, CreditNote, DebitNote, ApplicationResponse, AttachedDocument…).
  - `.gc` (genericode) — 36 **listas de valores** oficiales (tipos de documento, impuestos, municipios, unidades, formas de pago…).
  - `.sch` (Schematron) — 7 archivos de **reglas de validación** (las mismas que aplica la DIAN).
  - `.xsl`, `.xml` de muestra, utilidades `.jar` y scripts.
- Guías en `05-referencia/`: Consumo de Web Services, Instructivo RADIAN, Consulta de Eventos RADIAN, ABECÉ.

## Qué implementar en el SaaS (Colombia)
1. Generador XML **UBL 2.1** con extensiones DIAN (SignatureProvider, DianExtensions).
2. Cálculo de **CUFE/CUDE** (SHA-384) y **QR**.
3. Firma **XAdES-EPES** con certificado de firma digital.
4. Validación local contra **XSD + Schematron** antes de enviar.
5. Cliente **SOAP (WS-Security)** a los web services DIAN: `SendBillSync`, `GetStatus`, `SendTestSetAsync` (habilitación), etc.
6. Consumo de **listas de valores** (.gc) para catálogos.
7. Representación gráfica (PDF) con QR.
8. Rango de numeración autorizado por la DIAN (resolución de numeración + clave técnica).
9. Registro en **RADIAN** si se opera factoring.

## Diferencia clave vs RD
- RD (e-CF): formato **propio de la DGII** (XSD nacionales), validación post/async con TrackID.
- Colombia: estándar internacional **UBL 2.1**, validación **previa síncrona**, identificador **CUFE** vía hash.
