# Matriz maestra de cumplimiento

**Fecha de verificación de todas las filas:** 2026-12-09 · **Commit:** `df1edb40` · **Verificó:** equipo auditor (sesión de auditoría asistida) · **Proceso:** inspección de código, ejecución local y lectura del índice oficial.

**Convenciones**
- **Estado:** CUMPLIDO · PARCIAL · NO CUMPLIDO · NO VERIFICADO · NO APLICA.
- **Clasificación:** OBL = obligatorio · COND = condicional · OPC = opcional · REC = recomendado. Cuando la obligatoriedad depende de un documento que no se pudo leer, se escribe con «?» (por ejemplo OBL?) y la fila no puede pasar de NO VERIFICADO en lo regulatorio.
- **Evidencia:** «Exige → Obtenida». E1 documental oficial · E2 código · E3 ejecución · E4 pruebas automatizadas · E5 infraestructura · E6 operación autorizada · E7 administrativa o legal · E8 certificación oficial.
- **Riesgo:** severidad de la brecha asociada (BRECHAS_Y_CORRECCIONES.md).
- **Regla aplicada:** CUMPLIDO exige la evidencia que pide la fila. Ningún requisito que exija E1, E6 o E8 figura como CUMPLIDO, porque en esta sesión no se obtuvo ninguna de esas tres.

## A. Requisitos técnicos e-CF

