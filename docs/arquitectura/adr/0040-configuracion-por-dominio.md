# ADR-0040 · Cada dominio es dueño de su configuración

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [03](../03-dominios-y-contextos.md), [ADR-0038](0038-contabilizacion-por-contrato.md), hallazgos ARQ-03 de la auditoría arquitectónica de 2026-12-09 y AUDIT-009 de la auditoría de parches

## Contexto

`organization_settings` es una tabla de Identidad. Guardaba la configuración de casi todos los
dominios, junto al color de la marca:

- treinta y cinco cuentas por defecto;
- la política de diferencias de cambio y de cierre del libro;
- la convención de depreciación;
- las tolerancias de compras;
- el control presupuestario;
- los recordatorios de cobro;
- el modo de emisión fiscal;
- la exigencia de MFA.

Cada uno de esos dominios dependía de Identidad para leer sus propias reglas. Cualquier cambio en
una regla tocaba una tabla ajena. Las cuentas por defecto no tenían clave foránea, salvo la de
impuesto selectivo, así que podían apuntar a una cuenta borrada o de otra empresa.

## Decisión

1. **Una tabla por dominio dueño, una fila por empresa.** La clave primaria es `organization_id`.
   Cada tabla tiene FK a `organizations` con `ON DELETE CASCADE`, RLS `tenant_isolation` con
   `FORCE` y permisos para `virtex_app`.

   | Tabla | Dueño | Contenido |
   |---|---|---|
   | `account_defaults` | chart-of-accounts | todas las cuentas `default_*_id`, cada una con FK a `accounts` (`ON DELETE SET NULL`) y guarda de mismo inquilino |
   | `ledger_settings` | accounting | tipo de tasa, tolerancia y antigüedad de cambio, días de contabilización futura, años de archivo, reexpresión por inflación (con `CHECK`) |
   | `fixed_asset_settings` | fixed-assets | convención de depreciación por defecto |
   | `procurement_settings` | procurement | tolerancias de precio y de recepción |
   | `budget_settings` | budgets | modo y tolerancia de control |
   | `collections_settings` | collections | recordatorios automáticos y sus días |
   | `invoicing_settings` | invoices | modo de emisión fiscal |
   | `security_policies` | auth | `require_mfa` |

   `organization_settings` conserva lo que es de la organización.
2. **Una sola implementación de «la fila de la empresa o los valores por defecto del esquema».**
   - `EntitySettingsStore` (`shared/settings`) lee y escribe sobre una entidad. Los valores por
     defecto salen de los metadatos de columna, es decir, del `DEFAULT` de la migración: una sola
     definición, en el esquema.
   - `DomainSettingsProvider` es la clase base del servicio de configuración de cada dominio.
     Registra su store en `DomainSettingsRegistry` (`contracts/settings`), por el que la pantalla
     «Configuración» resuelve cada campo sin conocer los dominios.
   - Cada campo de política declara su regla. Cada cuenta declara el tipo que exige.
3. **Escritura con bloqueo y `save()`, no `upsert`.** TypeORM entrega el `upsert` como un `INSERT`
   sin fila previa. Así, cada cambio llegaba a la auditoría como «creado» y sin el valor anterior
   (AUDIT-009). La carrera de la primera escritura se reintenta una vez.
4. **La configuración se audita por construcción.** `DomainSettingsEntity` lleva `@Audited()`, y
   una entidad que hereda de ella no puede quedar sin auditar. El suscriptor identifica la fila
   por su clave primaria real (`organization_id`), no por un `id` que estas tablas no tienen.

## Consecuencias

- Un dominio lee y cambia sus reglas sin depender de Identidad. La dependencia se invierte: la
  pantalla de configuración depende del registro, no de cada dominio.
- Una cuenta por defecto ya no puede apuntar a una cuenta inexistente ni ajena. La migración
  limpió las que lo hacían, y la regla de contabilización vuelve a la cuenta que el plan etiqueta
  con el rol, que es lo que ya hacía con una columna vacía.
- Los límites que la API ya aplicaba son ahora `CHECK`. Un valor fuera de rango solo pudo
  escribirse a mano; la migración lo lleva al límite más cercano y lo informa con `RAISE NOTICE`.
- Las pruebas escriben la configuración donde vive. `setCompanySettings()` enruta cada campo a la
  entidad que lo posee según los metadatos de TypeORM y rechaza un campo que ninguna tiene.
- Una tabla de dominio no dice si la empresa ya eligió. Su fila existe en cuanto algo escribe una
  de sus reglas (una edición, una importación); mientras la versión anterior leía
  `organization_settings`, insertar esa fila la creaba además con los valores por defecto
  (`1790140600000`, retirado por `1790202600000-SettingsOnlyInTheirDomains`). En ningún caso la
  existencia de la fila distingue «la empresa eligió el valor por defecto» de «nadie eligió
  todavía»: sin fila, cada dominio lee los valores por defecto del esquema. El aprovisionamiento abre
  la fila de cada dominio del registro con esos valores (el paso `settings.domains`,
  `DomainSettingsRegistry.openAll`), porque hay un lector que no adivina: el modo de emisión (F-19). El aprovisionamiento distingue la primera vez porque crea él la configuración de
  la empresa (`TenantBookkeepingProvisioner.provisionSettings`). Antes lo deducía de que no hubiera
  `ledger_settings`. Tras la sincronización eso no se cumplía nunca, y ninguna empresa argentina
  recibía la reexpresión de su mercado (RT 6, NIC 29).
  - Evidencia: `verify:inflation-adjustment` fallaba como dueño y como `virtex_app` («NONE»).
  - Prueba: «starts an Argentine company restated at the year end…» en
    `tenant-bookkeeping.provisioner.spec.ts`. Con la condición anterior falla.
  - La sincronización no se ha desplegado, así que ninguna empresa quedó mal aprovisionada y no
    hay datos que corregir.

## Estado en el código

- Migración `1790140600000-DomainOwnedSettings.ts`: copia los datos tal como están, añade FK,
  `CHECK` y RLS, y tiene `down`, que restaura columnas, restricciones y valores. Recuperación:
  `migration:revert` de esa migración.
- `1790140700000-ReceiptToleranceFromProcurementSettings.ts`.
- `shared/settings/*`, `contracts/settings/domain-settings.contract.ts` y el servicio de
  configuración de cada dominio.

## Cómo se verifica

- `audit/audit-declarations.spec.ts`: toda configuración auditada; el suelo de tablas auditadas
  solo sube.
- `audit/financial-audit.spec.ts`, como `virtex_app`: el cambio de MFA y de una cuenta por defecto
  deja una fila de auditoría con autor, valor anterior y valor nuevo, en la tabla del dominio.
- `organization-settings-sections.composition.spec.ts` (la pantalla con la configuración real de
  todos los dominios, en la raíz de composición) y las suites de cada dominio, como `virtex_app`.
- `verify:invoicing`, `verify:purchasing`, `verify:ledger` y `verify:fixed-assets` leen la
  configuración en la tabla de cada dominio.
