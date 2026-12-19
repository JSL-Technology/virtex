# Remediación — Fase 5: tablas que cruzan empresas (AUDIT-008) y auditoría en la base (AUDIT-010)

Fecha: 18-12-2026 · Rama `ccr-a3e4154a-chxead` · Commits desde `bee8795f`.

Estados:

- **I**: implementado.
- **P**: probado (unitario).
- **PG**: verificado en PostgreSQL real como `virtex_app`.
- **CI**: verificado en CI.
- **Inf**: pendiente de infraestructura.
- **Dep**: pendiente de despliegue.

Ningún commit de esta fase está verificado todavía en CI.

Decisiones: [ADR-0041](../adr/0041-politicas-propias-para-filas-sin-una-empresa.md) (AUDIT-008) y
[ADR-0042](../adr/0042-auditoria-de-filas-en-la-base.md) (AUDIT-010).

## 5a · La conexión lleva a la persona

| Cambio | Estado | Evidencia |
|---|---|---|
| Cuatro claims por unidad de trabajo: `app.current_organization`, `app.current_user_id`, `app.current_impersonator_id` y `app.current_origin`. Un claim ausente se estampa vacío. | I · P · PG | `tenant-connection.spec.ts`; «a request stamps the company, the person, the impersonator and the origin, and none survives the return» |
| `returnTenantConnection` reinicia los cuatro en una ida y vuelta y los relee. Si sobrevive uno, o la relectura no devuelve fila, la conexión se destruye. | I · P | `tenant-connection.spec.ts`: un caso por claim |
| Un id de persona que no es uuid no se estampa. | I · P | «does not stamp a person id that is not a uuid» |
| El interceptor estampa la persona, quien suplanta y el patrón de la ruta. Nunca la URL. | I | `requestOrigin` en `tenant-connection.interceptor.ts` |
| Unidad de trabajo de una persona sin empresa: `runAsPerson`, `withPerson`, `TenantUnitOfWork.asPerson` y `withinPerson`. `organizationId()` y `tenantManager()` se niegan dentro de ella. | I · PG | «a person's unit of work acts for the person and for no company»; «withinPerson reuses…» |
| `SCOPED_TABLES` en la clasificación. `coverageGaps`, el arranque y `verify:rls` exigen RLS activado y forzado y cada política declarada. Una tabla declarada sin inquilino no puede llevar ninguna política. | I · P · PG | `tenant-table-classification.spec.ts`; `verify:rls` |

## 5b · Intercompañía y estructura de grupo

| Cambio | Estado | Evidencia |
|---|---|---|
| `intercompany_transactions`: la ven emisor o receptor; la registra solo el emisor; la actualiza cualquiera de las partes. Un trigger impide cambiar las partes. Sin política de borrado. | I · PG | `intercompany-row-security.integration.spec.ts`; dos comprobaciones nuevas en `verify:rls-runtime` (20 de 20) |
| `organization_subsidiaries`: visible dentro del tenant de sus dos partes; la crea y la edita solo la matriz. Índice único: una sola matriz activa por empresa. | I · PG | `corporate-group.contract.spec.ts`: cuatro pruebas nuevas |
| La consolidación lee cada operación intercompañía como su emisor. Ya no ve solo las de la matriz. | I · PG | `consolidation.spec.ts` 28 de 28 |
| Recuperación: `down` de las dos migraciones probado. Deja RLS desactivado, sin políticas y sin funciones, y `up` se vuelve a aplicar limpio. | PG | `migration:revert` ×2 y `migration:run` |

### Defectos encontrados al poner las políticas

| Defecto | Impacto | Corrección |
|---|---|---|
| `ControlPlaneService.joinGroup` buscaba, desde el contexto de la matriz, las empresas que controla la adquirida. | Con la política, los enlaces del otro cliente no se ven: la filial de la adquirida se habría quedado en el tenant antiguo y el grupo, partido. Lo destapó «brings the company, with the companies it controls…». | Se lee como la empresa adquirida, que la persona administra. |
| `BillingStateService.billingParentOf` se llama desde el webhook de pago, que no tiene empresa. | No habría encontrado la matriz y habría avisado del cobro fallido a cada subsidiaria. | Dentro de la transacción del webhook, se lee como cada pagadora. |
| `linkSubsidiary` comprobaba la matriz actual de la empresa enlazada desde el contexto de la matriz. | Un enlace del otro cliente no se ve: se habría permitido que una empresa tuviera dos matrices. | La comprobación se hace como la empresa enlazada, y el índice único sostiene la regla. |

### Pruebas que se corrigieron, y por qué no se debilitan