| ID | Requisito | Fuente oficial | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba de validación |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ECF-001 | Soporte de los tipos 31, 32, 33, 34, 41, 43, 44, 45, 46 y 47 | DOC-14, DOC-19…28 | Formato e-CF | OBL | PARCIAL | E1+E3+E6 → E2 | `ecf-xml-builder.service.ts`, `markets/do/documents.ts` | Un solo constructor genérico, sin obligatoriedad por tipo | CRÍTICA | Matriz de campos por tipo | XSD por tipo (TEST-007) |
| ECF-002 | Estructura `ECF/Encabezado/DetallesItems/…/FechaHoraFirma/Signature` | DOC-14 | Estructura general | OBL | NO VERIFICADO | E1+E3 → E2, E3 | idem | BR-001 | CRÍTICA | Validar contra XSD | TEST-007 |
| ECF-003 | Codificación UTF-8, sin espacios entre elementos | DOC-01? | — | OBL? | PARCIAL | E1+E3 → E3 | idem (`pretty:false`, UTF-8) | Por confirmar | MEDIA | — | TEST-007 |
| ECF-004 | Orden de los elementos según la secuencia del XSD | DOC-19…28 | XSD | OBL | NO CUMPLIDO (probable) | E1+E3 → E3 | idem | BR-011 (2) | CRÍTICA | Reescribir según el XSD | TEST-007 |
| ECF-005 | Formatos de fecha `DD-MM-AAAA` y de fecha-hora | DOC-14 | Tipos de datos | OBL | PARCIAL | E1+E3 → E2 | `dgii.adapter.ts` (`toDgiiDate`), `fiscal-clock.ts` | Sin contraste con XSD | MEDIA | — | TEST-007 |
| ECF-006 | Montos con dos decimales y punto decimal | DOC-14 | Tipos de datos | OBL | PARCIAL | E1+E3 → E3 | `money()` | Sin contraste con XSD | BAJA | — | TEST-007 |
| ECF-007 | Totales e ITBIS por tasa (I1, I2, I3, exento) derivados de las líneas | DOC-14, DOC-01 | Totales | OBL | PARCIAL | E1+E4 → E2, E4 | `computeBuckets` | Redondeo por línea sin contraste con DOC-01 | MEDIA | Confirmar la regla de redondeo y la tolerancia | Casos de redondeo de DOC-01 |
| ECF-008 | Descuentos y recargos | DOC-14 | DescuentosORecargos, TablaSubDescuento | OBL | NO CUMPLIDO (probable) | E1+E3 → E3 | `buildItem` | BR-011 (3, 5) | CRÍTICA | Corregir elementos | TEST-007 |
| ECF-009 | Impuestos adicionales (ISC y otros) | DOC-14 | ImpuestosAdicionales | COND | NO CUMPLIDO (probable) | E1+E3 → E3 | `buildItem`, `buildTotales` | BR-011 (4) | CRÍTICA | `TablaImpuestoAdicional` con códigos | TEST-007 |
| ECF-010 | Validación del XML contra el XSD oficial antes de firmar | DOC-19…33 | — | OBL | NO CUMPLIDO | E3 → E2 | No existe | BR-001 | CRÍTICA | Validador XSD en la emisión | TEST-007 |
| ECF-011 | Otra moneda: totales en DOP y bloque `OtraMoneda` | DOC-14 | OtraMoneda | COND | NO CUMPLIDO | E1+E3 → E2 | `dgii.adapter.ts` | BR-005 | CRÍTICA | Convertir a DOP | Prueba con factura en USD |
| ECF-012 | `InformacionReferencia` en las notas 33 y 34 | DOC-14 | InformacionReferencia | COND | PARCIAL | E1+E4 → E2, E4 | `reference()`, validador | `IndicadorNotaCredito` ausente (E34) | CRÍTICA | Añadirlo | TEST-007 con E34 |
| ECF-013 | Códigos de modificación y motivos | DOC-14 | CodigoModificacion | COND | PARCIAL | E1 → E2 | `markets/do/documents.ts` | Catálogo sin contraste | MEDIA | — | — |
| ECF-014 | Catálogos (municipio, provincia, unidad de medida, forma de pago, tipo de ingreso) | DOC-14 (anexos) | Catálogos | OBL | NO VERIFICADO | E1 → E2 | `dgii-catalogues.ts` | Origen de los catálogos sin documentar | MEDIA | Generarlos a partir de la tabla oficial | Comparación automática |
| ECF-015 | `FechaVencimientoSecuencia` según el tipo | DOC-14 | IdDoc | COND | PARCIAL | E1 → E2, E3 | adaptador y validador | Aplicabilidad por tipo sin verificar | MEDIA | — | TEST-007 |
| ECF-016 | `TablaFormasPago`, `TipoPago`, condiciones de crédito | DOC-14 | IdDoc | COND | PARCIAL | E1+E3 → E3 | `formasPago()` | Orden (BR-011) | CRÍTICA | — | TEST-007 |
| ECF-017 | Firma XMLDSig envolvente, RSA-SHA256, C14N, `X509Certificate` | DOC-07 | Firmado de e-CF | OBL | PARCIAL | E1+E3+E6 → E2, E4 | `ecf-signer.service.ts` | BR-023 | MEDIA | Contrastar el perfil | Aceptación en TesteCF |
| ECF-018 | Código de seguridad (6 primeros caracteres del `SignatureValue`) | DOC-01 | — | OBL | PARCIAL | E1+E6 → E2, E4 | `securityCode()` | Sin contraste; cambia en cada reintento (BR-006) | CRÍTICA | Sellar una sola vez | Prueba de reintento |
| ECF-019 | `FechaHoraFirma` coherente con el momento de la firma | DOC-01, DOC-07 | — | OBL? | PARCIAL | E1 → E2 | `dayFirstTimestamp` en la construcción | BR-023 | MEDIA | Fijarla en `seal` | — |
| ECF-020 | Persistencia del XML firmado antes de transmitir | Decreto 587-24? | — | OBL? | PARCIAL | E1+E4 → E2, E4 | `fiscal-submission.service.ts` | Se sobrescribe en cada reintento (BR-006, BR-022) | CRÍTICA | Historial inmutable | Prueba de reintento |
| ECF-021 | Autenticación: semilla, firma y token | DOC-04, DOC-33 | Autenticación | OBL | PARCIAL | E1+E6 → E2, E4 | `dgii-auth.service.ts` | Sin prueba real (BLQ-02) | ALTA | — | TEST-013 |
| ECF-022 | Envío de e-CF a recepción | DOC-04 | Recepción | OBL | PARCIAL | E1+E6 → E2, E4 | `dgii-transport.service.ts` | Sin prueba real | ALTA | — | TEST-014 |
| ECF-023 | Consulta de resultado por trackId | DOC-04 | Consulta resultado | OBL | PARCIAL | E1+E6 → E2, E4 | `queryStatus` | Sin prueba real | ALTA | — | TEST-015 |
| ECF-024 | Idempotencia: consultar trackIds antes de reenviar | DOC-04, DOC-05 | Consulta trackIds | REC | PARCIAL | E1+E6 → E2, E4 | `adoptExistingTrackId` | Parámetros dudosos (BR-013); el error se ignora | ALTA | Corregir los parámetros | TEST-015 |
| ECF-025 | Manejo de errores HTTP, tiempos de espera y reintentos con espera creciente | DOC-05 | Comportamiento esperado | OBL? | PARCIAL | E1+E4 → E2, E4 | outbox, `backoffMinutes` | 401 → rechazo (BR-010); DOC-05 sin leer | ALTA | — | TEST-030 |
| ECF-026 | Secuencias e-NCF sin duplicados ni huecos, con vencimiento | DOC-14 | eNCF | OBL | PARCIAL | E3+E4 → E4 | `fiscal-range.service.ts` (`FOR UPDATE`) | Sin prueba de carga | MEDIA | Prueba de carga | TEST-022, TEST-027 |
| ECF-027 | Estados Aceptado, Aceptado Condicional, Rechazado y En Proceso | DOC-04 | Estados | OBL | PARCIAL | E1+E4 → E2, E4 | `dgii-estado.ts` | Literales sin contraste | MEDIA | — | TEST-015 |
| ECF-028 | Transiciones de estado sin estados imposibles | Interno | — | REC | CUMPLIDO | E4 → E4 | `isTerminalStatus`, outbox | — | — | — | TEST-004 |
| ECF-030 | Entorno por inquilino: TesteCF, CerteCF, Producción | DOC-04, DOC-13 | Ambientes | OBL | PARCIAL | E2+E4 → E2, E4 | `dgii-config.service.ts` | Sin TesteCF por inquilino (BR-017) | ALTA | — | Prueba unitaria |
| ECF-031 | Endpoints oficiales correctos | DOC-04 | — | OBL | NO VERIFICADO | E1+E6 → E2 | `dgii-endpoints.ts` | BR-013 | ALTA | Fijarlos desde DOC-04 | TEST-013…016 |
| ECF-032 | Factura de consumo por debajo del umbral: RFCE | DOC-18, DOC-29, DOC-01 | RFCE | OBL | NO CUMPLIDO | E1+E3 → E2 | No existe | BR-002 | CRÍTICA | Constructor RFCE | TEST-017 |
| ECF-033 | Factura de consumo por encima del umbral: recepción ordinaria | DOC-01 | Umbral | OBL | NO CUMPLIDO | E1 → E2 | `CONSUMO_TYPES` | BR-002 | CRÍTICA | Enrutar por monto | TEST-017 |
| ECF-034 | Aprobación comercial (ACECF) emitida por el comprador | DOC-16, DOC-32 | ACECF | OBL | PARCIAL | E1+E3+E6 → E2, E4 | `dgii-event-xml.builder.ts` | Solo a la DGII (BR-016); sin XSD | ALTA | — | TEST-016 |
| ECF-035 | Anulación de rangos de e-NCF (ANECF) | DOC-17, DOC-31 | ANECF | OBL | NO CUMPLIDO (probable) | E1+E3 → E2, E4 | idem | BR-012 | CRÍTICA | Reescribir | TEST-007, TEST-016 |
| ECF-036 | Contingencia: emitir sin DGII y transmitir después | DOC-10 | Instructivo | OBL | PARCIAL | E1+E4 → E2, E4 | outbox `CONTINGENCY` | BR-006, BR-020 | CRÍTICA | — | Prueba de reintento |
| ECF-040 | Servicio web de recepción de e-CF del emisor/receptor | DOC-03 | Servicios emisores | OBL | NO CUMPLIDO | E1+E3+E6 → E2 | No existe | BR-003 | CRÍTICA | Módulo de recepción | TEST-019 |
| ECF-041 | Servicio de recepción de aprobación comercial | DOC-03 | idem | OBL | NO CUMPLIDO | idem | No existe | BR-003 | CRÍTICA | idem | TEST-019 |
| ECF-042 | Servicio de autenticación (semilla) del receptor | DOC-03 | idem | OBL | NO CUMPLIDO | idem | No existe | BR-003 | CRÍTICA | idem | TEST-019 |
| ECF-043 | Envío del e-CF al receptor electrónico (directorio) | DOC-03, DOC-04 | Directorio | OBL | NO CUMPLIDO | idem | No existe | BR-027 | MEDIA | — | TEST-019 |
| ECF-044 | Acuse de recibo (ARECF) | DOC-15, DOC-30 | ARECF | OBL | NO CUMPLIDO | E1+E3 → E2 | No existe | BR-004 | CRÍTICA | — | TEST-018 |
| ECF-045 | Recepción de e-CF de proveedores con verificación de firma y estado | DOC-03 | — | OBL | NO CUMPLIDO | E1+E3 → E2 | `bill-capture.service.ts` (IA) | BR-015 | ALTA | — | TEST-019 |
| ECF-050 | Representación impresa con los datos obligatorios | DOC-02 | Modelos | OBL | PARCIAL | E1+E3 → E2 | `invoice-renderer.service.ts` | BR-019 | ALTA | — | TEST-025 |
| ECF-051 | QR con la URL de timbre y sus parámetros | DOC-01, DOC-02 | QR | OBL | PARCIAL | E1+E6 → E2, E4 | `timbreUrl()` | BR-014, BR-013 | ALTA | — | Consulta del timbre en TesteCF |
| ECF-052 | Correspondencia exacta entre el impreso y el XML firmado | DOC-02 | — | OBL | NO CUMPLIDO | E3 → E2 | renderer | BR-019 | ALTA | Generarlo desde el XML | Igualdad campo a campo |
| ECF-060 | Conservación del XML, las respuestas y los acuses durante el plazo legal | Ley 11-92 art. 50?, Decreto 587-24? | — | OBL | NO CUMPLIDO | E1+E5 → E2, E3 | FK `CASCADE` | BR-007, BR-022 | CRÍTICA | Retención legal | Prueba de borrado |
| ECF-061 | Exportación y recuperación de comprobantes históricos | idem | — | OBL | PARCIAL | E3 → E2 | `GET einvoicing/invoices/:id/xml` | Sin exportación masiva | MEDIA | — | — |

