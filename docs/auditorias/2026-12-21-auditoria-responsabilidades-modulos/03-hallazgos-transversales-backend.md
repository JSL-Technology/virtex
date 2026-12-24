# 03. Hallazgos transversales del backend

| Campo | Valor |
|---|---|
| Alcance | Las 77 carpetas de `apps/backend/api/src/app`, agrupadas en los 11 módulos del verificador de fronteras (`tools/verify/module-boundaries.config.mjs`) |
| Medido sobre | `ef455d34` |
| Datos | [`evidencias/medicion-backend.json`](evidencias/medicion-backend.json) (producido por `herramientas/analizar_modulos.py`), [`evidencias/boundaries-config.json`](evidencias/boundaries-config.json) y las salidas del verificador en [`evidencias/salidas/`](evidencias/salidas/) |
| Carpeta por carpeta | [05-matriz-por-modulo.md](05-matriz-por-modulo.md) |

## 1. Qué se midió

| Magnitud | Valor |
|---|---|
| Carpetas | 77 |
| Archivos de producción | 2,095 |
| Líneas de producción | 254,832 |
| Archivos de prueba | 490 |
| Entidades | 262 |
| Aristas distintas entre carpetas | 679 |
| Imports entre carpetas | 3,945 |
| Ciclos de dos carpetas | 43 |
| Carpetas en la mayor componente cíclica | 45 |
| Registros `forFeature` de entidades ajenas | 60 |
| `@InjectRepository` de entidades ajenas | 70 |
| `getRepository` de entidades ajenas | 58 |
| Escrituras directas en entidades ajenas | 43 |
| Creaciones de entidades ajenas | 15 |
| Pares carpeta→dueño con SQL escrito a mano | 129 |
| Tablas ajenas en SQL escrito a mano | 174 |

**Por módulo del verificador**

| Módulo | Carpetas | Líneas | Con hallazgos | A | D | R | P |
|---|---|---|---|---|---|---|---|
| plataforma | 18 | 68,805 | 10 | 8 | 1 | 0 | 2 |
| ventas | 9 | 43,797 | 7 | 5 | 6 | 3 | 0 |
| identidad | 9 | 32,393 | 7 | 7 | 5 | 4 | 0 |
| contabilidad | 8 | 32,268 | 6 | 4 | 5 | 5 | 0 |
| configuracion | 12 | 19,948 | 6 | 4 | 1 | 0 | 1 |
| compras | 3 | 14,400 | 3 | 1 | 2 | 1 | 1 |
| inventario | 4 | 11,572 | 2 | 2 | 1 | 0 | 0 |
| inteligencia | 1 | 9,412 | 1 | 0 | 1 | 0 | 0 |
| finanzas | 3 | 8,513 | 3 | 0 | 2 | 1 | 0 |
| reportes | 8 | 7,686 | 5 | 1 | 5 | 1 | 2 |
| rrhh | 2 | 6,038 | 2 | 0 | 1 | 1 | 1 |
| **Total** | **77** | **254,832** | **52** | **32** | **30** | **16** | **7** |

