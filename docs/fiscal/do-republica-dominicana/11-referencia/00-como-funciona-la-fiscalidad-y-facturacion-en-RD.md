# Cómo funciona la facturación y la fiscalidad en República Dominicana

> Documento de contexto para el desarrollo del SaaS. Resume el ecosistema fiscal de RD (DGII): comprobantes (NCF/e-CF), ciclo de la factura electrónica, formatos de envío de datos (606/607/608/609/623…), retenciones y obligatoriedad. Las especificaciones exactas (campos, longitudes, validaciones) están en los documentos oficiales descargados en este repositorio.

---

## 1. El concepto central: el Comprobante Fiscal (NCF → e-CF)

En RD **toda factura con validez fiscal lleva un Número de Comprobante Fiscal (NCF)** autorizado por la DGII. Hay dos mundos coexistiendo durante la transición:

- **NCF "serie B" (preimpreso/tradicional):** `B` + 2 dígitos de tipo + 8 de secuencia = **11 caracteres**. Ej.: `B0100000001`.
- **e-NCF "serie E" (electrónico, e-CF):** `E` + 2 dígitos de tipo + 10 de secuencia = **13 caracteres**. Ej.: `E310000000001`.

El e-CF es un **XML firmado digitalmente** que se transmite a la DGII en tiempo real. El NCF serie B es un número que se imprime en la factura física/PDF y se reporta después vía formatos de envío.

### Tabla de equivalencia B ↔ e-CF (tipos de comprobante)

| Serie B | e-CF | Nombre | Uso |
|---|---|---|---|
| B01 | **E31** | Crédito Fiscal | Ventas a empresas que usan el ITBIS como crédito y sustentan costos |
| B02 | **E32** | Consumo | Ventas a consumidor final (sin derecho a crédito) |
| B03 | **E33** | Nota de Débito | Aumenta el valor de un comprobante (cargos, intereses) |
| B04 | **E34** | Nota de Crédito | Devoluciones, descuentos, anulaciones parciales |
| B11 | **E41** | Compras | Compras a personas no registradas / informales |
| B13 | **E43** | Gastos Menores | Gastos menores en efectivo del personal |
| B14 | **E44** | Regímenes Especiales | Zonas francas, turismo, regímenes especiales |
| B15 | **E45** | Gubernamental | Ventas al Estado |
| B16 | **E46** | Exportaciones | Exportación de bienes |
| B17 | **E47** | Pagos al Exterior | Pagos a beneficiarios del exterior |

> `B12` (Registro Único de Ingresos) es el único sin equivalente electrónico. Los 10 tipos e-CF son los que debe implementar el motor fiscal del SaaS.

---

## 2. Ciclo de vida del e-CF (facturación electrónica)

1. **Generación del XML** según el XSD del tipo (e-CF 31…47) → carpeta `05-xsd/`.
2. **Firma digital** con certificado digital (SHA-256, perfil XML-DSig) → ver `02-instructivos/Firmado de e-CF.pdf` y `01-tecnica/Descripcion Tecnica Emisores Electronicos.pdf`.
3. **Autenticación ante la DGII** vía *semilla* firmada:
   - `POST /fe/autenticacion/api/semilla` → devuelve semilla
   - `POST /fe/autenticacion/api/validacioncertificado` → devuelve **token**
4. **Envío del e-CF** a la DGII → responde con un **TrackID**.
5. **Consulta de resultado/estado** por TrackID (Aceptado / Aceptado Condicional / Rechazado / En Proceso).
6. **Representación Impresa** (lo que recibe el cliente): PDF con **código QR** + datos de consulta. No sustituye al XML original → `01-tecnica/Representación Impresa...pdf`.
7. **Mensajes complementarios entre emisor y receptor:**
   - **Acuse de Recibo (ARECF):** confirma recepción técnica del XML.
   - **Aprobación Comercial (ACECF):** el receptor acepta/rechaza comercialmente.
   - **Anulación (ANECF):** anula secuencias e-NCF emitidas.
