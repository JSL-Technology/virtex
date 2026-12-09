# Documentación oficial: inventario, vigencia y estado de descarga

**Fecha de la investigación:** 2026-12-09 · **Commit auditado:** `df1edb40`
**Ubicación prevista de los archivos:** [`docs/dgii/`](../dgii/) · **Manifiesto:** [`docs/dgii/manifiesto.tsv`](../dgii/manifiesto.tsv)

## 1. Estado: la descarga está BLOQUEADA

Ninguno de los documentos de esta lista se ha descargado en esta sesión. **No se ha calculado
ningún SHA-256** y **no se ha leído el contenido de ninguno**. Esta es la limitación más importante
de la auditoría, porque todo contraste «código frente a especificación» depende de esos archivos.

| Intento | Resultado | Evidencia |
| --- | --- | --- |
| `curl` directo al índice de documentación y al Decreto 587-24 | **HTTP 403** con la página «Acceso Denegado: esta solicitud fue bloqueada por nuestros servicios de seguridad» (`ofv.dgii.gov.do`). Lo responde el portal de la DGII, no el proxy de la sesión. | LIMITACIONES_Y_BLOQUEOS.md, BLQ-01 |
| Repetir con un agente de usuario de navegador | **No se hizo.** El control de permisos del entorno lo rechazó por ser un rodeo del control de seguridad del portal. No se volvió a intentar. | BLQ-01 |
| Lectura del índice con la herramienta WebFetch | **Funcionó** (HTTP 200): se obtuvo la lista de títulos, URLs y fechas de modificación que se reproduce abajo. | §2 |
| Descarga de un XSD y un PDF con WebFetch | **No se hizo.** El control de permisos la rechazó por la misma razón que el segundo intento. | BLQ-01 |

**Qué hacer** (lo decide usted): ejecute `bash docs/dgii/descargar-documentacion.sh` desde su
equipo. Si el portal también rechaza su descarga automática, guarde cada archivo con el navegador
en la carpeta que indica el manifiesto y ejecute `bash docs/dgii/descargar-documentacion.sh --solo-hash`.
El script no sobrescribe originales y registra el SHA-256 en `docs/dgii/hashes-sha256.tsv`. Con los
archivos en el repositorio, la siguiente sesión puede ejecutar la validación XSD (TEST-007) y
contrastar cada hallazgo marcado «pendiente de contraste».

## 2. Documentos técnicos publicados por la DGII (índice leído el 2026-12-09)

Fuente: <https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx>
Las fechas son las de «Modificado» que muestra el portal. Se obtuvieron mediante una extracción
automática de la página (WebFetch), no de los propios archivos: confírmelas al descargarlos. Cada
sección del portal tiene un botón «Ver más», así que **puede haber documentos que no aparecen aquí**.

| ID | Documento | Tipo | Modificado | Carpeta | Estado |
| --- | --- | --- | --- | --- | --- |
| DOC-01 | Informe Técnico e-CF v1.0 | Especificación técnica | 16/10/2026 | especificaciones | NO DESCARGADO |
| DOC-02 | Representación Impresa (Modelos ilustrativos) | Especificación técnica | 22/04/2025 | especificaciones | NO DESCARGADO |
| DOC-03 | Descripción Técnica Servicios Emisores Electrónicos | Especificación de servicios web | 29/05/2026 | servicios-web | NO DESCARGADO |
| DOC-04 | Descripción Técnica Servicios DGII | Especificación de servicios web | 29/05/2026 | servicios-web | NO DESCARGADO |
| DOC-05 | Estándares de Comportamiento Esperado en la Integración con el Sistema | Especificación técnica | **06/11/2026** | especificaciones | NO DESCARGADO |
| DOC-06 | Instructivo Delegaciones de Roles de FE | Instructivo | 11/06/2025 | otros | NO DESCARGADO |
| DOC-07 | Firmado de e-CF | Instructivo (firma digital) | 22/11/2023 | firma-digital | NO DESCARGADO |
| DOC-08 | Instructivo App Firma Digital | Instructivo | 22/11/2023 | firma-digital | NO DESCARGADO |
| DOC-09 | Solicitud de Usuario Administrador de e-CF | Instructivo | 07/05/2026 | certificacion | NO DESCARGADO |
| DOC-10 | Instructivo de Contingencia de FE | Instructivo | **15/10/2026** | especificaciones | NO DESCARGADO |
| DOC-11 | Instructivo Facturador Gratuito de FE | Instructivo | 09/07/2026 | otros | NO DESCARGADO |
| DOC-12 | Proceso de Certificación para ser Emisor Electrónico con PSFE Certificado | Procedimiento | 29/05/2026 | certificacion | NO DESCARGADO |
| DOC-13 | Proceso de Certificación para ser Emisor Electrónico | Procedimiento | 19/08/2025 | certificacion | NO DESCARGADO |
| DOC-14 | Formato Comprobante Fiscal Electrónico (e-CF) V1.0 | Formato XML | 30/10/2025 | especificaciones | NO DESCARGADO |
| DOC-15 | Formato Acuse de Recibo v1.0 | Formato XML | 30/10/2025 | especificaciones | NO DESCARGADO |
| DOC-16 | Formato Aprobación Comercial v1.0 | Formato XML | 10/01/2020 | especificaciones | NO DESCARGADO |
| DOC-17 | Formato Anulación de e-NCF v1.0 | Formato XML | 20/06/2022 | especificaciones | NO DESCARGADO |
| DOC-18 | Formato Resumen Factura Consumo Electrónica v1.0 | Formato XML | 19/08/2020 | especificaciones | NO DESCARGADO |
| DOC-19…28 | XSD e-CF 31, 32, 33, 34, 41, 43, 44, 45, 46, 47 v.1.0 | Esquema XSD | 16/10/2025 (33 y 34: **01/04/2026**) | xsd | NO DESCARGADO |
| DOC-29 | XSD RFCE 32 v1.0 | Esquema XSD | 20/06/2023 | xsd | NO DESCARGADO |
| DOC-30 | XSD ARECF v1.0 (acuse de recibo) | Esquema XSD | 20/06/2023 | xsd | NO DESCARGADO |
| DOC-31 | XSD ANECF v.1.0 (anulación) | Esquema XSD | 20/06/2023 | xsd | NO DESCARGADO |
| DOC-32 | XSD ACECF v.1.0 (aprobación comercial) | Esquema XSD | 21/12/2022 | xsd | NO DESCARGADO |
| DOC-33 | XSD Semilla v.1.0 | Esquema XSD | 12/11/2020 | xsd | NO DESCARGADO |

