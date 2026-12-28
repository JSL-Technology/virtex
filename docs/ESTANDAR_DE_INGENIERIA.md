# Estándar de ingeniería: las reglas y la puerta que las sostiene

## 1. Para qué sirve este documento

Este producto debe ser **predecible**: dos personas que resuelvan el mismo problema en dos módulos
distintos deben llegar a la misma forma, y quien llegue nuevo debe poder saber qué es «correcto»
aquí **sin deducirlo del código que ya existe**. Deducirlo del código es exactamente cómo se
propagan los errores: una errata en un andamio se copia, una excepción cruda con una frase en
español se copia, un `process.env` en un servicio se copia. Cada regla de abajo existe porque su
contraria ya se había escrito y había llegado a producción, o a un cliente, o a las dos cosas.

Cada regla tiene **una puerta de CI** que la sostiene. Un comentario no puede hacer fallar una
compilación; una puerta sí. Eso es lo que distingue una regla de una buena intención, y es la razón
de que este documento no sea una guía de estilo: es la lista de lo que el repositorio ya no admite.

Las reglas **no se relajan con una excepción nueva**: se relajan cambiando la puerta, que es un
cambio visible en una revisión. Donde una puerta tiene línea base (un trinquete), la línea base solo
baja.

## 2. Nombre y vocabulario

| Regla | Puerta |
|---|---|
| El producto se llama **virtex**. Ninguna otra grafía aparece en ningún archivo. | `verify:product-name` |
| Lo que pertenece a un mercado vive en su paquete (`markets/<cc>/`, `einvoicing/regimes/<cc>/`, `localization/drivers/<cc>/`) y se alcanza por su registro. El núcleo no nombra ningún país. | `verify:country-neutrality` (en **0**) |
| Ningún texto de interfaz está escrito en el código: todo sale del catálogo, con base neutral por idioma y parche regional por mercado. | `i18n:verify`, `verify:localized-names`, `verify:typescript-prose` |
| Cada uno de los 19 mercados tiene locale reconocido y parche regional, sin claves huérfanas. | `markets/regional-wording.spec.ts` |

**De dónde viene.** `virteex` —una errata— estaba en 729 sitios: <!-- product-name-allow --> el alias de TypeScript, el nombre
del paquete, variables de entorno, las bases de datos de prueba y de CI, dominios de ejemplo, el
namespace de Redis, claves de i18n, los tsconfig, el compose y el workflow de CI. Un nombre que está
bien en unos sitios y mal en otros rompe toda herramienta que haga `match` sobre él.

## 3. Errores y respuestas

| Regla | Puerta |
|---|---|
| Una negativa de la API viaja como **clave**, nunca como frase: `{ statusCode, code, messageKey, params }`. El navegador la redacta en el idioma del lector. | `verify:localized-errors` |
| Una excepción cruda de Nest vale con un **código de máquina** (`AuthError.SESSION_EXPIRED`) o con el contrato escrito a mano; nunca con prosa. | `verify:localized-errors` |
| Nada de un 5xx llega al navegador: ni mensaje, ni traza, ni fragmento de SQL. | `i18n/i18n-exception.filter.ts` + su spec |
| El texto de un tercero (el `error_description` de un IdP, el detalle de una política) va al log, no al navegador. | `verify:localized-errors` |

**De dónde viene.** Nueve sitios saltaban el contrato: el plan de cuentas rechazaba una naturaleza
incorrecta **en español** a quien leía en inglés; dos 401 no llevaban código y el lector recibía la
frase genérica del estado; tres callbacks de OAuth reenviaban al navegador el texto del proveedor; el
transporte dominicano devolvía plantillas con el detalle HTTP del fallo dentro.

## 4. Configuración

