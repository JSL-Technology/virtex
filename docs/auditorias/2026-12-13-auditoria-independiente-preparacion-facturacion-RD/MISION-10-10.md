# Misión «Virtex 10/10»: informe final

**Fecha:** 13-dic-2026 · **Rama:** `claude/peaceful-heisenberg-ssuhsd` · **PR:** #205 (borrador)
**Base:** `b54d8019`, con I-01 a I-05 ya corregidos (ver [REMEDIACION.md](REMEDIACION.md)).
**Commits de esta misión:**
- `4dc1b79a`: A-02, documentos emitidos inmutables.
- `7bb2ea96`: A-01, una sola regla de redondeo.
- `d10c1d4d`: ADR-0030 y ruleset.

> Regla de lectura: lo que figura como **Resuelto** tiene evidencia ejecutada en esta sesión, con el comando y el resultado. Lo que no se ejecutó se marca **No verificado**. Ninguna cifra de rendimiento es inventada: no se hicieron pruebas de carga y no hay cifras.

---

## 1. Resumen ejecutivo

El núcleo financiero y fiscal ya era sólido antes de la misión:
- libro mayor con invariantes en base de datos (`LedgerInvariants`);
- retención fiscal protegida (`FiscalRecordRetention`);
- RLS en todas las tablas de inquilino, verificado por `verify:rls` y `verify:tenancy`;
- emisión e-CF con consulta previa a la DGII antes de retransmitir;
- 465 suites de Jest.

La auditoría encontró dos debilidades estructurales y las arrancó de raíz:

1. **A-02 (Alto).** Los importes y líneas de una factura emitida, y de una venta o devolución de caja cobrada, eran inmutables solo por disciplina del código de aplicación. Cualquier `UPDATE` posterior podía reescribir un documento ya declarado a la DGII. Ahora la base de datos lo impide.
2. **A-01 (Medio).** Había 44 redondeos de dinero hechos a mano con `Math.round(x*100)/100`. Esa fórmula imprime 1.00 para 1.005; afectaba, entre otros, a los formatos 606/607 y a los registros fiscales de nómina. Ahora hay una sola regla (`common/money`) y CI rechaza las desviaciones.

Quedan acciones que requieren tu autorización (§9) y áreas que no se evaluaron con profundidad suficiente para puntuarlas (§11).

## 2. Alcance y método

- Lectura crítica del código del API: dinero, facturación, e-CF, POS, mercados, contabilidad, almacenamiento y RLS.
- Ejecución real sobre PostgreSQL 16 y Redis locales:
  - todas las migraciones;
  - la suite completa de Jest del API;
  - los verificadores `verify:*`;
  - `check:schema-drift`;
  - `tsc`;
  - `npm audit`.
- No se tocó producción, no se aplicaron rulesets, no se rotaron secretos ni se borraron datos.

## 3. Matriz de hallazgos

