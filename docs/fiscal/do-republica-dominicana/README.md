# Documentación oficial DGII — Facturación Electrónica (e-CF)

**Expediente documental descargado desde fuentes oficiales de la DGII (República Dominicana).**

- **Fecha de descarga:** 09/12/2026
- **Fuente principal:** [Repositorio de documentación e-CF](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx)
- **Total de documentos oficiales descargados:** 103 archivos (69 de e-CF/marco legal + 34 formatos de envío) + contenidos extraídos de los ZIP + 1 guía de contexto
- **Ampliación 11/12/2026:** 14 documentos más (IT-1, consultas DGII, reglamentos y normas de retención de ITBIS, Guía Básica del proveedor), cada uno con su extracción de texto `.txt` junto al PDF (por OCR en los Reglamentos 293-11 y 50-13, que son escaneos; el `.txt` lo indica en su cabecera). Los `.txt` son ayuda de búsqueda: el PDF es el documento.
- **Ampliación 12/12/2026 (aportados por el usuario):** la Ley 30-26 en su copia oficial firmada (`09-normativa-complementaria/Ley30-26_oficial.pdf`, con capa OCR; COMP-13) y el «Instructivo Llenado del Formulario IT-1 2020» actualizado al 21/07/2026 (`12-declaraciones/Instructivo-Llenado-IT-1-2020.pdf`; DEC-04). No se descargaron de la web: la DGII rechaza la descarga automatizada y la Gaceta Oficial no estaba disponible.
- **Ampliación 12/12/2026, segunda entrega (aportados por el usuario):** IR-17 versión 2026 (DEC-05), instructivo de envío del IR-3 y su ficha de trámite (DEC-06, DEC-07), IR-2 versión 2026 (DEC-08), instructivo de archivos AM y Novedades de la TSS y plantillas Excel de la TSS (SS-01, SS-02, nueva carpeta `13-seguridad-social/`) y dos notas de referencia (REF-01, REF-02). Los `.txt` de las hojas de cálculo son volcados de sus celdas; el del instructivo de la TSS es una transcripción a mano, porque el PDF no tiene capa de texto.
- **Ampliación 19/12/2026 (auditoría y QA de facturación electrónica sobre `c99e9b32`):** la Consulta técnica 23-2025 de septiembre sobre el IR-18 de asalariados (`12-declaraciones/Consulta-23-2025-septiembre-IR-18-asalariados.pdf`, CON-06, con su `.txt`) y copias HTML del 19/12/2026 de la ficha de trámite del IR-18 y del comunicado de la Presidencia sobre los nuevos plazos de facturación electrónica (`_fuentes/`). La Norma General 02-26 que se volvió a descargar es idéntica byte a byte a COMP-03 y no se archivó de nuevo. El resto de la evidencia de esas auditorías está en `docs/auditorias/2026-12-18-auditoria-integral-fe-RD-c99e9b32/` y `docs/auditorias/2026-12-19-qa-fe-RD-c99e9b32/`.
- **Ampliación 22/12/2026 (Régimen Simplificado de Tributación y retenciones a personas físicas; hallazgo R-11):** 15 documentos con su `.txt`. Vigentes: el Decreto 265-19 (RST-01), la Norma General 04-22 (RST-02), la Resolución DDG-AR1-2026-00001 con la escala, la exención y los límites de 2026 (RST-03), la Norma General 07-14 con los anexos del porcentaje gravado de ITBIS y del margen bruto por actividad (RST-12), tres consultas técnicas (CON-07 a CON-09), la Guía del Contribuyente 16, la Revista RST 2026 y los instructivos RS1 a RS4 (`12-declaraciones/rst/`; RST-06 a RST-11). **Dos son borradores en consulta pública, no normas vigentes** (RST-04 y RST-05, en `09-normativa-complementaria/borradores/`): se guardan para seguir el cambio que preparan y el producto no aplica nada de ellos.
- **Verificación de integridad:** todos los PDF inician con firma `%PDF`, todos los XSD son XML válido (`xs:schema`), todos los formularios son ZIP válidos. Hashes en `SHA256SUMS.txt`.