## B. Requisitos del emisor electrónico (cada contribuyente)

| ID | Requisito | Fuente oficial | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba de validación |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| EMI-001 | RNC activo y datos tributarios correctos | DOC-13, DOC-34 | Requisitos | OBL | NO VERIFICADO | E7 → — | Del contribuyente | — | — | Reunir la evidencia | — |
| EMI-002 | Acceso a la Oficina Virtual y usuario administrador de e-CF | DOC-09 | — | OBL | NO VERIFICADO | E7 → — | Del contribuyente | — | — | — | — |
| EMI-003 | Certificado digital para procedimientos tributarios de una entidad autorizada | DOC-13, Ley 126-02 | — | OBL | NO VERIFICADO | E7 → — | Del contribuyente | — | ALTA | — | — |
| EMI-004 | Carga del certificado y comprobación de que pertenece al RNC | Interno | — | REC | PARCIAL | E2+E4 → E2, E4 | `signing-certificate.service.ts`, `certificate-inspector.ts` | Almacén de confianza vacío = `no_trust_store` | MEDIA | Configurar las raíces autorizadas | Prueba unitaria |
| EMI-005 | Configuración de secuencias autorizadas por la DGII | DOC-13 | — | OBL | PARCIAL | E3+E6 → E2, E4 | `fiscal-range.service.ts` | Sin prueba real | MEDIA | — | — |
| EMI-006 | Establecimientos y sucursales en el e-CF | DOC-14 | Emisor/Sucursal | COND | NO CUMPLIDO | E2 → E2 | constructor (no emite `Sucursal`) | No modelado en el XML | MEDIA | — | — |
| EMI-010 | Superar el set de pruebas de certificación como emisor | DOC-13 | Proceso | OBL | NO CUMPLIDO | E6+E8 → — | — | BR-008 | CRÍTICA | Plan, fase 2 | Constancia DGII |
| EMI-011 | Declaración jurada y autorización final como emisor | DOC-13 | — | OBL | NO CUMPLIDO | E8 → — | — | BR-008 | CRÍTICA | — | — |