| ID | Área | Problema | Causa raíz | Impacto | Prob. | Severidad | Evidencia | Solución | Prioridad | Criterio verificable | Estado |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A-02 | Integridad BD / fiscal | Importes, líneas y contexto de facturas emitidas y ventas POS modificables por `UPDATE` | La inmutabilidad vivía solo en servicios; la BD no la conocía | Un documento declarado a la DGII podía divergir de su XML y de su asiento sin rastro | Media (scripts, soporte, bugs futuros) | **Alto** | Antes de la corrección, `UPDATE invoices SET total=…` sobre una factura emitida tenía éxito | Triggers `BEFORE` que sellan el documento con la transacción emisora (`sealed_by_transaction`) | P1 | `issued-invoice-snapshot.integration.spec.ts` 9/9; suite completa verde | **Resuelto** |
| A-01 | Dinero | 44 redondeos ad hoc en coma flotante | Sin regla única impuesta; cada módulo copió su `Math.round` | 1.005 → 1.00 en 606/607, nómina, cotizaciones y tolerancias e-CF | Alta (todo importe con medio centavo) | **Medio** | `tools/verify/money-rounding.mjs` sobre `b54d8019` lista los sitios | Todo pasa por `common/money` (decimal exacto, mitad lejos de cero); verificador en CI | P1 | `npm run verify:money-rounding` OK; Jest completo verde | **Resuelto** |
| A-03 | e-CF | Tolerancias de cuadre (total, ITBIS por línea, formas de pago) comparadas en `float` | Mismo origen que A-01 | Un céntimo podía caer a un lado u otro del límite por ruido binario | Baja | **Medio** | `ecf-xml-builder.service.ts`, `ecf-validator.service.ts`, `dgii.adapter.ts` | Comparación en centavos enteros; tolerancia 0 en la moneda del documento | P1 | `verify:ecf` OK; Jest e-CF verde | **Resuelto** |
| A-04 | Gobernanza | `main` sin ruleset aplicado; el check requerido no estaba atado a un emisor | Requiere permisos de administrador | Un check homónimo de otra app podría satisfacer la regla; merges sin CI | Baja | **Medio** | `.github/rulesets/main.json`, `tools/ci/apply-branch-ruleset.sh` | Fichero preparado: `integration_id` 15368 (GitHub Actions) y CodeQL sin alertas altas | P1 | Ruleset activo en `main` (lo verifica un admin) | **Preparado, pendiente de autorización** |
| A-05 | Dependencias | `tar` ≤ 8.0.1 con avisos altos | Transitiva de `@angular/cli` (pacote) y `electron-builder` | Solo herramientas de construcción; producción tiene 0 altas | Baja | **Bajo** | `npm audit`: 1 alta (todo el árbol); `npm audit --omit=dev`: 0 altas | Requiere salto mayor 7 → 8 dentro de herramientas de terceros: no se fuerza con `overrides` sin probar empaquetado Electron y CLI | P3 | `npm audit` sin altas | **Abierto** (riesgo aceptado temporalmente) |
| A-06 | Multi-tenant | `storage_pending_deletions` sin `organization_id` ni RLS | Decisión de diseño | Ninguno verificado | — | **Informativo** | Claves aleatorias (`newObjectKey`), sin datos de inquilino; solo las escribe el servidor | Se mantiene global (§6) | — | — | **Evaluado, sin cambio** |
| ~~A-07~~ | CI | «CI no bloquea dependencias vulnerables» | — | — | — | — | `verify:dependency-advisories` ya existe | — | — | — | **Retirado** (falso positivo propio) |

## 4. Qué se cambió (A-02)

- **Migración `1790131200000-IssuedInvoiceSnapshotImmutable`:**
  - columna `invoices.sealed_by_transaction`;
  - funciones `virtex_guard_issued_invoice` y `virtex_guard_issued_invoice_line`.
- **Sellado.** Se sella al insertar ya emitida, o en la transición Borrador → emitida. Se usa `pg_current_xact_id()`, que es el mismo dentro de un savepoint. El sello no se mueve.
- **Congelado.** Toda transacción posterior encuentra congelados:
  - organización, sucursal, número, tipo, factura original, fecha y moneda;
  - tasa de cambio, subtotales, descuentos, impuestos, selectivo y propina;
  - retenciones y su determinación;
  - total, neto a cobrar y total en moneda base.
- **Líneas.** No se añaden, borran ni cambian. Solo `unit_cost` y `credited_quantity` siguen moviéndose.
- **Lo que sigue cambiando:** saldo, estado (salvo volver a Borrador), acreditado, costo de venta, notas, NCF y datos de entrega.
- **Migración `1790131300000-PosDocumentsSnapshotImmutable`.** Aplica lo mismo a `pos_sales` y `pos_sale_returns`, que se sellan al insertar.
  - Lo cobrado queda como se cobró: líneas, pagos, totales, efectivo y cambio.
  - Siguen cambiando la anulación y sus motivos, el rechazo fiscal y la sincronización fuera de línea.
- **Escape.** El único es `SET LOCAL virtex.fiscal_retention_override = 'on'`, el mismo override auditado que ya usa la retención fiscal.
- **Filas anteriores.** Los documentos previos no tienen sello y quedan congelados desde el primer momento. No hay relleno ni ventana.
- **Reversible.** Ambas migraciones tienen un `down()` completo y ninguna es destructiva: añaden una columna anulable y triggers.
- **Fixtures de pruebas corregidos.** Hubo tres pruebas que escribían documentos de un modo que la aplicación nunca usa: `dgii-reports`, `profitability` y `collections`.
  - Dos escribían la factura emitida y sus líneas en *autocommits* separados.
  - Una movía una factura emitida a otra sucursal después de emitirla.
  - Se corrigieron los fixtures; **no se relajó el trigger**.

