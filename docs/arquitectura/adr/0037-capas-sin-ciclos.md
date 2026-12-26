# ADR-0037 · Las capas no tienen ciclos: el alta se compone por registro y la bitácora es plataforma

**Estado:** Aceptada · 2026-12-09
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** [ADR-0036](0036-alta-de-tenants-y-sesion-compuesta.md), [03](../03-dominios-y-contextos.md), hallazgo ARQ-01 de la auditoría arquitectónica de 2026-12-09

## Contexto

`ALLOWED_DEPENDENCIES` fija el orden de los módulos: plataforma ← identidad ← configuración ←
contabilidad ← los operativos ← reportes. La puerta de fronteras medía **cinco ciclos de módulo**.
Todos venían de un módulo inferior que importaba a uno superior:

| Ciclo | Lo que lo cerraba (antes del cambio) |
|---|---|
| plataforma ↔ identidad | `currencies/exchange-rate-resolver.service.ts` leía `OrgSettingsService`; `i18n/locale.interceptor.ts` buscaba `UserResponseDto`; `currencies/exchange-rates.controller.ts` importaba `JwtAuthGuard` sin usarlo; `shared/` tenía el resolvedor de país, el mixin `TenantOwned` y los roles predeterminados en `config/`; `mail/` tipaba a sus destinatarios con la entidad `User` |
| identidad ↔ configuración | 26 imports de la bitácora (`audit/`) desde `auth`, `users` y `payment`; `organizations` y el alta usaban `LocalizationService` para aplicar el paquete fiscal; la entidad `Organization` se relacionaba con la clase `FiscalRegion`; `saas` inyectaba `NotificationsService` |
| identidad ↔ contabilidad | `OrganizationsService` inicializaba los segmentos de cuenta y declaraba su evento con el tipo de un manejador de `accounting`; `OrganizationsModule` importaba `ChartOfAccountsModule`; la filial se relacionaba con la clase `Account` |
| configuración ↔ contabilidad | `LocalizationService.applyFiscalPackage` creaba el plan de cuentas y llamaba al aprovisionador de libros; el constructor del plan por país y su tipo vivían en `localization/`; los ajustes de auditoría (que contabilizan asientos) vivían en `audit/` |
| configuración ↔ ventas | `localization/fiscal/withholding.module.ts` proveía un servicio de `invoices/`; los módulos de localización importaban `EinvoicingModule` sin usar nada suyo |

## Decisión

1. **El alta de una empresa se compone por registro: `contracts/tenant-provisioning`.**
   - `TenantProvisioningStep` declara su fase (`STRUCTURE`, al crear la fila; `FISCAL_PACKAGE`,
     cuando la empresa pasa a poder operar) y su orden (`TENANT_PROVISIONING_ORDER`).
   - Cada dueño registra su parte en `onModuleInit`:

     | Paso | Dueño | Fase y orden |
     |---|---|---|
     | `AccountStructureProvisioning` | `chart-of-accounts` | `STRUCTURE` · 100 |
     | `CountryTaxesProvisioning` | `localization` | `FISCAL_PACKAGE` · 100 |
     | `CountryChartProvisioning` | `chart-of-accounts` | `FISCAL_PACKAGE` · 200 |
     | `BookkeepingProvisioning` | `accounting` | `FISCAL_PACKAGE` · 300 |
     | `PaymentTermsProvisioning` | `payment-terms` | `FISCAL_PACKAGE` · 400 |

   - `OrganizationsService.create` ejecuta `STRUCTURE`. `OrganizationsService.provisionFiscalPackage`
     ejecuta `FISCAL_PACKAGE` para la región fiscal de la empresa. Lo llaman el alta, la filial
     y los scripts de verificación.
   - Corre en la transacción del llamador. Un paso que falla aborta la fase, y la empresa se
     deshace con ella. Una fase sin pasos registrados falla cerrada.
   - La región fiscal de un país se pregunta por el puerto `FiscalRegionDirectory`, que liga
     `localization/fiscal-region-directory.module.ts` (global).
   - Nada se prepara después, con un evento. `organization.created` se emitía antes de que la
     transacción del alta confirmara: sus oyentes, en otra conexión, no veían la empresa. Se
     eliminó con sus oyentes; lo que una empresa necesita para operar es un paso de la fase.
2. **La bitácora de auditoría es plataforma.** Todo módulo la escribe, identidad incluida, y no
   conoce ningún dominio. Los ajustes propuestos por una auditoría externa se aprueban por
   workflow y se contabilizan como asientos de ajuste. Pasan a `audit-adjustments/`, que es
   Contabilidad.
3. **Lo que plataforma necesita de identidad lo declara plataforma, y lo responde identidad.**
   - `currencies/ports/tenant-fx-policy.port.ts`: tipo de tasa, antigüedad máxima de una
     cotización y tolerancia. Lo liga `OrgSettingsModule`.
   - `i18n/locale-subjects.ts`: el DTO de usuario se declara receptor del contexto de locale con el
     símbolo `LOCALE_SUBJECT`, como `STORED_PICTURES` en `storage`.
   - `shared/tenancy/tenant-owned.ts`: la relación con el tenant es por nombre de entidad.
   - `mail/mail.service.ts`: `MailRecipient` (email, nombre, idioma) en lugar de `User`.
   - `organizations/contracts/tenant-country.resolver.ts` y `roles/roles.config.ts` vuelven a su
     dueño.