- `subsidiary-update.spec.ts` y `corporate-group.contract.spec.ts` creaban la subsidiaria en un
  tenant propio. El producto nunca crea ese estado: `createSubsidiary` y `linkSubsidiary` la ponen
  en el tenant de la matriz. Ahora el fixture la crea donde la pondría el producto.
- `consolidation.spec.ts` esperaba que un enlace plantado a una empresa de otro cliente se
  rechazara después de leerlo. Ahora comprueba la garantía más fuerte:
  - la matriz no ve el enlace;
  - la empresa ajena no aparece entre las entidades consolidadas, con persona y sin ella.

  `GroupScope.confine` sigue rechazando una lista de miembros que la nombre.

### Despliegue

Las dos migraciones no cambian datos. Deben desplegarse con la versión de la aplicación que trae
las lecturas corregidas, o después de ella.

Si una versión anterior corre contra el esquema migrado, falla en dos cosas:
- su consolidación no ve operaciones entre dos subsidiarias;
- su `joinGroup` deja atrás las filiales de una empresa adquirida a otro cliente.

La migración de subsidiarias se detiene si alguna empresa tiene dos matrices activas, y las nombra.
Decidir qué control terminó corresponde a una persona.

## 5c-1 · El rastro de auditoría (`audit_logs`)

| Cambio | Estado | Evidencia |
|---|---|---|
| `audit_logs` con RLS forzado. La empresa lee y anexa solo su rastro. Un evento sin empresa lo lee solo la persona que lo hizo. | I · PG | `audit-log-row-security.integration.spec.ts`; `verify:rls-runtime` (24 de 24) |
| Un evento sin empresa entra solo por `audit_append_without_company`: `SECURITY DEFINER`, solo inserta y siempre sin empresa. Su dueño es `virtex_audit_writer`, un rol sin inicio de sesión que solo tiene INSERT en la tabla y una política que solo admite filas sin empresa. Solo puede ejecutarla `virtex_app`. | I · PG | «writes an event of no company only through its function…»; `verify:rls-runtime` «un evento sin empresa no entra sin la función acotada» |
| Ni UPDATE ni DELETE para la aplicación (ya era así: sin permiso y con trigger). Ahora se comprueba también bajo las políticas. | PG | «never lets the application change or delete a row of the trail» |
| Un evento que no nombra empresa pertenece a la de la unidad de trabajo. | I · PG | «names the unit of work's company…»; `account-merge.integration.spec.ts` |
| El subscriber de auditoría propaga el error dentro de una transacción. `record` escribe en un savepoint de la transacción de quien llama. | I · P · PG | `financial-audit-actor.spec.ts`; «keeps the caller's work when an event it records on the side cannot be written» |
| `actAsTenantWithin` ejecuta el trabajo en una unidad de trabajo de la empresa con la que actúa la conexión. | I · PG | `verify:rls-runtime` (intercompañía); regresión completa |
| `audit_logs` pasa de `CROSS_TENANT_TABLES` a `SCOPED_TABLES`. | I · PG | `verify:rls`: «3 con políticas propias; 22 de identidad/tenencia» |
| Recuperación: `down` probado. Deja RLS desactivado, sin políticas, sin la función y sin el permiso del rol escritor, y `up` se vuelve a aplicar limpio. | PG | `migration:revert` y `migration:run` |

### Defectos encontrados

| Defecto | Impacto | Corrección |
|---|---|---|
| Un error tragado dentro de una transacción. Tras un INSERT fallido, PostgreSQL deja la transacción abortada y el `COMMIT` responde `ROLLBACK` sin error; TypeORM no mira esa respuesta. Comprobado en PostgreSQL 16 con el rol de la aplicación. | El subscriber y `record` registraban el fallo y seguían. Un cambio dado por guardado podía desaparecer, con su rastro, sin que nadie lo supiera. | El subscriber propaga el error dentro de una transacción; fuera de ella el cambio ya está confirmado y se registra el fallo. `record` usa un savepoint. |
| La fusión de cuentas escribía su fila con `record`, fuera de su transacción y sin empresa. | La fusión no aparecía en el rastro de la empresa y su fila podía sobrevivir a una fusión revertida. | `recordWithManager` en la transacción de la fusión, con la empresa del trabajo. |
| Bloquear y desbloquear una cuenta para contabilizar no pasaban la empresa. | Esos cambios no aparecían en el rastro de la empresa. | Pasan la empresa. Además, `record` toma la de la unidad de trabajo cuando no se nombra. |
| `actAsTenantWithin` cambiaba la empresa de la conexión y dejaba la del contexto. | Un `TenantRepository` o `organizationId()` respondía otra empresa que la de la conexión: la fila de auditoría de una línea habría tomado la empresa equivocada, y `withTenant` habría abierto una segunda conexión fuera de la transacción. | El trabajo corre en una unidad de trabajo de la empresa de la conexión, sobre el mismo manager. |

