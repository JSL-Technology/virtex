# Estado de la auditoría (referencia principal entre sesiones)

| Campo | Valor |
| --- | --- |
| Objetivo | Determinar, con evidencia, la preparación del ERP como emisor e-CF y de la empresa para solicitar la autorización PSFE ante la DGII |
| Fecha de inicio | 2026-12-09 |
| Última actualización | 2026-12-09 |
| Versión del proyecto | `@virtex/source` 0.0.0 (monorepo sin versión publicada) |
| Commit auditado | `df1edb4031a2ed85e77003e7dcc07d20cadba76b` |
| Rama de trabajo | `ccr-57149fa1-zpxb45` |
| Estado global | **PARCIALMENTE COMPLETADA** |
| Dictamen vigente | **1. NO PREPARADO** (INFORME_EJECUTIVO.md §N) |

## Fases

| Fase del encargo | Estado | Nota |
| --- | --- | --- |
| 0 · Reconocimiento del entorno | COMPLETADA | LIMITACIONES_Y_BLOQUEOS.md §1 |
| 1 · Inventario | PARCIAL | e-CF completo; los otros 24 módulos solo inventariados |
| 2 · Documentación oficial | **BLOQUEADA** | Índice obtenido (40 documentos); ninguno descargado (BLQ-01) |
| 3 · Auditoría técnica e-CF | PARCIAL | Código revisado y XML generado; sin contraste con XSD ni DOC-01/03/04 |
| 4 · Emisor electrónico | PARCIAL | Requisitos de software evaluados; administrativos sin evidencia |
| 5 · PSFE | PARCIAL | Requisitos enumerados; ninguno con evidencia; normativa sin leer |
| 6 · Certificados (art. 22) | PARCIAL | Modelo actual caracterizado; dictamen jurídico pendiente |
| 7 · Multiinquilino | PARCIAL | RLS comprobado; pruebas 2, 8, 9 y 10 de §12 sin ejecutar |
| 8 · Seguridad | PARCIAL | Puertas del repositorio ejecutadas; sin pentest ni OWASP completo |
| 9 · Infraestructura | BLOQUEADA | BLQ-03 |
| 10 · Concurrencia y rendimiento | PARCIAL | Sin pruebas de carga |
| 11 · Pruebas | PARCIAL | 30 fichas: 14 aprobadas, 10 bloqueadas |
| 12 · Documentación institucional | COMPLETADA (evaluación) | INFORME_TECNICO.md §9 |
| 13 · Matriz | COMPLETADA para lo accesible | 109 filas |
| 14 · Brechas y riesgos | COMPLETADA para lo accesible | 27 brechas, 16 riesgos |
| 15 · Plan de corrección | COMPLETADA (propuesta) | Sin cambios de código: ninguno estaba autorizado |
| 16 · Hoja de ruta | COMPLETADA (propuesta) | PLAN_DE_CERTIFICACION.md |
| 17 · Expediente | COMPLETADO | Este directorio |

## Archivos revisados en detalle

`einvoicing/regimes/do/*` (endpoints, auth, signer, xml-builder, adapter, transport, estado,
config, event-xml-builder), `einvoicing/services/fiscal-submission.service.ts`,
`certificate-vault.service.ts`, `certificate-policy.ts`, `certificate-trust.ts`,
`einvoicing.controller.ts`, `fiscal-regime-settings.controller.ts` (rutas),
`invoices/entities/invoice.entity.ts` (moneda), `invoices/services/invoice-renderer.service.ts`
(QR), `accounts-payable/bill-capture.service.ts` (XML), la migración `TenantDeletionFinance`,
`tools/verify/ecf-conformance.ts`, `.github/workflows/ci.yml` (roles) y
`docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md`. Esquema real de `fiscal_submissions`,
`fiscal_document_ranges`, `signing_certificates`, las políticas RLS y las FK.

## Documentos descargados

Ninguno. El índice está en DOCUMENTACION_OFICIAL.md y en `docs/dgii/manifiesto.tsv`.

## Pruebas ejecutadas

RESULTADOS_DE_PRUEBAS.md. Registros en `LOGS/2026-12-09/` y hashes en `HASHES/2026-12-09.sha256`.

## Cambios realizados en el código del producto

**Ninguno.** Solo se añadieron documentos y un script de evidencia en `docs/` (REGISTRO_DE_CAMBIOS.md).

## Bloqueos

BLQ-01 (documentación), BLQ-02 (DGII), BLQ-03 (infraestructura), BLQ-04 (evidencia
administrativa). Ver LIMITACIONES_Y_BLOQUEOS.md.

## Decisiones pendientes del responsable del proyecto

1. Descargar la documentación (T-00) o autorizar en los permisos la descarga desde `dgii.gov.do`.
2. Encargar el dictamen jurídico (T-02): art. 22, conservación, Ley 172-13.
3. Autorizar las mitigaciones inmediatas: bloquear la divisa en e-CF (BR-005) y step-up para certificados (BR-021).
4. Autorizar el inicio de la fase 1 y su orden.

## Próxima acción concreta

**Con los archivos de la DGII en `docs/dgii/`:** ejecutar `xmllint --noout --schema` con cada XSD
sobre las muestras de `PRUEBAS/scripts/ecf-xml-probe.ts` (TEST-007); leer DOC-01, 03, 04, 05, 07,
10, 14, 17 y 18; y convertir cada «pendiente de contraste» de BR-002, 003, 011, 012, 013, 014, 020 y
023 en confirmado o descartado (T-01). Actualizar la matriz y este archivo.

## Protocolo para retomar en una sesión nueva

1. Leer este archivo.
2. `git log --oneline df1edb40..HEAD -- apps/backend/api/src/app/einvoicing apps/backend/api/src/app/invoices` para ver si el código auditado cambió. Si cambió, las evidencias E2 y E3 de esos archivos **dejan de ser vigentes** y deben repetirse.
3. Comprobar si `docs/dgii/hashes-sha256.tsv` existe (señal de que se descargaron los documentos).
4. Levantar Postgres 16 y Redis 7, migrar `virtex_test` y repetir TEST-003, TEST-004 y TEST-010 antes de continuar.
5. Seguir desde «Próxima acción concreta».