> Este expediente recoge la documentación **específica de e-CF** del repositorio oficial, los instrumentos de su **marco legal**, los **formularios administrativos** aplicables y la **normativa fiscal complementaria** que afecta a un sistema de facturación. No pretende ser "todo el portal DGII": existen además normas sectoriales, resoluciones y consultas técnicas que pueden afectar operaciones particulares.

---

## Estructura de carpetas

| Carpeta | Contenido | Nº docs |
|---|---|---|
| `01-tecnica/` | Informes y especificaciones técnicas | 5 |
| `02-instructivos/` | Instructivos oficiales de FE | 6 |
| `03-certificacion-emisores/` | Procesos de certificación de emisores | 2 |
| `04-formatos-xml/` | Formatos XML (documentación de estructuras) | 5 |
| `05-xsd/` | Esquemas XSD oficiales | 15 |
| `06-proveedores/` | Trámite de autorización y Guía Básica del proveedor de servicios de FE | 2 |
| `07-marco-legal/` | Marco legal específico e-CF (leyes, decretos, normas, avisos) | 24 |
| `08-formularios/` | Formularios administrativos (ZIP + Excel extraído) | 8 |
| `09-normativa-complementaria/` | Normativa fiscal complementaria: Código Tributario, Reglamentos 293-11 (ITBIS) y 50-13 (Ley 253-12), Normas Generales de retención de ITBIS (02-05, 02-26, 08-04, 07-09, 01-11), construcción (07-07), facturas de consumo en el 607 (10-18), RST (Decreto 265-19, Norma General 04-22, Resolución DDG-AR1-2026-00001), determinación de oficio (07-14), la guía de la DGII «Retenciones ISR ITBIS» (diciembre 2026) y la Ley 30-26 (copia oficial firmada y texto publicado no oficial). `borradores/` guarda dos proyectos de reglamento en consulta pública, no vigentes | 17 (+2 borradores) |
| `10-formatos-envio/` | Formatos de Envío de Datos (606/607/608/609/623, ITBIS, retenciones + sectoriales) en `core/` y `sectoriales/`; cada ZIP extraído en `*_extraido/` | 34 |
| `11-referencia/` | Guía de contexto: cómo funciona la fiscalidad y facturación en RD; `notas-usuario/` con dos notas de referencia aportadas por el usuario (topes TSS 01-2025; depreciación acelerada y MIPYMES) | 3 |
| `12-declaraciones/` | Declaración jurada del ITBIS (IT-1 y Anexo A: instructivo 2020 actualizado —vigente—, instructivos 2018 y 2019, resumen de cambios 2019) y consultas DGII sobre notas de crédito y el plazo de 30 días (18-2024, 5-2025, 22-2022); IR-17 versión 2026 (plantilla con anexos IR-6, IR-9, R9C), IR-3 (instructivo de envío 2026 y ficha de trámite) e IR-2 versión 2026 (ZIP y XLS extraído con sus anexos). `rst/`: Régimen Simplificado de Tributación (guía, revista con ejemplos, instructivos RS1 a RS4 de abril de 2026 y consultas 21-2024, 20-2025 y 1-2024 de junio) | 12 (+9 del RST) |
| `13-seguridad-social/` | TSS: instructivo de construcción de los archivos de Autodeterminación y Novedades (v2.0, 2010; con transcripción `.txt` y sus diferencias con 2026) y plantillas Excel oficiales de la TSS de octubre de 2026 (ZIP y extraídas, con el código de las macros de AM y Novedades en `*.macros.txt`) | 2 (+5 extraídos) |
| `_fuentes/` | HTML originales de las páginas índice y registro de páginas web consultadas (`fuentes-web-consultadas.md`) | — |

> **Punto de partida:** `11-referencia/00-como-funciona-la-fiscalidad-y-facturacion-en-RD.md` explica el ecosistema completo (NCF↔e-CF, ciclo e-CF, formatos 606/607/608/609, retenciones, obligatoriedad) y mapea cada tema a su carpeta.