| Regla | Puerta |
|---|---|
| **Toda** variable de entorno se declara una vez, en `config/variables/`: su forma, para qué sirve, su valor por omisión y lo que se rechaza fuera de desarrollo. Nadie repite el valor por omisión al leerla, y `.env.example` sale de ahí (`npm run docs:environment`). | El compilador (un nombre que no está declarado no compila) y `verify:env-schema` |
| El entorno se lee una sola vez, en `config/environment.ts`. Lo demás pide `Environment`, que entrega cada valor ya convertido: una duración en milisegundos, una lista como lista, un sí o no como booleano. | `verify:env-schema` |
| Una prueba usa la configuración de verdad (`environmentWith({...})`), con lo que cambia escrito en ella. No se inventa otra con `as never`. | `verify:single-source` (regla `test-settings`) |
| Una variable que se retira se quita en dos versiones, si la anterior no arranca sin ella: se anota en `tools/db/awaiting-removal.json`. | `tools/ci/release-check.mjs`, `verify:infrastructure-environment` |
| La versión de cada servicio está en un solo sitio (`.nvmrc`, `deploy/versions.json`, el `Dockerfile` del motor de IA): se prueba con la que corre en producción. | `verify:toolchain-versions` |
| Una decisión de seguridad no se toma comparando `NODE_ENV` con un literal: se toma con la lista permitida (`Environment.devLike`). | `verify:env-gating` |
| Un interruptor peligroso se **rechaza** fuera de desarrollo, no se ignora: el esquema no arranca. | `config/variables.spec.ts` |
| El servidor no llama a las primitivas de cifrado de Node: usa las piezas de `common/security`. Un protocolo que exige otra dice cuál y por qué. | `verify:single-source` (regla `cryptography`) |
| Lo que se guarda cifrado se declara en su entidad (`sealedColumn` o `@KeptSealed`) y dice con qué clave está: así la clave se puede cambiar, y la pasada de cada noche no olvida una columna nueva. | `resealing.integration.spec.ts` |
| Una persona aparece en los registros con una huella que necesita la clave (`fingerprint`), la misma en todas partes. | `verify:single-source` (regla `cryptography`), `personal-traces.spec.ts` |
| A una dirección que eligió otro se conecta solo por `common/net`, que decide cuáles llevan adentro. | `verify:single-source` (regla `outbound-addresses`) |

**De dónde viene.** Catorce variables se leían de `process.env` en los servicios que las usan, así
que el esquema —la única descripción de lo que un despliegue puede configurar— no sabía que
existían: una errata (`SONAR_HOST_UR`) era silenciosa y la función detrás simplemente no funcionaba;
los valores por omisión vivían en cuatro archivos; y dos de ellas deciden si el código de una
extensión se analiza antes de admitirla y si se firma con una clave que sobrevive a un reinicio, sin
guarda de producción de ningún tipo.

## 5. Fronteras entre módulos

| Regla | Puerta |
|---|---|
| Un módulo no importa lo privado de otro: se habla por contrato, en `contracts/`. | `verify:boundaries` (trinquete) |
| `markets/` no depende de ningún módulo de negocio. | `verify:boundaries` |
| Un módulo no registra entidades ajenas ni abre transacciones sobre tablas de otro. | `verify:boundaries` |
| La dependencia se invierte con un **registro**: el emisor registra, el receptor lee (`LedgerPostingRegistry`, `FiscalRegimeRegistry`, `TaxIdRegistryRegistry`, `DataTransferRegistry`…). | `verify:boundaries`, `verify:boot` |
| El grafo de módulos resuelve: cada proveedor se inyecta de verdad, no solo compila. | `verify:boot` |

## 6. Datos y persistencia

