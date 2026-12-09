# Resultados de pruebas

**Fecha:** 2026-12-09 · **Código:** commit `df1edb40` · **Entorno:** contenedor de la auditoría,
Node 22.23.5, PostgreSQL 16 local (sin pgvector), Redis 7 local, `NODE_ENV=test`.
Registros completos en [`LOGS/2026-12-09/`](LOGS/2026-12-09/); sus SHA-256 están en
[`HASHES/2026-12-09.sha256`](HASHES/2026-12-09.sha256).

**Lectura obligatoria:** ninguna de estas pruebas habla con la DGII. Cuando una prueba
«transmite», lo hace contra un doble de prueba. Que aprueben demuestra la coherencia interna del
código, **no** que la DGII acepte lo que produce.

## Resumen

| Estado | Pruebas |
| --- | --- |
| APROBADO | TEST-001, 002, 003, 004, 005, 006, 008, 009, 010, 011, 012, 021, 022, 023 |
| APROBADO con hallazgos | TEST-024 (el XML se genera, pero muestra desviaciones: ver BR-011) |
| FALLIDO | TEST-020 (4 subpruebas de política del escritorio, fuera del alcance e-CF) |
| BLOQUEADO | TEST-007, 013, 014, 015, 016, 017, 018, 019, 025, 026 |
| NO EJECUTADO | TEST-027, 028, 029, 030 |

## Fichas

### TEST-001 · Instalación de dependencias
- **Objetivo:** que el monorepo se instale de forma reproducible desde el lockfile.
- **Comando:** `npm ci --ignore-scripts --no-audit --no-fund`
- **Esperado:** código 0. **Obtenido:** código 0. **Estado:** APROBADO.
- **Observación:** `--ignore-scripts` por seguridad (no se ejecutan scripts de instalación de terceros sin inspeccionar).

### TEST-002 · Migraciones sobre base vacía
- **Requisito:** OPS-010 (el esquema se reconstruye desde las migraciones).
- **Comando:** `DB_NAME=erp npm run migration:run` y `DB_NAME=virtex_test npm run migration:run`
- **Esperado:** todas las migraciones se aplican. **Obtenido:** 235 migraciones aplicadas en ambas bases. **Estado:** APROBADO.
- **Evidencia:** `LOGS/2026-12-09/migrations-resumen.log`, `migrations-test-resumen.log`.

### TEST-003 · Pruebas unitarias del módulo `einvoicing`, sin base de datos
- **Comando:** `npx jest -c apps/backend/api/jest.config.cts apps/backend/api/src/app/einvoicing --testPathIgnorePatterns integration`
- **Obtenido:** 17 suites aprobadas y 1 omitida; 216 pruebas aprobadas y 26 omitidas. **Estado:** APROBADO.
- **Evidencia:** `LOGS/2026-12-09/jest-einvoicing.log`.

### TEST-004 · `einvoicing` + `invoices` con PostgreSQL real
- **Requisito:** ECF-020 (persistencia), ECF-024 (idempotencia), ECF-026 (secuencias).
- **Comando:** `NODE_ENV=test DB_HOST=localhost DB_NAME=virtex_test … npx jest -c apps/backend/api/jest.config.cts apps/backend/api/src/app/einvoicing apps/backend/api/src/app/invoices`
- **Obtenido:** 29 de 29 suites, **410 de 410 pruebas aprobadas**. **Estado:** APROBADO.
- **Nota de procedimiento:** la primera ejecución falló en 6 suites (`relation "organizations" does not exist`) porque el auditor había migrado la base equivocada. Se corrigió y se repitió. No era un defecto del producto.
- **Cubre, entre otras cosas:** dos procesos que compiten por el mismo envío y solo uno transmite; un envío registrado dos veces es una sola obligación; una respuesta perdida queda `SENT` y se consulta, sin reenviar; anulación de rangos contra Postgres.
- **Evidencia:** `LOGS/2026-12-09/jest-int.log`.