## C. Requisitos PSFE

Fuentes: Decreto 587-24 (DOC-39), FI-GDF-017 (DOC-35), requisitos de autorización (DOC-36), guía (DOC-37), trámite (DOC-40). **Ninguna se pudo leer**, así que la obligatoriedad de cada fila es la del encargo y queda pendiente de confirmar (OBL?).

| ID | Requisito | Fuente oficial | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba de validación |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PSFE-001 | RNC activo de la empresa desarrolladora | DOC-36, DOC-40 | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | CRÍTICA | Aportar la evidencia | — |
| PSFE-002 | Actividad económica de desarrollo o comercialización de software | idem | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | CRÍTICA | idem | — |
| PSFE-003 | Acceso a la Oficina Virtual | idem | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | ALTA | idem | — |
| PSFE-004 | Ser emisor electrónico | idem | — | COND? | NO CUMPLIDO | E8 → — | — | BR-008 | CRÍTICA | Plan, fase 2 | — |
| PSFE-005 | Certificado digital de persona física para procedimientos tributarios | idem | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | ALTA | — | — |
| PSFE-006 | Obligaciones tributarias y deberes formales al día | idem | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | CRÍTICA | Certificación de la DGII | — |
| PSFE-007 | Software conforme a las especificaciones de la DGII | Decreto 587-24 | — | OBL | NO CUMPLIDO | E1+E6+E8 → E2 | `einvoicing` | BR-001…006, 011, 012 | CRÍTICA | Plan, fase 1 | Certificación |
| PSFE-008 | Bitácoras y trazabilidad de las operaciones fiscales | Decreto 587-24? | — | OBL? | PARCIAL | E2+E5 → E2 | `fiscal_submissions`, `audit` | BR-022 | MEDIA | Historial inmutable | — |
| PSFE-009 | Control de cambios | idem | — | OBL? | PARCIAL | E5+E7 → E5 (Git, CI, PR) | `.github/workflows` | Sin procedimiento aprobado | MEDIA | Redactarlo y aprobarlo | — |
| PSFE-010 | Respaldos y recuperación | idem | — | OBL? | NO VERIFICADO | E5+E3 → — | — | BR-025 | ALTA | Ensayo de restauración | TEST-026 |
| PSFE-011 | Página web institucional | DOC-36? | — | OBL? | NO VERIFICADO | E7 → — | — | — | MEDIA | — | — |
| PSFE-012 | Formulario FI-GDF-017 | DOC-35 | — | OBL | NO CUMPLIDO | E7 → — | — | BR-009 | CRÍTICA | — | — |
| PSFE-013 | Política de seguridad de la información | DOC-36? | — | OBL? | NO CUMPLIDO | E7 → — | `SECURITY.md` (divulgación de vulnerabilidades, no es una política) | BR-009 | ALTA | — | — |
| PSFE-014 | Plan de continuidad operativa | idem | — | OBL? | NO CUMPLIDO | E7 → — | — | BR-009 | ALTA | — | — |
| PSFE-015 | Protección de datos personales | Ley 172-13 | — | OBL | NO VERIFICADO | E7 → — | — | BR-015 | ALTA | Revisión jurídica | — |
| PSFE-016 | Canales de soporte, tiempos de respuesta y SLA | DOC-36? | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | MEDIA | — | — |
| PSFE-017 | Responsable de contacto ante la DGII | idem | — | OBL? | NO VERIFICADO | E7 → — | — | BR-009 | MEDIA | — | — |
| PSFE-018 | Certificaciones de seguridad (p. ej. ISO 27001) | idem | — | OPC? | NO VERIFICADO | E7 → — | — | — | BAJA | Confirmar si se exige | — |
| PSFE-020 | Gestión de certificados conforme al art. 22 | Decreto 587-24, art. 22 | Art. 22 | OBL | NO VERIFICADO | E1+E7 → E2 | `certificate-vault.service.ts` | BR-018 | ALTA | ADR-DGII-003 | — |
| PSFE-030 | Al menos tres contribuyentes certificados como emisores | DOC-36, DOC-40 (según el encargo) | — | OBL? | NO CUMPLIDO | E8 → — | — | BR-008 | CRÍTICA | Plan, fase 3 | Constancias DGII |
| PSFE-031 | Superar la certificación PSFE y obtener la autorización de la DGII | Decreto 587-24 | — | OBL | NO CUMPLIDO | E8 → — | — | — | CRÍTICA | Plan, fase 5 | Resolución DGII |