4. **Las relaciones de entidad que cruzan capas son por nombre.** `Organization.fiscalRegion`
   (`'FiscalRegion'`) y `OrganizationSubsidiary.investmentAccount` (`'Account'`) siguen declarando
   su clave foránea, sin importar la clase de un módulo superior.
5. **Lo demás vuelve a su dueño.**
   - El constructor del plan por país y `AccountTemplateDto` pasan a `chart-of-accounts/templates/`.
   - El resolvedor de retenciones pasa a `localization/fiscal/`, con la forma del pagador
     (`WithholdingPayer`) en lugar de la entidad `Customer`.
   - `saas` notifica por el puerto `contracts/notifications/InAppNotices`, que liga el centro de
     notificaciones.
6. **La puerta distingue el código de prueba.**
   - Un ayudante de pruebas (`testing/`, `*.testing.ts`) cuenta como prueba en las reglas de
     importación.
   - La producción no puede importarlo: regla `testing-helper-in-production`.
   - `--report --all` lista todas las violaciones de cada par.

## Alternativas descartadas

- **Puertos de localización en identidad, como el anterior `LocalizationProvisioningPort`.** El
  puerto vivía en configuración y lo importaba identidad: invertía la dirección del nombre, no la
  de la dependencia.
- **Que identidad emita un evento y cada módulo aprovisione después del commit.** El alta quedaría
  sin atomicidad. Un plan a medio escribir dejaría una empresa sin libros, el fallo que
  `verify:provisioning` existe para impedir. El registro corre en la transacción.
- **Bitácora en configuración y un puerto en `contracts/` para cada escritor.** La bitácora no
  tiene dominio. Moverla de capa describe lo que es; un puerto para cada uno de sus más de veinte
  escritores sería ceremonia.
- **Borrar la tabla `coa_templates`, que nada lee ni escribe.** Exige una migración y no es
  necesario para la frontera. La entidad guarda el JSON sin conocer el DTO del plan.

## Consecuencias

- **Ciclos.** `module-cycle` pasa de 5 a 0.
- **Puerta de fronteras.** Contra la línea base versionada (1145), el total pasa a 918 y la línea
  base se actualiza. `forbidden-dependency` (producción) pasa de 198 a 133 y `private-import` de
  429 a 348: cada dominio que escribía en la bitácora dejaba una violación.
- **Pasos nuevos.** Un paso de aprovisionamiento nuevo (por ejemplo, un catálogo de un vertical)
  es un `TenantProvisioningStep` en su módulo. No hay que editar `OrganizationsService` ni
  localización.
- **`forwardRef`.** En el código pasan de 34 a 5. La puerta cuenta 5 `forward-ref` de 29.
  - Los de módulo se retiraron uno por uno contra `verify:boot`: 21 sobraban.
  - Los siete de servicio (`@Inject(forwardRef(...))`) desaparecen todos. El que sostenía
    Auth ↔ Users era real: `UsersService` cierra sesiones y `SessionService` lee personas.
    `SessionRevocationService` cierra sesiones sin leer personas y es lo que liga
    `SessionInvalidatorPort`.
- **Quedan cinco, dentro de una misma capa.** No son ciclos entre capas, que es lo que prohíbe el
  orden de módulos.
  - Identidad (4): `UsersModule` ↔ `AuthModule`, `UsersModule` ↔ `OrganizationsModule`,
    `RolesModule` → `AuthModule` y `OrganizationsModule` → `AuthModule`. Usuarios, roles y
    empresas aplican los guards de step-up y el `TokenService` de `AuthModule`, y `AuthModule`
    usa `UsersService`. Cortarlo exige sacar de `AuthModule` un núcleo de sesión y tokens con su
    propia configuración JWT. Es una reorganización de Identidad, que queda como trabajo pendiente
    con este diagnóstico.
  - Contabilidad (1): `ChartOfAccountsModule` ↔ `JournalEntriesModule`. El plan de cuentas
    consulta movimientos (`JournalQueryService`, para saldos y para bloquear cambios a cuentas con
    movimientos) y los asientos resuelven cuentas. Es un ciclo dentro de un mismo contexto.

## Cómo se verifica

| Comprobación | Qué cubre |
|---|---|
| `node tools/verify/module-boundaries.mjs` | 0 ciclos de módulo, sin regresión sobre la línea base |
| `node --test tools/verify/module-boundaries.test.mjs` | La regla de ayudantes de prueba y el resto del comportamiento de la puerta |
| `contracts/tenant-provisioning/tenant-provisioning.contract.spec.ts` | Orden declarado, fases separadas, el primer fallo aborta y se propaga, falla cerrada sin pasos, registro idempotente |
| `verify:provisioning` | El alta pagada real, con plan, libros y diarios, idempotente |
| `verify:markets` | Todos los mercados se aprovisionan por los servicios reales |
| `verify:boot` | El grafo de módulos resuelve, sin los 21 `forwardRef` de módulo ni los 7 de servicio retirados |
| `verify:auth-contract` | El contrato HTTP de autenticación y alta |