### Pruebas que se corrigieron, y por qué no se debilitan

- `financial-audit-actor.spec.ts` simulaba `manager.save`. El subscriber escribe ahora con `insert`
  o con la función, y se comprueba cada camino: la fila de una empresa, la de ninguna, el error
  dentro de una transacción y fuera de ella, y que entrega a la base la empresa de la fila sin
  ajustarla. Son cuatro pruebas más. Si una conexión puede escribir esa fila lo decide la política,
  no el código: un primer intento comprobaba la empresa también en JavaScript y rompía
  `verify:tenancy`, que crea datos de prueba como el rol de migraciones.
- `tools/verify/ledger-close.ts` construía `TemporalValidityGuard` con el `DataSource`, y la guarda
  recibe `TenantUnitOfWork` desde la fase 4: la comprobación «la guarda admite un asiento del 2 de
  enero» fallaba con «this.db.run is not a function». Ahora usa la del contenedor.
- `account-merge.integration.spec.ts` usaba un rastro simulado y un autor `'u-1'`. Ahora usa el
  servicio real y un uuid: PostgreSQL rechaza un autor que no lo es, y con la fila dentro de la
  transacción eso haría fallar la fusión, que es lo correcto. Una prueba nueva comprueba la fila en
  el rastro de la empresa.

### Despliegue

La migración no cambia datos. Debe ir **antes o junto con** la versión de la aplicación que
escribe los eventos sin empresa por la función. Una versión anterior seguiría escribiendo bien
todo lo de una empresa. Sus eventos sin empresa (inicios de sesión, cambios de plataforma)
fallarían por la política y quedarían registrados como fallos de auditoría.

Las filas antiguas sin empresa de la fusión y del bloqueo de cuentas se quedan como están. Este
recuento las encuentra: `SELECT count(*) FROM audit_logs WHERE organization_id IS NULL AND entity
= 'accounts'`.

## 5c-2 · La base registra cada cambio de las tablas auditadas (AUDIT-010)

| Cambio | Estado | Evidencia |
|---|---|---|
| `audit.row_changes`, en un esquema propio: una fila por fila cambiada, con empresa, persona, suplantador, origen, rol de la sesión y de inicio de sesión, tabla, clave, operación y valores (la fila entera en INSERT y DELETE; solo lo cambiado en UPDATE). | I · PG | `row-change-audit.integration.spec.ts` (13 de 13) |
| Triggers `audit_row_change` y `audit_row_truncate` en las 70 tablas de las entidades `@Audited()`, en la misma sentencia que el cambio. | I · PG | «captures every table whose entity is @Audited(), and no other» |
| Criterio de aceptación: un UPDATE con SQL directo sobre `invoices` deja una fila con autor. | PG | «records who changed an invoice with SQL written by hand»; `verify:rls-runtime` «un UPDATE con SQL a mano deja su fila…» |
| Actualizaciones y borrados por criterio, que el subscriber no veía, dejan una fila por registro. | PG | «records each row of an update by criteria…», «records a delete by criteria…» |
| Comparación con el subscriber: cada fila suya tiene la suya aquí. | PG | «has a row for every row the subscriber writes…» |
| Un cambio sin su fila no se confirma. | PG | «refuses a change whose row cannot be written» |
| `virtex_app` solo lee las filas de su empresa. No escribe, no reescribe, no vacía, no desactiva triggers, no fija `session_replication_role` ni ejecuta las funciones. | PG | «gives the application no way to write, rewrite or stop the capture»; «shows each company its own changes…»; `verify:rls-runtime` |
| Los secretos se registran como cambiados, sin copiarse. | PG | «records that a secret changed without copying it» |
| El borrado de una empresa queda como un evento y no copia sus filas a nadie. | PG | «records an erasure once, and copies none of the erased company's rows» |
| `audit.row_changes` en `SCOPED_TABLES` y el esquema `audit` en `APPLICATION_SCHEMAS`. | I · PG | `verify:rls`: «4 con políticas propias» |
| Recuperación: `down` probado. Quita triggers, funciones, tabla y esquema; `up` se vuelve a aplicar limpio. | PG | `migration:revert` y `migration:run` |
| Retirar el subscriber y pasar el lector del rastro a `audit.row_changes`. | Pendiente | Tras un ciclo de CI con la comparación en verde (plan de la auditoría). |
| Particionado por mes y política de retención de `audit.row_changes`. | Inf | Sin purga automática por ahora. |
| Alerta cuando un superusuario desactive un trigger `audit_*`. | Inf | El rol de la aplicación no puede; un superusuario sí. |