Archivos raíz:
- `INDICE-CONTROL-DOCUMENTAL.csv` — matriz de control (código, nombre oficial, categoría, versión, fecha DGII, fecha descarga, URL fuente, estado, módulo afectado, ruta local, SHA-256). Abrible en Excel.
- `SHA256SUMS.txt` — huellas SHA-256 de todos los archivos. Verificar con `shasum -a 256 -c SHA256SUMS.txt`.

---

## 01 · Documentación técnica (5)

| Documento | Fecha DGII |
|---|---|
| Informe Técnico e-CF v1.0 | 16/10/2025 |
| Representación Impresa – Modelos ilustrativos | 22/04/2025 |
| Descripción Técnica Servicios Emisores Electrónicos | 29/05/2026 |
| Descripción Técnica Servicios DGII | 29/05/2026 |
| Estándares de Comportamiento Esperado en la Integración ⚠️ | 06/11/2026 |

⚠️ = actualización reciente prioritaria.

## 02 · Instructivos (6)

Delegaciones de Roles · Firmado de e-CF · App Firma Digital · Solicitud Usuario Administrador · Contingencia (15/10/2026) · Facturador Gratuito (09/07/2026).

## 03 · Certificación de emisores (2)

- Proceso de Certificación para ser Emisor Electrónico (19/08/2025)
- Proceso de Certificación para ser Emisor Electrónico **con Proveedor de Servicios de FE Certificado** (29/05/2026)

## 04 · Formatos XML (5)

Comprobante Fiscal Electrónico (e-CF) · Acuse de Recibo · Aprobación Comercial · Anulación de e-CF · Resumen Factura Consumo Electrónico (RFCE).

## 05 · Esquemas XSD (15)

**Comprobantes (10):** e-CF 31, 32, 33, 34, 41, 43, 44, 45, 46, 47.
**Mensajes/estructuras (5):** RFCE 32, ARECF (acuse), ANECF (anulación), ACECF (aprobación comercial), Semilla (autenticación).

> Nota: e-CF 33 y e-CF 34 se actualizaron el **01/04/2026** (más recientes que el resto, de 16/10/2025). Resto de mensajes de 2020-2023.

## 06 · Proveedores (1)

- Trámite Autorización para ser Proveedor de Servicios de FE (TRA). Costo: gratuito · Respuesta: 10 días laborables · Vía digital: `facturacionelectronica@dgii.gov.do` · Área: Gerencia de Facturación.

El formulario **FI-GDF-017** (solicitud de proveedor) está en `08-formularios/`.

## 07 · Marco legal e-CF (24)

Leyes 126-02 y 32-23 · Decretos 254-06 y 587-24 · Normas Generales 05-14, 06-18, 05-19, 01-20, 10-21 · Resolución 035-2020 · Avisos 24-19, 07-23, 08-23, 16-23, 08-24, 20-24, 05-25, 12-25, 14-25, 15-25, 19-25, 25-25, 06-26, 14-26.

## 08 · Formularios (8)

FI-GDF-017 (proveedor, vers. B) · FI-GDF-016 (emisor, vers. F, 16/10/2026) · FI-GDF-015 (asignación NCF) · FI-GDF-014 (anulación) · FI-GDF-018 (facturador gratuito) · FI-GDF-019 (método impresión) · FI-GCF-009 (autorizar NCF) · FI-GDF-020 (imprentas). Cada ZIP contiene el formulario Excel oficial; extraídos en `*_extraido/`.

## 09 · Normativa complementaria (3)

- Ley 11-92 Código Tributario
- Norma General 02-05 Retenciones de ITBIS
- Norma General 02-26 Excepción de retenciones de ITBIS a emisores electrónicos (2026)
- Ley 30-26 — **copia oficial firmada** (`Ley30-26_oficial.pdf`, aportada por el usuario el 12/12/2026; capa OCR, su `.txt` tiene errores de reconocimiento) y texto publicado no oficial (`Ley30-26_texto-publicado.pdf`). El texto oficial confirma lo implementado: art. 297 ¶II (30 % en 2026-2028 desde RD$1,000 millones de ingresos), art. 314 (anticipos: TET 1.5 %, pequeñas 50/30/20, micro y agropecuario exentos) y art. 287 (depreciación doble, capítulos 84 y 85).