| Regla | Puerta |
|---|---|
| El esquema de las entidades y el de las migraciones no se separan. | `check:schema-drift` |
| Una migración por transacción, con `down`, y con identidad única. | `verify:migration-identities` |
| Una migración es historia: no se edita. Lo que cambió se corrige en otra. | revisión |
| Una fecha de calendario cruza una frontera como `IsoDate`, no como `Date`. | `verify:date-columns` |
| «Hoy» es un día del calendario de la empresa o de su país, nunca el de UTC: `organizationToday()` o `countryToday()` en el servidor, `tenantToday()` en el navegador. `new Date().toISOString().slice(0, 10)` solo vale donde un día UTC es el punto (la clave diaria de un proceso que corre para todas las empresas, un límite global de la plataforma), y se marca con `server-calendar-allow` y el motivo. | `verify:server-calendar` |
| Un `OR` en una condición de consulta va entre paréntesis: `(a OR b)`. TypeORM une las condiciones con `AND` tal como se escriben, y un `OR` suelto anula los filtros anteriores: la fecha, el estado y la empresa. | `verify:where-precedence` |
| Una columna `numeric` se declara con su transformador: nunca llega como `string` a una suma. | `verify:numeric-transformers` |
| Una lista cerrada que comparten la API, los clientes y la base se declara una vez, en `libs/shared/types/src/lib/contracts`. La columna la toma de ahí (`oneOf()` o `enum:`), y quien traduce sus valores lo hace con un `Record` sobre ella: un valor nuevo no compila hasta que cada traducción lo contesta. Tampoco se escribe dos veces dentro de una misma aplicación. | el compilador, `verify:single-source` (regla `closed-lists`) y, para las formas de pago, `payment-method.integration.spec.ts` |
| Las reglas del compilador se escriben una vez: en `tsconfig.base.json` y, para la web y la caja, en `tsconfig.angular.json`. Un proyecto no las afloja; la única excepción lleva `compiler-rules-allow` y el motivo. | el compilador y `verify:single-source` (regla `compiler-rules`) |
| Un permiso se escribe con el tipo `Permission`, de `@virtex/shared/types`, y un mensaje en tiempo real con el contrato `realtime.contract.ts`. | el compilador |
| Un aviso entre módulos se declara una vez, con su nombre y lo que lleva (`domainEvent`), en `contracts/` o en la carpeta `events/` del módulo que lo da. Se da con `announce` cuando el dato ya está guardado (`announceAfterCommit` dentro de una transacción) y se oye con `@OnDomainEvent`. Quien oye nunca hace fallar a quien avisa: lo que necesita respuesta es un puerto o un registro de `contracts/`. | el compilador y `verify:single-source` (regla `domain-events`) |
| Lo que un cliente declara que responde la API es lo que el método responde. Un valor de una lista cerrada que una de las dos partes no conoce no pasa; las demás diferencias conocidas están en `tools/verify/wire-contracts.baseline.json`, que solo se acorta. | `verify:wire-contracts` |
| El código no decide por lo que dice un texto que escribe una persona (un nombre, un título, una nota): decide por una columna, un tipo o una clave propios, y el nombre queda para la persona. El importe que se aprueba en un proceso lo marca quien lo diseña (`decisionAmount`) o lo dice el evento del documento, con su moneda (`currencyVariable`); nunca se busca por cómo se llama. Lo que nadie puede cambiar lleva `text-decision-allow` y el motivo. | `verify:decisions-by-text`, `workflow-approval.source.integration.spec.ts` |
| Toda tabla con dueño lleva política de aislamiento por empresa, y el aislamiento se comprueba **a través de la aplicación**, no solo en la base. | `verify:rls`, `verify:rls-runtime`, `verify:tenant-scope` |
| Historia contabilizada no se reescribe: lo que ya está en el mayor se corrige con un asiento, no con un `UPDATE`. | triggers de inmutabilidad + `account-merge.integration.spec.ts` |
| Cuánto vendió la empresa lo contesta `SalesFigures` (`sales-figures`). Cada módulo que vende registra sus documentos en `contracts/sales` y dice cuáles cuentan, con qué signo y en qué moneda; nadie más suma facturas ni tickets. Lo que pregunta otra cosa a esas tablas lleva `sales-figures-allow` y el motivo. | `verify:single-source` (`sales-figures`), `sales-figures.integration.spec.ts` |
| Qué se debe, qué está vencido y cuánto vale en la moneda de los libros lo contestan `RECEIVABLES` (lo que deben los clientes) y `PAYABLES` (lo que se debe a los proveedores); fuera del servidor, `isOwedInvoice`, `isOwedBill` e `isPastDue`, de `@virtex/shared/types`. El saldo de un documento emitido no se suma ni se resta: lo vuelven a calcular, desde sus cobros y sus notas, `restateInvoiceBalance` y `restateBillBalance`. | `verify:single-source` (`owed-documents`), `owed-documents.integration.spec.ts` |
| Para qué sirve una cuenta contable lo contesta `accountServes` (`contracts/accounting/account-purposes`), y si a un proveedor se le puede comprar, `isSupplierOpen` y `supplierIsOpen`. La misma regla da la lista que ofrece un campo (`GET …/choices?purpose=…`) y rechaza lo demás al guardar. En la web, las listas se piden a `Choices`: una pantalla no descarta filas de una página ya cortada. | `verify:single-source` (`choices`), `account-choices.integration.spec.ts`, `select.fields.spec.ts` |
| Qué es una fecha, un correo, un país, una moneda, un IBAN, un identificador o el nombre de un archivo lo contesta `@virtex/shared/formats`, y también cómo se suma un mes, se cuentan los días o se sabe qué día es en una empresa. En la API un campo dice lo que es (`@IsIsoDate()`, `@IsEmailAddress()`) y en un formulario usa la misma función (`emailField`). El formato de una autoridad vive con ella, en su mercado o en su biblioteca. | `verify:single-source` (regla `formats`), que ejecuta cada expresión del código con ejemplos |
| La tasa de un impuesto de ley no se escribe en el código: es la de la fecha del documento y la contesta `statutoryTaxesOn` o `generalTaxRateOn` (`localization/contracts`), que la leen de `statutory_tax_rates`. Con las propias de la empresa, `documentTaxRatesOn` (`taxes/contracts`). Un producto que lleva la general no la guarda. De porcentaje a fracción, `toFraction` y `toPercent`. | `verify:single-source` (regla `statutory-rates`) y la base, que no admite dos tasas generales a la vez |
| Una cantidad y un precio por unidad tienen seis decimales, y se redondean, restan y comparan con las funciones de `@virtex/shared/money` (`roundQuantity`, `quantityLeft`, `exceedsQuantity`, `sameQuantity`, `roundUnitPrice`), sin tolerancias. Lo que admite un campo lo dicen `@IsQuantity` e `@IsUnitPrice` en la petición, y `quantityField` y `unitPriceField` en el formulario: son la misma pregunta. | `verify:single-source` (regla `quantities`) |
| Lo que cuesta una línea (bruto, descuento, base, impuesto y total) y la suma de un documento se calculan con `lineAmounts`, `documentAmounts` y `chargedLines` de `@virtex/shared/money`; en un formulario, con `typedLineAmounts` y `typedDocumentAmounts`. La caja usa los mismos. | `verify:single-source` (regla `line-amounts`) |
| Cuántos decimales tiene una moneda lo dice su catálogo ISO, por `currencyDecimals`. Un importe se redondea y se suma con `roundToCurrency` y `sumInCurrency`. Lo que un proveedor de pagos cuenta de otra manera está en `saas/contracts/billed-units.ts`. | `verify:single-source` (regla `currency-decimals`) |
| Lo que una pantalla lee del servidor lo lee con `refreshable` (o `answersByKey`, cuando cada línea pregunta lo suyo). Enseña la respuesta a lo que se está preguntando, dice si está cargando o si falló, y sabe volver a pedirse. Una pantalla no se suscribe a un `GET`. Queda fuera lo que no es una lectura de pantalla: guardar, descargar un archivo o un paso suelto, que lleva `screen-reads-allow` y el motivo. | `verify:single-source` (`screen-reads`), `refreshable.spec.ts` |
| La suscripción es de la organización, y la escribe un solo servicio, `SubscriptionsService`: el plan, el estado del proveedor, la habilitación de cada empresa y la mudanza. Deja la fila de historia de cada empresa a la que llega el cambio, en la misma transacción. El estado de facturación llega a él por `BillingStateService`, para **todas** las empresas que trabajan bajo esa suscripción. La caché se invalida después del commit, nunca dentro. La base rechaza toda escritura de las columnas que `organizations` deriva del plano de control. | `verify:subscription-writes` + `subscriptions.spec.ts` + `billing-state.integration.spec.ts` |
| Una fila de un inquilino escrita dentro de una unidad de trabajo que no es la suya (un webhook, un cambio que alcanza a un grupo) se escribe con `actAsTenantWithin`, que devuelve a la transacción el contexto que tenía. | `billing-state.integration.spec.ts` (como `virtex_app`) |