8. **RFCE (Resumen Factura Consumo Electrónico):** para facturas de **consumo (E32) menores a RD$250,000** se puede enviar un resumen en lugar del detalle completo → `05-xsd/RFCE 32...` y `04-formatos-xml/`.
9. **Contingencia:** si DGII o el emisor no están disponibles, hay un procedimiento de contingencia → `02-instructivos/Instructivo de Contingencia de FE.pdf`.

Las operaciones y endpoints exactos están en `01-tecnica/Descripcion Tecnica Servicios DGII.pdf` y `...Emisores Electronicos.pdf`. Reglas de comportamiento en la integración: `01-tecnica/Estandares de Comportamiento Esperado...pdf` (actualizado 06/11/2026).

---

## 3. Formatos de Envío de Datos (reportes mensuales a la DGII)

Independientemente de si factura con NCF o e-CF, el contribuyente **reporta mensualmente** sus operaciones a la DGII con archivos de texto/Excel con estructura fija. Plantillas e instructivos oficiales en `10-formatos-envio/`.

### Núcleo (lo que todo SaaS fiscal debe generar) — `10-formatos-envio/core/`

| Formato | Qué reporta | Plazo |
|---|---|---|
| **606** | **Compras** de bienes y servicios (con NCF/e-CF del proveedor) | Primeros 15 días del mes siguiente |
| **607** | **Ventas** e ingresos (crédito fiscal, consumo, notas, etc.) | Primeros 15 días del mes siguiente |
| **608** | **Comprobantes anulados** (secuencias NCF/e-NCF anuladas + código de motivo 01–10) | Con el 607 |
| **609** | **Pagos al exterior** (a beneficiarios no residentes + retención ISR) | Mensual |
| **623** | **Retenciones del Estado** | Según aplique |
| **ITBIS** | Formato Excel de envío de datos de ITBIS + manual + instructivo | Mensual (soporta IT-1) |
| **Norma 02-05** | Retenciones de ITBIS a terceros | Mensual |

### Sectoriales / otros — `10-formatos-envio/sectoriales/`

612/613 (divisas), 615 (reembolsos/reclamaciones de seguros), 616, 629 (siniestros de vehículos), 641/642/643/647/648/649, 644/645 (compra/venta de combustible), 650/651/IC-1 (minería), 656, DIOR, Validador de Entidad Financiera. Son específicos de ciertos sectores; se incluyen para cobertura completa pero no son necesarios para la mayoría de los contribuyentes.

> Las declaraciones juradas que se alimentan de estos formatos (**IT-1** ITBIS mensual, **IR-1/IR-2** renta, **IR-17** otras retenciones, **IR-3**) se presentan en la **Oficina Virtual**; el SaaS normalmente las *prepara* a partir de 606/607/608/609.

---

## 4. Retenciones (ITBIS e ISR)

- **ITBIS:** ciertas operaciones obligan a retener parte del ITBIS (p. ej. servicios profesionales, pagos del Estado). Normas: `07-marco-legal/NormaGeneral06-18`, `09-normativa-complementaria/NormaGeneral02-05...`.
- **Norma 02-26 (2026):** exceptúa ciertas retenciones de ITBIS a **emisores electrónicos** (incentivo a la FE). → `09-normativa-complementaria/NormaGeneral02-26...`. No elimina todas las retenciones; aplicar con sus condiciones.
- **ISR:** retenciones en la fuente (asalariados, honorarios, pagos al exterior vía 609).

El motor de cuentas por pagar/cobrar del SaaS debe parametrizar tasas y tipos de retención por tipo de operación.

---

## 5. Obligatoriedad de la factura electrónica (Ley 32-23)

La Ley 32-23 y el Decreto 587-24 establecen el calendario escalonado por tamaño de contribuyente:

- **Grandes contribuyentes nacionales:** ya obligados (avisos 08-23/08-24/25-25).
- **Grandes locales y medianos:** obligados (aviso 14-26).
- **Pequeños, micro y no clasificados:** la fecha original (15/11/2026) fue revisada. **Aviso DGII del 30/11/2026:** los plazos definitivos para colmados, pymes, micro y no clasificados se anunciarán en el **primer trimestre de 2027**. No tratar los calendarios previos como definitivos para estos grupos.

Avisos completos del calendario en `07-marco-legal/` (24-19 … 14-26).

---

## 6. Ser PROVEEDOR de servicios de FE (objetivo comercial del SaaS)

Para vender el SaaS a terceros como proveedor autorizado (Norma 10-21 → `07-marco-legal/NormaGeneral10-21...`):

**Requisitos clave:** RNC con actividad de software; ser emisor electrónico certificado; **≥3 contribuyentes certificados exitosamente** con tu solución; estar al día fiscalmente; bitácora/trazabilidad; respaldo y recuperación; página web institucional; **FI-GDF-017** (`08-formularios/`); Política de Seguridad de la Información; Política de Contingencia; Política pública de Protección de Datos (Ley 172-13); canales de soporte; responsable ante la DGII; ISO 27001 si se posee (condicional).

**Trámite:** gratuito, respuesta publicada 10 días laborables, vía `facturacionelectronica@dgii.gov.do`, Gerencia de Facturación. Incluye pruebas en pre-certificación y declaración jurada final. → `06-proveedores/TRA-...pdf`.

---

## 7. Qué debe implementar el SaaS (checklist técnico)

- **Motor de comprobantes:** 10 tipos e-CF + NCF serie B (transición); gestión de secuencias (e-NCF) por tipo y por empresa.
- **Motor XML:** generación + validación contra XSD + validación de campos/importes/fechas/identificadores; versionado de esquemas.
- **Firma digital:** XML-DSig SHA-256 con certificado; correspondencia nº de serie del certificado ↔ RNC del titular; preservación de espacios XML e integridad post-firma.
- **Cliente DGII:** autenticación (semilla+token), envío, TrackID, consulta resultado/estado, anulación, reintentos, timeouts, manejo de indisponibilidad, contingencia, monitoreo.
- **Módulo receptor:** recepción de e-CF, validación de firma, generación de acuses, aprobación/rechazo comercial, conciliación.
- **Representación impresa:** PDF con QR y datos de consulta, según modelos oficiales.
- **Reportes fiscales:** generadores de 606/607/608/609/623 + ITBIS/retenciones (texto/Excel con estructura exacta de `10-formatos-envio/`).
- **Retenciones:** ITBIS/ISR parametrizables (incluida excepción Norma 02-26 para emisores electrónicos).
- **Seguridad/operación (exigible a proveedores):** auditoría inalterable, control de acceso multiempresa, gestión de certificados, cifrado, respaldo/recuperación, retención documental, monitoreo de disponibilidad.

---

## 8. Mapa de documentos locales por tema

| Necesito… | Mirar en |
|---|---|
| Arquitectura e integración | `01-tecnica/` |
| Estructura XML de cada factura | `04-formatos-xml/` + `05-xsd/` |
| Firmar el XML | `02-instructivos/Firmado de e-CF.pdf`, `Instructivo App Firma Digital.pdf` |
| Endpoints/servicios DGII | `01-tecnica/Descripcion Tecnica Servicios DGII.pdf` |
| Certificarme como emisor | `03-certificacion-emisores/` |
| Ser proveedor | `06-proveedores/` + `08-formularios/FI-GDF-017...` + `07-marco-legal/NormaGeneral10-21...` |
| Reportes mensuales 606/607/608/609 | `10-formatos-envio/core/` |
| Base legal y calendario | `07-marco-legal/` |
| Retenciones / Código Tributario | `09-normativa-complementaria/` |
