# Decisiones arquitectónicas (pendientes de aprobación)

Las ADR del producto viven en `docs/arquitectura/adr/`. Estas son propuestas del expediente DGII:
ninguna está aprobada ni implementada.

| ID | Decisión propuesta | Brechas | Estado | Quién decide |
| --- | --- | --- | --- | --- |
| ADR-DGII-001 | Los XSD oficiales se versionan en el repositorio (`docs/dgii/xsd/`, con hash) y se validan en la emisión y en CI | BR-001 | PROPUESTA | Ingeniería |
| ADR-DGII-002 | Sellado único: el payload firmado es inmutable; los reintentos transmiten los mismos bytes | BR-006, BR-022 | PROPUESTA | Ingeniería y fiscal |
| ADR-DGII-003 | Modelo de custodia de certificados: B endurecido ahora, C si el dictamen lo exige | BR-018 | **BLOQUEADA** por el dictamen jurídico sobre el art. 22 del Decreto 587-24 | Dirección, asesoría jurídica |
| ADR-DGII-004 | Recepción PSFE como servicio público y multiinquilino, direccionado por RNC | BR-003, BR-004, BR-016, BR-027 | PROPUESTA (depende de DOC-03) | Ingeniería |
| ADR-DGII-005 | Archivo WORM con retención legal, separado del ciclo de vida del inquilino | BR-007 | **BLOQUEADA** por la confirmación jurídica del plazo de conservación | Dirección, asesoría jurídica |
| ADR-DGII-006 | En la recepción de compras, la IA se usa solo después de la validación fiscal, y con una evaluación de la transferencia de datos | BR-015 | PROPUESTA | Ingeniería, protección de datos |