**De dónde vienen las dos últimas.** Siete sitios asignaban el plan y ninguno dejaba historia:
la tabla que responde «en qué plan estaba este cliente, y desde cuándo» estaba vacía en todos los
entornos. El webhook que debía mover el plan cuando el cliente lo cambiaba en el proveedor no lo
hacía: el proveedor cobraba Pro y el producto aplicaba Starter. Cada manejador actualizaba UNA empresa
de un grupo que comparte suscripción. Y el cambio de plan desde la aplicación compraba una segunda
suscripción junto a la primera, que seguía cobrando. Una referencia del proveedor, además, podía estar en
empresas de clientes distintos, y su webhook las actualizaba a todas (PLAT-04): hoy la base lo impide.

## 7. Superficie HTTP

| Regla | Puerta |
|---|---|
| Cada handler declara su permiso (`@HasPermission`), o dice explícitamente que es público. | `verify:role-assignment`, `verify:step-up-coverage` |
| Si alguien tiene un permiso lo decide `hasPermission` (`@virtex/shared/util-auth`), nunca un `.includes()`: así `'*'` y `'módulo:*'` valen lo mismo en el guard, en el servicio y en el navegador. Las comparaciones exactas deliberadas (qué contiene un rol, el nivel de plataforma) se marcan con `permission-matcher-allow` y el motivo. | `verify:permission-matcher` |
| Qué roles cuentan en una empresa, quién trabaja en ella y qué puede hacer cada quien lo contesta `roles/contracts`. Nadie más lee `user_roles`: esa tabla no tiene aislamiento por fila, y un rol de otra empresa contaría aquí. | `verify:single-source` (`role-scope`) |
| Todo cuerpo de petición pasa por un DTO con lista blanca. | `verify:body-dto` |
| Un parámetro de ruta que es un id se valida como tal. | `verify:body-dto` |
| Una contraseña que se elige lleva `@IsNewPassword()` y una que ya se tiene, `@IsGivenPassword()`. La regla está una vez, en `@virtex/shared/util-auth`, y de ahí la leen también el formulario y el medidor. | `password-fields.spec.ts`, `password-policy.spec.ts` |
| Una acción sensible exige step-up, y la sesión revocada deja de servir de inmediato. | `verify:step-up-coverage`, `verify:session-revocation`, `verify:auth-contract` |
| Un proceso programado no corre dos veces a la vez. | `verify:cron-exclusive` |
| Una petición no espera sin límite una conexión que nadie va a soltar. Trabaja sobre la que ya tiene; una segunda solo mientras su propia transacción está abierta, y para eso queda siempre libre una cuarta parte del grupo (`shared/tenancy/connection-turns.ts`). Lo que no encuentra sitio a tiempo es un 503. | `tenant-job-pool.integration.spec.ts`, `verify:public-api` |
| Un controlador de la API pública se llama `*.public.controller.ts`, lleva `@PublicApi` y vive bajo `/public`. Su contrato (`docs/api/public-api-v1.openapi.json`) sale del código con `npm run docs:public-api`, y dentro de una versión solo cambia de forma compatible. | `public-api-document.spec.ts`, `verify:public-api-compat` |
| Cada controlador declara el módulo de plataforma al que pertenece (`@InModule`), y el servidor solo deja pasar a la empresa con un producto en servicio que corre sobre él (`ProductAccessGuard`). Una empresa que el plano de control no deja servir —suspendida, cerrada, en mudanza o en otra celda— recibe su motivo (`CompanyPlacementGuard`); solo las rutas de la persona lo eximen, con `@AllowUnavailableCompany(motivo)`. | `verify:product-scope`, `verify:control-plane-access` |