## D. Seguridad

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SEC-001 | Autenticación endurecida (Argon2, rotación, CSRF, revocación) | OWASP ASVS | V2/V3 | REC | PARCIAL | E4 → E4 (`verify:security`, puertas de sesión) | `auth/` | No se ejecutó `verify:auth-contract` | MEDIA | Ejecutarlo | — |
| SEC-002 | Step-up en las operaciones sensibles fiscales | Interno | — | REC | PARCIAL | E2 → E2 | `einvoicing.controller.ts` | BR-021 | MEDIA | Añadir step-up | Prueba de contrato |
| SEC-003 | Permisos por rol en las rutas e-CF | OWASP API1/API5 | — | OBL | CUMPLIDO | E2+E4 → E2, E4 | `@HasPermission` en todas las rutas | — | — | — | `verify:step-up-coverage` |
| SEC-004 | Dependencias sin vulnerabilidades conocidas | OWASP A06 | — | REC | NO VERIFICADO | E3 → — | `verify:dependency-advisories` (puerta de CI) | No ejecutado (requiere red) | MEDIA | — | CI |
| SEC-005 | Límites de tamaño y de tasa en las rutas públicas de recepción | OWASP API4 | — | OBL | NO APLICA hoy | — | Las rutas no existen (BR-003) | — | — | Diseñarlos con BR-003 | — |
| SEC-006 | Prueba de penetración | REC | — | REC | NO VERIFICADO | E3 → — | — | TEST-028 | MEDIA | Contratarla | — |