### TEST-005 · `verify:ecf` (conformidad e-CF del propio repositorio)
- **Comando:** `npm run verify:ecf`
- **Obtenido:** «EL e-CF SE CONSTRUYE, VALIDA Y FIRMA CONFORME AL FORMATO DE LA DGII». **Estado:** APROBADO.
- **Limitación crítica:** la frase sobrestima lo que la prueba comprueba. El script valida el XML contra **las reglas del propio validador del producto** (`EcfValidatorService`) y verifica la firma con la misma biblioteca que la creó. **No usa ningún XSD oficial** (el repositorio no contiene ninguno). No es evidencia de conformidad con el formato de la DGII (BR-001).
- **Evidencia:** `LOGS/2026-12-09/verify_ecf.log`.

### TEST-006 · `verify:invoicing` (ciclo de vida de facturación)
- **Obtenido:** «UN INQUILINO NUEVO EMITE, CONTABILIZA Y ACREDITA CORRECTAMENTE». **Estado:** APROBADO.
- **Evidencia:** `LOGS/2026-12-09/verify_invoicing.log`.

### TEST-007 · Validación XSD contra los esquemas oficiales
- **Requisito:** ECF-010…ECF-019. **Estado:** **BLOQUEADO** (BLQ-01: XSD no disponibles).
- **Preparado:** `xmllint` está instalado y los XML de muestra se generan con `PRUEBAS/scripts/ecf-xml-probe.ts`. Con los XSD en `docs/dgii/xsd/`, la prueba es: `xmllint --noout --schema "docs/dgii/xsd/e-CF 31 v.1.0.xsd" muestra.xml`.

### TEST-008 · Firma XMLDSig y verificación
- **Cubierto por:** `regimes/xml-signature.spec.ts`, `verify:ecf`. **Estado:** APROBADO (firma verificable con `xml-crypto`).
- **Limitación:** no está verificado que el perfil de firma coincida con «Firmado de e-CF» (DOC-07), ni que la DGII la acepte (BR-023).

### TEST-009 · `verify:rls` (políticas de aislamiento en la base)
- **Obtenido:** «Aislamiento por empresa verificado contra la base de datos». **Estado:** APROBADO.

### TEST-010 · `verify:rls-runtime` como rol `virtex_app`
- **Requisito:** SAAS-001…SAAS-004.
- **Comando:** `DB_USERNAME=virtex_app npm run verify:rls-runtime`
- **Obtenido:** 17 comprobaciones aprobadas (repositorio sin filtro, query builder, transacciones, query runner propio, trabajos por empresa, SSO). **Estado:** APROBADO.
- **Nota:** como `postgres` (superusuario) el script se niega a correr, con razón: las políticas no aplican al dueño de las tablas.
- **Evidencia:** `LOGS/2026-12-09/verify_rls-runtime.log`.

### TEST-011 · Cobertura RLS de las tablas fiscales y de certificados
- **Comando:** consulta a `pg_class`/`pg_policies` (ver INFORME_TECNICO §6).
- **Obtenido:** `signing_certificates`, `fiscal_submissions`, `fiscal_document_ranges`, `fiscal_document_events`, `fiscal_regime_settings`, `invoices`, `vendor_bills` y `vendor_bill_attachments` tienen RLS **activado y forzado**, con política `tenant_isolation`. **Estado:** APROBADO.

### TEST-012 · `verify:tenancy`, `verify:tenant-scope`, `verify:control-plane-access`, `verify:boot`
- **Obtenido:** las cuatro aprobadas. `verify:boot` advierte, con razón, que como superusuario las 190 políticas no rigen. **Estado:** APROBADO.