## 5. Qué se cambió (A-01 y A-03)

- `common/money` es la única regla: decimal exacto (`toExponential` + `BigInt`), mitad lejos de cero, y error ante valores no finitos.
- Se reescribieron 44 sitios en cuentas por pagar, activos fijos, inventario, compras, facturación, cotizaciones, nómina, IA de flujo de caja y estados de cuenta.
- Los mercados (`do`, `mx`) llegan a esa regla a través de `markets/kit/money`, como exige `market-structure.spec`.
- La conversión a moneda base usa ahora `convertToCurrency`, en las unidades menores de la moneda base. Cubre factura, nota de crédito, nota de débito y cotización.
- `tools/verify/money-rounding.mjs` se añade como paso de CI. Lista 15 excepciones que no son dinero (porcentajes, puntuaciones, MB, segundos), cada una con su motivo; una excepción que deja de usarse hace fallar el check.

## 6. `storage_pending_deletions`: reevaluación explícita

Se mantiene global, sin RLS, por cuatro razones:
1. Las claves son aleatorias (`newObjectKey`) y no contienen datos de inquilino.
2. Solo las inserta el servidor a partir de registros que ya pasaron por RLS.
3. El barrido corre en el mismo proceso y con el mismo rol que la aplicación. No existe un rol de *worker* distinto al que darle una política.
4. Añadir `organization_id` obligaría al barrido a fijar un inquilino por fila sin ganar aislamiento real.

**Condición para revisarlo:** si alguna vez el barrido se separa a un servicio con otro rol, o la clave pasa a llevar datos del inquilino.

## 7. Pruebas ejecutadas (reales, en esta sesión)

| Prueba | Resultado |
|---|---|
| `npx jest -c apps/backend/api/jest.config.cts --ci` (API completo, BD real) | 465 suites, 5887 pruebas. La primera pasada dio 1 fallo (fixture de `collections`, §4); tras corregirlo, `collections` dio 29/29. **No se repitió la suite completa** después de ese último arreglo, que solo toca un fixture. |
| `issued-invoice-snapshot.integration.spec.ts` | 9/9 |
| Jest de `markets/` | 837/837 |
| Jest POS | 82/82 |
| `verify:invoicing`, `verify:ecf`, `verify:purchasing`, `verify:ledger`, `verify:journal-api`, `verify:fixed-assets`, `verify:provisioning`, `verify:markets`, `verify:rls`, `verify:tenancy`, `verify:boundaries`, `verify:money-rounding`, `verify:numeric-transformers` | Todos OK |
| `check:schema-drift` | rc=0 |
| `tsc` del API | Sin errores |
| CI de GitHub sobre `d10c1d4d` | Ver el PR #205; se informa aparte |

**No ejecutadas:** pruebas de carga, mutación, caos, e2e de navegador, rendimiento ni contrato con la DGII real. No se afirma nada sobre ellas.

## 8. Decisiones de arquitectura

[ADR-0030](../../arquitectura/adr/0030-documento-emitido-inmutable-y-redondeo-unico.md) documenta el sello por transacción y la regla única de redondeo. Alternativas rechazadas:
- `decimal.js` en todo el código: dependencia nueva y migración masiva sin ganancia sobre el decimal exacto ya existente;
- una tabla de *snapshots*: duplica datos y crea una segunda fuente de verdad;
- congelar solo por estado: no permite que la transacción emisora termine sus propias escrituras.

## 9. Acciones que requieren tu autorización (no realizadas)

1. **Aplicar el ruleset** de `.github/rulesets/main.json` a `main`, con `tools/ci/apply-branch-ruleset.sh` (requiere un token de administrador).
2. **Revisiones obligatorias.** Hoy `required_approving_review_count` es 0. Con un único propietario y sin *bypass actors*, subirlo a 1 bloquearía tus propios merges. Decide entre:
   - mantener 0;
   - añadir un segundo revisor;
   - o añadir un *bypass* para el propietario.