## E. Arquitectura SaaS (multiinquilino)

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SAAS-001 | RLS forzado en las tablas fiscales y de certificados | Interno | — | OBL | CUMPLIDO | E3+E4 → E3, E4 | migraciones; `pg_policies` | — | — | — | TEST-011 |
| SAAS-002 | Aislamiento efectivo a través de la aplicación con un rol sin privilegios | Interno | — | OBL | CUMPLIDO | E4 → E4 | `verify:rls-runtime` | — | — | — | TEST-010 |
| SAAS-003 | Trabajos en segundo plano con el inquilino correcto | Interno | — | OBL | CUMPLIDO | E4 → E4 | `verify:rls-runtime` («un trabajo por empresa…») | — | — | — | TEST-010 |
| SAAS-004 | Coherencia entre inquilinos en las claves foráneas (triggers `same_tenant`) | Interno | — | REC | CUMPLIDO | E3 → E3 | `virtex_assert_same_tenant` | — | — | — | `\d fiscal_submissions` |
| SAAS-005 | Caché de tokens DGII aislada por inquilino y ambiente | Interno | — | OBL | CUMPLIDO | E2+E4 → E2, E4 | `DgiiAuthService.cacheKey` | — | — | — | Prueba unitaria |
| SAAS-006 | Entorno fiscal por inquilino, no por proceso | Interno | — | OBL | CUMPLIDO | E2+E4 → E2, E4 | `DgiiConfigService` | Sin TesteCF (BR-017) | — | — | Prueba unitaria |
| SAAS-007 | Ciclo de vida del inquilino compatible con la retención fiscal | Ley 11-92? | — | OBL | NO CUMPLIDO | E3 → E3 | FK `CASCADE` | BR-007 | CRÍTICA | — | — |
| SAAS-008 | Recepción por RNC para muchos contribuyentes | DOC-03 | — | OBL | NO CUMPLIDO | — | No existe | BR-003 | CRÍTICA | — | — |