### TEST-013 · Autenticación (semilla) contra TesteCF/CerteCF · **BLOQUEADO** (BLQ-02)
### TEST-014 · Recepción de e-CF por la DGII · **BLOQUEADO** (BLQ-02)
### TEST-015 · Consulta de estado y trackIds · **BLOQUEADO** (BLQ-02)
### TEST-016 · Aprobación comercial y anulación ante la DGII · **BLOQUEADO** (BLQ-02)
### TEST-017 · Resumen de factura de consumo (RFCE) · **BLOQUEADO**: no existe implementación que probar (BR-002)
### TEST-018 · Acuse de recibo (ARECF) · **BLOQUEADO**: no existe implementación (BR-004)
### TEST-019 · Servicios web del emisor como receptor · **BLOQUEADO**: no existen (BR-003)

### TEST-020 · `verify:security`
- **Obtenido:** las puertas de inquilinato, entorno, criptografía, roles, sesiones y step-up aprueban. **Fallan 4 subpruebas** de `verify:desktop-policy` (12, 13, 14 y 36: manifiestos firmados del actualizador de la aplicación de escritorio). **Estado:** FALLIDO.
- **Observación:** está fuera del alcance e-CF y puede depender del entorno. No se investigó la causa: queda como BR-026.
- **Evidencia:** `LOGS/2026-12-09/verify_security.log`.

### TEST-021 · Concurrencia: dos procesos por el mismo envío
- Incluido en TEST-004 (`fiscal-submission.spec.ts`, «two workers racing for the same document: exactly one transmits»). **Estado:** APROBADO.

### TEST-022 · Secuencias con bloqueo (`SELECT … FOR UPDATE`)
- Incluido en TEST-004 (`market-numbering.integration.spec.ts`). **Estado:** APROBADO. No hay prueba de carga.

### TEST-023 · Idempotencia: respuesta perdida y adopción de trackId
- Incluido en TEST-003 y TEST-004 (`dgii.adapter.spec.ts`: «trackId existente adoptado»). **Estado:** APROBADO, contra doble de prueba.

### TEST-024 · Generación de XML de muestra (E31, E31 con descuento e ISC, E31 a crédito, E32, E34)
- **Objetivo:** observar el XML real que produce el constructor, para contrastarlo con el formato oficial.
- **Comando:** `TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json npx ts-node -r tsconfig-paths/register docs/auditoria-dgii/PRUEBAS/scripts/ecf-xml-probe.ts`
- **Datos:** RNC ficticios (101000001, 131000002). No hay datos reales de contribuyentes.
- **Obtenido (hechos):** (a) todos los tipos emiten `<InformacionesAdicionales><CorreoEmisor>`; (b) `TablaFormasPago` aparece antes que `FechaLimitePago` y `TerminoPago`; (c) con descuento se emite un elemento vacío `<SubDescuentoPorcentaje/>`; (d) con ISC se emite `MontoImpuestoSelectivoConsumoEspecifico` dentro de `Item`; (e) el E34 no lleva `IndicadorNotaCredito`.
- **Estado:** APROBADO con hallazgos. Que (a) a (e) sean incumplimientos es una **hipótesis** que hay que confirmar con DOC-14 y los XSD (BR-011).
- **Evidencia:** `PRUEBAS/ecf-probe-output.txt`.

### TEST-025 · Representación impresa frente a los modelos ilustrativos · **BLOQUEADO** (DOC-02)
### TEST-026 · Restauración de respaldo · **BLOQUEADO** (BLQ-03)
### TEST-027 · Carga y rendimiento · **NO EJECUTADO** (no hay entorno representativo)
### TEST-028 · Pruebas de penetración / OWASP API · **NO EJECUTADO**
### TEST-029 · Compilación (`nx build api`) y `typecheck` · **NO EJECUTADO** en esta sesión (CI los ejecuta)
### TEST-030 · Error 401 de la DGII durante la transmisión
- **Hecho (E2, lectura de código):** `dgii-transport.service.ts` convierte cualquier 4xx salvo 408 y 429 en `estado: 'Rechazado'`, y eso incluye 401 y 403. **NO EJECUTADO** como prueba automatizada; es el primer caso a escribir (BR-010).