3. **Fusionar el PR #205.**
4. **Ejecutar las migraciones A-02 en producción.** No son destructivas, pero activan triggers sobre `invoices`, `invoice_line_item`, `pos_sales` y `pos_sale_returns`. Recomendación: ejecutarlas primero en *staging* y comprobar que ningún proceso nocturno o script de soporte reescribe importes de documentos emitidos; si alguno lo hace, ese proceso es el defecto.

## 10. Riesgos residuales

- **Rendimiento:** sin pruebas de carga no hay cifras. El coste de los triggers es una comparación de columnas por fila actualizada, sin consultas adicionales salvo en las líneas (una lectura de la cabecera por PK). No está medido.
- **`tar` (A-05):** queda abierto mientras Angular CLI y electron-builder no adopten tar 8.
- **Dependabot vs. `npm audit`.** GitHub informó al hacer push «26 vulnerabilidades en la rama por defecto (17 altas)». `npm audit` en esta sesión da 1 paquete alto (`tar`) en `package-lock.json`, y 0 en `apps/desktop/package-lock.json`. La diferencia probable es que Dependabot cuenta una alerta por aviso y `tar` acumula 22 avisos. **No está confirmado:** esta sesión no tiene permiso para leer las alertas de Dependabot (HTTP 403). Revísalas en Security → Dependabot.
- **Normativa:** RST, IR-1 e IR-18 están fuera del alcance técnico. Se refuerza un punto de la auditoría inicial: la homologación de la DGII y las pruebas de certificación reales no las sustituye ningún test local.
- **Override fiscal:** el override sigue existiendo por diseño. Su uso queda en el registro de auditoría, pero un rol con acceso SQL directo puede activarlo.

## 11. Matriz 0–10 por dimensión (sin dieces de cortesía)

| Dimensión | Nota | Justificación |
|---|---|---|
| Arquitectura financiera (fuente única, precisión decimal) | **9** | Regla única impuesta por CI, inmutabilidad en BD y libro mayor con invariantes. Falta: verificación por propiedades de todas las conversiones multimoneda. |
| Emisión fiscal e-CF (idempotencia, estados, reintentos) | **8.5** | Consulta previa antes de retransmitir, montos con una sola fuente (I-01), comparaciones en centavos. Falta: certificación real con la DGII y pruebas de caos del transporte. |
| Seguridad multi-tenant / RLS | **8.5** | `verify:rls` y `verify:tenancy` en CI; tabla global justificada. No se hizo pentest. |
| Integridad de base de datos | **9** | Invariantes de mayor, retención fiscal y ahora documentos emitidos y POS. |
| Calidad de código y ADRs | **8** | 30 ADRs y fronteras verificadas. Prettier no se exige en CI y gran parte del código no pasa `prettier --check`. |
| Testing | **7.5** | Suite amplia contra BD real y verificadores de dominio. Sin pruebas de mutación, carga ni caos. |
| CI/CD y gobernanza | **6.5** | CI agregado y CodeQL en verde, pero **el ruleset no está aplicado**: hoy nada impide un merge en rojo. Con el ruleset aplicado subiría a ~8.5. |
| Cumplimiento fiscal RD (técnico) | **8** | Ver INFORME.md. Pendiente: homologación real. |
| Arquitectura y escalabilidad | **N/E** | Sin pruebas de carga no se puntúa. |
| Frontend y design system | **N/E** | No auditado en profundidad en esta misión. |
| Observabilidad | **N/E** | No auditada en profundidad en esta misión. |

## 12. Próximos pasos recomendados

1. Autorizar y aplicar el ruleset (§9.1–9.2).
2. Ejecutar las migraciones A-02 en *staging* y vigilar los errores `check_violation` durante una semana.
3. Hacer pruebas de carga reproducibles (k6 o similar) sobre emisión de facturas y POS, y medir el coste de los triggers.
4. Auditar con la misma profundidad el frontend y la observabilidad, para puntuarlos.
5. Hacer pruebas de mutación (Stryker) sobre `common/money`, `sales-tax.engine` y el builder e-CF.
6. Exigir Prettier en CI tras un commit único de formateo acordado con el equipo.