### Defectos encontrados al probarlo en PostgreSQL

| Defecto | Impacto | Corrección |
|---|---|---|
| El primer borrador reconocía una cascada con `pg_trigger_depth() > 1`. En PostgreSQL 16 los triggers de las filas que borra una cascada corren con profundidad 1, porque la cascada encola sus eventos en la sentencia que la causó. | Borrar una empresa fuera de la aplicación habría dejado en el rastro, sin empresa, las filas de las siete tablas que no tienen `organization_id`: datos que el borrado debía eliminar. | La cascada no se reconoce por la profundidad. El borrado de una empresa se registra como un evento (AFTER DELETE en `organizations`), y en esa transacción los cambios a esas tablas no se capturan. |
| Las cascadas de clave foránea se ejecutan sin RLS, y `virtex_app` puede borrar cualquier fila de `organizations` (la tabla aún no tiene política: tanda E). | Una empresa que borrara otra habría recibido en su propio rastro, y podido leer, las filas en cascada de la empresa borrada en esas siete tablas. | La misma: el evento del borrado. La prueba borra una empresa con otra empresa en la conexión y comprueba que esa otra no recibe nada. |
| El rol de la sesión salía de `session_user`. Dentro de una función `SECURITY DEFINER` solo se ve el rol que inició sesión, no el que fijó la sesión. | Una sesión que inicia como un rol y actúa como otro (`SET ROLE`, `-c role=`) quedaba registrada con el primero. | Se registran los dos: el de la sesión (el ajuste `role`, que `SECURITY DEFINER` no cambia) y el de inicio de sesión. |

### Comprobaciones que se ajustaron, y por qué no se debilitan

- `verify:invoicing` comprueba que previsualizar una emisión no deje huella: compara las filas de la
  empresa en cada tabla y el valor de cada secuencia antes y después. La previsualización ejecuta la
  emisión real en una transacción que siempre se deshace, así que los triggers escriben sus filas y
  esas filas se deshacen con ella. Lo que no se deshace es el valor que tomó la identidad de
  `audit.row_changes`: PostgreSQL nunca devuelve un valor a una secuencia. La comprobación ahora:
  - compara también las filas de la empresa en `audit.row_changes`, que antes no miraba;
  - deja fuera solo la secuencia de esa clave sustituta, que nadie lee.
- `row-change-audit.integration.spec.ts` nombra la tabla de clientes por su nombre (`'customers'`) y
  no importa su entidad: lo que prueba es la captura de una tabla, no el módulo de clientes, y así
  no añade una dependencia de la plataforma hacia Ventas (`verify:boundaries`).

### Despliegue

- **Datos:** la migración no cambia datos ni depende de la versión de la aplicación. Los claims se
  estampan desde ADR-0041, y una conexión sin ellos queda registrada con origen
  `sql:<rol>@<programa>`.
- **Escritura:** desde que se aplica, cada escritura a una tabla auditada escribe además su fila. Es
  un INSERT más por fila cambiada, en la misma sentencia.
- **Recuperación:** `down` borra las filas capturadas. Antes de revertir en producción hay que
  copiarlas: `COPY audit.row_changes TO …`.
- **Borrado de una empresa:** su rastro anterior se queda. Si se decide eliminarlo, como rol de
  migraciones: `DELETE FROM audit.row_changes WHERE organization_id = $1`.

## Tablas que siguen sin política propia

Las 22 que quedan en `CROSS_TENANT_TABLES`, por tanda. Esta sección se actualiza a medida que
avanza la fase.

| Tanda | Tablas | Plan |
|---|---|---|
| C | ~~`audit_logs`~~ | Hecho en 5c-1. |
| D | `notification`, `push_subscription`, `user_organizations`, `organization_invitations`, `legal_acceptances`, `roles`, `user_roles` | Persona (`app.current_user_id`) o empresa (`app.current_organization`), según de quién sea la fila. |
| E | `users`, `user_security`, `refresh_tokens`, `passkeys`, `verification_codes`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `pending_registrations`, `market_waitlist` | Se leen antes de la autenticación. Funciones de acceso acotadas y, después, la unidad de trabajo de la persona. |
| F | `organizations` y las cinco del plano de control | Directorio y plano de control: lectura para la aplicación y escritura solo mediante sus funciones. |