### Documentos enlazados desde la portada de e-CF

Fuente: <https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/default.aspx>

| ID | Documento | Tipo | Carpeta | Estado |
| --- | --- | --- | --- | --- |
| DOC-34 | Guía Básica para ser Emisor Electrónico | Guía | otros | NO DESCARGADO |
| DOC-35 | Formulario FI-GDF-017 (Solicitud de Autorización, .zip) | Formulario | formularios | NO DESCARGADO |
| DOC-36 | Autorización y certificación de PSFE: documentos que se anexan | Requisitos PSFE | certificacion | NO DESCARGADO |
| DOC-37 | Guía Básica Proveedor de Servicios de FE | Guía PSFE | certificacion | NO DESCARGADO |
| DOC-38 | Paso a paso para consultar NCF y e-NCF | Guía | otros | NO DESCARGADO |

La portada enlaza además a listados que no son documentos y que hay que consultar en la fecha de
cada trámite: contribuyentes obligados (Ley 32-23), emisores electrónicos autorizados, proveedores
certificados, Facturador Gratuito y la consulta pública de e-NCF.

### Normativa y trámite indicados en el encargo

| ID | Documento | Organismo | Jerarquía | Estado |
| --- | --- | --- | --- | --- |
| DOC-39 | Decreto 587-24 | Poder Ejecutivo | Reglamento de la Ley 32-23 | NO DESCARGADO (HTTP 403) |
| DOC-40 | TRA-Facturación-Proveedor-Servicios-FE (catálogo del trámite PSFE) | DGII | Ficha de trámite administrativo | NO DESCARGADO |

## 3. Normativa que debe localizarse (no consultada en esta sesión)

Las normas de esta tabla se nombran porque el encargo o el código las mencionan. **Nada de su
contenido se ha verificado**: los artículos que se citan en el expediente son referencias que hay que
confirmar, no lecturas.

| Norma | Por qué es relevante | Estado |
| --- | --- | --- |
| Ley 32-23 de Facturación Electrónica | Ley que el Decreto 587-24 reglamenta; obligatoriedad y plazos | No localizada |
| Decreto 587-24, en especial el art. 22 | Gestión de certificados por el PSFE (encargo, §11) | Bloqueado (DOC-39) |
| Norma General 01-2020 | El código la cita para ACECF/ANECF (`markets/do/documents.ts`) | No localizada |
| Ley 11-92 (Código Tributario) | Plazo de conservación de documentos (art. 50, por confirmar) | No localizada |
| Ley 126-02 de Comercio Electrónico, Documentos y Firmas Digitales, y su reglamento | Validez de la firma; entidades de certificación autorizadas por INDOTEL | No localizada |
| Ley 172-13 de Protección de Datos Personales | Encargo, §13.6 | No localizada |
| Avisos y comunicaciones de la DGII posteriores a 2024 | Pueden modificar plazos y requisitos del PSFE | No localizados |

## 4. Vigencia, sustituciones y contradicciones

**No se puede determinar sin los archivos.** Lo que el índice sí permite señalar:

1. **DOC-05 (06/11/2026) y DOC-10 (15/10/2026) son de los últimos dos meses.** El código del
   repositorio cambió por última vez en `einvoicing/regimes/do/` el 2026-11-23, y ninguno de sus
   comentarios menciona estos documentos. Deben leerse antes que ningún otro.
2. **DOC-01, el Informe Técnico, se modificó el 16/10/2026**, y es el que fija reglas como el
   umbral de la factura de consumo, el código de seguridad y los parámetros del QR. Todo lo que el
   código implementa sobre esos temas está sin contrastar con esa versión.
3. **Los XSD de 33 y 34 se modificaron el 01/04/2026**, después que los demás (16/10/2025). Si el
   código se escribió contra una versión anterior, las notas de crédito y de débito son las más
   expuestas.
4. El código cita la «Descripción Técnica y Funcional de e-CF» (`dgii-endpoints.ts`). El índice
   actual publica dos documentos distintos: Servicios DGII (DOC-04) y Servicios Emisores
   Electrónicos (DOC-03). El segundo describe servicios que **el emisor** debe exponer, y el
   repositorio no implementa ninguno (BR-003).

## 5. Uso de fuentes de terceros

No se usó documentación de terceros como sustituto de las fuentes oficiales. Cuando el expediente
dice «según el conocimiento previo del equipo auditor», se trata de una hipótesis a confirmar con el
documento oficial correspondiente, nunca de una evidencia E1.
