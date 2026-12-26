# ADR-0038 · Los subledgers contabilizan por contrato y una sola regla decide la cuenta

**Estado:** Aceptada · 2026-12-12
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0037](0037-capas-sin-ciclos.md), [03](../03-dominios-y-contextos.md), hallazgo ARQ-02 de la auditoría arquitectónica de 2026-12-09

## Contexto

`contracts/ledger-posting` ya existía: Contabilidad registra `LedgerPostingGateway` al arrancar, y
un subledger contabiliza con cuentas, importes, un diario por código y claves de catálogo para las
palabras. Solo lo usaban `pos/pos-posting.service.ts` y `procurement/landed-costs.service.ts`. Los
demás contabilizaban con el interior de Contabilidad:

| Lo que importaban | Desde |
|---|---|
| `AccountingPostingPort`, `ModuleSlug`, `PostingContext` | `journal-entries/accounting-posting.port` |
| `CreateJournalEntryDto`, `CreateJournalEntryLineDto` | `journal-entries/dto/create-journal-entry.dto` |
| `LedgerNarrativeService` | `journal-entries/ledger-narrative.service` |
| `JournalLookupService`, la entidad `Journal` | `journal-entries/` |
| `LedgerLookupService`, la entidad `Ledger` | `accounting/` |
| la entidad `Account` y `AccountRole` | `chart-of-accounts/` |

Esos subledgers eran nueve archivos: facturación, cuentas por pagar (factura, pago, nota de
débito, anulación de pago), cobros, inventario, nómina, tesorería y conciliación.

La cuenta de cada concepto se decidía por dos mecanismos a la vez:

- **La columna de ajustes.** Por ejemplo, `settings.defaultAccountsReceivableId`. La leían
  facturación, nómina, inventario y POS.
- **El rol del plan de cuentas, con la columna como respaldo.** Cuatro copias de esta variante:
  `customer-payments.resolveAccount`, `payables-accounts.resolveAccountByRole`,
  `treasury.resolveForexAccount` y `financial-reporting.resolveRoleAccountId`.

