# Matriz de responsabilidades por módulo

> Generada por `herramientas/matriz_por_modulo.py` a partir de `evidencias/medicion-backend.json`,
> `evidencias/medicion-frontend.json` y `evidencias/boundaries-config.json` (medidos en el commit
> ef455d34). No editar a mano: se regenera con el comando de la sección «Cómo se regenera».

## Criterios y umbrales

Cada carpeta de `apps/backend/api/src/app` y cada feature de `apps/core/client-web/src/app/features`
se marca con un código por cada criterio que incumple. Los umbrales son deliberadamente simples y
mecánicos, para que cualquiera pueda repetirlos; el informe explica los casos que merecen matiz.

| Código | Criterio | Umbral (backend) | Umbral (cliente) |
|---|---|---|---|
| **A** | Acoplada | Está en el ciclo de 45 carpetas **y** se importa mutuamente con otra, o depende de 15 carpetas o más | Importa código de otra feature |
| **I** | Invertida | — | La base (`core/`, `layout/`) la importa fuera de la tabla de rutas: un barril de `core/api` que la re-exporta o un import estático. Las rutas diferidas de los manifiestos no cuentan: son la raíz de composición |
| **D** | Invade / dispersa | Escribe o crea entidades de otra carpeta, registra entidades ajenas en su `TypeOrmModule.forFeature`, o tiene SQL escrito a mano sobre 5 tablas ajenas o más | — |
| **R** | Demasiadas responsabilidades | Un archivo de producción de más de 1,000 líneas o un constructor con 12 dependencias o más | — |
| **P** | Pocas pruebas | Sin pruebas y con 300 líneas o más, o menos de 15% de líneas de prueba en una carpeta de 1,000 líneas o más | Sin specs y con 300 líneas o más, o menos de un spec por cada cinco archivos en una feature de 1,000 líneas o más |
| ✓ | Sin hallazgos con estos criterios | | |

## Resumen

- Backend: 77 carpetas; 52 con al menos un hallazgo y 25 sin ninguno.
  A: 32 · D: 30 · R: 16 · P: 7.
- Cliente web: 34 features; 21 con al menos un hallazgo y 13 sin ninguno.
  A: 15 · I: 13 · P: 4.

## Backend, carpeta por carpeta

Columnas: módulo del verificador de fronteras (`MODULE_OF_FOLDER`); líneas de producción; pruebas
(archivos de prueba · líneas de prueba sobre líneas de producción); carpetas de las que depende y que
dependen de ella; si está en el gran ciclo; con quién se importa mutuamente; escrituras y creaciones
en entidades ajenas; entidades ajenas registradas; repositorios ajenos inyectados o pedidos al
`DataSource`; tablas ajenas en SQL escrito a mano.