Códigos: **A** acoplada, **D** invade o dispersa, **R** demasiadas responsabilidades, **P** pocas
pruebas. Los umbrales exactos están en [05](05-matriz-por-modulo.md#criterios-y-umbrales).

## 2. Hallazgos

### T-01. Una componente cíclica de 45 carpetas y 43 ciclos de dos

**Qué.** El grafo de imports entre carpetas tiene **una sola** componente fuertemente conexa, con
**45 de las 77 carpetas**. Desde cualquiera de ellas se llega a cualquier otra y se vuelve.
Dentro hay 43 pares de carpetas que se importan mutuamente.

Los más densos, en imports en cada sentido:

- `auth ↔ users`: 58/16
- `auth ↔ i18n`: 33/1
- `accounting ↔ journal-entries`: 28/16
- `organizations ↔ shared`: 23/4
- `auth ↔ organizations`: 22/18
- `accounting ↔ chart-of-accounts`: 20/2
- `einvoicing ↔ invoices`: 19/15
- `accounting ↔ organizations`: 18/1
- `auth ↔ saas`: 16/2
- `inventory ↔ supply-chain`: 15/3
- `common ↔ currencies`: 1/14
- `einvoicing ↔ pos`: 3/13
- `organizations ↔ users`: 5/13
- `chart-of-accounts ↔ journal-entries`: 9/11
- `security ↔ shared`: 1/11

**Evidencia.** [Captura 21](capturas/21-matriz-ciclo-de-45-carpetas.png); lista completa en
`ciclosDeDos` de la medición.

**Por qué importa.** Ninguna de esas 45 carpetas se puede probar, desplegar, extraer ni razonar
sola: un cambio en una puede afectar a cualquiera de las otras 44. Es el principal límite de
escalabilidad del código y del equipo.

Los pares con un lado de 1 o 2 imports son los más baratos de romper. Por ejemplo, el único
import de `i18n` hacia `auth`, o el de `common` hacia `currencies`: una infraestructura genérica
que importa un módulo de negocio.

### T-02. Un ciclo de 7 módulos que el verificador no ve

**Qué.** A nivel de módulo, siete de los once forman un ciclo: `configuracion`, `contabilidad`,
`finanzas`, `identidad`, `inventario`, `plataforma` y `ventas`.

La regla `module-cycle` del verificador solo detecta pares que se importan mutuamente
(`module-boundaries.mjs:153-158`), y reporta 5:

- `contabilidad ↔ identidad`
- `configuracion ↔ contabilidad`
- `configuracion ↔ identidad`
- `identidad ↔ plataforma`
- `configuracion ↔ ventas`

`finanzas` e `inventario` están en el ciclo por caminos de cuatro saltos que ninguna regla
reporta:

- `finanzas → contabilidad → configuracion → ventas → finanzas`
- `inventario → contabilidad → configuracion → ventas → inventario`

**Evidencia.** [Captura 22](capturas/22-matriz-ciclo-entre-modulos.png); sección `module-cycle (5)`
de [`boundaries-report.txt`](evidencias/salidas/boundaries-report.txt).

**Recomendación.** Que la regla calcule componentes fuertemente conexas (Tarjan), no solo pares,
para que un ciclo largo no pase por limpio. Ver [06](06-recomendaciones-y-hoja-de-ruta.md).

### T-03. Dependencias prohibidas entre módulos: 16 pares

**Qué.** 16 pares de módulos dependen uno del otro contra lo que permite el grafo
`ALLOWED_DEPENDENCIES`. El verificador las congela en la línea base (199 imports de producción y
91 de pruebas; regla `forbidden-dependency`).

| Par prohibido | Imports |
|---|---|
| ventas → contabilidad | 35 |
| identidad → configuracion | 34 |
| reportes → contabilidad | 27 |
| compras → contabilidad | 23 |
| reportes → ventas | 17 |
| configuracion → contabilidad | 12 |
| plataforma → identidad | 9 |
| inventario → contabilidad | 8 |
| rrhh → contabilidad | 8 |
| reportes → compras | 5 |
| reportes → inventario | 5 |
| identidad → contabilidad | 4 |
| reportes → finanzas | 4 |
| configuracion → ventas | 3 |
| reportes → rrhh | 2 |
| compras → ventas | 1 |

**Patrones**

- **Casi todos los módulos de negocio importan contabilidad por dentro.** En un ERP todos
  contabilizan, pero deberían hacerlo por un contrato publicado. Ese contrato ya existe: el
  registro `LedgerPostingRegistry` de `contracts/`.
- **`reportes` lee el interior de seis módulos.** Necesita una cara de lectura publicada: vistas o
  consultas expuestas por cada dueño.
- **`plataforma → identidad` está invertido.** La infraestructura no debería conocer la identidad.

**Evidencia.** [Captura 20](capturas/20-terminal-verificador-de-fronteras.png) y
[`boundaries-default.txt`](evidencias/salidas/boundaries-default.txt): 1,094 violaciones en total
frente a una línea base de 1,095, con una mejora de un par y ninguna regresión.

### T-04. Acceso directo a los datos de otra carpeta

**Qué.** Para leer o escribir entidades de otra carpeta se salta a su servicio:

- **60** registros `TypeOrmModule.forFeature` con entidades ajenas, en 44 pares. Los más
  frecuentes son `auth → organizations` y `inventory → supply-chain`, con 4 cada uno.
- **70** `@InjectRepository` de entidades ajenas, en 36 pares. Los primeros son
  `auth → users` (10) y `auth → organizations` (6).
- **58** `getRepository` de entidades ajenas, en 25 pares. El primero es
  `invoices → organizations` (15).

**Por qué importa.** Cada uno se salta las validaciones, los eventos y la auditoría del servicio
dueño, y fija el esquema del dueño como contrato público implícito.

**Evidencia.** `forFeatureAjeno`, `injectRepositoryAjeno` y `getRepositoryAjeno` en la medición;
columna «Repos ajenos» de [05](05-matriz-por-modulo.md).

### T-05. Escrituras y creaciones en entidades de otra carpeta

**Qué.** Hay **43 escrituras directas** en 12 pares y **15 creaciones** en 4 pares
([captura 25](capturas/25-tabla-escrituras-en-tablas-ajenas.png)). El matiz importa:

| | Total | Dentro del mismo módulo | Cruzan la frontera de módulo |
|---|---|---|---|
| Escrituras | 43 | 37 | **6**: `accounting → shared` (4, `DocumentSequence`), `accounting → organizations` (1), `treasury → chart-of-accounts` (1) |
| Creaciones | 15 | 14 | **1**: `compliance → organizations`, un `Organization` vacío solo para calcular un periodo (`returns.service.ts:177`) |

**Lo que está dentro de un mismo módulo.** 28 de las 43 escrituras ocurren entre carpetas de
`identidad`:

- `auth → users` (14);
- `auth → organizations` (9);
- `users → organizations` (4);
- `control-plane → organizations` (1).

Además, `auth` crea `User` y `UserSecurity` en 6 sitios: registro, SSO empresarial y
recuperación de contraseña. Nada de esto rompe la frontera de módulo, pero sí la regla de **un
solo dueño por tabla**. `users` y `user_security` tienen escritores en `users` y en `auth`, y
`organizations` en su carpeta, en `auth` (al registrarse) y en `accounting` (al aprovisionar la
contabilidad de una empresa nueva, `tenant-bookkeeping.provisioner.ts:160`).

**Las creaciones de la caja.** Las 5 de `pos → invoices` **no se guardan**. Son objetos `Invoice`
en memoria para reutilizar el generador del e-CF (`pos-sale-fiscal-document.ts:57-63, 136-139`).
El acoplamiento es con la forma de la entidad de otro módulo: el generador del e-CF debería
aceptar un contrato neutro de «documento fiscal», no la entidad `Invoice` ([06](06-recomendaciones-y-hoja-de-ruta.md)).

### T-06. SQL escrito a mano sobre tablas de otras carpetas

**Qué.** Hay 129 pares carpeta→dueño con SQL escrito a mano, sobre **174 tablas ajenas**
([captura 26](capturas/26-tabla-sql-crudo-sobre-tablas-ajenas.png)). Las carpetas con más tablas
ajenas son:

- `dashboard`: 15
- `accounts-payable`: 13
- `inventory`: 12
- `compliance`: 11
- `consolidation` e `invoices`: 9 cada una

**Qué tablas se leen más desde fuera** (número de carpetas ajenas que las nombran en SQL):

| Tabla | Carpetas ajenas |
|---|---|
| `organizations` | 16 |
| `journal_entries` | 13 |
| `organization_settings` | 12 |
| `accounts` | 10 |
| `journal_entry_lines` | 9 |
| `products` | 8 |
| `users`, `customers`, `invoices` | 7 cada una |

**Por qué importa.** El verificador de fronteras solo mira imports. El SQL no pasa por él, ni por
el compilador. Si se renombra una columna de `journal_entries`, el SQL de 13 carpetas ajenas
fallará **en ejecución**. Es el acoplamiento más difícil de ver y el más caro de cambiar.

### T-07. `organization_settings`: la configuración de todos en la tabla de uno

**Qué.** La tabla tiene **66 columnas**: 2 claves y 64 parámetros de trece grupos funcionales. Es
de `organizations`, del módulo `identidad`:

| Dominio | Columnas |
|---|---|
| Cuentas contables por defecto (contabilidad) | 30 |
| Nómina (rrhh) | 7 |
| Divisas | 4 |
| Caja (POS) | 3 |
| Cobros | 3 |
| Inflación y depreciación | 3 |
| Fiscal | 3 |
| Correo | 3 |
| Compras y cuentas por pagar | 2 |
| Presupuestos | 2 |
| Presentación | 2 |
| Seguridad | 1 |
| Contabilización | 1 |
| Claves | 2 |

**Quién la usa**

- La leen **21 carpetas** por su entidad o su servicio: 19 sin contar a su dueño ni a las
  migraciones.
- 12 carpetas la leen con SQL escrito a mano.
- Su módulo, `OrgSettingsModule`, es `@Global` (T-10).

**Evidencia.** [Captura 19](capturas/19-tabla-organization-settings.png) y
[`organization-settings-columnas.txt`](evidencias/salidas/organization-settings-columnas.txt).

**Por qué importa.** Cada módulo que añade un parámetro modifica una tabla de identidad. Cada
migración de esa tabla afecta a 21 carpetas. Además, la tabla no puede declarar a quién pertenece
cada grupo de columnas ni validarlo.

### T-08. Un catálogo de permisos repartido en archivos de otros dominios

**Qué.** Los permisos se declaran en 9 archivos de `shared/permissions/`, y **ninguno coincide con
uno de los 11 módulos**:

| Archivo | Dominios que declara | Sus dominios ajenos |
|---|---|---|
| `invoices.permissions.ts` | 5 | `procurement`, `suppliers`, `bills` |
| `config.permissions.ts` | 15 | `pos`, `taxes`, `documents`, `crm`, `cases`, `projects`, `workflows`, `billing`, … |
| `inventory.permissions.ts` | 6 | `price_lists`, `manufacturing`, `wms` |
| `treasury.permissions.ts` | 7 | `accounts_payable`, `accounts_receivable`, `budgets`, `collections`, … |
| `accounting.permissions.ts` | 9 | `audit`, `currencies`, `exchange_rates`, `fixed_assets`, … |

**Evidencia.** [Captura 18](capturas/18-codigo-catalogo-de-permisos-disperso.png).

**Por qué importa.** Para saber qué permisos tiene un módulo hay que buscar en archivos con
nombres de otros. Al crear un módulo, como el de plantillas que propone el documento pegado, no
hay un sitio obvio donde declarar `document_templates:*`.

### T-09. Servicios con demasiadas responsabilidades

**Qué.** Hay 16 archivos de producción de más de 1,000 líneas y 12 constructores con 12 o más
dependencias ([captura 17](capturas/17-codigo-servicios-con-demasiadas-responsabilidades.png)).

| Archivo | Líneas |
|---|---|
| `invoices/invoices.service.ts` | 3,061 |
| `accounts-payable/accounts-payable.service.ts` | 2,297 |
| `reconciliation/reconciliation.service.ts` | 2,021 |
| `journal-entries/journal-entries.service.ts` | 1,692 |
| `fixed-assets/fixed-asset-events.service.ts` | 1,553 |
| `einvoicing/services/fiscal-submission.service.ts` | 1,372 |
| `pos/pos.service.ts` | 1,305 |
| `users/users.service.ts` | 1,245 |
| `consolidation/consolidation.service.ts` | 1,245 |
| `fixed-assets/capitalization.service.ts` | 1,162 |
| `einvoicing/regimes/do/dgii.adapter.ts` | 1,078 |
| `chart-of-accounts/chart-of-accounts.service.ts` | 1,064 |
| `einvoicing/regimes/do/ecf-xml-builder.service.ts` | 1,055 |
| `auth/services/registration.service.ts` | 1,042 |
| `payment/adapters/stripe-payment.adapter.ts` | 1,030 |
| `financial-reporting/financial-reporting.service.ts` | 1,004 |

| Clase | Dependencias inyectadas |
|---|---|
| `InvoicesService` (`invoices.service.ts:290`) | 21 |
| `RegistrationService` | 18 |
| `AuthService` | 16 |
| `DatasheetVariablesService`, `MfaOrchestratorService`, `AccountsPayableService` | 14 cada una |
| `UsersService`, `SessionService` | 13 cada una |
| `SaasService`, `PosService`, `PayrollRunService`, `JournalEntriesService` | 12 cada una |

**`InvoicesService`, en concreto.** Sus 21 dependencias (`invoices.service.ts:293-322`) cubren
numeración, impuestos, retenciones, precios, divisas, clientes, inventario, reservas, unidades,
firma, contabilización, envío fiscal, contingencia, cuotas del plan y traducciones. Es el orquestador de la emisión *y* el repositorio de la factura *y* el proveedor
del contexto de impresión (H-03).

**Matiz.** El tamaño por sí solo no es un defecto: `ecf-xml-builder.service.ts` es largo porque el
formato de la DGII es largo. El criterio útil es **cuántas razones distintas de cambio** tiene un
archivo, y `InvoicesService` y `UsersService` (H-07) tienen muchas.

### T-10. 18 módulos globales: 3 exponen servicios de negocio a todo el sistema

**Qué.** Hay 18 módulos con `@Global()`, en tres grupos:

- **13 son infraestructura o puertos**, y su carácter global es razonable: `CacheModule`,
  `I18nModule`, `QueuesModule`, `StorageModule`, `SchedulerModule`, `JobsModule`,
  `LifecycleModule`, `IdempotencyModule`, `InboxModule`, `TenancyModule`, `KeyManagementModule`,
  `SocketAuthenticationModule` y `ContractsModule`.
- **2 son de negocio, pero documentan por qué y se consumen por puertos:**
  - **`AuditModule`.** «Global, because the trail is the one piece of infrastructure every module
    writes to», y `currencies` registra sus cambios por los puertos de `contracts/audit`
    (`audit/audit.module.ts:19-22`). Su problema es otro: comparte carpeta con un flujo contable
    (T-12).
  - **`AiModule`.** «Global for one export: `AiAssistPort`» (`ai/ai.module.ts:78-79`). Pero exporta
    tres cosas (`AiGatewayService`, `AiAssistPort` y `AgentRunLogPort`, `ai.module.ts:126`), así
    que el comentario y la realidad no coinciden. `AgentRunLogPort` lo consume `procurement` sin
    importar el módulo.
- **3 ponen servicios o tablas de negocio al alcance de cualquier módulo:**
  - **`SharedModule`.** El propio código lo describe: «Esa es la línea que separa esto de
    `shared/`, que acabó siendo `@Global` **y** dueño de tablas de cinco módulos distintos: un
    módulo global que además escribe es el módulo con más poder del sistema y no aparece en ningún
    mapa de dominio» (`contracts/contracts.module.ts:29-31`). Lo importan 68 carpetas.
  - **`SaasModule`.** «SaasModule removed: it is @Global() so SaasService is available everywhere
    without an explicit import» (`organizations/organizations.module.ts:19`; también en `:50`).
  - **`OrgSettingsModule`.** Exporta los dos puertos que justifican el módulo (`MfaPolicyPort` y
    `TenantCurrencyPort`), pero también el servicio concreto `OrgSettingsService`
    (`organizations/org-settings.module.ts:25`). Ese servicio es la puerta a la tabla de 66 columnas
    de T-07.

**Por qué importa.** Un módulo puede usar un proveedor global sin declararlo en sus `imports`, y
esa dependencia no aparece en el grafo de módulos de NestJS. Los comentarios de
`organizations.module.ts` muestran que se usa precisamente para eso.

### T-11. `forwardRef` a la baja y una configuración del verificador desactualizada

**`forwardRef`.** Quedan **29** declaraciones en **15** archivos `*.module.ts`; en septiembre eran
38 en 19 (`2026-09-SEPARACION-MODULAR-BACKEND-FRONTEND.md`, línea 74). Ambas cifras salen del
mismo `grep` sobre los `*.module.ts`, así que la comparación es directa: **la tendencia es buena**.

**Corrección del 22-dic.** La primera versión de este párrafo decía que cada `forwardRef` esconde un ciclo.
No es así: en **16 de los 29** ningún archivo vuelve al módulo de origen, así que sobran
([`grafo-nest.cjs`](herramientas/grafo-nest.cjs)). En las carpetas del mayor se comprobó de verdad: la aplicación
arranca igual sin cinco de los nueve ([08, sección 9.3](08-modulo-contabilidad.md#93-las-secciones-22-y-31-del-documento-verificadas)).

**Configuración desactualizada.** `MODULE_OF_FOLDER` tiene 79 entradas para 77 carpetas.
`batch-processes` y `jurisdictions` ya no existen. No produce falsos resultados, pero una
configuración que no se valida contra el árbol puede dejar sin clasificar una carpeta nueva.

### T-12. `audit/`: el registro de auditoría y los ajustes del auditor externo en la misma carpeta

**Qué.** La carpeta `audit/` contiene dos responsabilidades con el mismo nombre:

- **El registro de auditoría** («who did what to which document», `audit.module.ts:11`), que es
  infraestructura y es `@Global`.
- **Los ajustes de auditoría externa** («An external audit's proposed corrections to a year that
  is already closed», `adjustments/audit-adjustments.module.ts:14`). Es un flujo contable: propone
  asientos, pasa por aprobación y contabiliza en el diario (`45`).

**Lo que ya se hizo y lo que falta.** El equipo los separó en dos módulos de NestJS y dejó escrito
que son «different concerns anyway» (`audit-adjustments.module.ts:34`). Pero siguen en la misma
carpeta, con las entidades de los ajustes en el mismo `audit/entities/`, y el verificador
clasifica la carpeta entera como `configuracion`.

**Medición.** De los 17 imports de `audit/` hacia las cinco carpetas con las que forma ciclos de
dos, **16 salen del flujo de ajustes**. Moverlo fuera de la carpeta rompe 4 de esos 5 ciclos:
`accounting`, `journal-entries`, `users` y `workflows`. El de `auth` se queda, porque el
controlador del registro usa el guard JWT.

**Evidencia.** [Captura 32](capturas/32-codigo-audit-dos-responsabilidades.png).

**Recomendación.** Mover `audit/adjustments/` y sus dos entidades a `contabilidad`, por ejemplo
`accounting/external-audit/`, y actualizar `MODULE_OF_FOLDER`. Es un cambio barato que deshace
cuatro ciclos.

## 3. H-07. «Eliminar usuario» mezcla dos responsabilidades de dueños distintos. ALTA [PC]

**Qué hace.** `UsersService.remove` (`users.service.ts:436-477`) hace, en una transacción, dos
cosas que pertenecen a dueños distintos:

1. **Revoca la membresía y los roles de la persona en esta empresa** (`455`, `461`). Es
   responsabilidad del inquilino.
2. **Borra su identidad global** si no le queda ninguna otra membresía (`464-467`). Es
   responsabilidad de la plataforma, y la decide un administrador de **una** empresa.

El comentario de la línea 466 da por hecho que «Nothing else refers to this person».

**Lo que dice la base de datos.** Hay **30 claves foráneas de 30 tablas** que apuntan a `users`
([`fks-hacia-users.txt`](evidencias/salidas/fks-hacia-users.txt)):

| Regla | Cuántas | Efecto al borrar la identidad |
|---|---|---|
| `CASCADE` | 15 | Se borran con la persona: sesiones, tokens, membresías, *passkeys*… y también **`legal_acceptances`** y **`customer_portal_accounts`**. |
| `NO ACTION` | 10 | **Bloquean el borrado**: `activities`, `cases`, `customers.account_owner_id`, `datasheet_books`, `datasheet_permissions`, `datasheet_versions`, `leads`, **`notification`**, `opportunities` y `quotes.owner_id`. Son tablas de CRM, ventas, notificaciones y hojas de datos. |
| `SET NULL` | 5 | El registro queda sin autor. Una de ellas, `proposed_adjustment_evidence.uploaded_by_user_id`, es **NOT NULL**: una contradicción (`proposed-adjustment-evidence.entity.ts:42`, `nullable: false, onDelete: 'SET NULL'`). |

**Lo que pasa en vivo** (API real, empresa «QA-DOCS33», un *step-up* `delete_account` por cada
borrado, porque el token es de un solo uso). Salidas en
[`usuarios-borrado-flow.txt`](evidencias/salidas/usuarios-borrado-flow.txt) y
[`usuarios-borrado-2-flow.txt`](evidencias/salidas/usuarios-borrado-2-flow.txt).

| Persona `QA-` | Situación | Respuesta | Estado después |
|---|---|---|---|
| Pasante33 | Sin historial | **200** | Identidad, membresía y roles borrados |
| Vendedora33 | **Una** notificación; solo en esta empresa | **409** «No se puede eliminar: otros documentos o registros dependen de este. Desactívalo o archívalo en su lugar.» | Sigue en la empresa, con su rol ([30a](capturas/30a-eliminar-miembro-confirmacion.png), [30b](capturas/30b-eliminar-miembro-rechazado.png), [30c](capturas/30c-miembro-sigue-en-la-empresa.png)) |
| Consultora33 | Una notificación; **también es miembro de otra empresa `QA-`** | **200** | Sale de QA-DOCS33 y conserva su identidad. Sus notificaciones de QA-DOCS33 siguen ligadas a ella, pero no las ve: la lista filtra por la empresa activa (`notifications.service.ts:168-181`). |
| Auditora33 | Una evidencia de ajuste de auditoría, escrita por SQL en la prueba | **400** «La solicitud no es válida. Revisa los datos e inténtalo de nuevo.» | Sin cambios. Tras borrar la evidencia, 200. |
| (Base de datos) | El mismo borrado dentro de una transacción, deshecha con `ROLLBACK` | SQLSTATE **23502** | Sin cambios |

**Por qué es grave**

1. **El resultado depende de datos de otros módulos.** Con **una sola notificación**, ya no se
   puede quitar a alguien de la empresa. Las notificaciones se generan solas, así que en la
   práctica casi nadie con actividad puede salir.
2. **El resultado depende de otra empresa.** La misma operación sobre la misma persona da 409 o
   200 según pertenezca o no a **otra** empresa. Un administrador no puede predecirlo ni debería
   poder inferirlo.
3. **Los mensajes no dicen qué estorba.**
   - **El 400 culpa a quien no puede hacer nada.** «Revisa los datos» no tiene arreglo para el
     propietario: el filtro traduce 23502 a «solicitud no válida»
     (`i18n-exception.filter.ts:390-394`).
   - **El 409 es el genérico.** El proyecto ya tiene `assertNoDependents` y el mensaje
     `errors.record_in_use_detail` («No se puede eliminar porque tiene registros asociados
     ({{summary}})…»), que nombran lo que está en medio. Los usan clientes, proveedores, inventario
     y RR. HH. (`common/database/dependents.ts:80`), pero no el borrado de usuarios.
   - **El 409 habla con palabras que la pantalla no usa.** Sugiere «Desactívalo o archívalo en su
     lugar». La pantalla no tiene «Desactivar» ni «Archivar»; lo que ofrece es «Bloquear y cerrar
     sesión». Y aunque filtra por «Archivados», ningún código del backend pone a un usuario en ese
     estado: el valor `ARCHIVED` solo aparece en el enum y en el DTO.

**La pantalla ya resuelve bien el caso parecido.** «Bloquear y cerrar sesión» sí distingue los dos
alcances: la empresa de origen bloquea la cuenta y cierra todas sus sesiones, y cualquier otra
empresa solo suspende su propia membresía («at the scope this tenant actually governs»,
`users.service.ts:1119-1150`). Eliminar no sigue ese mismo modelo.
4. **Una decisión de una empresa borra datos de la persona.** Un administrador de **una** empresa
   borra la identidad global de la persona y, en cascada, sus **aceptaciones legales**. La entidad
   lo hace a propósito («Deleted with the person: an acceptance is theirs, and means nothing
   without them», `legal-acceptance.entity.ts:22-23`), pensando en que sea la propia persona
   quien cierra su cuenta, no en que lo haga un tercero. **[PC]**: cuánto tiempo deben conservarse
   esas constancias.
5. **Sin pruebas.** Ninguna prueba unitaria, de integración ni de `tools/verify` ejercita
   `UsersService.remove` ni `DELETE /users/:id`.
6. **Un matiz de voz.** El diálogo de confirmación dice «¿Está seguro que desea eliminar…?»
   ([30a](capturas/30a-eliminar-miembro-confirmacion.png)): usa «usted» y omite el «de», cuando
   la voz del producto es «tú».

**Código y base de datos en una imagen.** [Captura 31](capturas/31-codigo-quitar-miembro-borra-identidad.png).

**Corrección propuesta** (detalle en [06](06-recomendaciones-y-hoja-de-ruta.md)):

- separar «quitar de la empresa» (inquilino) de «borrar la identidad» (plataforma, a petición de la
  persona);
- anonimizar en lugar de borrar cuando haya historial;
- reasignar lo que la persona posee (clientes, oportunidades, cotizaciones) al quitarla;
- corregir la contradicción NOT NULL con SET NULL;
- añadir las pruebas que faltan.

## 4. Comparación con septiembre

Fuente: `docs/auditorias/2026-09-SEPARACION-MODULAR-BACKEND-FRONTEND.md`, líneas 10-11 y 71-75.

| Magnitud | Septiembre | Ahora | Comparable |
|---|---|---|---|
| `forwardRef` en `*.module.ts` | 38 en 19 archivos | **29 en 15** | **Sí**: mismo `grep`. Mejora. |
| Aristas entre carpetas | 514 | 679 | Solo en magnitud: herramientas distintas, y el código creció (138 → 262 entidades) |
| Ciclos de dos carpetas | 56 | 43 | Solo en magnitud |
| `forFeature` con entidades ajenas | 57 | 60 | Solo en magnitud |

**Lectura.** El sistema casi duplicó sus entidades (138 → 262) y aun así tiene menos ciclos de dos
y menos `forwardRef`. El trinquete de fronteras funciona. Lo que no ha bajado es el acceso directo
a datos ajenos (T-04, T-05, T-06), que el verificador mide solo en parte y el SQL esquiva por
completo.

## 5. Notas por módulo

| Módulo | Lo principal |
|---|---|
| **plataforma** (18 carpetas) | `common` lo importan 61 carpetas y está en ciclo con `config`, `currencies`, `markets` y `shared`: infraestructura que conoce negocio. `shared` es `@Global` y escribe tablas de otros (T-10). `plataforma → identidad`, 9 imports prohibidos. `contracts` es el patrón correcto (puertos sin estado, 20 registros). `storage`, `cache`, `queues` y `health` están sin hallazgos. |
| **ventas** (9) | `invoices`: el servicio más grande (3,061 líneas, 21 dependencias) y depende de 22 carpetas. `einvoicing`: tres archivos de más de 1,000 líneas, ciclo con `invoices` y con `pos`. `pos`: arma facturas en memoria (T-05). `compliance`: SQL sobre 11 tablas ajenas. `ventas → contabilidad` es el par prohibido más grande (35). |
| **identidad** (9) | `auth`: 16,261 líneas; depende de 20 carpetas y dependen de ella 40. Escribe 23 veces y crea 6 veces entidades de `users` y `organizations`. `users`: H-07. `organizations`: 53 carpetas dependen de ella, y es dueña de `organization_settings` (T-07). `identidad → configuracion`, 34 imports prohibidos. |
| **contabilidad** (8) | `accounting ↔ journal-entries` (28/16), el ciclo más denso del módulo. Cinco archivos de más de 1,000 líneas. `consolidation`: SQL sobre 9 tablas ajenas. Es el módulo del que todos dependen (T-03). Analizado a fondo en [08](08-modulo-contabilidad.md). |
| **configuracion** (12) | `audit` mezcla registro y ajustes contables (T-12). `notifications`: SQL sobre 5 tablas ajenas, y bloquea el borrado de usuarios (H-07). `workflow-engine`, con pocas pruebas. `documents` está sin hallazgos mecánicos: sus problemas son de diseño ([02](02-modulo-documentos-y-plantillas.md)). |
| **compras** (3) | `accounts-payable`: 2,297 líneas, 14 dependencias, SQL sobre 13 tablas ajenas, escribe líneas de orden de compra de `procurement`. `compras → contabilidad`, 23 imports prohibidos. |
| **inventario** (4) | `inventory` escribe `StockLevel` y `Warehouse` y crea `StockMovement` y `Warehouse`, entidades de `supply-chain`, del mismo módulo (`stock-ledger.service.ts:240-634`). Tiene SQL sobre 12 tablas ajenas. |
| **inteligencia** (1) | `ai`: SQL sobre 8 tablas ajenas, entre ellas `users`, `user_organizations` e `inbound_messages`. Es `@Global`. |
| **finanzas** (3) | `reconciliation`: 2,021 líneas. `treasury` escribe `Account` de contabilidad, una de las 6 escrituras que cruzan módulo. `budgets` registra entidades de contabilidad. |
| **reportes** (8) | Lee el interior de seis módulos (T-03). `dashboard` tiene SQL sobre 15 tablas ajenas, la cifra más alta. `datasheets`: 14 dependencias, entidades ajenas registradas y pocas pruebas. |
| **rrhh** (2) | `payroll` registra `Employee` y `EmployeeCompensation` de `hcm`, del mismo módulo. `PayrollRunService` tiene 12 dependencias. `hcm`, con pocas pruebas. |

## 6. Lo que hay que conservar

- **El verificador de fronteras como trinquete**: no deja empeorar la línea base. Hay que
  extenderlo (T-02, T-06, T-11), no sustituirlo.
- **`contracts/`**: interfaces, tokens y registros sin estado para que dos módulos se hablen sin
  conocerse. Es la pieza que hace posible corregir T-03 sin microservicios.
- **El filtro de errores de PostgreSQL**, que traduce un 23503 en un borrado a un 409 con
  instrucciones (`i18n-exception.filter.ts:424-432`).
- **El *step-up* de un solo uso** para operaciones destructivas.
- **La inmutabilidad fiscal en la base de datos**, mediante *triggers*.