## F. Gestión de certificados

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CERT-001 | Modelo de custodia admitido por la norma | Decreto 587-24, art. 22; Ley 126-02 | — | OBL | NO VERIFICADO | E1+E7 → E2 | Modelo B | BR-018 | ALTA | Dictamen jurídico y ADR | — |
| CERT-002 | Cifrado en reposo de la clave privada | REC | — | REC | CUMPLIDO | E2+E4 → E2, E4 | AES-256-GCM, scrypt, sal por registro | — | — | — | `certificate-vault.spec.ts` |
| CERT-003 | Clave maestra en KMS o HSM, rotable | REC | — | REC | NO CUMPLIDO | E5 → E2 | Variable de proceso | BR-018 | ALTA | KMS con cifrado de sobre | — |
| CERT-004 | Validez, vigencia y titularidad del certificado | REC | — | OBL | PARCIAL | E2+E4 → E2, E4 | `certificate-inspector.ts`, `loadCertificate` (vencido → error) | Sin consulta de revocación | MEDIA | CRL/OCSP de la entidad emisora | — |
| CERT-005 | Cadena de confianza hasta una entidad autorizada por INDOTEL | Ley 126-02 | — | OBL? | PARCIAL | E1+E2 → E2 | `certificate-trust.ts` (raíces configurables) | Sin raíces cargadas → `no_trust_store` | MEDIA | Cargar las raíces oficiales | — |
| CERT-006 | Auditoría de uso, alta, baja y sustitución | REC | — | REC | NO VERIFICADO | E2 → — | — | BR-022 | MEDIA | Registro de eventos de certificado | — |
| CERT-007 | Avisos de vencimiento | REC | — | REC | NO VERIFICADO | — | `signing-readiness.service.ts` (sin revisar en detalle) | — | BAJA | — | — |

## G. Infraestructura

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OPS-001 | Infraestructura descrita como código | REC | — | REC | NO CUMPLIDO | E5 → — | Sin IaC ni Dockerfile de la API | BR-025 | MEDIA | — | — |
| OPS-002 | TLS, red, cortafuegos, IAM | PSFE? | — | OBL? | NO VERIFICADO | E5 → — | — | BLQ-03 | ALTA | — | — |
| OPS-003 | Respaldos cifrados, fuera del entorno principal, probados | PSFE? | — | OBL? | NO VERIFICADO | E5+E3 → — | Objetivos en `docs/arquitectura/06` | BR-025 | ALTA | — | TEST-026 |
| OPS-004 | Monitoreo y alertas del outbox fiscal | REC | — | REC | NO VERIFICADO | E5 → — | — | BR-020 | MEDIA | — | — |
| OPS-010 | CI con pruebas reales (Postgres y Redis) | REC | — | REC | CUMPLIDO | E5 → E5 | `.github/workflows/ci.yml` | — | — | — | — |
| OPS-011 | Separación de entornos y protección contra efectos externos | REC | — | REC | CUMPLIDO | E2+E4 → E2, E4 | `config/external-effects.ts`, `env.validation.ts` | — | — | — | Prueba unitaria |

## H. Protección de datos

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DP-001 | Base jurídica y finalidad del tratamiento | Ley 172-13 | — | OBL | NO VERIFICADO | E7 → — | — | — | ALTA | Revisión jurídica | — |
| DP-002 | Transferencia internacional (proveedor de IA, cloud) | Ley 172-13 | — | OBL | NO VERIFICADO | E7 → E2 | `bill-capture.service.ts` | BR-015 | ALTA | Evaluación y contratos | — |
| DP-003 | Derechos de los titulares y conservación | Ley 172-13 | — | OBL | NO VERIFICADO | E7 → — | — | Tensión entre borrado y retención fiscal (BR-007) | ALTA | Política de conservación | — |