Para una empresa recién aprovisionada coinciden, porque el aprovisionador llena cada columna desde
el rol. Dejan de coincidir el día en que alguien cambia una cuenta por defecto en la pantalla de
ajustes (`settings-sections.ts`: *"a person who re-pointed a field can see what it was, and put it
back"*). A partir de ahí:

- la factura debitaba la cuenta por cobrar nueva;
- el cobro acreditaba la vieja;
- el auxiliar dejaba de cuadrar con el mayor, sin ningún error.

## Decisión

### 1. Los subledgers contabilizan solo por `contracts/ledger-posting`

El contrato creció hasta cubrir lo que esos nueve archivos usaban:

| Ámbito | Qué se añadió |
|---|---|
| Línea | `currencyCode`, `foreignCurrencyDebit`/`foreignCurrencyCredit`, `exchangeRate` y `valuations` (solo para libros distintos del primario) |
| Solicitud | `ledgerId` y `kind` (`SYSTEM_GENERATED` \| `OPENING_BALANCE`) |
| Contexto | `allowClosedPeriod` y `reconciledAccountIds` |
| Resultado | `post` y `reverse` devuelven `PostedLedgerEntry {id, entryNumber, lines[{id, accountId}]}`. Conciliación necesita el id de la línea bancaria del asiento que genera |
| Gateway | `describe`, `defaultLedger` (`{id, currency}`) y `hasJournal` |

`hasJournal` existe para que el subledger falle antes de hacer su trabajo y con su propio mensaje.

El gateway (`journal-entries/ledger-posting.gateway.ts`) traduce todo eso al puerto interno.
Contabilidad sigue siendo la única que llama a `createWithManager`.

La fecha se pasa sin cambios: el motor la recorta a `YYYY-MM-DD` (`journal-entries.service.ts`,
`prepare`). Por eso el asiento lleva la misma fecha que antes, sea cual sea el formato que usaba
cada subledger.

**Migrados:**

- `invoices/services/invoice-posting.service.ts`
- `accounts-payable/{accounts-payable,vendor-payments,vendor-debit-notes}.service.ts`
- `customers/customer-payments.service.ts`
- `inventory/inventory-posting.service.ts`
- `payroll/services/payroll-accounting.service.ts`
- `treasury/treasury.service.ts`
- `reconciliation/reconciliation.service.ts`

Los módulos de inventario, nómina, cuentas por pagar, facturación, clientes, tesorería y compras ya
no importan `JournalEntriesModule`. Inventario, nómina y cuentas por pagar tampoco importan
`AccountingModule`.

### 2. Una sola regla decide la cuenta: `contracts/accounting/account-determination`

- `ACCOUNT_ROLE_SETTING` es la única tabla rol → columna. Tiene 32 roles.
- `AccountDeterminationRegistry` responde `accountFor` y `accountsFor`, y describe una cuenta con
  `account` para que un subledger pueda rechazarla.
- Su implementación es `chart-of-accounts/services/account-determination.service.ts`.
- **La regla:** gana la columna de ajustes, que es la elección de la persona. Si está vacía, decide
  la cuenta que el plan marca con el rol (`UQ_accounts_org_system_role`). Si tampoco existe, el
  resultado es `null`.
- Lee los ajustes por `organizations/contracts/default-accounts.contract`, no por la entidad de
  Identidad.
- La usan todos los subledgers de arriba, POS, la comprobación previa de ajustes de inventario y
  los tres servicios de activos fijos. Estos últimos están dentro de Contabilidad y llaman a la
  función `determineAccounts`, que es la misma regla.
- La pantalla de ajustes deriva su `DEFAULT_ACCOUNT_ROLES` de la misma tabla.
  `CONTRACT_COLUMNS_EXIST` hace que una columna renombrada no compile.
- Se eliminaron los resolvedores locales: `resolveAccount` en cobros, AP y facturación,
  `resolveAccountByRole` y `resolvePurchaseTaxAccount`. `isInventoryAccount` y
  `assertPostableAccount` usan el contrato.

### 3. El puerto interno queda para Contabilidad

`AccountingPostingPort` lo usan ahora solo carpetas de Contabilidad: `accounting/`, `fixed-assets/`,
`intercompany/`, `journal-entries/` y el propio gateway. Ese es su sitio. Un import nuevo desde un
módulo operativo es una `forbidden-dependency`, y la puerta lo rechaza con el trinquete.

## Evidencia

**Puerta de fronteras.** Total: 918 → 761.

| Regla | Antes → después |
|---|---|
| `forbidden-dependency` | 133 → 82 |
| `cross-module-transaction` | 91 → 47 |

Por par de módulos:

| Par | `forbidden-dependency` | `cross-module-transaction` |
|---|---|---|
| ventas → contabilidad | 34 → 16 | 15 → 3 |
| compras → contabilidad | 23 → 6 | 12 → 0 |
| inventario → contabilidad | 8 → 0 | 3 → 0 |
| rrhh → contabilidad | 8 → 0 | 8 → 0 |
| finanzas → contabilidad | — | 11 → 5 |

**Equivalencia.** Las suites de base de datos construyen los subledgers con el contrato real
(`journal-entries/contracts/ledger-posting.testing.ts`): el gateway verdadero sobre el motor
verdadero.

| Prueba | Resultado |
|---|---|
| Suites de AP, clientes, inventario, tesorería, conciliación, facturación, nómina, POS y compras | 58 suites / 569 pruebas |
| Suites de Contabilidad (activos fijos, cierre, plan, asientos, intercompañía, cumplimiento, presupuestos, organizaciones) | 82 suites / 987 pruebas |
| `verify:invoicing` | 85 ✓ |
| `verify:purchasing` | 42 ✓ |
| `verify:ledger` | 28 ✓ |
| `verify:provisioning` | pasa |
| `verify:markets` | pasa |
| `verify:boot` | pasa |

**La regla.** `account-determination.integration.spec.ts`, contra el esquema migrado, comprueba:

- el rol cuando la columna está vacía;
- la columna reapuntada gana;
- la forma por lotes coincide con la individual;
- lee en la transacción del llamador;
- no responde con datos de otra empresa.

`contracts/accounting/account-determination.contract.spec.ts` comprueba que la pantalla y la regla leen la misma tabla y que darle la vuelta no pierde ningún rol (dos roles con la misma columna se rechazan al cargar); `chart-of-accounts/services/account-defaults.roles.spec.ts`, que cada columna es una que la empresa puede fijar, con el tipo de cuenta que debe tener. Sustituye a la prueba que ARQ-03 borró al mover las cuentas a `account_defaults` sin reponerla.

**Un defecto que destapó el tipo.** En conciliación, la línea de contrapartida recibía el objeto
`LedgerText` como `description`. Un `as CreateJournalEntryDto` lo ocultaba, y la línea perdía su
referencia narrativa. Con el contrato tipado ya no compila; ahora usa `described()`.

## Consecuencias

- **Comportamiento.** Solo cambia donde columna y rol divergían. Ahí todos los subledgers usan
  ahora la columna, que es la elección de la persona; antes la mitad usaba el rol.
- **Valores por defecto de nómina.** Las columnas de nómina, si una sección de ajustes las
  muestra, ofrecen ahora como valor por defecto la cuenta de su rol, igual que el aprovisionador.
- **Lo que queda hacia Contabilidad no es contabilizar:**
  - lecturas de saldos (`AccountBalancesService` en la antigüedad de saldos y en cumplimiento);
  - la guarda de periodo (`PeriodLockGuard`);
  - las relaciones ORM a `JournalEntry` y `Account`;
  - las lecturas de líneas para conciliar (`JournalQueryService`);
  - `invoicingGaps` del aprovisionador.

  Son ARQ-09 (lecturas de tablas ajenas) y ARQ-03 (ajustes por dominio). Se miden en la puerta.
- **Pendiente.** La tabla `account_determination_rules`, con alcance por sucursal o categoría,
  sigue el desdoblamiento de `OrganizationSettings` (ARQ-03): sus columnas son hoy la fuente de la
  regla. El contrato ya es el único punto por el que se pregunta, así que el cambio de fuente no
  toca a ningún subledger.