---

## Catálogo de tipos de e-CF (referencia)

| Código | Nombre |
|---|---|
| E31 | Factura de Crédito Fiscal Electrónica |
| E32 | Factura de Consumo Electrónica |
| E33 | Nota de Débito Electrónica |
| E34 | Nota de Crédito Electrónica |
| E41 | Compras Electrónico |
| E43 | Gastos Menores Electrónico |
| E44 | Regímenes Especiales Electrónico |
| E45 | Gubernamental Electrónico |
| E46 | Exportaciones Electrónico |
| E47 | Pagos al Exterior Electrónico |

---

## Elementos NO incluidos como archivo (y por qué)

| Ítem | Motivo | Dónde obtenerlo |
|---|---|---|
| "Documentaciones soporte para autorización de proveedores" | Ídem — es el expediente que arma el solicitante, no un documento descargable | TRA + Norma General 10-21 |
| **Ley 172-13** (Protección de Datos Personales) | No está alojada en el portal DGII (no es ley tributaria; pertenece a otra entidad) | Consultar fuente oficial externa (Congreso/INDOTEL) |
| Listado de proveedores autorizados | Es una página web dinámica, no un documento | [Proveedores autorizados](https://dgii.gov.do) |
| Portales/recursos web (Oficina Virtual, FAQ, Novedades, etc.) | Son páginas, no archivos | Ver "Enlaces permanentes" |
| Resolución TSS 01-2025 (texto íntegro) | La URL citada responde 404; los topes constan en la publicación de la TSS (nota REF-01) | `11-referencia/notas-usuario/` |
| Norma General DGII de bienes con depreciación acelerada (art. 24 Ley 30-26) | No publicada al 11/12/2026 (solo un proyecto en consulta pública; nota REF-02) | Índice de Normas Generales de la DGII |
| Resolución 58-13 de la DGII (citada por normas del RST) | Las direcciones que la citan en dgii.gov.do responden 404 al 22/12/2026 | Solicitarla a la DGII |
| Resolución MICM 022-2026 (clasificación MIPYMES), copia firmada | Solo localizada en vLex (nota REF-02) | Portal del MICM |

---

## Actualizaciones a vigilar (al corte 09/12/2026)

- **30/11/2026** — La DGII anunció que los plazos definitivos para colmados, pequeñas/microempresas y no clasificados se definirán en el **1.er trimestre de 2027**. Los calendarios previos para esos grupos no son inamovibles.
- Estándares de Comportamiento en la Integración actualizados **06/11/2026**.
- Esquemas XSD e-CF 33 y 34 actualizados **01/04/2026**.
- Norma General 02-26 y Aviso 14-26 (vigentes).

## Enlaces oficiales permanentes

- [Repositorio documentación e-CF](https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx)
- [Marco legal](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/marcoLegal.aspx)
- [Trámite autorización proveedores](https://dgii.gov.do/servicios/Documents/Facturacion/TRA-Facturacion-Proveedor-Servicios-FE.pdf)
- [Formularios oficiales](https://www.dgii.gov.do/herramientas/formularios/formularioSolicitudes/Paginas/default.aspx)
- [Novedades de FE](https://www.dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/novedades.aspx)
- [Oficina Virtual](https://ofv.dgii.gov.do/) · [Facturador Gratuito](https://fg.dgii.gov.do/)

---

## Cómo re-verificar / actualizar

```bash
# verificar integridad de lo descargado
cd docs/dgii-ecf && shasum -a 256 -c SHA256SUMS.txt

# comparar fechas de modificación en el repositorio oficial contra INDICE-CONTROL-DOCUMENTAL.csv
# si una fecha DGII cambió -> descargar la nueva versión SIN sobrescribir (conservar histórico)
```