## 8. Interfaz

| Regla | Puerta |
|---|---|
| Un formulario marca sus campos inválidos y los asocia a su etiqueta. | `verify:form-a11y` |
| Ningún literal de interfaz en una plantilla. | `i18n:verify` |
| El cliente no compara códigos de país: dibuja desde la definición pública del mercado. | `verify:country-neutrality` |

## 9. Verificación viva

Una prueba unitaria demuestra que una función hace lo que dice. No demuestra que un inquilino nuevo
pueda emitir una factura. Para eso están los verificadores vivos, que arrancan la aplicación de
verdad contra PostgreSQL y recorren un caso completo:

| Verificador | Qué demuestra |
|---|---|
| `verify:boot` | Cada proveedor de la aplicación se inyecta limpiamente. |
| `verify:markets` | Los 19 mercados se aprovisionan por los servicios reales. |
| `verify:provisioning` | Todo registro produce un inquilino que puede llevar libros. |
| `verify:invoicing` | Un inquilino nuevo emite, contabiliza y acredita. |
| `verify:purchasing` | Comprar mantiene el mayor y el kárdex de acuerdo. |
| `verify:ledger` | Una empresa nueva lleva, reorganiza y cierra sus libros: vigencia del plan, fusión sin reescribir historia, cierre con contabilidad analítica. |
| `verify:fiscal-identity` | La identidad fiscal sobrevive al almacenamiento. |
| `verify:ecf` | El documento electrónico se construye, valida y firma. |
| `verify:rls-runtime` | El aislamiento rige a través de la aplicación. |
| `verify:tenancy` | La pertenencia cruzada entre empresas funciona de extremo a extremo. |
| `verify:auth-contract` | La superficie de autenticación se comporta como se especifica. |
| `verify:public-api` | Un programa externo, con una clave de API y nada más, crea clientes y emite facturas, y cada respuesta cumple el contrato publicado. |
| `verify:upgrade-path` | Una base existente llega al esquema de hoy. |
| `verify:cited-paths` | Todo archivo que cita un documento vivo existe. Las auditorías y planes fechados son registro y no se tocan. |
| `docs:environment` | `.env.example` dice lo mismo que las declaraciones: `verify:env-schema` lo compara. |
| `docs:product-status` | El estado del producto dominicano sale del código, y cada capacidad «Hecho» cita su código y su prueba. |