| Carpeta | Módulo | Líneas | Pruebas | Depende de | Dependen de ella | Ciclo | Ciclos de dos con | Escrituras ajenas | Entidades ajenas | Repos ajenos | Tablas ajenas en SQL | Códigos | Por qué |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `accounts-payable` | compras | 7,259 | 11 · 41% | 21 | 2 | — | — | 2 | 2 | — | 13 | A D R | acoplada: depende de 21 carpetas; invade: escribe o crea 2 veces en entidades de procurement; registra 2 entidades ajenas en su módulo; SQL sobre 13 tablas ajenas; demasiadas responsabilidades: accounts-payable.service.ts (2,297); AccountsPayableService (14) |
| `procurement` | compras | 6,008 | 6 · 20% | 14 | 1 | — | — | — | — | — | 5 | D | invade: SQL sobre 5 tablas ajenas |
| `suppliers` | compras | 1,133 | 2 · 10% | 11 | 2 | — | — | — | — | — | 1 | P | pruebas: 2 archivos, 10% de las líneas de producción |
| `audit` | configuracion | 1,732 | 5 · 43% | 12 | 13 | sí | accounting, auth, journal-entries, users, workflows | — | — | — | 1 | A | acoplada: ciclo de dos con accounting, auth, journal-entries, users, workflows |
| `data-transfer` | configuracion | 1,038 | 2 · 34% | 6 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `documents` | configuracion | 793 | 1 · 31% | 7 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `extensions` | configuracion | 2,361 | 3 · 22% | 6 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `inbound-mail` | configuracion | 910 | 2 · 38% | 7 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `localization` | configuracion | 4,082 | 8 · 28% | 12 | 10 | sí | chart-of-accounts, einvoicing, invoices, organizations, taxes | — | — | — | — | A | acoplada: ciclo de dos con chart-of-accounts, einvoicing, invoices, organizations, taxes |
| `notifications` | configuracion | 1,209 | 7 · 39% | 11 | 2 | sí | — | — | 1 | 1 | 5 | D | invade: registra 1 entidad ajena en su módulo; SQL sobre 5 tablas ajenas |
| `projects` | configuracion | 634 | 1 · 9% | 6 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `push-notifications` | configuracion | 259 | 1 · 45% | 3 | 1 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `taxes` | configuracion | 294 | 2 · 21% | 8 | 2 | sí | localization | — | — | — | — | A | acoplada: ciclo de dos con localization |
| `workflow-engine` | configuracion | 5,408 | 4 · 14% | 8 | 2 | — | — | — | — | — | 3 | P | pruebas: 4 archivos, 14% de las líneas de producción |
| `workflows` | configuracion | 1,228 | 1 · 43% | 8 | 6 | sí | audit | — | — | — | 1 | A | acoplada: ciclo de dos con audit |
| `accounting` | contabilidad | 6,459 | 10 · 64% | 17 | 20 | sí | audit, chart-of-accounts, fixed-assets, journal-entries, organizations | 5 | 1 | 13 | 8 | A D | acoplada: ciclo de dos con audit, chart-of-accounts, fixed-assets, journal-entries, organizations; depende de 17 carpetas; invade: escribe o crea 5 veces en entidades de organizations, shared; registra 1 entidad ajena en su módulo; SQL sobre 8 tablas ajenas |
| `chart-of-accounts` | contabilidad | 3,558 | 10 · 43% | 14 | 19 | sí | accounting, journal-entries, localization, organizations | 1 | — | 1 | 4 | A D R | acoplada: ciclo de dos con accounting, journal-entries, localization, organizations; invade: escribe o crea 1 vez en entidades de journal-entries; demasiadas responsabilidades: chart-of-accounts.service.ts (1,064) |
| `consolidation` | contabilidad | 1,874 | 2 · 48% | 14 | 0 | — | — | — | 5 | 5 | 9 | D R | invade: registra 5 entidades ajenas en su módulo; SQL sobre 9 tablas ajenas; demasiadas responsabilidades: consolidation.service.ts (1,245) |
| `dimensions` | contabilidad | 839 | 2 · 26% | 7 | 2 | sí | — | — | — | 2 | 2 | ✓ | sin hallazgos con estos criterios |
| `financial-reporting` | contabilidad | 1,525 | 1 · 26% | 9 | 5 | sí | — | — | — | 2 | — | R | demasiadas responsabilidades: financial-reporting.service.ts (1,004) |
| `fixed-assets` | contabilidad | 9,447 | 12 · 45% | 13 | 1 | sí | accounting | — | — | — | 8 | A D R | acoplada: ciclo de dos con accounting; invade: SQL sobre 8 tablas ajenas; demasiadas responsabilidades: fixed-asset-events.service.ts (1,553); capitalization.service.ts (1,162) |
| `intercompany` | contabilidad | 865 | 1 · 8% | 12 | 1 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `journal-entries` | contabilidad | 7,701 | 17 · 36% | 17 | 16 | sí | accounting, audit, chart-of-accounts | — | 1 | 3 | 6 | A D R | acoplada: ciclo de dos con accounting, audit, chart-of-accounts; depende de 17 carpetas; invade: registra 1 entidad ajena en su módulo; SQL sobre 6 tablas ajenas; demasiadas responsabilidades: journal-entries.service.ts (1,692); JournalEntriesService (12) |
| `budgets` | finanzas | 1,126 | 1 · 63% | 9 | 1 | — | — | — | 2 | 4 | — | D | invade: registra 2 entidades ajenas en su módulo |
| `reconciliation` | finanzas | 4,456 | 7 · 36% | 12 | 0 | — | — | — | — | — | 2 | R | demasiadas responsabilidades: reconciliation.service.ts (2,021) |
| `treasury` | finanzas | 2,931 | 4 · 50% | 12 | 4 | sí | — | 1 | — | — | 3 | D | invade: escribe o crea 1 vez en entidades de chart-of-accounts |
| `auth` | identidad | 16,261 | 42 · 40% | 20 | 40 | sí | audit, i18n, organizations, payment, roles, saas, users | 29 | 8 | 18 | 1 | A D R | acoplada: ciclo de dos con audit, i18n, organizations, payment, roles, saas, users; depende de 20 carpetas; invade: escribe o crea 29 veces en entidades de organizations, users; registra 8 entidades ajenas en su módulo; demasiadas responsabilidades: services/registration.service.ts (1,042); RegistrationService (18); AuthService (16); MfaOrchestratorService (14); SessionService (13) |
| `control-plane` | identidad | 1,791 | 6 · 70% | 8 | 6 | sí | organizations, saas | 1 | 1 | — | 2 | A D | acoplada: ciclo de dos con organizations, saas; invade: escribe o crea 1 vez en entidades de organizations; registra 1 entidad ajena en su módulo |
| `geo` | identidad | 161 | 0 · 0% | 4 | 1 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `legal` | identidad | 190 | 0 · 0% | 3 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `organizations` | identidad | 5,002 | 9 · 21% | 16 | 53 | sí | accounting, auth, chart-of-accounts, control-plane, localization, roles, saas, shared, users | — | — | — | 4 | A | acoplada: ciclo de dos con accounting, auth, chart-of-accounts, control-plane, localization, roles, saas, shared, users; depende de 16 carpetas |
| `payment` | identidad | 2,270 | 4 · 54% | 12 | 1 | sí | auth | — | 1 | 3 | 2 | A D R | acoplada: ciclo de dos con auth; invade: registra 1 entidad ajena en su módulo; demasiadas responsabilidades: adapters/stripe-payment.adapter.ts (1,030) |
| `roles` | identidad | 747 | 3 · 42% | 8 | 7 | sí | auth, config, organizations, users | — | — | 2 | 3 | A | acoplada: ciclo de dos con auth, config, organizations, users |
| `saas` | identidad | 2,517 | 8 · 33% | 12 | 15 | sí | auth, control-plane, organizations, users | — | 2 | 3 | 1 | A D R | acoplada: ciclo de dos con auth, control-plane, organizations, users; invade: registra 2 entidades ajenas en su módulo; demasiadas responsabilidades: SaasService (12) |
| `users` | identidad | 3,454 | 6 · 38% | 11 | 24 | sí | audit, auth, mail, organizations, roles, saas | 4 | 2 | 6 | — | A D R | acoplada: ciclo de dos con audit, auth, mail, organizations, roles, saas; invade: escribe o crea 4 veces en entidades de organizations; registra 2 entidades ajenas en su módulo; demasiadas responsabilidades: users.service.ts (1,245); UsersService (13) |
| `ai` | inteligencia | 9,412 | 26 · 27% | 10 | 0 | — | — | — | — | — | 8 | D | invade: SQL sobre 8 tablas ajenas |
| `inventory` | inventario | 8,848 | 11 · 25% | 13 | 11 | sí | supply-chain | 7 | 4 | — | 12 | A D | acoplada: ciclo de dos con supply-chain; invade: escribe o crea 7 veces en entidades de supply-chain; registra 4 entidades ajenas en su módulo; SQL sobre 12 tablas ajenas |
| `manufacturing` | inventario | 1,447 | 2 · 43% | 7 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `supply-chain` | inventario | 919 | 1 · 6% | 7 | 1 | sí | inventory | — | — | — | — | A | acoplada: ciclo de dos con inventory |
| `units-of-measure` | inventario | 358 | 1 · 22% | 5 | 1 | sí | — | — | — | — | 2 | ✓ | sin hallazgos con estos criterios |
| `cache` | plataforma | 385 | 1 · 10% | 1 | 4 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `common` | plataforma | 4,421 | 29 · 72% | 6 | 61 | sí | config, currencies, markets, shared | — | — | — | — | A | acoplada: ciclo de dos con config, currencies, markets, shared |
| `config` | plataforma | 976 | 2 · 56% | 3 | 14 | sí | common, roles, shared | — | — | — | — | A | acoplada: ciclo de dos con common, roles, shared |
| `contracts` | plataforma | 3,147 | 5 · 7% | 3 | 39 | sí | — | — | — | — | 3 | P | pruebas: 5 archivos, 7% de las líneas de producción |
| `core` | plataforma | 51 | 0 · 0% | 1 | 1 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `currencies` | plataforma | 3,571 | 6 · 33% | 9 | 14 | sí | common | — | — | — | 1 | A | acoplada: ciclo de dos con common |
| `database` | plataforma | 28,942 | 6 · 3% | 2 | 1 | sí | — | — | — | — | — | P | pruebas: 6 archivos, 3% de las líneas de producción |
| `health` | plataforma | 120 | 1 · 54% | 3 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `i18n` | plataforma | 1,999 | 6 · 35% | 1 | 64 | sí | auth | — | — | — | — | A | acoplada: ciclo de dos con auth |
| `mail` | plataforma | 1,323 | 4 · 31% | 3 | 6 | sí | users | — | — | — | — | A | acoplada: ciclo de dos con users |
| `markets` | plataforma | 16,479 | 27 · 31% | 1 | 25 | sí | common | — | — | — | — | A | acoplada: ciclo de dos con common |
| `metrics` | plataforma | 111 | 1 · 31% | 3 | 2 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `queues` | plataforma | 27 | 0 · 0% | 1 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `search` | plataforma | 110 | 1 · 82% | 3 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `security` | plataforma | 562 | 3 · 79% | 2 | 67 | sí | shared | — | — | — | — | A | acoplada: ciclo de dos con shared |
| `shared` | plataforma | 5,343 | 27 · 54% | 7 | 68 | sí | common, config, organizations, security | — | 1 | 1 | 4 | A D | acoplada: ciclo de dos con common, config, organizations, security; invade: registra 1 entidad ajena en su módulo |
| `storage` | plataforma | 770 | 8 · 127% | 5 | 10 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `websockets` | plataforma | 468 | 1 · 64% | 3 | 4 | sí | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `analytical-reporting` | reportes | 577 | 0 · 0% | 6 | 0 | — | — | — | — | — | 5 | D P | invade: SQL sobre 5 tablas ajenas; pruebas: 0 archivos, 0% de las líneas de producción |
| `bi` | reportes | 443 | 1 · 37% | 3 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `dashboard` | reportes | 1,241 | 2 · 25% | 13 | 0 | — | — | — | 1 | 4 | 15 | D | invade: registra 1 entidad ajena en su módulo; SQL sobre 15 tablas ajenas |
| `datasheets` | reportes | 1,832 | 1 · 6% | 20 | 0 | — | — | — | 10 | 13 | — | A D R P | acoplada: depende de 20 carpetas; invade: registra 10 entidades ajenas en su módulo; demasiadas responsabilidades: DatasheetVariablesService (14); pruebas: 1 archivo, 6% de las líneas de producción |
| `my-work` | reportes | 245 | 2 · 71% | 4 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `overview` | reportes | 486 | 1 · 61% | 8 | 0 | — | — | — | 5 | 5 | — | D | invade: registra 5 entidades ajenas en su módulo |
| `relationship-map` | reportes | 1,857 | 2 · 22% | 5 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `reports` | reportes | 1,005 | 3 · 63% | 12 | 0 | — | — | — | 2 | 3 | — | D | invade: registra 2 entidades ajenas en su módulo |
| `hcm` | rrhh | 1,337 | 1 · 6% | 9 | 2 | — | — | — | — | — | 2 | P | pruebas: 1 archivo, 6% de las líneas de producción |
| `payroll` | rrhh | 4,701 | 11 · 20% | 12 | 0 | — | — | — | 2 | 5 | — | D R | invade: registra 2 entidades ajenas en su módulo; demasiadas responsabilidades: PayrollRunService (12) |
| `collections` | ventas | 1,653 | 3 · 45% | 11 | 0 | — | — | — | — | 2 | 6 | D | invade: SQL sobre 6 tablas ajenas |
| `compliance` | ventas | 1,585 | 6 · 75% | 13 | 1 | sí | invoices | 1 | 2 | 1 | 11 | A D | acoplada: ciclo de dos con invoices; invade: escribe o crea 1 vez en entidades de organizations; registra 2 entidades ajenas en su módulo; SQL sobre 11 tablas ajenas |
| `customer-service` | ventas | 472 | 1 · 24% | 9 | 0 | — | — | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `customers` | ventas | 3,059 | 4 · 30% | 17 | 7 | sí | invoices | — | — | 1 | 2 | A | acoplada: ciclo de dos con invoices; depende de 17 carpetas |
| `einvoicing` | ventas | 21,183 | 49 · 48% | 14 | 3 | sí | invoices, localization, pos | 1 | 3 | 4 | 4 | A D R | acoplada: ciclo de dos con invoices, localization, pos; invade: escribe o crea 1 vez en entidades de invoices; registra 3 entidades ajenas en su módulo; demasiadas responsabilidades: services/fiscal-submission.service.ts (1,372); regimes/do/dgii.adapter.ts (1,078); regimes/do/ecf-xml-builder.service.ts (1,055) |
| `invoices` | ventas | 8,724 | 18 · 33% | 22 | 13 | sí | compliance, customers, einvoicing, localization | — | 2 | 24 | 9 | A D R | acoplada: ciclo de dos con compliance, customers, einvoicing, localization; depende de 22 carpetas; invade: registra 2 entidades ajenas en su módulo; SQL sobre 9 tablas ajenas; demasiadas responsabilidades: invoices.service.ts (3,061); InvoicesService (21) |
| `pos` | ventas | 4,590 | 11 · 62% | 12 | 1 | sí | einvoicing | 5 | — | — | — | A D R | acoplada: ciclo de dos con einvoicing; invade: escribe o crea 5 veces en entidades de invoices; demasiadas responsabilidades: pos.service.ts (1,305); PosService (12) |
| `price-lists` | ventas | 661 | 1 · 20% | 8 | 2 | sí | — | — | — | — | 3 | ✓ | sin hallazgos con estos criterios |
| `sales` | ventas | 1,870 | 3 · 25% | 12 | 0 | — | — | 1 | 2 | 2 | 3 | D | invade: escribe o crea 1 vez en entidades de customers; registra 2 entidades ajenas en su módulo |