## I. Continuidad operativa

| ID | Requisito | Fuente | Apartado | Clas. | Estado | Evidencia | Archivo/componente | Brecha | Riesgo | Acción correctiva | Prueba |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CONT-001 | Procedimiento ante la indisponibilidad de la DGII | DOC-10 | — | OBL | PARCIAL | E1+E4 → E4 | outbox | BR-006, BR-020 | CRÍTICA | — | — |
| CONT-002 | Recuperación de operaciones pendientes tras una caída | REC | — | OBL | PARCIAL | E4 → E4 | claim con lease (`LEASE_MINUTES`) | — | MEDIA | — | TEST-004 |
| CONT-003 | Pérdida o vencimiento del certificado | REC | — | OBL | NO VERIFICADO | — | — | — | MEDIA | Procedimiento | — |
| CONT-004 | RPO/RTO medidos | REC | — | REC | NO VERIFICADO | E3 → — | — | BR-025 | ALTA | — | TEST-026 |

## J. Documentación

Ver INFORME_TECNICO.md §9 (los 30 documentos institucionales). Resumen: de los 30, **ninguno** existe como documento institucional vigente y aprobado; 6 existen como documentación técnica interna parcial (arquitectura, flujo de emisión en comentarios de código, despliegue, seguridad de autenticación, ciclo de vida de registros, registro de riesgos de arquitectura).

| ID | Requisito | Estado |
| --- | --- | --- |
| DOC-I-01…30 | Documentos institucionales del encargo, §17 | NO CUMPLIDO (24) · PARCIAL (6) |

## K. Requisitos administrativos

| ID | Requisito | Estado |
| --- | --- | --- |
| ADM-001 | Documentación societaria y poderes de representación | NO VERIFICADO (BLQ-04) |
| ADM-002 | Contratos con los clientes (alcance PSFE, responsabilidades, certificados) | NO VERIFICADO |
| ADM-003 | Contrato con una entidad de certificación autorizada (si se adopta el modelo C) | NO APLICA hasta decidir ADR-DGII-003 |

## L. Pruebas

| ID | Requisito | Estado |
| --- | --- | --- |
| TEST-REQ-001 | Pruebas unitarias e integradas del módulo e-CF en verde | CUMPLIDO (TEST-003, TEST-004) |
| TEST-REQ-002 | Validación XSD automatizada en CI | NO CUMPLIDO (BR-001) |
| TEST-REQ-003 | Pruebas contra TesteCF | NO CUMPLIDO (BLQ-02) |
| TEST-REQ-004 | Pruebas de carga | NO CUMPLIDO |

## M. Certificación

| ID | Requisito | Estado |
| --- | --- | --- |
| CRT-001 | Certificación de la empresa desarrolladora como emisor | NO CUMPLIDO |
| CRT-002 | Tres contribuyentes certificados con el software | NO CUMPLIDO |
| CRT-003 | Autorización PSFE | NO CUMPLIDO |

## Recuento (sin porcentajes)

Se cuentan las 109 filas de las secciones A a I, que tienen estado individual. Los opcionales y los recomendados se cuentan aparte de los obligatorios, y las filas con «?» se cuentan como obligatorias pendientes de confirmar.

| Estado | OBL / OBL? / COND / COND? | REC / OPC / OPC? |
| --- | --- | --- |
| CUMPLIDO | 6 | 5 |
| PARCIAL | 32 | 4 |
| NO CUMPLIDO | 28 | 2 |
| NO VERIFICADO | 24 | 7 |
| NO APLICA | 1 | 0 |

No se presenta un porcentaje de cumplimiento: con 24 requisitos obligatorios sin verificar, cualquier
cifra dependería de lo que se supusiera sobre ellos.