## 10. Pruebas

- **Una prueba no se desactiva nunca** para poner algo en verde. Si una prueba estorba, es porque
  describe un comportamiento que cambió: se reescribe para describir el nuevo, con su motivo.
- Lo que depende del esquema se prueba **contra el esquema migrado**, no contra un repositorio
  simulado. Los defectos que esta regla encontró —un trigger de inmutabilidad, una restricción
  diferida, un `DEFAULT` de columna— son invisibles para un mock.
- Un arreglo lleva la prueba que **falla antes y pasa después**, y el commit cita las dos.

## 11. Qué hacer cuando algo no encaja

1. Si una regla estorba, se discute la regla, no se hace la excepción. Una excepción sin puerta se
   copia en seis meses.
2. Si no hay regla, se escribe: aquí, y con su puerta. Una regla sin puerta dura lo que dura la
   memoria de quien la escribió.
3. Si la puerta se equivoca (marca algo correcto), se corrige la puerta y se dice por qué en el
   mismo commit.

Documentos relacionados: [`ARQUITECTURA_MERCADOS.md`](ARQUITECTURA_MERCADOS.md) (cómo se añade un
mercado), [`ARQUITECTURA_UX_MODULAR.md`](ARQUITECTURA_UX_MODULAR.md),
[`CICLO_DE_VIDA_DE_REGISTROS.md`](CICLO_DE_VIDA_DE_REGISTROS.md),
[`AUTH_SESSION.md`](AUTH_SESSION.md), [`DEPLOYMENT.md`](DEPLOYMENT.md).