## Cliente web, feature por feature

Columnas: líneas TypeScript; líneas de plantilla HTML; specs / archivos TypeScript; imports hacia
otras features; imports que recibe de otras features; rutas diferidas que la cargan desde los
manifiestos (informativo, no es un defecto); imports que recibe de la base fuera de esas rutas.

| Feature | Líneas TS | Líneas HTML | Specs / archivos | Importa de otras | La importan otras | Rutas diferidas | La importa la base | Códigos | Por qué |
|---|---|---|---|---|---|---|---|---|---|
| `accounting` | 14,203 | 7,370 | 30 / 71 | 5 | 6 | 61 | 10 | A I | importa 5 veces de otras features: ai, contacts, settings; la base (core) la importa 10 veces fuera de las rutas |
| `accounts-payable` | 2,777 | 1,467 | 5 / 10 | 7 | — | 11 | — | A | importa 7 veces de otras features: accounting, ai, inbound-mail, purchasing |
| `ai` | 3,885 | 1,289 | 17 / 28 | 2 | 14 | 7 | 1 | A I | importa 2 veces de otras features: masters, settings; la base (layout) la importa 1 vez fuera de las rutas |
| `approvals` | 275 | 43 | 1 / 3 | — | — | 1 | 1 | I | la base (core) la importa 1 vez fuera de las rutas |
| `auth` | 3,482 | 1,811 | 8 / 26 | — | 5 | — | — | ✓ | sin hallazgos con estos criterios |
| `company-unavailable` | 146 | 53 | 1 / 1 | — | — | 1 | — | ✓ | sin hallazgos con estos criterios |
| `contacts` | 1,285 | 645 | 4 / 8 | 1 | 3 | 6 | 3 | A I | importa 1 vez de otras features: masters; la base (core) la importa 3 veces fuera de las rutas |
| `customer-receipts` | 622 | 263 | 1 / 2 | — | — | 2 | — | ✓ | sin hallazgos con estos criterios |
| `dashboard` | 2,767 | 887 | 16 / 24 | 2 | 1 | — | 2 | A I | importa 2 veces de otras features: ai, overview; la base (core) la importa 2 veces fuera de las rutas |
| `data-exports` | 147 | 91 | 1 / 2 | — | 1 | 1 | — | ✓ | sin hallazgos con estos criterios |
| `data-imports` | 235 | 199 | 1 / 1 | 1 | — | 1 | — | A | importa 1 vez de otras features: data-exports |
| `datasheets` | 849 | 0 | 0 / 7 | — | — | 2 | — | P | pruebas: 0 specs para 7 archivos TypeScript |
| `documents` | 458 | 205 | 1 / 2 | — | — | 1 | 1 | I | la base (core) la importa 1 vez fuera de las rutas |
| `extensions` | 750 | 201 | 1 / 4 | — | 2 | 1 | — | ✓ | sin hallazgos con estos criterios |
| `global-search` | 108 | 50 | 1 / 1 | — | — | 1 | — | ✓ | sin hallazgos con estos criterios |
| `hcm` | 1,021 | 438 | 1 / 4 | — | — | 4 | 1 | I | la base (core) la importa 1 vez fuera de las rutas |
| `inbound-mail` | 336 | 120 | 1 / 3 | — | 5 | — | — | ✓ | sin hallazgos con estos criterios |
| `inventory` | 4,570 | 2,389 | 9 / 20 | 10 | 9 | 16 | 4 | A I | importa 10 veces de otras features: ai, masters; la base (core) la importa 4 veces fuera de las rutas |
| `invoices` | 3,127 | 1,638 | 7 / 6 | 7 | — | 4 | — | A | importa 7 veces de otras features: ai, contacts, inventory, masters |
| `legal` | 145 | 105 | 0 / 1 | 1 | — | — | — | A | importa 1 vez de otras features: auth |
| `manufacturing` | 43 | 0 | 0 / 1 | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `masters` | 2,522 | 1,310 | 8 / 18 | — | 16 | 14 | 5 | I | la base (core) la importa 5 veces fuera de las rutas |
| `notifications` | 84 | 51 | 1 / 1 | — | — | 1 | — | ✓ | sin hallazgos con estos criterios |
| `overview` | 462 | 192 | 0 / 2 | 1 | 1 | 1 | — | A P | importa 1 vez de otras features: dashboard; pruebas: 0 specs para 2 archivos TypeScript |
| `payroll` | 1,668 | 1,082 | 0 / 6 | 1 | — | 5 | 1 | A I P | importa 1 vez de otras features: accounting; la base (core) la importa 1 vez fuera de las rutas; pruebas: 0 specs para 6 archivos TypeScript |
| `projects` | 29 | 0 | 0 / 1 | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `purchasing` | 3,043 | 1,520 | 3 / 11 | 9 | 1 | 12 | 1 | A I | importa 9 veces de otras features: ai, inventory, masters; la base (core) la importa 1 vez fuera de las rutas |
| `relationship-map` | 786 | 457 | 1 / 4 | — | — | 2 | — | ✓ | sin hallazgos con estos criterios |
| `reports` | 1,192 | 1,064 | 8 / 11 | 2 | — | 9 | 3 | A I | importa 2 veces de otras features: accounting; la base (core) la importa 3 veces fuera de las rutas |
| `sales` | 1,594 | 636 | 3 / 8 | 5 | — | 6 | — | A | importa 5 veces de otras features: ai, inbound-mail, inventory, masters |
| `settings` | 10,512 | 4,697 | 23 / 55 | 13 | 3 | — | 7 | A I | importa 13 veces de otras features: accounting, ai, auth, extensions, inbound-mail, masters; la base (core, layout) la importa 7 veces fuera de las rutas |
| `unauthorized` | 120 | 100 | 1 / 1 | — | — | 2 | — | ✓ | sin hallazgos con estos criterios |
| `wms` | 39 | 0 | 0 / 1 | — | — | — | — | ✓ | sin hallazgos con estos criterios |
| `workflow` | 8,272 | 662 | 0 / 24 | — | — | 5 | — | P | pruebas: 0 specs para 24 archivos TypeScript |

## Cómo se regenera

```bash
python3 -I herramientas/analizar_modulos.py <repo> evidencias/boundaries-config.json evidencias/medicion-backend.json
python3 -I herramientas/analizar_frontend.py <repo> evidencias/medicion-frontend.json
python3 -I herramientas/matriz_por_modulo.py evidencias/medicion-backend.json evidencias/medicion-frontend.json evidencias/boundaries-config.json 05-matriz-por-modulo.md
```
