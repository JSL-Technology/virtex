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

Decisiones: [ADR-0043](../adr/0043-politicas-propias-para-filas-sin-una-empresa.md) (AUDIT-008) y
[ADR-0044](../adr/0044-auditoria-de-filas-en-la-base.md) (AUDIT-010).

## 5a · La conexión lleva a la persona

| Cambio | Estado | Evidencia |
|---|---|---|
| Cinco claims por unidad de trabajo: `app.current_organization`, `app.current_user_id`, `app.current_impersonator_id`, `app.current_origin` y `app.current_api_key_id` (la clave de API de main, R-16). Un claim ausente se estampa vacío. | I · P · PG | `tenant-connection.spec.ts`; «a request stamps the company, the person, the impersonator, the origin and the API key, and none survives the return» |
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
| La fusión de cuentas escribía su fila con `record`, fuera de su transacción y sin empresa. | La fusión no aparecía en el rastro de la empresa y su fila podía sobrevivir a una fusión revertida. | Una fila en la transacción de la fusión, con la empresa del trabajo (hoy por `ChangeAuditPort.recordChangesWithin`, ver «Fronteras»). |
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

La migración no cambia datos y no depende del orden del despliegue. La versión anterior sobre este
esquema sigue registrando sus eventos sin empresa (inicios de sesión, cambios de plataforma): sus
conexiones no declaran a su persona, y `previous_version_sessions` les da lo que les daba su
propio esquema. Medido: antes de esa política esos eventos fallaban por RLS y quedaban registrados
como fallos de auditoría. Lo que hace la versión anterior sobre este esquema está en [Reversión](#reversión-la-versión-anterior-sobre-estas-políticas).

Las filas antiguas sin empresa de la fusión y del bloqueo de cuentas se quedan como están. Este
recuento las encuentra: `SELECT count(*) FROM audit_logs WHERE organization_id IS NULL AND entity
= 'accounts'`.

## 5c-2 · La base registra cada cambio de las tablas auditadas (AUDIT-010)

| Cambio | Estado | Evidencia |
|---|---|---|
| `public.audit_row_changes` (el código de la captura en el esquema `audit`): una fila por fila cambiada, con empresa, persona, suplantador, origen, rol de la sesión y de inicio de sesión, tabla, clave, operación y valores (la fila entera en INSERT y DELETE; solo lo cambiado en UPDATE). | I · PG | `row-change-audit.integration.spec.ts` (13 de 13) |
| Triggers `audit_row_change` y `audit_row_truncate` en las 70 tablas de las entidades `@Audited()`, en la misma sentencia que el cambio. | I · PG | «captures every table whose entity is @Audited(), and no other» |
| Criterio de aceptación: un UPDATE con SQL directo sobre `invoices` deja una fila con autor. | PG | «records who changed an invoice with SQL written by hand»; `verify:rls-runtime` «un UPDATE con SQL a mano deja su fila…» |
| Actualizaciones y borrados por criterio, que el subscriber no veía, dejan una fila por registro. | PG | «records each row of an update by criteria…», «records a delete by criteria…» |
| Comparación con el subscriber: cada fila suya tiene la suya aquí. | PG | «has a row for every row the subscriber writes…» |
| Un cambio sin su fila no se confirma. | PG | «refuses a change whose row cannot be written» |
| `virtex_app` solo lee las filas de su empresa. No escribe, no reescribe, no vacía, no desactiva triggers, no fija `session_replication_role` ni ejecuta las funciones. | PG | «gives the application no way to write, rewrite or stop the capture»; «shows each company its own changes…»; `verify:rls-runtime` |
| Los secretos se registran como cambiados, sin copiarse. | PG | «records that a secret changed without copying it» |
| El borrado de una empresa queda como un evento y no copia sus filas a nadie. | PG | «records an erasure once, and copies none of the erased company's rows» |
| `audit_row_changes` en `SCOPED_TABLES`, con sus tres políticas y ninguna más, y el esquema `audit` en `APPLICATION_SCHEMAS`. | I · PG | `verify:rls`: «toda tabla con políticas propias tiene instaladas las suyas y ninguna más» |
| La tabla vive en `public`, no en `audit`. Con ella en `audit`, la versión anterior no arrancaba en producción: su `TenantIsolationCheck` aborta ante una tabla en un esquema que no declara. Su política de lectura se llama `tenant_isolation` (solo `FOR SELECT`), que es como la versión anterior reconoce una tabla de empresa. La migración revoca los privilegios que `public` da por defecto y concede solo SELECT a la aplicación. | I · PG | La regla de arranque de la versión anterior (de0f62de), con `NODE_ENV=production`: antes `undeclaredSchemas: ["audit.row_changes"]`, ahora sin huecos. ACL: `{virtex_audit_capture=ar, virtex_app=r}` |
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
  `audit_row_changes`: PostgreSQL nunca devuelve un valor a una secuencia. La comprobación ahora:
  - compara también las filas de la empresa en `audit_row_changes`, que antes no miraba;
  - deja fuera solo la secuencia de esa clave sustituta, que nadie lee.
- `row-change-audit.integration.spec.ts` nombra la tabla de clientes por su nombre (`'customers'`) y
  no importa su entidad: lo que prueba es la captura de una tabla, no el módulo de clientes, y así
  no añade una dependencia de la plataforma hacia Ventas (`verify:boundaries`).

### Despliegue

- **Datos:** la migración no cambia datos ni depende de la versión de la aplicación. Los claims se
  estampan desde ADR-0043, y una conexión sin ellos queda registrada con origen
  `sql:<rol>@<programa>`.
- **Escritura:** desde que se aplica, cada escritura a una tabla auditada escribe además su fila. Es
  un INSERT más por fila cambiada, en la misma sentencia.
- **Recuperación:** `down` borra las filas capturadas. Antes de revertir en producción hay que
  copiarlas: `COPY audit.row_changes TO …`.
- **Borrado de una empresa:** su rastro anterior se queda. Si se decide eliminarlo, como rol de
  migraciones: `DELETE FROM audit.row_changes WHERE organization_id = $1`.

## 5d-1 · Los avisos (`notification`)

Un aviso es de su destinatario (`userId`), y esa persona puede trabajar en varias empresas. La
tabla no tenía ninguna política. Cualquier petición de cualquier empresa podía leer los avisos de
cualquier persona, y escribir avisos en la campana de cualquiera. Entre esos avisos hay
aprobaciones pendientes, presupuestos excedidos y el resumen de cobros vencidos con sus importes.
Lo único que los separaba era un `WHERE "userId" = …` en el servicio.

Migración `1790200400000-NotificationRowSecurity`. Las políticas:

| Política | Quién | Qué |
|---|---|---|
| `notification_recipient_reads` / `_updates` | El destinatario (`app.current_user_id`) | Lee y marca sus avisos de la empresa en la que actúa y los que no son de ninguna empresa. No puede pasar un aviso a otra persona ni a otra empresa. |
| `notification_company_sends` | La empresa de la conexión | Escribe avisos sobre sí misma para cualquier persona, y no los puede leer. |
| `notification_own_notices` | Una persona | Escribe solo avisos sin empresa, y solo para sí misma. |
| (ninguna de DELETE) | — | Nadie borra un aviso. Los de una empresa se borran con ella, en cascada. |

La empresa todavía necesita hacer dos cosas con avisos que son de otras personas. Las dos pasan
por funciones `SECURITY DEFINER`:

- `notification_settle_link(link[, title_key, body_key])` da por resueltos todos los avisos de la
  empresa que apuntan a un enlace. Sirve, por ejemplo, para que una tarea que decidió un aprobador
  deje de pedirles la decisión a los demás.
- `notification_last_sent(title_key)` devuelve la fecha del último resumen de la empresa. Devuelve
  una fecha, nunca un aviso.

Su dueño es `virtex_company_notices`, un rol que no inicia sesión. Ese rol tiene `SELECT` sobre la
tabla y `UPDATE` sobre `read`, `title_key` y `body_key`, y nada más. Sus propias políticas solo le
dejan ver filas de la empresa de `app.current_organization`, y sin empresa las dos funciones se
niegan.

### Defectos encontrados

- `saas/listeners/billing-notifications.listener.ts` mandaba los avisos de facturación (pago
  rechazado, límite alcanzado) sin empresa. Con la política nueva se habrían rechazado. Ahora
  llevan la empresa, y por eso también aparecen en el lugar correcto de la campana.
- `markAllAsRead` marcaba los avisos de todas las empresas de la persona, incluidos los que la
  campana nunca le había mostrado. Ahora marca solo los de la empresa en la que actúa y los que no
  son de ninguna empresa.

### Cambios en la aplicación

- Los avisos se insertan sin `RETURNING`. La empresa que envía un aviso no puede leer la fila del
  destinatario, así que el `save` de TypeORM, que la pide de vuelta, fallaría. Por eso el id, la
  fecha y el indicador de leído los pone la aplicación. Lo que llega al socket del destinatario es
  exactamente lo que se escribió.
- `markReadByLink` y `resolveByLink` llaman a `notification_settle_link` dentro de la unidad de
  trabajo de la empresa. El resumen de cobros vencidos usa `notification_last_sent`.

### Evidencia

PostgreSQL 16 local, no CI.

- `notification-row-security.integration.spec.ts`, como `virtex_app`: 9 pruebas, que cubren:
  - quién escribe y quién lee;
  - el rechazo con 42501;
  - que no se puede reasignar ni borrar un aviso;
  - el alcance de `markAllAsRead`;
  - que una empresa no resuelve avisos de otra;
  - el último resumen;
  - las dos funciones sin empresa;
  - los privilegios del rol dueño.
- `verify:rls-runtime` tiene 8 comprobaciones nuevas de avisos, hechas con `openTenantConnection`,
  la misma función que usa el interceptor. Con la migración revertida, 4 fallan y la última aborta
  (la función no existe), así que las comprobaciones no pasan solas.
- `verify:rls`: `notification` está entre las tablas con políticas propias, con RLS forzado y sus 6
  políticas instaladas. `verify:rls` siembra ahora dos personas fijas para `verify:rls-runtime`.
- `migration:revert` y `migration:run` funcionan, y el revert deja 0 políticas y 0 funciones.
- Las suites de avisos, oyentes, flujos y push pasan (22 suites, 181 pruebas), igual que
  `verify:boot`, `verify:boundaries`, `verify:app-role-suites`, `verify:function-bodies` y
  `verify:migration-identities`. El `tsc` de las specs da 0 errores.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Orden:** no depende del orden. La versión anterior sobre este esquema envía sus avisos y sirve
  su bandeja como antes (`previous_version_sessions`). Lo que hace la versión anterior sobre este esquema está en [Reversión](#reversión-la-versión-anterior-sobre-estas-políticas).
- **Recuperación:** se revierte la imagen, no el esquema (docs/operacion/releases-y-reversion.md).
  `down` deja la tabla como estaba y no pierde filas. El rol se queda, como los demás dueños de
  funciones.

## 5d-2 · Las suscripciones push (`push_subscription`)

Una suscripción es un navegador registrado a nombre de una persona. Contiene el endpoint y las
claves, que bastan para enviarle notificaciones a ese navegador. La tabla no tenía política:
cualquier petición podía leer o borrar las suscripciones de cualquiera.

Migración `1790200500000-PushSubscriptionRowSecurity`:

- **La persona.** `push_subscription_owner_reads` y `_owner_deletes` le dejan ver y retirar solo
  sus navegadores. La aplicación no tiene política de INSERT ni de UPDATE.
- **Registrar un navegador: `push_subscription_claim(endpoint, p256dh, auth)`.** Registra el
  navegador para la persona de la conexión, nunca para un `userId` que mande quien llama. Si el
  endpoint estaba a nombre de otra persona, primero borra esa fila: el endpoint identifica un
  navegador, y ahora la sesión abierta en él es de esta persona (PLT-NOT-01, el comportamiento que
  ya había). Su dueño, `virtex_push_claims`, solo lee el id, el endpoint y el dueño de una fila,
  nunca las claves de nadie. Solo inserta para la persona reclamada y no devuelve nada.
- **Enviar: `push_endpoints_of(recipient)`.** Su dueño, `virtex_push_delivery`, tiene una política
  que solo deja ver las suscripciones de la persona reclamada o de un miembro sin suspender de la
  empresa reclamada. Así, un trabajo de la empresa llega a los navegadores de sus miembros y a
  ningún otro, aunque nombre a otro destinatario.

Ninguno de los dos roles inicia sesión ni salta RLS. `push_endpoints_of` lee `user_organizations`
como `virtex_push_delivery`. Por eso, cuando esa tabla reciba políticas propias (5d-3), la
migración que las añada tiene que incluir una política para este rol. Esto está anotado en la
migración y en la clasificación.

### Cambios en la aplicación

- `POST /push/subscribe` llama a `push_subscription_claim`, en la unidad de trabajo de la petición.
- `NotificationsService` envía por `push_endpoints_of` y ya no inyecta el repositorio de
  suscripciones. `NotificationsModule` deja de registrar esa entidad.
- La suite de base de datos de push llamaba al controlador fuera de cualquier unidad de trabajo.
  Ahora corre como la persona, como lo hace una petición. Se le añadieron las pruebas de:
  - mover un navegador a otra persona;
  - lo que ve cada persona;
  - el rechazo del INSERT directo;
  - el alcance desde una empresa: miembro sí; suspendido, ajeno y otra empresa no;
  - las funciones sin nadie reclamado;
  - los privilegios de los dueños.

### Evidencia

PostgreSQL 16 local, no CI.

- `push-subscription.spec.ts`: 6 pruebas de base de datos como `virtex_app`, más las de la DTO y
  de los endpoints, que ya existían.
- `verify:rls-runtime` tiene 6 comprobaciones nuevas de push, a través del controlador real.
  `verify:rls` siembra la pertenencia de cada persona a su empresa. Con la migración revertida, el
  verificador aborta al suscribir.
- `migration:revert` y `migration:run` funcionan, y el revert deja 0 políticas y 0 funciones.
- Pasan las suites de avisos, push, flujos y oyentes (16 suites, 152 pruebas), igual que el `tsc`
  de las specs, `verify:boot`, `verify:boundaries` (723, sin cambio), `verify:app-role-suites`,
  `verify:function-bodies` y `verify:migration-identities`.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Orden:** no depende del orden. La versión anterior sobre este esquema suscribe navegadores y
  envía como antes (`previous_version_sessions`). Lo que hace la versión anterior sobre este esquema está en [Reversión](#reversión-la-versión-anterior-sobre-estas-políticas).
- **Recuperación:** se revierte la imagen, no el esquema. `down` deja la tabla como estaba y
  conserva los roles.

## 5d-3 · Las pertenencias (`user_organizations`)

Una pertenencia dice que una persona puede actuar en una empresa. La tabla no tenía política, así
que cualquier petición de cualquier empresa podía hacer cuatro cosas:

- ver quién pertenece a todas las demás empresas;
- concederse una pertenencia en otra empresa;
- levantar la suspensión que otra empresa le había puesto a alguien;
- retirar a una persona de una empresa ajena.

Lo único que lo impedía era el `WHERE organization_id = …` de cada uno de los ~40 sitios que la
leen.

Migración `1790200600000-MembershipRowSecurity`:

| Política | Quién | Qué |
|---|---|---|
| `memberships_own_reads` | La persona | Ve sus pertenencias en todas sus empresas. |
| `memberships_company_reads` | La empresa | Ve a sus miembros. |
| `memberships_company_grants` / `_updates` / `_revokes` | La empresa | Concede, suspende, rehabilita y retira pertenencias solo en sí misma. Una persona no se concede nada. |
| `memberships_leave_finds` | `virtex_memberships` | La usa solo `membership_leave` para saber dónde más pertenece la persona. Solo lee quién pertenece a qué empresa. |

### Defectos encontrados al ponerle RLS

Cuatro de estos defectos los habría introducido la propia RLS; el quinto ya existía:

- **Quitar a un miembro habría borrado identidades ajenas.** Al retirar a alguien,
  `UsersService.remove` contaba sus pertenencias para decidir si borraba la identidad. Desde la
  empresa que lo retira, la política solo deja ver las de esa empresa. El recuento habría dado 0 y
  se habría borrado la cuenta de alguien que sigue trabajando en otra. Ahora decide
  `membership_leave(person)`, que solo actúa para la empresa reclamada:
  - retira la pertenencia;
  - devuelve `not_member` si la persona no era miembro, de modo que de un desconocido no se
    averigua nada;
  - devuelve `gone` si la persona ya no pertenece a ninguna empresa;
  - si no, devuelve `stays` y cambia su empresa principal si era la que dejó. Elige primero una
    pertenencia activa antes que una suspendida y, entre ellas, la más antigua.

  La empresa no se entera de cuáles son las otras empresas.
- **La autenticación habría quedado sin empresas.** `findUserByIdForAuth` y `findUserForAuth`
  corren antes de que haya empresa. Ahora listan las pertenencias en la unidad de trabajo de la
  persona (`withinPerson`), que se reutiliza si ya actúa por ella.
- **`IsOrganizationOwnerPolicy` habría negado siempre.** Es un guard, así que corre antes del
  interceptor y sin unidad de trabajo. Ahora consulta como la empresa del actor.
- **Un defecto que ya existía, en la misma política.** Con un principal sin empresa, TypeORM
  descartaba la condición `organizationId: undefined`, y la comprobación acababa preguntando si el
  destinatario pertenecía a cualquier empresa. Ahora deniega.
- **Vincular una filial habría fallado.** La pertenencia del actor en la empresa vinculada se
  escribía como la matriz. Ahora se escribe como la empresa vinculada (`actAsTenantWithin`), cuyo
  administrador ya se había comprobado.

`UserCacheService.clearOrganizationMembers` lee a los miembros como esa empresa: el webhook de
facturación que la llama no tiene empresa propia.

### Pruebas que se corrigieron, y por qué no se debilitan

`subsidiary-link.spec.ts` ejecutaba `linkSubsidiary` como un trabajo, sin persona. En producción
lo ejecuta una petición, y la autoridad del actor sobre la empresa vinculada se lee de sus propias
pertenencias. La prueba ahora corre como esa petición (`asRequest`). Sus aserciones no cambian.

### Evidencia

PostgreSQL 16 local, no CI.

- `membership-row-security.integration.spec.ts`, como `virtex_app`: 7 pruebas. Cubren:
  - qué ve cada uno: la persona, la empresa, la petición y quien está fuera de una unidad;
  - `listFor` desde la unidad de la persona;
  - conceder, suspender y retirar, solo en la empresa propia, con 42501 y 0 filas fuera de ella;
  - `membership_leave`: identidad conservada, empresa principal reasignada y su orden, `gone`,
    `not_member`, y el rechazo sin empresa;
  - los privilegios del rol dueño.
- `verify:rls-runtime` tiene 5 comprobaciones nuevas. Una de ellas llama a `findUserByIdForAuth`
  real, fuera de toda unidad, como lo llama el guard del JWT.
- `verify:rls`: la tabla tiene sus 6 políticas y RLS forzado.
- Con la migración revertida, el verificador detecta el cambio: 2 comprobaciones fallan y la
  tercera aborta.
- Los verificadores se arreglaron para poder repetirse:
  - `verify:rls` borra las pertenencias sobrantes de sus dos personas fijas. Una ejecución sin las
    políticas había dejado una.
  - `verify:rls-runtime` limpia al empezar los IdP y dominios de prueba de ejecuciones anteriores.
    Una ejecución que abortaba antes de su limpieza final dejaba un segundo IdP de A, y la
    comprobación de descubrimiento SSO fallaba de forma intermitente.
- Regresión completa de la API, con 5d-1, 5d-2 y 5d-3 aplicadas: 432 de 432 suites y 5464 de 5464
  pruebas.
- También pasan el `tsc` de las specs (0 errores), `verify:boot`, `verify:boundaries` (723, sin
  cambio), `verify:app-role-suites`, `verify:tenancy`, `verify:function-bodies` y
  `verify:migration-identities`.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Orden:** no depende del orden. La versión anterior sobre este esquema lista las empresas de
  cada persona y cuenta sus pertenencias como en su propio esquema (`previous_version_sessions`):
  inicia sesión con todas sus empresas, cambia entre ellas, y al retirar a alguien que sigue en
  otra empresa conserva su identidad. Medido: sin esa política veía una sola empresa y el cambio
  daba 403. Lo que hace la versión anterior sobre este esquema está en [Reversión](#reversión-la-versión-anterior-sobre-estas-políticas).
- **Recuperación:** se revierte la imagen, no el esquema. `down` deja la tabla como estaba y no
  pierde filas.
- **5e:** `membership_leave` actualiza `users.organization_id`. Cuando `users` reciba políticas, la
  migración que las añada tiene que dar a `virtex_memberships` su lectura y esa actualización.

## 5d-4 · Las invitaciones (`organization_invitations`)

Una invitación es una empresa pidiendo a una cuenta que ya existe que se una a ella. La tabla no
tenía política, así que cualquier petición de cualquier empresa podía:

- listar las invitaciones de todas las empresas: a quién reclutan y con qué rol;
- aceptar, rechazar o retirar cualquiera;
- invitar en nombre de otra empresa.

Lo único que lo impedía era el `WHERE organization_id = …` o `WHERE user_id = …` del servicio.

Migración `1790200900000-OrganizationInvitationRowSecurity`:

| Política | Quién | Qué |
|---|---|---|
| `invitations_company_reads` / `_sends` / `_updates` | La empresa que invita | La lee, la envía, la renueva y la retira. La aceptación también se escribe como ella, porque concede la pertenencia y el rol en ella. |
| `invitations_addressee_reads` | El destinatario | La ve desde la empresa en la que esté actuando, que no es la que invita. |
| `invitations_addressee_declines` | `virtex_invitation_answers` | La usa solo `organization_invitation_decline`, que cambia la respuesta y la fecha de una invitación pendiente y viva de la persona reclamada, y nada más. |
| `previous_version_sessions` | La versión anterior | Ver [Reversión](#reversión-la-versión-anterior-sobre-estas-políticas). |

El destinatario no tiene política de UPDATE: quien pudiera actualizar su invitación podría
reescribir también su empresa o su rol. «No existe», «no es tuya», «ya respondida» y «caducada» dan
el mismo `false`, así que la función no revela nada de las invitaciones de otros. Nadie borra una
invitación; las de una empresa se van con ella.

### Evidencia

PostgreSQL 16 local, no CI.

- `organization-invitation-row-security.integration.spec.ts`, como `virtex_app`: 5 pruebas. Cubren
  quién la lee, quién la escribe, el rechazo (solo pendiente y viva, sin tocar nada más), el
  rechazo sin persona y los privilegios del dueño de la función.
- `organization-invitations.service.spec.ts`: el servicio real, con el destinatario en una
  petición que lleva su persona, como en producción.
- `verify:rls-runtime`, 5 comprobaciones nuevas: el destinatario la ve desde su empresa con el
  servicio real, la empresa en la que actúa no la ve, otra persona tampoco, el destinatario no la
  reescribe, y su rechazo llega a la empresa que invitó.
- `verify:rls`: 8 tablas con políticas propias, cada una con las suyas y ninguna más.
- previous-version-sessions.spec.ts: las sentencias de la versión anterior (listar, leer y
  rechazar, `organization-invitations.service.ts:136`, `:322` y `:297` de de0f62de) funcionan. Sin
  su política, la lista del destinatario sale vacía.
- Recuperación: `migration:revert` deja la tabla sin RLS y sin políticas; `migration:run` vuelve a
  instalar las 7.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Orden:** no depende del orden. La versión anterior sobre este esquema lista, lee y rechaza las
  invitaciones de su destinatario como en su propio esquema (`previous_version_sessions`). Su
  aceptación escribe como la empresa que invita y no se ve afectada.
- **Recuperación:** se revierte la imagen, no el esquema. `down` deja la tabla como estaba y no
  pierde filas. El rol se queda, como los demás dueños de funciones.

## 5d-5 · Las aceptaciones legales (`legal_acceptances`)

Una fila es la prueba de que una persona aceptó una edición de los Términos o de la Privacidad al
dar de alta una empresa, con la dirección y el navegador desde los que lo hizo. La tabla no tenía
política, y la aplicación tenía todos los privilegios. Cualquier petición de cualquier empresa
podía:

- leer las aceptaciones de todas las personas, con su IP y su navegador;
- reescribir o borrar la prueba del consentimiento de cualquiera.

Migración `1790201000000-LegalAcceptanceRowSecurity`:

| Política | Quién | Qué |
|---|---|---|
| `legal_acceptances_own_reads` | La persona (`app.current_user_id`) | Ve las suyas desde cualquier empresa: su consentimiento es suyo, se diera para la empresa que se diera. |
| `legal_acceptances_company_reads` / `_company_records` | La empresa para la que se dio | La lee y la registra. El alta escribe como la empresa que acaba de crear: `OrganizationsService.create` la estampa en la transacción. |

No hay política de UPDATE ni de DELETE, y la aplicación ya no tiene esos privilegios: solo SELECT e
INSERT. Una prueba no se edita, y una sentencia que lo intente falla con 42501 en vez de no tocar
ninguna fila sin avisar. Las claves foráneas siguen actuando, porque las acciones referenciales
no pasan por RLS:

- al borrar una persona se van sus aceptaciones;
- al borrar una empresa, la aceptación pierde el enlace y se queda con su persona.

### Cambios en la aplicación

La copia de la aceptación al materializar el alta pasa a `recordSignupConsent`
(`control-plane/onboarding/signup-consent.ts`). Antes era un método privado que las pruebas
llamaban con un `as unknown as`. Ahora la prueba unitaria la llama por su nombre, y la de
integración y `verify:rls-runtime` ejercitan la misma función contra PostgreSQL.

### Evidencia

PostgreSQL 16 local, no CI.

- `legal-acceptance-row-security.integration.spec.ts`, como `virtex_app`: 6 pruebas.
  - El alta registra el consentimiento como la empresa creada.
  - Se rechaza para otra empresa, y sin empresa.
  - Lo leen la persona (desde otra empresa y sin empresa) y la empresa para la que se dio; no lo
    leen otra empresa, otra persona ni una conexión sin contexto.
  - Nadie lo reescribe, lo borra ni vacía la tabla (42501).
  - Se va con su persona y pierde la empresa cuando un operador la borra. La aplicación no puede
    borrar empresas (42501), lo que también queda comprobado.
  - Las sentencias de la versión anterior lo registran igual: la línea 462 de
    `git show de0f62de:apps/backend/api/src/app/organizations/organizations.service.ts` y las
    líneas 702 a 713 de `git show de0f62de:apps/backend/api/src/app/auth/services/registration.service.ts`.
- Discriminación: sobre una copia de la base con la tabla como estaba (sin RLS, con UPDATE y
  DELETE), fallan 3 de las 6.
- `verify:rls-runtime`, 3 comprobaciones nuevas: la persona las ve desde otra empresa, esa empresa
  no, y nadie de la aplicación las reescribe. Son 54 en total.
- `verify:rls`: 9 tablas con políticas propias, cada una con las suyas y ninguna más.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Orden:** no depende del orden. Las dos versiones escriben como la empresa del alta, y ninguna
  modifica ni borra una aceptación. La versión anterior no lee la tabla.
- **Recuperación:** se revierte la imagen, no el esquema. `down` quita las políticas y la RLS, y
  devuelve UPDATE y DELETE a la aplicación: la tabla queda como estaba y no pierde filas.

## 5d-6 · Los roles y sus asignaciones (`roles`, `user_roles`)

`roles` guarda los roles de cada empresa y el catálogo de la plataforma (`organization_id` nulo).
`user_roles` dice quién tiene cada uno. Ninguna de las dos tenía política, y la aplicación tenía
todos los privilegios. Cualquier petición de cualquier empresa podía:

- leer los roles de todas las empresas y quién tiene cada uno;
- crear o editar un rol en otra empresa, o en el catálogo de la plataforma;
- dar a cualquiera un rol de otra empresa o un rol de plataforma, y quitárselo a otro.

Migraciones `1790201100000-RoleRowSecurity` y `1790201200000-UserRoleRowSecurity`:

| Política | Tabla | Quién | Qué |
|---|---|---|---|
| `roles_company` | `roles` | La empresa | Administra sus roles: los lee, crea, edita y borra, y no puede pasarlos a otra empresa. |
| `roles_platform_reads` | `roles` | Cualquiera | Lee el catálogo de la plataforma. Nadie de la aplicación lo crea ni lo edita. |
| `roles_held_reads` | `roles` | La persona | Lee todos los roles que tiene, en cualquier empresa: de ahí sale su principal. |
| `roles_offered_reads` | `roles` | El destinatario de una invitación | Lee el rol que se le ofrece, desde la empresa en la que actúa. |
| `roles_directory_reads` | `roles` | `virtex_role_directory` | Solo para las dos funciones de abajo. |
| `user_roles_own_reads` | `user_roles` | La persona | Lee sus asignaciones. |
| `user_roles_company` | `user_roles` | La empresa | Da y quita sus propios roles, y lee a quién se los dio. No da un rol de otra empresa ni uno de plataforma. |
| `user_roles_platform_reads` | `user_roles` | La empresa | Lee los roles de plataforma de sus propios miembros, y no los de nadie más. |

La aplicación no tiene UPDATE ni TRUNCATE en `user_roles`. Una asignación se da o se quita, no se
edita. Un rol de plataforma lo da el operador desde su propia conexión, nunca la aplicación.

`user_roles` necesita saber de quién es el rol de cada fila, y `roles` tiene RLS propia. Si la
política leyera `roles` directamente, PostgreSQL la evaluaría con las políticas de `roles`. Una de
ellas, `roles_held_reads`, lee `user_roles`, y la evaluación recursaría. Por eso la pregunta pasa
por dos funciones acotadas, `virtex_role_of_acting_company(id)` y `virtex_role_is_platform(id)`:

- son `SECURITY DEFINER` con `search_path` fijo, y solo puede ejecutarlas `virtex_app`;
- su dueño es `virtex_role_directory`, que no inicia sesión ni salta RLS y solo puede leer
  `roles.id` y `roles.organization_id`;
- las demás políticas de `roles` son `TO virtex_app`, así que el dueño ve la tabla solo por su
  propia política y nunca evalúa `roles_held_reads`.

### Defectos encontrados al ponerle RLS

- **El inicio de sesión leía a la persona antes de probar la contraseña.** `findUserForAuth`
  cargaba sus roles y sus empresas antes de comprobar la contraseña (lo introdujo 5d-3). Era un
  oráculo de tiempo y una lectura sin persona probada. Ahora `login` lee solo la credencial
  (`findCredentialsForSignIn`). Con la contraseña probada, el principal se carga en la unidad de
  trabajo de la persona (`findUserByIdForAuth`, `withinPerson`).
- **El aprovisionamiento de roles de una filial escribía como la matriz.** `provisionTenantRoles`
  y `createDefaultTenantRoles` corrían en la unidad de trabajo de quien llama. Al crear una filial,
  esa unidad es la de la matriz, que no puede escribir roles de otra empresa. Ahora escriben como la
  empresa que aprovisionan (`actAsTenantWithin`). Lo mostró `tenant-roles.provisioning.spec.ts`
  sin cambiar la prueba.
- **SSO buscaba el rol por defecto fuera de la empresa del proveedor.** `provisionUser` resolvía el
  rol antes de entrar en la unidad de la empresa del IdP, así que no lo encontraba. Ahora lo
  resuelve dentro.
- **La respuesta del alta omitía los roles de plataforma.** Devolvía `[adminRole]` construido en
  memoria. Ahora lee lo que la persona tiene en la empresa creada (`rolesHeldIn`). El reintento
  idempotente lo lee como esa empresa.
- **Las herramientas de verificación dependían del parche de tenencia.** Ver la sección siguiente.

### Pruebas que se corrigieron, y por qué no se debilitan

Seis suites escribían roles de empresa como la aplicación sin empresa, algo que producción no hace:
`identity-writes.spec.ts`, `signup-identity.service.spec.ts`, `session-kinds.spec.ts`,
`impersonation-rotation.spec.ts`, `login.spec.ts` y `tenant-roles.provisioning.spec.ts`. Ahora
escriben como la empresa, igual que el código que prueban. Cada aserción sigue igual. En
`identity-writes` hay dos pruebas nuevas: desde otra empresa, un `save` no alcanza los roles
ajenos, y nombrar la empresa ajena se rechaza. `login.spec.ts` añade una: los roles y las empresas
se leen solo con la contraseña probada.

En `tenant-onboarding.service.spec.ts`, prueba unitaria sobre un manager simulado, el
aprovisionamiento de roles y su lectura se sustituyen por dobles. Lo que deciden lo decide
PostgreSQL, y se prueba allí: `tenant-roles.provisioning.spec.ts` y `roles-held.integration.spec.ts`.

### Evidencia

PostgreSQL 16 local, no CI.

- `role-row-security.integration.spec.ts`, como `virtex_app`: 9 pruebas.
  - La empresa administra sus roles. Otra no los ve ni los toca, y no se pueden pasar a otra empresa.
  - Nadie crea un rol para otra empresa ni uno de plataforma.
  - Todos ven el catálogo de la plataforma, y nadie de la aplicación lo edita.
  - La persona ve sus roles de todas sus empresas y el rol que le ofrece una invitación. Otra
    persona solo ve los de la empresa en la que actúa.
  - La empresa da y quita los suyos, nunca uno ajeno ni uno de plataforma, y nadie edita una
    asignación.
  - Visibilidad de las asignaciones: la persona, las suyas (3); la empresa A, las suyas y el rol de
    plataforma de su miembro (2); la empresa B, la suya (1); el rol de plataforma de alguien de
    fuera, nadie (0).
  - Una asignación se va con su rol.
  - El dueño de las funciones es el que se declara: sin inicio de sesión, sin saltar RLS, con dos
    columnas y una política.
- `roles-held.integration.spec.ts`: 3 pruebas. La respuesta del alta y su reintento leen los roles
  de la persona en la empresa creada y no en otra.
- previous-version-sessions.spec.ts: 10 pruebas. Una nueva: el principal de la versión anterior
  (`users.service.ts:1184` de de0f62de) y su administración de roles, y esta versión estricta.
- Discriminación: sobre una copia de la base sin RLS en las dos tablas y con UPDATE, fallan 9 de
  las 12 pruebas nuevas. Sin las dos `previous_version_sessions`, fallan 3 de las 10 de la versión
  anterior.
- `verify:rls-runtime`, 4 comprobaciones nuevas, 58 en total:
  - el cargador real de la autenticación lee los roles de la persona en sus dos empresas;
  - `RolesService.findAllByOrg` lista los propios;
  - no lista los de otra empresa aunque se le pida por su empresa;
  - una empresa no da un rol de otra.
- `verify:rls`: 11 tablas con políticas propias, cada una con las suyas y ninguna más.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** las migraciones no cambian datos.
- **Orden:** `RoleRowSecurity` va antes que `UserRoleRowSecurity`, que usa sus funciones. La
  versión anterior conserva lo suyo (`previous_version_sessions`, ver «Reversión»).
- **Recuperación:** se revierte la imagen, no el esquema. Cada `down` quita sus políticas y su RLS,
  devuelve los privilegios y, en `roles`, borra las funciones y retira los permisos del rol
  dueño. Las tablas quedan como estaban y no pierden filas.

## 5e-1 · Las passkeys (`passkeys`)

Una passkey es la credencial de inicio de sesión de una persona: su id, su clave pública y el
contador que delata un autenticador clonado. La tabla no tenía política, y la aplicación tenía
todos los privilegios. Cualquier petición de cualquier empresa podía:

- listar las credenciales de todas las personas;
- renombrarlas o retirarlas;
- registrar una a nombre de otra persona.

Las separaba un `WHERE "userId" = …` en `WebAuthnService`.

Migración `1790201300000-PasskeyRowSecurity`:

| Política | Quién | Qué |
|---|---|---|
| `passkeys_own` | La persona | Registra, lee, renombra y retira sus credenciales, y anota cada inicio de sesión. No puede pasar una a otra persona. |
| `passkeys_sign_in_reads` | `virtex_passkey_sign_in` | Solo para la función de abajo. |

### Antes de que haya persona: `passkey_for_sign_in`

El inicio de sesión con passkey parte sin nadie. El autenticador presenta el id de una credencial,
y el servidor necesita su clave pública para comprobar la firma. `passkey_for_sign_in(credential)`
responde solo por ese id: el id de la fila, su persona, el id de la credencial, la clave pública, el
contador y los transportes. No devuelve el nombre que le puso su dueño, el modelo del autenticador
ni las fechas.

- Es `SECURITY DEFINER` con `search_path` fijo, y solo puede ejecutarla `virtex_app`.
- Su dueño, `virtex_passkey_sign_in`, no inicia sesión, no salta RLS y solo lee esas seis columnas.
- Una clave pública no es secreta, y el id lo presentó quien llama: la función no le revela nada
  que pueda usar.

Nada en el esquema hace único el id de una credencial. La función devuelve todas las filas con ese
id, y el servicio se niega a iniciar sesión si hay más de una, en vez de elegir una. Lo registra como
error (`webauthn_credential_ambiguous`) y responde lo mismo que a un id desconocido.

### Cambios en la aplicación

`WebAuthnService`:

- el inicio de sesión lee la credencial por `passkey_for_sign_in`;
- probada la firma, carga el principal y anota el inicio de sesión en la unidad de trabajo de la
  persona (`asPerson`): el contador, la última vez y el estado de sincronización, con un `update`
  acotado a la fila y a su persona;
- registrar, listar, renombrar y retirar corren como la persona (`withinPerson`). En una petición
  autenticada eso es la unidad que ya está abierta.

Si la persona probada no puede iniciar sesión (bloqueada, inactiva), no se anota nada.

### Evidencia

PostgreSQL 16 local, no CI.

- `passkey-row-security.integration.spec.ts`, como `virtex_app`: 7 pruebas.
  - Cada persona ve solo sus credenciales. Una empresa, sin persona, no ve ninguna, aunque las dos
    personas sean miembros suyos. Sin nadie, ninguna.
  - Nadie renombra, retira ni registra la credencial de otra persona, ni pasa la suya a otra.
  - La función responde, sin nadie, por el id que se le pide y con las seis columnas. Un id
    desconocido no devuelve nada, y uno vacío se rechaza.
  - Su dueño no lee el nombre, no puede escribir, no inicia sesión y no salta RLS.
  - El servicio real inicia sesión y anota el inicio de sesión de esa credencial y de ninguna otra.
  - Si la persona está bloqueada, no anota nada.
  - El servicio real registra, lista, renombra y retira como la persona. El id de una credencial
    ajena responde «no encontrada».
- `webauthn.service.spec.ts`: 5 pruebas, 2 nuevas. Un id que nombra dos credenciales se rechaza
  sin comprobar la firma, y la gestión corre como la persona.
- previous-version-sessions.spec.ts: 11 pruebas, 1 nueva. El inicio de sesión de la versión
  anterior (`webauthn.service.ts:177` y `:234` de de0f62de) y su pantalla de seguridad (`:247`,
  `:263`, `:273`), y esta versión estricta.
- Discriminación:
  - sobre una copia de la base sin RLS en `passkeys`, fallan 6 de las 7 pruebas; la que pasa
    comprueba los permisos del rol dueño, que no dependen de RLS;
  - sin `previous_version_sessions` en `passkeys`, fallan 2 de las 11 de la versión anterior.
- `verify:rls-runtime`, 7 comprobaciones nuevas, 65 en total. Con el servicio real:
  - la persona lista las suyas;
  - otra persona no ve ninguna, ni la renombra ni la retira por su id;
  - antes de iniciar sesión, la función encuentra la credencial presentada y ninguna lectura directa
    ve alguna;
  - su persona la renombra.
- `verify:rls`: 12 tablas con políticas propias, cada una con las suyas y ninguna más. 14 siguen
  siendo de identidad o tenencia.
- Ida y vuelta de la migración, sobre una copia de `virtex_compat`:
  - `down` deja la tabla sin RLS, sin políticas, sin la función y sin permisos del rol dueño, que
    sigue existiendo;
  - `up` de nuevo deja las mismas políticas, con huella idéntica, la función y las seis columnas.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`, ver «Reversión»).
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita las políticas, la función
  y la RLS, y retira los permisos del rol dueño. La tabla queda como estaba y no pierde filas.

## 5e-2 · Los códigos de un solo uso (`verification_codes`)

Un código es de una persona (confirmar su correo o su teléfono, el segundo factor de su inicio de
sesión) o de una dirección o un teléfono que nadie tiene aún (el alta). La tabla no tenía política:
cualquier petición de cualquier empresa podía leer los códigos de todos (su hash, adónde se
enviaron), reiniciar sus intentos o borrarlos. Además, el límite de intentos se saltaba con
concurrencia: ver F-02 en [soluciones frágiles](soluciones-fragiles.md), con la evidencia.

Migración `1790201400000-VerificationCodeRowSecurity`. La aplicación no tiene política propia en
esta tabla: llega solo por tres funciones, que alcanzan los códigos de un tipo de un solo dueño.

| Función | Qué hace |
|---|---|
| `verification_code_issue` | Sustituye el código del dueño de ese tipo, bajo un bloqueo consultivo por dueño y tipo: los envíos simultáneos dejan uno. |
| `verification_code_attempt` | Cuenta un intento en un solo UPDATE y devuelve los códigos con la cuenta que cada uno deja. |
| `verification_code_discard` | Retira los códigos del dueño de ese tipo, una vez usados, caducados o agotados. |
| `verification_codes_purge_expired` | Borra lo caducado hace más de una hora, de cualquiera. La llama cada hora `VerificationCodeRetentionService`. |

- Con `for_person`, el dueño es la persona que estampa la conexión, y las funciones se niegan si no
  hay ninguna. Sin él, el dueño es la dirección o el teléfono, y solo se alcanzan códigos sin
  persona.
- El dueño de las funciones, `virtex_verification_codes`, no inicia sesión ni salta RLS. Su política
  `verification_codes_issued` le admite los códigos sin persona y los de la persona de la conexión.
  `verification_codes_expired_purge` le deja borrar los caducados.
- El hash sale de la base de datos solo hacia quien nombró al dueño. Un hash no es el código.

### Cambios en la aplicación

- `VerificationCodeStore` es la única entrada. Los códigos de una persona se alcanzan en su unidad
  de trabajo (`withinPerson`). El límite (`MAX_ATTEMPTS`) y la caducidad se deciden allí. Antes
  había cuatro copias.
- `MfaOrchestratorService` y `SecurityAnalysisService` llaman al almacén. Las respuestas de las
  pantallas no cambian. El enlace mágico cuenta como un intento, igual que un código escrito.

### Evidencia

PostgreSQL 16 local, no CI.

- `verification-code-row-security.integration.spec.ts`, como `virtex_app`: 10 pruebas.
  - Ni la persona, ni una petición, ni una empresa, ni nadie lee, reinicia, borra o escribe un
    código directamente.
  - Los códigos de una persona solo se alcanzan como ella. Sin persona, las funciones se niegan.
  - Un código enviado a otro teléfono no sirve.
  - 30 intentos simultáneos dan exactamente 5 evaluados, y después ni el código correcto entra.
  - Diez envíos simultáneos dejan una sola fila.
  - Un código caducado se responde como caducado una vez, y se retira.
  - La purga borra lo caducado hace más de una hora y nada más.
  - El rol dueño no lee más columnas de las necesarias y no escapa a nada.
  - Los servicios reales: el enlace mágico se acepta una vez y rechaza el de otro envío; el código
    de correo de una persona se verifica como ella; el código SMS del inicio de sesión se gasta.
- previous-version-sessions.spec.ts: 12 pruebas, 1 nueva. La versión anterior emite y comprueba
  sus códigos como antes (`mfa-orchestrator.service.ts:240-255` y `:322-349` de de0f62de), y esta
  versión no alcanza ninguno directamente.
- Discriminación:
  - sin RLS en la tabla, falla la prueba de acceso; las otras nueve prueban lo que acotan las
    funciones, que no depende de RLS;
  - sin `previous_version_sessions`, fallan 2 de las 12 de la versión anterior.
- `verify:rls-runtime`, 3 comprobaciones nuevas, 68 en total. Con el servicio real del alta:
  - ninguna lectura directa ve un código;
  - de 12 intentos simultáneos con un código erróneo, se evalúan 5;
  - el código correcto verifica una sola vez.
- `verify:rls`: 13 tablas con políticas propias. 13 siguen siendo de identidad o tenencia.
- Ida y vuelta de la migración sobre una copia de `virtex_compat`. El `down` deja la tabla sin RLS,
  sin políticas, sin las cuatro funciones, sin permisos del rol y sin los dos índices. El `up` de
  nuevo deja la misma huella de políticas, 4 funciones, 16 permisos de columna y 4 índices.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos. Crea dos índices parciales dentro de su transacción. La
  tabla solo guarda códigos vivos y abandonados.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`). Sus códigos siguen
  funcionando, con su propia carrera en la cuenta de intentos.
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita las políticas, las
  funciones y los índices, y retira los permisos del rol dueño. La tabla queda como estaba y no
  pierde filas.

## 5e-3 · Las sesiones (`refresh_tokens`)

Una fila es un eslabón de la sesión de una persona: cuándo y desde dónde se abrió (la IP enmascarada
y cifrada, el dispositivo, el lugar), si se recordó, si es una suplantación y de quién, y el hash del
token que la renueva. La tabla no tenía política. Cualquier petición de cualquier empresa podía
listar las sesiones de todos y de dónde venían, cerrarlas o marcar viva una revocada. Lo que las
separaba era un `WHERE user_id = …` en `SessionService`.

Migración `1790201500000-RefreshTokenRowSecurity`. La política `refresh_tokens_own` da a la persona
de la conexión sus propias sesiones, para todo. Iniciar sesión, renovar, listar y cerrar una o las
demás es de la persona, y corre como ella. Lo que se pregunta de las sesiones de otro va por cuatro
funciones:

| Función | Qué responde | A quién |
|---|---|---|
| `refresh_session_is_revoked(session)` | Si la sesión terminó: todas sus filas revocadas o caducadas, o ninguna. Sí o no. | A cualquiera, antes de autenticar. El guard la pregunta por la sesión que nombra su token de acceso. |
| `refresh_sessions_end_all(person)` | Cierra todas las sesiones de la persona y sube su versión de token, en una sentencia, y devuelve las sesiones cerradas. | A la persona, y a una empresa de la que es miembro (quitarla, bloquearla, cerrarle la sesión). Lee las pertenencias bajo su propia política, como la empresa de la conexión. |
| `refresh_tokens_purge(cutoff, batch)` | Borra hasta `batch` filas caducadas, o revocadas, antes de `cutoff`. | Al barrido nocturno, sin nadie. Rechaza un corte futuro: una sesión viva nunca se barre. |
| `refresh_session_origin(session)` | La dirección cifrada de la que vino la sesión. | Solo a la empresa dueña de la cuenta (`users.organization_id`), la de la conexión. Es la lectura forense detrás de `users:sessions_forensics` y su verificación reforzada. |

Su dueño, `virtex_session_registry`, no inicia sesión ni salta RLS. Lee solo las columnas que
necesitan, actualiza solo `is_revoked` y `revoked_at` (y `user_security.token_version`), y borra. El
WHERE de cada función es lo que la acota. `refresh_session_origin` lee `users`, y
`refresh_sessions_end_all` sube `user_security.token_version`, como ese rol. Si esas tablas tienen
política propia, el rol necesita una allí: la migración que las añada debe incluirla.

### Cambios en la aplicación

- `TokenService.generateAuthResponse` escribe la sesión como la persona que autentica
  (`withinPerson`). Una rotación lee su familia allí. Si la familia no aparece, la rotación se
  rechaza; antes se convertía en una sesión normal (F-04).
- `SessionService`: la renovación, el cierre por el token, la lista, cerrar una, cerrar las demás y
  cerrar la actual corren como la persona que prueba el token o la sesión. La lectura forense
  comprueba que la empresa pedida es la de la unidad de trabajo, y luego llama a
  `refresh_session_origin`. El barrido llama a `refresh_tokens_purge` por lotes, con el corte
  calculado en la base de datos (F-03).
- `SessionRegistryService` pregunta `refresh_session_is_revoked` cuando la caché no basta.
- `SessionRevocationService.terminateAllSessions` es `refresh_sessions_end_all`. Antes eran un
  `find`, un `increment` y un `update`, sin transacción entre ellos.
- `PasswordRecoveryService` cierra las sesiones como la persona que probó el enlace.
  `SecurityAnalysisService` lee la última ubicación de la persona como ella.
- `UsersService.remove` cierra las sesiones del miembro antes de quitarle la pertenencia, mientras
  la empresa aún lo es suya. Si la baja falla después, la persona sigue siendo miembro y vuelve a
  iniciar sesión: la dirección segura.

### Un defecto que la prueba encontró antes del commit

La primera versión de `refresh_sessions_end_all` comprobaba
`IF NOT (person = acting_person OR …) THEN RAISE`. Sin nadie en la conexión, `person = acting_person`
es NULL, y `NOT (NULL OR false)` también. Un `IF` con NULL no se ejecuta, así que una conexión sin
persona ni empresa cerraba las sesiones de cualquiera. La prueba de PostgreSQL lo detectó: esperaba
un rechazo y recibió las sesiones cerradas. Ahora la condición es `coalesce(person = acting_person,
false) OR …`, que nunca es NULL. Las funciones de 5d y 5e-1/5e-2 comprueban `IS NULL` explícitamente.
Revisadas, no tienen este patrón.

También se encontró que la prueba confundía dos rechazos con el mismo código. Un permiso de columna
que falta también es 42501. Las pruebas exigen ahora el mensaje de la función, no solo el código.

### Evidencia

PostgreSQL 16 local, no CI.

- `refresh-token-row-security.integration.spec.ts`, como `virtex_app`: 10 pruebas.
  - La persona, sola o en una petición de su empresa, ve y cambia solo sus sesiones. Una empresa
    sin persona y una conexión sin nadie no ven ninguna. Nadie escribe una sesión de otro.
  - `refresh_session_is_revoked` responde por la familia. Una familia cuya primera fila está
    revocada y la última viva está viva. Una con todo revocado o caducado ha terminado, igual que
    una desconocida o una sin id.
  - Con la caché caída, `SessionRegistryService` usa esa respuesta sin unidad de trabajo.
  - `refresh_sessions_end_all` rechaza a otra persona, a una empresa de la que no es miembro y a
    nadie. Funciona para la persona y para cualquier empresa de la que es miembro (no solo la
    principal). Devuelve cada familia viva una vez y sube la versión de token.
  - El servicio entero (`SessionRevocationService`) sin unidad de trabajo se rechaza, y como la
    persona cierra todo.
  - La purga rechaza un corte futuro y lotes fuera de 1..10000. Borra lo caducado y lo revocado
    antes del corte, y deja lo revocado hace una hora y lo vivo.
  - El origen se responde a la empresa dueña de la cuenta, no a otra de la que la persona también
    es miembro. Sin empresa, se rechaza.
  - El rol dueño no inicia sesión ni salta RLS. Sus permisos son exactamente los de la tabla de
    arriba.
  - El barrido real (`handleTokenCleanup`) borra lo terminado hace 31 días y deja lo revocado hace
    dos horas y lo vivo (F-03).
  - Una rotación de una familia que no existe, o que no es de esa persona, se rechaza y no escribe
    nada (F-04).
- `session-registry.service.spec.ts`: 12 pruebas sobre cuándo se confía en la caché. Lo que la base
  de datos responde se prueba arriba, en PostgreSQL, no con un repositorio simulado.
- previous-version-sessions.spec.ts: 13 pruebas, 1 nueva. La versión anterior inicia sesión,
  renueva, consulta la familia y barre como antes (`token.service.ts:219-260`,
  `session.service.ts:105`, `:182`, `:881-911` y `session-registry.service.ts:183` de de0f62de).
  Esta versión solo ve las de la persona, como ella.
- Discriminación:
  - sin RLS en la tabla, fallan 2 de las 10: la de acceso, y la rotación de la familia de otra
    persona, que sin RLS la encuentra; las otras ocho prueban lo que acotan las funciones;
  - sin `previous_version_sessions`, fallan 2 de las 13 de la versión anterior;
  - con la comprobación de tres valores de la primera versión, fallaban 2 de las 8.
- `verify:rls-runtime`, 7 comprobaciones nuevas, 75 en total. El inicio de sesión real, fuera de toda
  unidad de trabajo, escribe la sesión como la persona. La lista la incluye. Otra persona en su
  empresa y la empresa de la persona sin persona no la ven. La sesión sigue viva antes de
  autenticar. Una empresa de la que no es miembro no la cierra; la suya sí, y la sesión termina.
- `verify:rls`: 14 tablas con políticas propias. 12 siguen siendo de identidad o tenencia.
- Ida y vuelta de la migración en `virtex_test`, `virtex_compat` y `virtex_probe`. El `down` deja la
  tabla sin RLS, sin políticas, sin las cuatro funciones y sin permisos del rol. El `up` de nuevo deja
  la misma huella en las tres (políticas, funciones, permisos de columna y estado de RLS).

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`). Sin la política nadie podía
  iniciar sesión ni renovar una sesión.
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita las políticas y las
  funciones, y retira los permisos del rol dueño. La tabla queda como estaba y no pierde filas.

## 5e-4 · Los códigos OAuth de los agentes (`mcp_oauth_codes`)

Un código es el consentimiento de una persona, en una empresa, para un agente externo: qué agente,
adónde se devuelve a la persona, qué puede hacer y el reto PKCE contra el que se canjea. La tabla no
tenía política. Cualquier petición de cualquier empresa podía leer los consentimientos de todos, o
marcar como no usado un código usado. Y nada borraba un código caducado (F-05).

Migración `1790201600000-McpOAuthCodeRowSecurity`.

- `mcp_oauth_codes_issued` (todas las órdenes): los códigos de la persona de la conexión en la
  empresa de la conexión. El consentimiento es una petición de la empresa por la que actúa la
  persona, y solo puede escribirse para ella y para esa empresa.
- `mcp_oauth_code_redeem(hash, client, redirect, challenge)`: el agente presenta su código en el
  endpoint de tokens, sin nadie autenticado. La función bloquea el código por su hash y lo gasta solo
  para su cliente y su dirección, y solo si `challenge` (el S256 del verificador, calculado en la
  aplicación) es el acordado. Responde qué pasó y, para un código canjeado, de quién es y con qué
  alcance. El bloqueo hace que «una vez» se cumpla con concurrencia: el segundo espera y lo
  encuentra usado. Un cliente, una dirección o un verificador equivocados no lo gastan.
- `mcp_oauth_codes_purge_expired()`: borra los códigos caducados hace más de una hora, usados o no.
  La llama cada hora `McpOAuthRetentionService`.
- Su dueño, `virtex_mcp_oauth_codes`, no inicia sesión ni salta RLS. Lee solo las columnas que
  compara el canje, actualiza solo `used_at` y borra. El verificador nunca llega a la base de datos:
  solo su S256, que es el reto público.
- `code_hash` es `character(64)`. La función lo compara como `bpchar`. Comparado con `text`,
  PostgreSQL convierte la columna y lee la clave entera (`Filter: ((code_hash)::text = …)` sobre un
  `Bitmap Index Scan`). Como `bpchar` es una búsqueda (`Index Cond`), comprobada con `auto_explain`
  dentro de la función.

### Cambios en la aplicación

- `McpOAuthService.exchangeCode` llama a la función, y las respuestas OAuth no cambian
  (`invalid_grant` con el mismo texto en cada caso). `s256Challenge` calcula el reto que el
  verificador responde, y `pkceMatches` lo usa.
- `mcp-oauth.service.spec.ts` conserva solo lo puro: las direcciones de retorno admitidas, PKCE y
  los alcances. Los flujos simulaban las tablas en memoria; ahora están en PostgreSQL, en la prueba
  de integración.

### Evidencia

PostgreSQL 16 local, no CI.

- `mcp-oauth-row-security.integration.spec.ts`, como `virtex_app`: 9 pruebas.
  - El consentimiento lo ve y lo cambia solo la persona en su empresa. No lo ven otra persona de la
    empresa, la empresa sin persona, la persona en otra empresa ni nadie.
  - No se escribe un consentimiento para otra persona ni para otra empresa.
  - Un código se canjea una vez, sin nadie autenticado, por tokens de la persona.
  - Con 10 presentadores simultáneos, una sola emisión de tokens y 9 `invalid_grant`.
  - Un verificador, un cliente o una dirección equivocados se rechazan y no gastan el código.
  - Un código caducado o desconocido se rechaza.
  - La rotación de tokens de refresco y la revocación de toda la autorización al presentar uno
    gastado. Esta prueba estaba antes en memoria.
  - La purga borra lo caducado hace más de una hora, y nada más.
  - El rol dueño no tiene más permisos de los que necesita el canje.
- previous-version-sessions.spec.ts: 14 pruebas, 1 nueva. La versión anterior escribe el código
  en una petición de la empresa y lo canjea sin nadie (`mcp-oauth.service.ts:142`, `:175` y `:180`
  de de0f62de).
- Discriminación:
  - sin RLS, fallan 2 de las 9 (el acceso y la escritura para otro);
  - sin `previous_version_sessions`, fallan 2 de las 14.
- `verify:rls-runtime`, 4 comprobaciones nuevas, 79 en total, con el servicio real. La persona ve
  su consentimiento en su empresa; otra persona y la empresa sin persona no lo ven. El código se
  canjea una vez sin nadie autenticado.
- `verify:rls`: 15 tablas con políticas propias. 11 siguen siendo de identidad o tenencia.
- Ida y vuelta de la migración en las tres bases.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos. La primera purga, a la hora siguiente, borra los códigos
  caducados acumulados.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`). Sin la política ningún
  agente podía conectarse.
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita las políticas y las
  funciones, y retira los permisos del rol dueño.

## 5e-5 · Los tokens OAuth de los agentes (`mcp_oauth_tokens`)

Una fila es un token con el que un agente externo actúa como una persona en una empresa. Se guarda
solo su SHA-256, su tipo (acceso de una hora, refresco de 30 días), la autorización a la que
pertenece (su familia), el agente y el alcance. La tabla no tenía política. Cualquier petición de
cualquier empresa podía listar los agentes conectados de todos, revivir un token revocado o revocar
el de otro. Además, la rotación dejaba vivo el par del ganador cuando competía con una reutilización
(F-06), y nada borraba los tokens caducados (F-07).

Migración `1790201700000-McpOAuthTokenRowSecurity`. La política `mcp_oauth_tokens_own` da a la persona
de la conexión sus tokens. El primer par se escribe como la persona cuyo código se canjeó. Listar y
cerrar sus agentes conectados es una petición de ella. Antes de autenticar, cuatro funciones de
`virtex_mcp_oauth_tokens`:

| Función | Qué hace |
|---|---|
| `mcp_oauth_token_resolve(hash)` | En cada llamada MCP: el token de acceso vivo de ese hash (de quién, en qué empresa, para qué agente y alcance). Anota su uso como mucho cada cinco minutos. |
| `mcp_oauth_token_rotate(…)` | Bloquea el token de refresco presentado. Desconocido o de otro agente: nada. Gastado: revoca toda la familia. Caducado: nada. Un alcance más amplio que el concedido: se rechaza sin gastarlo. Si no, lo gasta y escribe el par nuevo, en la misma sentencia. |
| `mcp_oauth_token_revoke(hash)` | RFC 7009: revoca la familia del token de ese hash. |
| `mcp_oauth_tokens_purge_expired()` | Borra las autorizaciones cuyo último token caducó hace más de un día. Mientras viva alguno, sus tokens gastados se quedan: son los que detectan una reutilización. |

- El dueño no inicia sesión ni salta RLS. Lee las columnas que comparan las funciones, actualiza
  solo `revoked_at` y `last_used_at`, inserta el par de una rotación y borra. Un par solo se escribe
  para la persona, la empresa, el agente y la familia del token de refresco presentado.
- Las caducidades usan el reloj de la base de datos, el mismo contra el que se comparan. Los hashes
  se comparan como `character(64)`, su tipo.
- `McpOAuthRetentionService` (antes `McpOAuthCodeRetentionService`) purga cada hora códigos y tokens.

### Cambios en la aplicación

- `McpOAuthService`: `resolve`, `refresh` y `revoke` llaman a sus funciones. El primer par
  (`issueTokens`) se escribe como la persona, con la caducidad calculada en la base de datos.
  `grants` y `revokeGrant` corren como la persona. Las respuestas OAuth no cambian.
- Una rotación con un alcance más amplio ya no gasta el token. Antes se reclamaba primero y se
  rechazaba después, así que el agente perdía la autorización por una petición inválida
  (RFC 6749 §6: el alcance pedido no puede incluir uno no concedido; no pide revocar).

### Evidencia

PostgreSQL 16 local, no CI.

- `mcp-oauth-row-security.integration.spec.ts`, como `virtex_app`: 18 pruebas, 9 nuevas.
  - Ni otra persona, ni la empresa sin persona, ni nadie ve, revoca o escribe los tokens de una
    persona. Sus agentes conectados los lista y los cierra ella; otro no.
  - Un token de acceso vivo se resuelve sin nadie autenticado y anota su uso. Uno de refresco,
    caducado o desconocido, no.
  - Con 10 rotaciones simultáneas del mismo token: una rotación, 9 reutilizaciones, y la familia
    entera revocada, incluido el par que escribió la rotación (F-06).
  - Un alcance más amplio se rechaza sin gastar el token. Uno más estrecho se concede.
  - Un token de refresco caducado, de otro agente o desconocido se rechaza.
  - Revocar cualquiera de los dos tokens termina la autorización. Uno desconocido no es error.
  - Las duraciones fuera de rango se rechazan.
  - La purga borra la autorización caducada hace dos días y deja entera la que tiene un token vivo.
  - El rol dueño tiene exactamente los permisos de arriba.
- previous-version-sessions.spec.ts: 15 pruebas, 1 nueva (`mcp-oauth.service.ts:187`, `:195`,
  `:209` y `:228` de de0f62de).
- Discriminación:
  - sin RLS, falla la prueba de acceso;
  - sin `previous_version_sessions`, fallan 2 de las 15.
- `verify:rls-runtime`, 4 comprobaciones nuevas, 83 en total. Con el servicio real, el token de
  acceso se resuelve sin nadie. Otra persona y la empresa sin persona no ven los tokens. Revocar el
  de refresco termina también el de acceso.
- `verify:rls`: 16 tablas con políticas propias. 10 siguen siendo de identidad o tenencia.
- Ida y vuelta de la migración con la misma huella.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración no cambia datos. La primera purga borra las autorizaciones caducadas
  acumuladas.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`). Sin la política ningún agente
  podía obtener, renovar ni usar un token. Conserva su propia carrera en la rotación.
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita las políticas y las
  funciones, y retira los permisos del rol dueño.

## 5e-6 · Las credenciales (`user_security`)

Una fila son las credenciales de una persona:

- el hash de su contraseña y la versión que lleva cada token suyo;
- el presupuesto de intentos fallidos y su bloqueo;
- los enlaces para restablecer y para desbloquear (como hashes);
- el secreto del segundo factor, su último paso y sus códigos de respaldo;
- un cambio de correo pendiente.

La tabla no tenía política. Cualquier petición de cualquier empresa podía leer el hash y el secreto
TOTP de todos, o escribirlos, y borrarlos. Que una persona tuviera fila lo decidía cada camino, y seis
la creaban tarde, uno detrás de un `catch` vacío. Al revisar los caminos aparecieron cuatro defectos
más, con evidencia en `soluciones-fragiles.md`:

- F-08: el segundo factor devolvía un código de respaldo ya gastado.
- F-09: un enlace de restablecimiento servía dos veces.
- F-10: la caducidad del enlace dependía de la zona horaria del proceso.
- F-11: en una ráfaga, varios intentos fallidos se creían el que bloqueó.

Migración `1790201800000-UserSecurityRowSecurity`:

- **De su persona.** `user_security_own` (lectura), `user_security_own_changes` (cambio) y
  `user_security_own_opening` (alta): la fila de la persona de la conexión. Nadie la borra; se va
  con la persona.
  - Su principal se lee como ella.
  - Lo que hace con su contraseña, su segundo factor o su correo es una petición suya.
  - Un enlace o un primer factor, una vez verificado, se usa como la persona que probó.
- **Toda persona tiene la suya.** El disparador diferido `users_open_credential` la crea al
  confirmar la transacción que crea a la persona, si esta no la escribió. Las que faltaban se
  crean en la migración. La invitación y el SSO ya no la crean. La del fundador se escribe como él,
  en la transacción del alta (`actAsCreatedPersonWithin`).
- **Antes de autenticar,** seis funciones de `virtex_user_credentials`:

| Función | Qué hace |
|---|---|
| `user_sign_in_credential(persona)` | El hash y el fin del bloqueo, lo que compara un inicio de sesión con contraseña. Nada más de la fila. |
| `user_sign_in_failed(persona, intentos, segundos)` | Cuenta un intento con la fila bloqueada, engancha el bloqueo al agotar el presupuesto y dice si ya estaba (F-11). Rechaza un presupuesto fuera de 1–100 intentos y de 1 s a un día. |
| `user_unlock_link_issue(persona, hash, ttl)` | Escribe el enlace de desbloqueo solo mientras la cuenta está bloqueada. Devuelve cuándo acaba el bloqueo. |
| `user_unlock_link_redeem(hash)` | Con un enlace vivo: limpia bloqueo, contador y enlace, una vez. Devuelve de quién es. |
| `user_password_reset_issue(persona, hash, ttl)` | Escribe el enlace de restablecimiento. En una petición de empresa, solo a la propia persona o a quien tiene en ella su casa. |
| `user_password_reset_holder(hash)` | De quién es un enlace vivo. El restablecimiento se hace como esa persona. |

- El dueño no inicia sesión ni salta RLS.
  - Lee solo las columnas que comparan las funciones.
  - Actualiza solo el presupuesto, el bloqueo y los dos enlaces.
  - Inserta solo la fila vacía de una persona.
  - Nunca lee el segundo factor ni escribe un hash de contraseña.
- `password_reset_expires` pasa a `timestamptz` (F-10), y las caducidades las calcula la base de
  datos.
- **Límite que no se elimina.** Las funciones acotan lo que alcanza una conexión sin persona o de
  otro contexto. No acotan el código de la aplicación: como `virtex_app` puede emitir un enlace sin
  nadie y canjearlo como la persona. Lo que llama a estas funciones lo acotan la revisión,
  `verify:security` y la auditoría.

### Cambios en la aplicación

- `CredentialStore` (`users/persistence/credential-store.ts`) envuelve las funciones y los cambios
  que se hacen como la persona.
- **Inicio de sesión.** `UsersService.findCredentialsForSignIn` trae el hash por su función en la
  misma sentencia y devuelve un candidato que no es la entidad (`SignInCandidate`), así que nada
  puede guardarlo. La mejora del hash se hace como la persona y solo sobre el que se verificó.
- **Intentos y desbloqueo.** `SecurityAnalysisService.handleFailedLoginAttempt` recibe la persona y
  usa su función. `resetLoginAttempts` limpia como la persona. `AccountUnlockService` emite y canjea
  el enlace por sus funciones y toma los minutos del bloqueo de la base de datos.
- **Segundo factor.** `MfaOrchestratorService.complete2faLogin` comprueba el segundo factor como la
  persona y ya no guarda la fila entera (F-08).
- **Restablecer contraseña.** `PasswordRecoveryService.resetPassword` busca el titular del enlace y
  escribe el hash nuevo y el consumo en una sentencia (F-09). La invitación consume el enlace, activa
  la cuenta y escribe la contraseña como la persona, en una transacción. El restablecimiento que
  pide un administrador va por `user_password_reset_issue`. `findMemberWithSecurity` pasa a
  `findMemberToAdminister` y ya no carga las credenciales del miembro.
- **Lectura de la fila en 2FA.** `TwoFactorAuthService.ensureSecurityEntity` lee la fila propia y,
  si falta, lo dice como el invariante roto que es. Ya no la crea dentro de un `catch` vacío.

### Evidencia

PostgreSQL 16 local, no CI.

- `user-security-row-security.integration.spec.ts`, como `virtex_app`, 11 pruebas.
  - Ni otra persona, ni la empresa sin persona, ni nadie ve, cambia o borra la fila. Ella la ve y la
    cambia, y tampoco la borra. Nadie abre la fila de otro.
  - Una persona escrita sola tiene fila al acabar. Una que escribe la suya la conserva. Una creada y
    borrada en la misma transacción no deja nada. Ninguna transacción ajena se convierte en la
    persona que creó.
  - El inicio de sesión real lee el hash por su función. Sin nadie no se lee de la tabla.
  - 5 ráfagas de 10 intentos simultáneos: siempre 10 contados, exactamente uno dice que bloqueó
    (F-11). Un presupuesto fuera de rango se rechaza. Limpiar como la persona no escribe nada si no
    hay nada que limpiar.
  - El enlace de desbloqueo solo se emite bloqueada, se canjea una vez y caducado no sirve.
  - Restablecer la contraseña:
    - el enlace lo emiten la persona y su empresa de casa, y otra empresa no;
    - un hash mal formado se rechaza;
    - con 3 restablecimientos simultáneos escribe uno (F-09).
  - El segundo factor ya no devuelve un código gastado (F-08).
  - La caducidad es la misma leída en tres zonas, y la spec pasa con el proceso en
    `America/Santo_Domingo` y `Asia/Tokyo` (F-10).
  - La mejora del hash solo sobre el que se verificó.
  - Los permisos exactos del rol dueño.
- previous-version-sessions.spec.ts: 16 pruebas, 1 nueva (`users.service.ts:1166-1170`,
  `security-analysis.service.ts:229-240` y `:289-296`, `password-recovery.service.ts:78` y `:90-98`
  de de0f62de).
- Discriminación:
  - Sin RLS, otra empresa ve, cambia y borra la fila de la persona: `{seen:1, changed:1, removed:1}`.
  - Sin las políticas de persona, fallan 6 de las 11.
  - Con el cuerpo anterior de `user_sign_in_failed`, falla la ráfaga («Received length: 6»).
  - Sin `previous_version_sessions`, fallan 2 de las 16.
- `verify:rls-runtime`: 10 comprobaciones nuevas, 93 en total, con los servicios reales.
  - El inicio de sesión encuentra el hash sin nadie, y un intento fallido se cuenta sin nadie.
  - La persona ve y limpia lo suyo. Otra persona, la empresa sin persona y nadie no ven nada.
  - Una empresa que no es su casa no le envía un enlace. La persona sí lo pide, y el enlace se
    reconoce sin nadie.
- `verify:rls`: 17 tablas con políticas propias. 9 siguen siendo de identidad o tenencia.
- Ida y vuelta de la migración, sin la clave aleatoria `\restrict` de `pg_dump`:
  - antes `8c2b89ae832dc62f`, `down` `8c2b89ae832dc62f`;
  - `up` `4ffef339caef0747`, `up` otra vez `4ffef339caef0747`.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos:** la migración crea las filas que faltaban, con sus valores por defecto, y convierte la
  caducidad del enlace leyendo como UTC lo guardado. Un enlace vivo escrito por un proceso en otra
  zona adelanta o atrasa su caducidad esa diferencia, una vez, dentro de su hora. Con la zona de la
  migración en UTC, PostgreSQL convierte la columna sin reescribir la tabla.
- **Versión anterior:** conserva lo suyo (`previous_version_sessions`). Sin la política nadie podría
  iniciar sesión. Su cascada convive con el disparador. Conserva sus propias carreras.
- **Recuperación:** se revierte la imagen, no el esquema. El `down` quita políticas, disparador,
  funciones e índice, retira los permisos del rol dueño, desactiva RLS y devuelve la caducidad a
  `timestamp`. Las filas creadas se quedan: una fila con sus valores por defecto es lo que creaba el
  camino perezoso.

## 5e-7 · Las personas (`users`)

Una fila es una persona en toda la plataforma:

- su nombre, su correo, su teléfono y su foto;
- su empresa de casa y el estado que la bloquea;
- el hash de una invitación pendiente.

La tabla no tenía política. Medido con el código de `01b6b1c9`, como `virtex_app`:

- Una conexión sin nadie leía a todas. En la base de pruebas eran 273 personas de 88 empresas, con
  los 3 hashes de las invitaciones pendientes. En `virtex_probe`, 67 personas de 14 empresas.
- Una petición de una empresa renombraba a 272 personas que no eran de su casa ni miembros suyos
  (66 de 67 en `virtex_probe`).

Al revisar los caminos aparecieron cuatro defectos más, con evidencia en `soluciones-fragiles.md`:

- F-12: la pertenencia de la empresa de casa la escribía el inicio de sesión, como remiendo.
- F-13: una empresa de la que la persona era miembro la borraba de toda la plataforma.
- F-14: quien terminaba una suplantación, y el fundador de una segunda empresa, recibían un token
  de versión 0, rechazado en su primera petición.
- F-15: `saveIdentity` no comprobaba que la fila hubiera cambiado.

Migración `1790201900000-UserRowSecurity`:

- **Políticas.**
  - `users_own` (lectura): la fila de la persona de la conexión.
  - `users_own_changes` (cambio): la persona cambia su fila mientras está ACTIVE, y la deja ACTIVE.
    Nadie levanta ni pone su propio bloqueo. Canjear una invitación es una función.
  - `users_company_people` (lectura): una empresa ve a las personas de su casa y a sus miembros,
    también los suspendidos.
  - `users_company_home_changes` (cambio) y `users_company_arrivals` (alta): solo la empresa de casa
    cambia o crea a una persona, y la fila sigue en esa casa. Las demás empresas gobiernan su
    pertenencia, no a la persona.
  - Nadie borra a una persona directamente: lo hace `membership_leave`.
  - `users_memberships`, `users_credentials`, `users_session_registry` y `users_people_directory`:
    las funciones acotadas de sus dueños, cada una con sus permisos y su propio WHERE.
- **Invariantes que ahora tiene la base de datos.**
  - La casa de una persona es una de sus empresas. `users_join_home` escribe la pertenencia de la
    casa al crear a la persona o al cambiarle la casa, si falta. La migración escribe las que
    faltaban. El inicio de sesión ya no escribe nada (F-12).
  - Una casa cambia solo cuando la persona la deja. `users_home_moves_by_leaving` rechaza, en una
    sesión de esta versión, cualquier cambio de `organization_id` hacia una empresa que no haga
    `membership_leave`. Se admite el cambio a ninguna (`ON DELETE SET NULL`).
  - Una persona se va solo cuando nadie la tiene. `membership_leave` bloquea a la persona y quita la
    pertenencia de la empresa de la conexión. Después:
    - si le queda otra, mueve allí la casa cuando era esta empresa y responde `stays`;
    - si no le queda ninguna y la casa era esta empresa o ninguna, la borra y responde `gone`;
    - si no le queda ninguna pero la casa es otra empresa, responde `stays` (F-13).

    Dos empresas que la dejan a la vez deciden una detrás de otra, cada una sobre lo que confirmó la
    otra.
- **`organization_people`, las personas que una empresa ha tenido.** Una fila por empresa y persona
  que alguna vez perteneció a ella.
  - La escribe `organization_people_record` al crearse una pertenencia.
  - Se borra solo con la persona o la empresa.
  - La aplicación solo la lee, y solo la parte de su empresa.
  - La migración la llena desde las pertenencias, las casas, el rastro de auditoría y las columnas
    de autor de las tablas de cada empresa.

  Una política de «miembros actuales» habría borrado los nombres de los autores que ya se fueron: en
  el rastro de auditoría de la base de pruebas, 10 de los 20 pares empresa–autor.
- **Funciones de `virtex_people_directory`:**

| Función | Qué hace |
|---|---|
| `user_mail_recipient(dirección)` | A quién nombra una dirección y lo que necesita un correo para ella: id, dirección, nombre y idioma. Para los pasos que empiezan por una dirección sin probar (inicio de sesión, petición de restablecimiento, invitación a una cuenta existente) y para comprobar que una dirección está libre. |
| `user_invitation_holder(hash)` | De quién es una invitación pendiente y viva, y su nombre. |
| `user_invitation_redeem(hash)` | Gasta la invitación de la persona de la conexión: la cuenta pasa a ACTIVE, su dirección queda verificada y el token se borra. Solo para la persona que nombra, una vez, antes de caducar. |
| `organization_people_names(personas)` | Los nombres de las personas de la empresa de la conexión, pasadas y presentes. Nada más de ellas. |
| `invitation_invitees(invitaciones)` | La dirección y el nombre de quien la empresa ha invitado y aún no ha respondido. |
| `invitation_inviters(invitaciones)` | El nombre de quien invitó a la persona de la conexión, en las invitaciones que no ha respondido. |

- El dueño no inicia sesión ni salta RLS. Lee solo las columnas que esas funciones devuelven o
  comparan, y actualiza solo lo que cambia al canjear una invitación.
- La migración amplía dos políticas ya instaladas:
  - `user_organizations` gana `memberships_home_joins`;
  - `organization_invitations` gana `invitations_people_directory`.

  La clasificación lo declara en `extendedBy`, y su prueba comprueba cada `CREATE POLICY` en el
  conjunto de migraciones que la declaran.
- **Límite que no se elimina.** Como en 5e-6, las funciones acotan lo que alcanza una conexión sin
  nadie o de otro contexto. No acotan el código de la aplicación: como `virtex_app` puede encontrar
  el id de una persona por su dirección y actuar como ella. Lo acotan la revisión,
  `verify:security` y el rastro de auditoría.

### Cambios en la aplicación

- **`PeopleDirectory`** (`users/persistence/people-directory.ts`) envuelve las funciones:
  `addressedBy`, `invitationHolder`, `redeemInvitation`, `inviteesOf`, `invitersOf`. Las búsquedas
  por dirección del inicio de sesión, la recuperación de contraseña, el segundo factor, el inicio
  con redes sociales, las invitaciones y el cambio de correo pasan por ella.
- **Los nombres de los autores** salen de `namesOfCompanyPeople` (`shared/tenancy/company-people.ts`):
  - el rastro de auditoría y el resumen;
  - compras, cobros, integraciones, hojas de datos;
  - ajustes de auditoría y plan de cuentas.
- **Quitar a una persona** (`UsersService.remove`) es `MembershipService.leave`: la base de datos
  decide si se queda o se va, y la borra ella. La aplicación ya no borra la fila.
- **`MembershipService.listFor`** ya no escribe la pertenencia que falta (F-12).
- **Su propio teléfono y su identidad federada** se escriben como la persona
  (`recordVerifiedPhone`, `linkFederatedIdentity`), no con el `update` genérico.
- **El alta.**
  - `SignupIdentityService.prepareFounder` pregunta a `user_mail_recipient` si la dirección ya es
    de alguien.
  - `enrol` devuelve el id, y el onboarding lee al fundador cuando ya es miembro de la empresa nueva.
  - La finalización repetida lee al fundador como la empresa que creó.
- **El principal** de quien termina una suplantación y el del fundador se leen como cualquier inicio
  de sesión, con `findUserByIdForAuth` (F-14).
- **`saveIdentity`** escribe solo las columnas que cambiaron, con un UPDATE por fila, y falla si no
  cambió exactamente esa fila (F-15). Nunca escribe una relación.
- **Los titulares de un rol** se cuentan sobre `user_roles`, no sobre las filas de las personas:
  - `IsOrganizationOwnerPolicy` y `RolesService` lo hacen así;
  - quien tiene un rol puede no ser alguien que esta empresa vea todavía;
  - contarlo como nadie habría borrado un rol en uso.
- **Herramientas:**
  - `probe-cleanup`, `demo-tenant`, `qa-company-session` y `cross-tenant-membership` crean y buscan
    a las personas como su empresa o por el directorio;
  - `verify:rls-runtime` lee como la petición.

### Pruebas que se corrigieron, y por qué no se debilitan

Desde esta migración, crear a una persona con casa escribe esa pertenencia. Las specs que la
insertaban a mano chocaban con `PK_user_organizations`. Cada una quita solo esa inserción y lo dice
en un comentario. Lo que comprueban no cambia:

- `refresh-token-row-security`, `roles-held`, `previous-version-sessions`, `branches.service`,
  `pos-branch-scope`;
- `membership-row-security`, que además exige que la pertenencia de casa exista.

Otros cambios:

- `role-row-security`: el «ajeno» tiene ahora casa en una empresa propia. Antes no tenía ninguna, y
  eso ya no es una persona que la base de datos admita.
- `identity-writes.spec`:
  - la persona la crea su empresa de casa y la cambia su empresa de casa;
  - una prueba nueva exige que otra empresa no pueda cambiarla, y que el escritor lo diga.
- `legal-acceptance-row-security` y `user-security-row-security` borran a la persona con
  `membership_leave` y exigen `gone`.
- `users.service.spec` observa la escritura en `saveIdentity`, no en un `save` del doble; lo que
  escribe se prueba en PostgreSQL.
- `tenant-onboarding.service.spec` contesta la pregunta por la dirección según el SQL que se hace,
  en lugar de una cola de `findOne`.

### Evidencia

PostgreSQL 16 local, no CI.

- `users-row-security.integration.spec.ts`, como `virtex_app`, 11 pruebas.
  - Visibilidad: nadie ve a nadie; la persona ve su fila; su empresa la ve; otra empresa no.
  - Solo la empresa de casa cambia o crea a la persona, y nadie la borra directamente. La persona
    cambia su fila mientras está activa, y nunca su propio estado.
  - La pertenencia de casa se escribe con la persona, y el libro registra cada empresa en la que
    entra. La aplicación no escribe el libro.
  - La casa cambia solo al dejarla. Una persona con casa en otra empresa y sin pertenencia se queda
    (F-13).
  - Dos bajas simultáneas de la misma persona, en tres rondas: una espera a la otra
    (`pg_blocking_pids`) y responden `['stays', 'gone']`.
  - `user_mail_recipient` devuelve solo `[email, first_name, id, preferred_language]`. El rol dueño
    no lee teléfono ni casa, ni cambia el correo, ni borra, ni salta RLS.
  - Una invitación se canjea una vez, como la persona que nombra, y antes de caducar.
  - Los nombres de las personas pasadas y presentes, y de nadie que la empresa no tuviera.
  - Invitados e invitadores, y nadie más.
- `identity-writes.spec.ts`: 9 pruebas, 2 nuevas (F-15).
- `principal-token-version.integration.spec.ts`: 2 pruebas nuevas (F-14), con los servicios reales.
- previous-version-sessions.spec.ts: 16 pruebas. La baja emula también el cambio de casa de la
  versión anterior (`users.service.ts:468-474` de de0f62de), y `users` entra en la lista de tablas
  que lo declaran.
- Discriminación:
  - con el esquema anterior fallan las 11 de `users-row-security`, cada una por lo que prueba (por
    ejemplo «Expected: "stays" / Received: "gone"» en F-13, o el bloqueo que no espera);
  - con el cuerpo anterior de `saveIdentity`, el `save` desde la otra empresa termina sin error y
    el nombre guardado no cambia;
  - con el código de `01b6b1c9`, el principal sale con versión 0 sobre una guardada de 2.
- `verify:rls-runtime`: 9 comprobaciones nuevas, 101 en total, con los servicios reales.
  - Sin nadie no se ve a nadie. La persona ve su fila y su empresa la ve; otra empresa ni la ve ni
    la renombra.
  - Nadie cambia la casa escribiendo la fila.
  - La dirección se resuelve sin nadie, y solo con lo que un correo necesita.
  - Una empresa nombra a su gente y a nadie más; sin empresa, a nadie.
- `verify:rls`: 19 tablas con políticas propias. Quedan 8 de identidad o tenencia.
- `verify:previous-version` con de0f62de sobre este esquema: los 10 pasos pasan (arranque, cobros,
  facturación, compras, asientos, libro mayor, aprobaciones, el contrato de autenticación como
  `virtex_app` y la carga).
- La suite completa del backend: 588 suites y 7300 pruebas.
- Ida y vuelta de la migración, sin la clave aleatoria `\restrict` de `pg_dump`:
  - antes `5f3c2eb59fba7001`, `down` `5f3c2eb59fba7001`;
  - `up` `7ce4d5ead038d2da`, `up` otra vez `7ce4d5ead038d2da`.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos.** La migración escribe las pertenencias de casa que faltaban y llena
  `organization_people`. No cambia ni borra ninguna fila de `users`.
- **Versión anterior.** Conserva lo suyo en `users` (`previous_version_sessions`), que no tenía RLS
  en su esquema, y la regla del cambio de casa no le aplica.
  - Da de alta por SSO sin pertenencia, y `users_join_home` la escribe por ella.
  - Al quitar a un miembro cambia ella la casa, y el disparador encuentra la pertenencia ya escrita.
  - No llama a `membership_leave`, y conserva su `DELETE`.
  - El libro lo escribe la base de datos, sea cual sea la versión que crea la pertenencia.
  - La versión siguiente retira la política y el `DELETE` (`tools/db/awaiting-removal.json`).
- **Recuperación.** Se revierte la imagen, no el esquema. El `down`:
  - quita políticas, disparadores y funciones;
  - devuelve el `membership_leave` anterior;
  - retira los permisos de los roles, desactiva RLS y borra `organization_people`.

  Las pertenencias de casa que escribió se quedan: cada una es lo que habría escrito el inicio de
  sesión.

## 5e-8 · La lista de espera de los mercados sin producto (`market_waitlist`)

Migración `1790202000000-MarketWaitlistRowSecurity`.

### El problema, con evidencia

Un visitante de un país donde aún no hay producto deja su correo para que se le avise. La fila no
es de ninguna empresa ni de ninguna persona de dentro, y la tabla estaba en `CROSS_TENANT_TABLES`
sin RLS. `virtex_app` tenía `SELECT`, `INSERT`, `UPDATE` y `DELETE` sobre ella, así que cualquier
conexión de la aplicación, de cualquier empresa, podía leer las direcciones de todos los
visitantes, reescribirlas o borrarlas. La aplicación solo escribe la lista: la escribe
`LegalService.joinWaitlist` (`legal.service.ts:56-74` en `01b6b1c9`) y no la lee en ningún sitio.

La prueba `market-waitlist-row-security`, contra el esquema anterior a la migración y como
`virtex_app`:

```
-   "read": 0,          +   "read": 1,
-   "removed": "refused", +   "removed": "removed",
-   "written": "refused", +   "written": "written",
```

### La solución

La tabla pasa a `SCOPED_TABLES`, con `ENABLE` y `FORCE ROW LEVEL SECURITY`.

- **Una función.** `market_waitlist_join(visitor_address, visitor_country, visitor_language,
  visitor_ip)` apunta al visitante para su país, o renueva su idioma y su dirección si vuelve a
  pedirlo. Devuelve `void`, así que no dice si la fila ya existía, ni nada de quién más lo pidió.
  - Comprueba lo que recibe (error `22023`): una dirección de 3 a 254 caracteres con una `@` que no
    esté al principio, un país de dos mayúsculas y un idioma de 5 caracteres como mucho.
  - Guarda solo 64 caracteres de la dirección IP, como hacía el servicio.
  - Es `SECURITY DEFINER` con `search_path = pg_catalog, pg_temp`. Se le retira a `PUBLIC` y se
    concede a `virtex_app`.
- **Su dueño.** `virtex_market_waitlist` es `NOLOGIN` y `NOBYPASSRLS`, y la política
  `market_waitlist_join` está dirigida a él. Sus permisos son exactos:
  - `INSERT` de las cuatro columnas que da el visitante;
  - `UPDATE` de las tres que se renuevan (`language`, `ip_address`, `updated_at`);
  - `SELECT` solo de las dos con las que se decide el conflicto (`email`, `country_code`);
  - ni `DELETE` ni `TRUNCATE`.

  La renovación toma los argumentos de la función, no `EXCLUDED`. Leer `EXCLUDED.language`
  pide `SELECT` sobre esa columna, y se comprobó en PostgreSQL: con `EXCLUDED` y sin ese permiso,
  el `ON CONFLICT DO UPDATE` falla con `permission denied for table market_waitlist`.
- **La aplicación.** `LegalService` ya no tiene repositorio: llama a la función por la unidad de
  trabajo, y `LegalModule` ya no registra la entidad. La entidad se queda para la fuente de datos
  de las migraciones.
- **Las conexiones de esta versión** no tienen política: no leen ni cambian ninguna fila, un
  `INSERT` directo se rechaza y `DELETE` ya no se concede.

### La versión anterior

La versión anterior (`de0f62de`) escribe la lista con su propio upsert, como `virtex_app` y sin
nadie estampado. `previous_version_sessions` la admite solo a ella, por
`virtex_session_declares_person()`. Conserva `INSERT`, `UPDATE` y `SELECT`: el upsert de TypeORM
los necesita, y el `SELECT` es por su `RETURNING`. Se le retira el `DELETE`, que no usa.

La versión siguiente retira la política y esos tres permisos (`tools/db/awaiting-removal.json`).

### Evidencia

- `market-waitlist-row-security`, 5 pruebas en PostgreSQL real como `virtex_app`:
  - sin camino directo: no lee, no reescribe, no borra, no inserta;
  - un visitante por país, y al volver se renuevan su idioma y su dirección;
  - las validaciones y el recorte a 64 caracteres;
  - el servicio real apunta al visitante por la función;
  - los permisos exactos del dueño.

  Contra el esquema anterior fallan las 5, cada una por lo que prueba.
- `previous-version-sessions`: el upsert de la versión anterior, tal como lo envía su query
  builder, apunta y renueva al visitante sobre este esquema. Las conexiones de esta versión no lo
  ven. `market_waitlist` entra en la lista de tablas que admiten a la versión anterior.
- `verify:rls-runtime`: 5 comprobaciones nuevas, 106 en total, con el servicio real.
  - Apunta a un visitante sin nadie autenticado.
  - Sin nadie autenticado no se lee, y una empresa tampoco la lee.
  - Nadie la escribe ni la borra directamente.
- `verify:rls`: 20 tablas con políticas propias. Quedan 7 de identidad o tenencia.
- `verify:previous-version` con de0f62de sobre este esquema: los 10 pasos pasan.
- Ida y vuelta de la migración, sin la clave aleatoria `\restrict` de `pg_dump`:
  - antes `7ce4d5ead038d2da`, `down` `7ce4d5ead038d2da`;
  - `up` `0c60b6b3b4c18324`, `up` otra vez `0c60b6b3b4c18324`.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos.** La migración no cambia ni borra ninguna fila.
- **Versión anterior.** Sigue apuntando visitantes con su upsert; solo pierde un `DELETE` que no
  usa.
- **Recuperación.** Se revierte la imagen, no el esquema. El `down`:
  - quita las tres políticas (la de la versión anterior, la del dueño de la función y la del
    dueño del esquema) y la función;
  - desactiva RLS y devuelve el `DELETE` a `virtex_app`;
  - retira los permisos de `virtex_market_waitlist`. El rol se queda, como los demás roles de
    función: es de todo el clúster.

## 5e-9 · Las altas en curso (`pending_registrations`)

Migración `1790202100000-PendingRegistrationRowSecurity`.

### El problema, con evidencia

Una fila es un alta que espera su pago. Guarda:

- el nombre, el correo y el teléfono de quien se registra;
- el hash argon2 de la contraseña que eligió;
- la identidad fiscal y la dirección de su empresa;
- lo que aceptó.

Todavía no es de ninguna empresa ni de ninguna persona del producto. La tabla no tenía RLS y
`virtex_app` tenía `SELECT`, `INSERT`, `UPDATE` y `DELETE`. Medido contra el esquema anterior como
`virtex_app`:

```
-   "read": 0,          +   "read": 22,
-   "removed": 0,       +   "removed": 1,
-   "rewritten": 0,     +   "rewritten": 1,
-   "written": "refused", +   "written": "written",
```

Cualquier conexión de cualquier empresa leía las 22 altas de la base de pruebas, con sus hashes,
las reescribía o las borraba.

Al estudiarla apareció un defecto de dinero, **F-16** (`soluciones-fragiles.md`):

- el webhook y la confirmación del navegador completan la misma alta a la vez;
- la que perdía la carrera cancelaba y reembolsaba la suscripción que la otra acababa de ligar a la
  empresa nueva;
- 3 veces de 3, medido con la aplicación entera.

### La solución

La tabla pasa a `SCOPED_TABLES`, con `ENABLE` y `FORCE ROW LEVEL SECURITY`. Un alta se alcanza por
su id, un uuid que solo tienen quien se registra (la cookie de la transacción) y el proveedor de pago
(los metadatos del checkout). Hay seis funciones, de `virtex_pending_registrations`, que es
`NOLOGIN` y `NOBYPASSRLS`:

| Función | Qué hace |
|---|---|
| `pending_registration_open(applicant, ttl_seconds)` | Abre un alta con los campos del solicitante y ningún otro. El estado es siempre `pending` y la vigencia va de un minuto a una semana. Devuelve el id y cuándo caduca. |
| `pending_registration_attach_checkout(registration, checkout_session)` | Anota el checkout de un alta que espera su pago. Cualquier otra se rechaza (`P0002`). |
| `pending_registration_claim(registration)` | El alta, bloqueada hasta que termina la transacción que la pide. |
| `pending_registration_complete(registration, organization)` | Pasa a `completed`, con la empresa que produjo, un alta que espera su pago. Solo una vez. |
| `pending_registration_fail(registration, reason, subscription)` | Registra el fallo de un alta pagada y dice qué queda por deshacer: `recorded`, `settled`, `already_failed` o `absent`. |
| `pending_registrations_purge()` | Borra lo que ya no sirve (pendientes caducadas; completadas hace más de un día) y cuenta las fallidas, que nunca se borran. |

- **Permisos del dueño, exactos:**
  - `INSERT` de los 24 campos del solicitante y de `expires_at`; nunca el id, el estado ni la empresa;
  - `UPDATE` de las cinco columnas que cambian con el estado;
  - `SELECT` y `DELETE` sobre la tabla;
  - `SELECT` de `external_subscription_id` en `control_plane.subscriptions`, para no reembolsar una
    suscripción que ya tiene empresa.
- **Su política** (`pending_registrations_steward`) admite solo los tres estados por los que pasa
  un alta.
- **La aplicación.** `PendingRegistrationStore` es la única puerta a la tabla.
  - `TenantOnboardingService`, el barrido horario y las herramientas de verificación pasan por él.
  - El módulo ya no registra el repositorio.
  - `claim` se niega a correr fuera de una transacción, porque fuera no bloquearía nada.
- **F-16, corregido de raíz:**
  - la materialización reclama el alta con bloqueo, así que la segunda llamada espera y devuelve la
    misma persona;
  - la compensación solo reembolsa y avisa cuando la función dice que hay algo que deshacer;
  - un alta fallida no se vuelve a materializar;
  - si el fallo no se puede registrar, no se reembolsa;
  - el webhook confirma un alta ya resuelta (`RegistrationAlreadySettledError`) en vez de reintentar.
- **Dos mensajes nuevos**, en los tres idiomas: `auth.registration_already_completed` y
  `auth.registration_already_failed`.
- **`probe-cleanup`** ya no lee las altas: encuentra las empresas de sondeo por sus miembros, sean o
  no su casa.
- Las conexiones de esta versión no tienen política propia en la tabla.

### La versión anterior

La versión anterior (`de0f62de`) abre, paga y barre altas con su repositorio, sin nadie estampado.
`previous_version_sessions` la admite solo a ella, y `virtex_app` conserva sus cuatro permisos sobre
la tabla. Conserva también su propia carrera (F-16): lee el alta sin bloquearla. Mientras convivan
las dos versiones, dos finalizaciones de la misma alta pueden competir si una es de la versión
anterior; esta versión sola no compite. La versión siguiente retira la política y los permisos
(`tools/db/awaiting-removal.json`).

### Evidencia

- `pending-registration-row-security`, 7 pruebas en PostgreSQL real como `virtex_app`:
  - sin camino directo: no lee, no reescribe, no borra, no inserta;
  - abrir con los campos del solicitante y rechazar cualquier otro, la vigencia, un objeto que no lo
    es, un campo obligatorio que falta;
  - anotar el checkout solo de un alta que espera su pago;
  - el bloqueo: la segunda reclamación espera (`55P03` con `lock_timeout`) y, tras confirmar la
    primera, ve la empresa; completarla otra vez se rechaza;
  - los cuatro desenlaces de un fallo;
  - la purga;
  - los permisos exactos del dueño.

  Contra el esquema anterior fallan las 7.
- `tenant-onboarding.service.spec`: 25 pruebas, 6 de ellas nuevas sobre F-16.
- `previous-version-sessions`: el repositorio de la versión anterior abre un alta, anota su
  checkout, la completa y barre una caducada sobre este esquema. Las conexiones de esta versión no la
  ven.
- `verify:rls-runtime`, sección 28: 9 comprobaciones con el almacén y el barrido reales.
- `verify:provisioning` (CI): dos finalizaciones simultáneas devuelven la misma persona y producen
  una empresa.
- La carrera, medida con la aplicación entera antes y después: 3 de 3 reembolsaban, y ahora 3 de 3
  devuelven la cuenta sin reembolsar ni avisar.

Estado: I · P · PG. Pendientes: CI y despliegue.

### Despliegue

- **Datos.** La migración no cambia ni borra ninguna fila.
- **Versión anterior.** Sigue abriendo, pagando y barriendo altas con su repositorio
  (`previous_version_sessions`) y conserva sus cuatro permisos sobre la tabla.
- **Recuperación.** Se revierte la imagen, no el esquema. El `down`:
  - quita las tres políticas y las seis funciones;
  - desactiva RLS;
  - retira los permisos de `virtex_pending_registrations` en las dos tablas y en los dos esquemas.
    El rol se queda, como los demás roles de función: es de todo el clúster.

## 5f · Contracción: lo que se conservaba para la versión anterior

Migración `1790202200000-RetirePreviousVersionSessions`. Es la primera de la contracción.

### Por qué ahora

Cada tabla de 5c a 5e conservó `previous_version_sessions` para poder arrancar `de0f62de` sobre este
esquema tras un release malo. Ese commit nunca se publicó:

- no hay etiqueta `v*`;
- `release.yml` solo publica imágenes desde una;
- el responsable del producto confirma que el software no está en producción.

No hay imagen a la que volver. Lo conservado solo dejaba superficie, y una de ellas era una puerta:
**F-17**. Un `SET LOCAL app.declares_person = off` en una conexión de esta versión leía y escribía
todas las filas de las dieciséis tablas. Medido: 433 filas de `user_security` con 65 hashes de
contraseña, 414 tokens de renovación, 440 personas y 10 838 eventos de auditoría.

### Qué se retira

- **Las políticas.** Las dieciséis `previous_version_sessions` y `virtex_session_declares_person()`.
- **La declaración.** `app.declares_person` de todas las conexiones (session-declarations.ts,
  borrado), y su comprobación al arrancar en `TenantIsolationCheck`.
- **La excepción del disparador.** `user_home_moves_by_leaving` aplica a toda conexión: la casa solo
  se mueve al salir de ella (`membership_leave`).
- **Los permisos sin política**, en diez tablas. Son los que ninguna política de esta versión usa,
  medidos sobre el esquema migrado. La lista está en la migración.
- **La clasificación.** El campo `previousVersion` de `SCOPED_TABLES`, y las dieciséis entradas de
  `tools/db/awaiting-removal.json`.
- **Las pruebas de la versión anterior.** previous-version-sessions.spec.ts y el caso de la
  versión anterior en `legal-acceptance-row-security`.
- **`verify:previous-version`** se mide contra la última versión publicada (una etiqueta `v*`), y
  sin ninguna lo dice y no comprueba nada.

Los objetos de esquema de la reversión de imagen (#36) se retiran en las migraciones siguientes,
una por objeto (abajo). `awaiting-removal.json` lista los que quedan.

### Regla general nueva

`verify:rls` exige que todo permiso de `virtex_app` en una tabla con RLS lo use alguna política
suya. `virtex_app` recibe los cuatro permisos en toda tabla nueva por omisión
(`ALTER DEFAULT PRIVILEGES`), así que cada migración que protege una tabla retira los que sus
políticas no usan. Antes de esta migración la regla encontraba diez tablas.

### Evidencia

- `session-settings-open-nothing.integration.spec.ts`, 3 pruebas como `virtex_app`. Contra el
  esquema anterior fallan las tres, y con la migración pasan.
- `verify:rls` con la regla nueva, y el resto de verificadores de dueño y como `virtex_app`.
- La ida y vuelta de la migración: el mismo esquema. Solo cambia el orden de dos entradas de ACL con
  los mismos permisos.

Estado: I · P · PG. Pendiente: CI.

### El método de costo y las aprobaciones

**`1790202300000-RetireCostingMethodColumn`** retira `products."costingMethod"`, su restricción y su
tipo. Esta versión solo calcula el promedio ponderado (`1790133800000-OneCostingMethod`): la columna
la leía solo la versión anterior. `inventory-posting.spec.ts` comprueba que no quede ninguna
columna de costeo en `products`.

**`1790202400000-ApprovalsOnlyOnTheEngine`** deja una sola fuente de verdad por solicitud: su
ejecución en el motor de procesos (ADR-0031). Se retiran:

- el cursor `approval_requests."currentStep"`;
- la tabla `approval_step_actions`, con sus políticas y su tipo;
- el disparador que desligaba una ejecución cuando la versión anterior decidía un paso;
- el índice de las solicitudes sin ejecución.

Antes de retirarlos, la migración da su ejecución a toda solicitud que aún no la tenga, con la
conversión de `ApprovalsRunOnTheWorkflowEngine1790133900000`. Si alguna no se puede decidir (su
política se quedó sin pasos), se detiene y la nombra: un documento necesita una decisión de alguien,
no una suposición. Después `instance_id` pasa a NOT NULL.

En el código se retiran:

- la entidad `ApprovalStepAction`;
- `WorkflowsService.adopt` y sus cuatro llamadas;
- las dos escrituras de la copia.

El paso que devuelven `pendingFor`, `approve` y `reject` sale de la ejecución, en el tipo
`ApprovalRequestState`. El cliente web no lo lee de estos endpoints.

**Hallazgo al probarla.** La conversión escribe `instance_id`, y el guardián de mismo inquilino de
`approval_requests` es un disparador de restricción diferido (`AFTER INSERT OR UPDATE OF
instance_id … DEFERRABLE INITIALLY DEFERRED`). PostgreSQL no altera una tabla con eventos de
disparador pendientes. Sobre una base con solicitudes sin ejecución, la migración habría fallado
con «cannot DROP TABLE … because it has pending trigger events». La ida y vuelta sobre las bases de
prueba no lo veía, porque no tenían ninguna. Ahora `SET CONSTRAINTS ALL IMMEDIATE` ejecuta esas
comprobaciones antes de mover el esquema. Es el patrón que ya usan cuatro migraciones del
repositorio.

**Evidencia.**

- `workflows/approvals-only-on-the-engine.migration.spec.ts`, 4 pruebas en una base propia,
  migrada hasta justo antes:
  - una solicitud que nadie puede decidir detiene la migración, que la nombra y no cambia nada;
  - una solicitud sin ejecución recibe la suya, con la decisión ya tomada;
  - el down reconstruye el cursor y las decisiones desde la ejecución;
  - un segundo up no convierte nada dos veces.
- `approval-flow.spec.ts`: no queda copia, y el paso se responde desde la ejecución.
- La ida y vuelta de las dos migraciones en `virtex_test`. Solo cambia la posición de
  `currentStep`, que vuelve como última columna de `approval_requests`.
- Las 41 suites que tocan aprobaciones, costeo o inventario, en PostgreSQL real: 579 de 580 pruebas. La que falta es la de notificaciones, que esperaba el permiso retirado en 5f; pasa desde `4b10f68b`.

Estado: I · P · PG. Pendiente: CI.

### La numeración

**`1790202500000-NumberingOnlyOnTheSeries`** deja la serie como único camino a un número
(ADR-0032). Se retiran:

- las vistas `document_sequences` y `journal_entry_sequences`, con sus disparadores INSTEAD OF;
- el disparador que daba a cada contador sus dos claves, y el que abría el contador del período 0;
- la segunda clave `legacy_scope_id` y su índice único;
- `document_sequences_type_enum`, que solo usaba la vista.

Ningún número cambia. El down vuelve a poner la capa con la misma función que la instaló, ahora en
`migrations/support/previous-version-numbering-1790140100000.ts`: TypeORM toma por migración toda
función que exporte un archivo de `migrations/`. Antes devuelve a cada contador la clave que el
disparador le habría dado.

**F-18**, encontrado al quitar el disparador. Cambiar el siguiente número de una serie mientras se
numera su primer documento del año producía un interbloqueo, con la capa o sin ella. Cambiar la
serie y numerar tomaban los bloqueos en orden contrario. Ahora la serie se bloquea con
`FOR NO KEY UPDATE`, y el contador se abre con arbitraje antes de bloquearlo
(`soluciones-fragiles.md`).

**Evidencia.**

- `numbering-only-on-the-series.migration.spec.ts`, 3 pruebas en una base propia:
  - el up conserva cada contador;
  - el down devuelve a cada contador su clave, y las vistas leen los mismos números;
  - un segundo up deja los mismos contadores.
- `number-series.service.spec.ts`: 16 pruebas, la de F-18 incluida, con la capa y sin ella.
- La ida y vuelta en `virtex_probe` es exacta: el mismo esquema byte a byte.

Estado: I · P · PG. Pendiente: CI.

### La configuración

**`1790202600000-SettingsOnlyInTheirDomains`** deja cada regla solo en la tabla del dominio que la
posee (ARQ-03, ADR-0040). Se retiran de `organization_settings`:

- las 53 columnas que `1790140600000-DomainOwnedSettings` conservaba para la versión anterior;
- sus restricciones y la clave foránea de la cuenta de impuestos selectivos, con su guardia de
  misma empresa;
- `organization_settings_exchange_rate_type_enum`;
- los disparadores que mantenían iguales los dos lados, y sus funciones.

Ninguna configuración cambia: los disparadores mantenían cada valor igual al de su dominio, y esta
versión solo lee los dominios.

**F-19**, encontrado al retirarla. Una empresa nueva tenía la fila de cada dominio solo porque la rama
`INSERT` de esos disparadores la creaba. Sin ella, el modo de emisión de una empresa aprovisionada
después leía `null`. Ahora la abre un paso propio del paquete fiscal, `settings.domains`, a través del
registro de configuración: todo o nada, con los valores por defecto del esquema
(`soluciones-fragiles.md`).

El down vuelve a poner las columnas con su tipo, su valor por defecto, su NOT NULL, sus restricciones
y la clave foránea. Después, la misma función que instaló la copia copia cada valor desde su dominio
y vuelve a poner los disparadores (`migrations/support/previous-version-settings-1790140600000.ts`).
Cada CHECK se escribe como lo escribió la migración que lo creó: PostgreSQL guarda el análisis de ese
texto, y volver a analizar lo que imprime para una lista `IN` guarda otro, igual en significado y
distinto en el catálogo. Las columnas vuelven al final de la tabla.

La prueba de que borrar una cuenta limpia los valores por defecto que la nombraban, y de que una
empresa se va con los suyos, era parte de la prueba de la copia. Pasa a su dominio, contra
`account_defaults` (`account-defaults.references.spec.ts`).

**Evidencia.**

- `settings-only-in-their-domains.migration.spec.ts`, 3 pruebas en una base propia, cada paso en una
  transacción confirmada, como en un despliegue:
  - el up conserva cada fila de los nueve dominios y no deja nada de la copia;
  - el down devuelve las columnas con el valor de su dominio, sus restricciones y los disparadores;
  - un segundo up deja lo mismo.
- `domain-settings-provisioning.composition.spec.ts`, 3 pruebas de F-19, y `financial-audit.spec.ts`.
- La ida y vuelta en `virtex_probe` deja el mismo esquema, ordenado, que antes del up.

Estado: I · P · PG. Pendiente: CI.

### Los términos de pago

**`1790202700000-PaymentTermsOnlyOnTheTerms`** deja el término de pago como única fuente de un
vencimiento (ARQ-11, ADR-0035). Se retiran:

- `customers.payment_term_days`, `customers."paymentTerms"`, `suppliers.payment_term_days` y su
  restricción, y `organization_settings.default_payment_term_days`;
- los seis disparadores que los mantenían iguales a los términos, en las dos direcciones;
- las funciones con las reglas que aplicaban: leer los días de una frase, explicar una frase, los días
  de la última cuota, el nombre de un término y buscar o crear el término de unos días.

Se quedan `virtex_payment_term_is_whole`, la regla de los términos (sus cuotas suman el 100 %), y el
informe de las frases que la normalización no pudo leer. Ese informe ya solo lo alimentaba la
normalización, así que se revisa con lo legacy (L-14).

El down vuelve a poner las columnas y escribe en ellas lo que los disparadores guardaban:

- los días de cada parte, los de la última cuota de su término;
- la frase de un cliente, el nombre de su término;
- los días de la empresa, los de su término predeterminado.

Después instala otra vez las reglas y los disparadores con las mismas funciones, ahora en
`migrations/support/previous-version-terms-1790140400000.ts`.

**Evidencia.**

- `payment-terms-only-on-the-terms.migration.spec.ts`, 3 pruebas en una base propia, cada paso en una
  transacción confirmada:
  - el up deja a cada parte en su término y no deja nada de la capa;
  - el down devuelve los días, la frase y los días de la empresa desde los términos, y la capa vuelve a
    llevar a una parte al término de los días que escribe;
  - un segundo up deja lo mismo.
- previous-version-terms.spec.ts se retira con la capa.
- La ida y vuelta en `virtex_probe` deja el mismo esquema, ordenado, que antes del up.

Estado: I · P · PG. Pendiente: CI.

### Los permisos de compras

**`1790202800000-ProcurementManageRetired`** deja que un rol guarde los permisos que tiene
(ARQ-10, ADR-0034). La división conservaba `procurement:manage` guardado en los roles con los seis
permisos de compras, la palabra que comprobaba la versión anterior. La aplicación la expandía en tres
sitios: el lector de la columna, la entidad y el comparador (`PERMISSION_ALIASES`).

La migración escribe cada rol que la guardaba como los seis, donde estaba la palabra:

- un permiso que el rol ya tenía conserva su primer lugar;
- un hueco entre dos comas no es un permiso.

Después retira el disparador que los guardaba juntos. En `virtex_test` y `virtex_compat` ningún rol
tenía la palabra. Las claves API no pueden tenerla: sus permisos se limitan a los seis de la API
pública. Los informes de IA tampoco: los suyos salen de constantes.

El código pierde el alias y la expansión. `readStoredPermissions` solo lee la lista: cada nombre una
vez, en su orden. La palabra no concede nada a quien la lleve. El down vuelve a guardarlos juntos con
el mismo disparador, ahora en `migrations/support/previous-version-permissions-1790140300000.ts`.

**Evidencia.**

- `procurement-manage-retired.migration.spec.ts`, 3 pruebas en una base propia, cada paso en una
  transacción confirmada:
  - el up escribe los seis en el lugar de la palabra, una vez cada uno, también junto a uno que ya
    tenía y con un hueco escrito sin pasar por el disparador;
  - la entidad lee lo guardado, y escribir los seis los deja como seis;
  - el down los junta otra vez y el disparador vuelve a hacerlo;
  - un segundo up deja lo mismo.
- `stored-permissions.spec.ts`, antes de los alias: la palabra no está en el vocabulario y no
  concede ninguno de los seis.
- `split-procurement-manage.migration.spec.ts` compara sus seis con los del vocabulario.
- La ida y vuelta en `virtex_probe` deja el mismo esquema, ordenado, que antes del up.

Estado: I · P · PG. Pendiente: CI.

### La vista analítica

**`1790202900000-AnalyticViewRetired`** deja el cubo analítico en `analytical_ledger_facts` y nada
más (AUDIT-003, ADR-0042). `analytical_report_data` era el nombre que consultaban los informes de la
versión anterior, con las dimensiones como columnas. Se conservó como una vista simple sobre los
hechos, con la seguridad de fila de quien la lee (`security_invoker`). Nada de esta versión la lee.

El down la vuelve a poner sobre los hechos, con una columna por cada dimensión de la instalación,
las que le habría dado una reconstrucción de la vista vieja. Una columna cuya dimensión se borró
entretanto no vuelve: la reconstrucción vieja también la habría quitado.

**Evidencia.**

- `analytic-view-retired.migration.spec.ts`, 3 pruebas en una base propia, cada paso en una
  transacción confirmada:
  - el up deja los hechos como estaban y ninguna vista los lee;
  - el down devuelve la vista con `security_invoker`, la columna de la dimensión, los hechos y la
    lectura para `virtex_app`;
  - un segundo up deja lo mismo.
- `analytical-ledger-facts.spec.ts`: la prueba que leía la vista como inquilino pasa a una garantía
  más fuerte, que ninguna vista, materializada o no, lee los hechos. Una vista corre como su dueño
  si no dice otra cosa, y al dueño no lo ata la seguridad de fila.
- La ida y vuelta en `virtex_probe` deja el mismo esquema, ordenado, que antes del up.

Estado: I · P · PG. Pendiente: CI.

### El rastro de filas

**`1790203000000-RowChangesInTheAuditSchema`** cierra la contracción (AUDIT-010, ADR-0044, ADR-0043).
El rastro nació en `public`, como `audit_row_changes`. Su lectura de empresa, y la de
`organization_people`, se llamaban `tenant_isolation`. Las dos cosas eran para que la versión
anterior arrancara: no arrancaba con una tabla en un esquema que no declaraba, y reconocía una tabla
de empresa por ese nombre.

- La tabla pasa a `audit.row_changes`, junto a su captura, con su secuencia, clave, CHECK e índices
  renombrados. Es un cambio del catálogo: no reescribe ninguna fila.
- Las dos lecturas pasan a llamarse `row_changes_company_read` y `organization_people_company_read`.
  La clasificación pierde `companyReadNamedTenantIsolation`. `tenant_isolation` vuelve a ser solo la
  política genérica de una tabla de empresa, y `verify:rls` comprueba que ninguna tabla con políticas
  propias la lleva.
- Las dos funciones que escriben el rastro se reemplazan para escribir en el nombre nuevo. PL/pgSQL
  guarda el cuerpo como se escribió, así que un cambio de nombre no lo alcanza. Su texto sale de
  `migrations/support/row-change-capture-1790200300000.ts`, y es el mismo carácter a carácter
  que el de `1790200300000` salvo la tabla. Se comprobó comparando las dos cadenas.
- `virtex_app` recibe USAGE en `audit` para nombrar el rastro, sobre el que ya tenía SELECT. No
  tiene CREATE en el esquema ni EXECUTE sobre ninguna de sus funciones.

Con esto `tools/db/awaiting-removal.json` queda vacío. `verify:previous-version` sigue en CI: compara
con la última versión publicada (una etiqueta `vX.Y.Z`), y sin ninguna no comprueba nada.

**Evidencia.**

- `row-change-audit.integration.spec.ts`, sobre `audit.row_changes`, con una comprobación nueva:
  `virtex_app` nombra el esquema y nada más (USAGE sí; CREATE no; EXECUTE sobre 0 funciones).
- `tenant-deletion.spec.ts`: la prueba de que toda tabla de empresa se va con su empresa miraba
  solo `public`, y su comentario lo admitía. Ahora mira todos los esquemas de
  `APPLICATION_SCHEMAS` y exige que cada exención siga existiendo.
- `tenant-table-classification.spec.ts`: una tabla con políticas propias que lleva
  `tenant_isolation` se denuncia aunque solo lea.
- `verify:rls`, `verify:rls-runtime` y `verify:invoicing` sobre el nombre nuevo.
- La ida y vuelta en `virtex_probe` deja el mismo esquema, ordenado, que antes del up.

Estado: I · P · PG. Pendiente: CI.

## Crear una filial: la transacción de la matriz sigue siendo de la matriz

Lo destapó `verify:group-operations` cuando se ejecutó de verdad como `virtex_app`: crear una
filial por la API devolvía 500.

```
QueryFailedError: new row violates row-level security policy for table "organization_subsidiaries"
    at async OrganizationsController.createSubsidiary (organizations.controller.ts:196)
```

`OrganizationsService.create` hacía `stampTenantOnTransaction(m, savedOrg.id)` y dejaba la
transacción del llamador actuando como la empresa creada hasta el final. En el alta no se notaba:
su transacción no tenía empresa. En `createSubsidiary`, la transacción de la matriz pasaba a ser la
de la filial, y el enlace, que según su política (5b) solo escribe la matriz, se rechazaba. Como
dueño no se veía, porque el dueño salta RLS.

- `create` escribe los segmentos del catálogo dentro de `actAsTenantWithin`, y devuelve la
  transacción como estaba.
- `createSubsidiary` aprovisiona la filial dentro de `actAsTenantWithin`: suscripción, paquete
  fiscal, pertenencia y roles. Después escribe el enlace como la matriz.
- El alta reclama su propia transacción para la empresa que crea con `actAsCreatedTenant`. La
  primitiva se niega si la transacción ya actúa por una empresa, que es justo el caso de la filial.
- `act-as-created-tenant.integration.spec.ts`, como `virtex_app`, 4 pruebas:
  - la transacción del alta pasa a ser de la empresa nueva, y ninguna otra;
  - se rechaza una transacción que ya actúa por otra empresa, y lo que no es una transacción;
  - la filial se escribe como ella y el enlace como la matriz, en la misma transacción;
  - el enlace escrito como la filial, lo que pasaba antes, da 42501.

## Las herramientas de verificación como `virtex_app`

CI ejecuta una docena de verificadores dos veces: como dueño y como `virtex_app`. Tres defectos
hacían que, como `virtex_app`, fallaran o probaran otra cosa:

- **Leer como la empresa leía sin empresa.** `qaCompanySession().query` y otros cinco sitios
  hacían `runAsTenantJob(ds, empresa, () => ds.query(...))`. Desde la Fase 4, `DataSource.query`
  toma una conexión del pool sin empresa; solo `TenantUnitOfWork` usa la de la unidad
  (`tenant-unit-of-work.ts:96`). Como dueño se ve todo y la comprobación pasa por la razón
  equivocada. Como `virtex_app` no se ve nada. Medido: `verify:books-language` como `virtex_app`
  terminaba en `TypeError: Cannot read properties of undefined (reading 'id')`
  (`books-language.ts:147`), porque el diario GENERAL de la propia empresa no aparecía.
- **Escribir los fixtures de un miembro sin empresa.** `qaMemberSession` escribía el rol, la
  pertenencia y la asignación sin empresa. Desde 5d-3, `user_organizations` lo rechaza: «new row
  violates row-level security policy». Desde 5d-6 también lo rechazan `roles` y `user_roles`.
- **Dar un rol de plataforma como la aplicación.** `qaCompanySession({ platformRoles })` lo daba con
  la conexión de la aplicación, que `user_roles` rechaza.

La corrección:

- `asCompany(app, empresa, (db) => …)` (`tools/verify/support/as-company.ts`) es la única forma en
  que una herramienta actúa como empresa. Corre en una unidad de trabajo propia
  (`TenantUnitOfWork.run`) y da al trabajo el manager de la unidad, que es el de su conexión.
- `verify:data-access` rechaza `runAsTenantJob` bajo `tools/`, sin línea base. Se comprobó que
  falla si se reintroduce.
- Los fixtures de un miembro los escribe su empresa.
- El rol de plataforma lo da el operador (`tools/verify/support/operator-connection.ts`, extraído
  de `verify:control-plane-access`). El paso de CI de `verify:exchange-rates` como `virtex_app`
  recibe al operador, como ya lo recibía `verify:control-plane-access`.
- Las lecturas sueltas que quedaban, cada una como quien tiene derecho a verla:
  - en `verify:exchange-rates`, el evento del feed. No tiene empresa, así que lo lee su autor, el
    operador (`asPerson`, `audit_logs_own_reads`);
  - en `verify:stored-pictures`, la pertenencia y la propia fila, como la empresa;
  - en `verify:group-operations`, el movimiento intercompañía, como su emisor.
- Destaparon dos defectos de producto, corregidos aparte: crear una filial devolvía 500 («Crear una
  filial», más arriba), y una empresa argentina nueva quedaba sin ajuste por inflación (ADR-0040,
  «Consecuencias»).

## Reversión: la versión anterior sobre estas políticas

Un release malo se deshace arrancando la imagen anterior sobre el esquema que dejó este
(docs/operacion/releases-y-reversion.md). `verify:previous-version` arranca la versión anterior en
modo desarrollo y como superusuario, así que no veía ni la seguridad por fila ni lo que su arranque
hace en producción. Se midió con el código de la versión anterior (de0f62de), conectado como
`virtex_app`. Primero sobre su propio esquema, como control; después sobre el de esta versión.

| Qué hace la versión anterior | Su esquema | Este esquema, antes | Ahora |
|---|---|---|---|
| Arrancar en producción (`TenantIsolationCheck`, `NODE_ENV=production`) | arranca | **aborta**: «tabla en un esquema que la aplicación no declara: audit.row_changes» | arranca |
| Registrar LOGIN, LOGIN_FAILED y REFRESH (sin empresa) | 3 filas | 0: `new row violates row-level security policy for table "audit_logs"` | 3 filas |
| Listar las empresas de una persona con dos | 2 | 1 | 2 |
| Cambiar a la segunda empresa | 200 | 403 `organizations.you_do_not_have_access_organization` | 200 |
| Bandeja: aviso de la empresa y aviso personal | los 2 | `[]` | los 2 |
| Registrar un navegador para push | 200, 1 fila | 500 (42501) | 200, 1 fila |
| Retirar de una empresa a alguien que sigue en otra (sus sentencias, en PostgreSQL) | conserva la identidad | **borra la identidad**: el recuento de pertenencias da 0 | conserva la identidad |
| Alta de empresa: términos de pago | — | solo NET00 y sin término por defecto | NET00 (por defecto), NET15, NET30, NET60 |

### La causa, y por qué la corrección no abre nada a esta versión

- **El arranque.** La versión anterior aborta en producción ante una tabla en un esquema que no
  declara. `audit.row_changes` pasa a `public.audit_row_changes` (ver 5c-2). Su lectura se llama
  `tenant_isolation`, solo `FOR SELECT`, que es como la versión anterior reconoce una tabla de
  empresa. Los privilegios que `public` da por defecto se revocan en la misma migración.
- **Las tablas de persona.** La versión anterior nunca estampa `app.current_user_id`. Para
  las políticas de 5c y 5d, una persona vacía es «nadie», así que le cerraban todo. Ahora cada
  conexión de esta versión declara al abrirse que siempre declara a su persona: `app.declares_person=on`,
  como parámetro de arranque, que `RESET` y `DISCARD ALL` conservan (session-declarations.ts). La
  política `previous_version_sessions`, solo para `virtex_app` y solo en esas tablas (siete con 5d-6), da a
  una conexión que no lo declara lo que le daba su propio esquema, en el que no tenían RLS.
  - Una conexión de esta versión siempre lo declara, así que la política no le abre nada.
  - Si la declaración se perdiera (un intermediario que descarte los parámetros de arranque), esta
    versión no arranca: `TenantIsolationCheck` lo comprueba en todos los entornos, sin tolerancia
    de desarrollo.
  - En el resto de tablas la versión anterior sigue bajo el aislamiento por empresa.
- **La clasificación.** Una tabla con políticas propias ya no admite ninguna política que no
  declare, `tenant_isolation` incluida. Las de la versión anterior se declaran aparte
  (`previousVersion`), con a quién admiten.
- **Términos de pago.** El alta de la versión anterior pone a «Consumidor final» en el término de
  contado antes de confirmar. El trigger diferido tomaba «tiene términos» por «está aprovisionada».
  Ahora mira lo que el aprovisionamiento deja siempre, un término por defecto.

### Evidencia

| Comprobación | Estado | Evidencia |
|---|---|---|
| La versión anterior arranca en producción como `virtex_app` | PG | `tools/verify/previous-version/boot-gate.ts`, que `verify:previous-version` ejecuta dentro del árbol de la versión anterior |
| Su contrato de autenticación como `virtex_app` | PG | `verify:auth-contract` de la versión anterior, en `verify:previous-version` |
| Sus sentencias sobre las siete tablas, y que esta versión sigue estricta | PG | shared/tenancy/previous-version-sessions.spec.ts (10). Sin las cuatro políticas de 5c y 5d-1 a 5d-3 fallaban 6 de 8; sin la de 5d-4, la lista de invitaciones del destinatario sale vacía; sin las de 5d-6, su principal sale sin roles |
| La declaración llega y sobrevive a `RESET` y `DISCARD ALL` | PG | «tells this version's connections from the previous version's…» |
| Sin la declaración, esta versión no arranca | I | `tenant-isolation.check.spec.ts`, en producción y en desarrollo |
| Alta de empresa de la versión anterior | PG | previous-version-terms.spec.ts, retirada en 5f con la capa: «still gives them when the previous version's signup has already put a customer on a term» |
| La medición HTTP de la tabla de arriba | PG | Contrato de autenticación de la versión anterior ampliado con la segunda empresa, la bandeja y el push, contra su esquema y contra este |

La versión siguiente retira `previous_version_sessions` y `virtex_session_declares_person()`
(tools/db/awaiting-removal.json), y con ellas las entradas `previousVersion` de la clasificación.

> **Retirado en 5f** (`RetirePreviousVersionSessions1790202200000`). La versión anterior nunca se
> publicó, y la declaración tenía un defecto: un `SET` en una conexión de esta versión la convertía
> en la versión anterior (F-17). Las pruebas citadas arriba describen el estado de entonces. La
> declaración, su comprobación al arrancar y previous-version-sessions.spec.ts ya no existen.

## Fronteras entre módulos: las regresiones de las fases 2 a 5, corregidas

`verify:boundaries` fallaba: 779 violaciones frente a una línea base de 761, con 14 pares peor que
antes. Las 18 de más venían de esta remediación, no de código anterior, y se corrigieron sin subir
la línea base: quedan 723, y la línea base baja a esa cifra.

| Arista | Causa | Corrección | Estado |
|---|---|---|---|
| contabilidad y configuración → plataforma, `cross-module-transaction` (7 + 2) | Los cierres de período y de año, la fusión de cuentas, los asientos y las aprobaciones entregaban su `EntityManager` a `AuditTrailService.recordWithManager`: una transacción compartida con el interior de otro módulo. La fusión era nueva (5c-1). | Las nueve escriben por `ChangeAuditPort.recordChangesWithin` (`contracts/audit`), el contrato que ya existía para eso; `recordWithManager` se retira. El rastro sigue en la misma transacción y su fallo sigue haciendo fallar el cambio. | I · P · PG |
| identidad → plataforma, `cross-module-transaction` (1) | Falso positivo: la política de MFA escribe su propia tabla con un `EntitySettingsStore` de `shared/`. | La puerta lee la entidad del `new EntitySettingsStore(…, { entity })`. Si es del mismo módulo, no sale ninguna transacción. Si es de otro, se reporta contra el dueño de esa entidad. Si no se puede leer, cuenta como antes. También ve ahora los campos construidos sin anotación de tipo (`private readonly x = new T(…)`), que antes no veía. | I · P |
| plataforma → contabilidad, ventas, finanzas, compras e identidad, `:spec` (32) | `common/database/testing/company-settings.ts` importaba 9 entidades y 7 servicios de cinco dominios. | Encuentra las tablas de configuración en los metadatos de TypeORM: toda entidad que extiende `DomainSettingsEntity`, más `organization_settings` por su nombre. Rechaza un campo que no está en ninguna y, a diferencia de antes, también uno que está en dos. | I · P · PG |
| identidad → contabilidad, `:spec` (1) | La prueba de la pantalla de configuración necesita la configuración real de todos los dominios y el registro contable real. | Se mueve a la raíz de composición (`organization-settings-sections.composition.spec.ts`). La puerta declara esa raíz (`COMPOSITION_ROOT`): puede depender de todo, y un módulo que importe de ella es `forbidden-dependency`. Antes no se comprobaba. | I · P · PG |
| compras → contabilidad, `:spec` (1) | La importación de facturas de proveedor usaba la determinación de cuentas real. | Un doble del contrato que responde solo «la cuenta por pagar de esta empresa» y falla ante cualquier otra pregunta. La regla real de determinación se prueba en su propia suite. | I · P · PG |
| plataforma → contabilidad, ventas, identidad, `:spec` (6) | Las pruebas de la unidad de trabajo y del rastro importaban `Ledger`, `Dimension`, `Account`, `Invoice` y `Role`. | Nombran la tabla en lugar de importar la entidad (TypeORM resuelve el mismo metadato), o declaran sus propias clases `@Audited()`. Qué entidades reales se auditan lo sigue comprobando `audit-declarations.spec.ts`. | I · P · PG |

Evidencia (PostgreSQL 16 local, no CI):

- `verify:boundaries`: 723, sin regresiones. Las transacciones compartidas bajan de 48 a 38, por
  debajo de la meta de la fase 1 (40).
- `verify:boundaries:test`: 11 de 11, con una prueba nueva para cada regla.
- `tsc` de las specs: 0 errores.
- Regresión completa de la API: 430 de 430 suites, 5444 de 5444 pruebas.
- También pasan `verify:boot` (la inyección de `ChangeAuditPort`), `verify:architecture-docs`,
  `verify:app-role-suites`, `verify:data-access`, `verify:tenant-scope`, `verify:ledger`,
  `verify:journal-api`, `verify:fixed-assets`, `verify:purchasing` y `verify:group-operations`.

### Segunda ronda: las pruebas de compatibilidad de la reversión

Después de la integración de `main`, `verify:boundaries` volvió a fallar: 14 importaciones de más en
specs, en siete pares. Todas venían de pruebas añadidas para la reversión de imagen (36a a 36d), no
de código de producción. Se corrigieron sin tocar la línea base:

| Spec | Qué importaba | Corrección |
|---|---|---|
| `previous-version-settings` | Las entidades de configuración de identidad, contabilidad, plan de cuentas y cobros | Prueba la sincronización con todos los dominios a la vez: es una prueba de la aplicación compuesta y pasa a la raíz (previous-version-settings.composition.spec.ts, retirada en 5f con la copia que probaba). |
| `previous-version-numbering`, `previous-version-terms` | `Organization` y `Customer` | La empresa sale de la fábrica del arnés (`createTestOrganization`). El término que elige esta versión se escribe con SQL, que produce la misma sentencia. |
| `split-procurement-manage.migration`, `permission-aliases` | `Role` y `stored-permissions`, desde plataforma | Prueban datos y contratos de roles, así que pasan al módulo de roles. |

`verify:boundaries` vuelve a pasar sin regresiones, y las 36 pruebas de esas cinco specs pasan.

## Tablas que siguen sin política propia

Las 6 que quedan en `CROSS_TENANT_TABLES`, por tanda. Esta sección se actualiza a medida que
avanza la fase.

| Tanda | Tablas | Plan |
|---|---|---|
| C | ~~`audit_logs`~~ | Hecho en 5c-1. |
| D | ~~`notification`~~ (5d-1), ~~`push_subscription`~~ (5d-2), ~~`user_organizations`~~ (5d-3), ~~`organization_invitations`~~ (5d-4), ~~`legal_acceptances`~~ (5d-5), ~~`roles`~~, ~~`user_roles`~~ (5d-6) | Persona (`app.current_user_id`) o empresa (`app.current_organization`), según de quién sea la fila. |
| E | ~~`users`~~ (5e-7), ~~`user_security`~~ (5e-6), ~~`refresh_tokens`~~ (5e-3), ~~`passkeys`~~ (5e-1), ~~`verification_codes`~~ (5e-2), ~~`mcp_oauth_codes`~~ (5e-4), ~~`mcp_oauth_tokens`~~ (5e-5), ~~`pending_registrations`~~ (5e-9), ~~`market_waitlist`~~ (5e-8) | Se leen antes de la autenticación. Funciones de acceso acotadas y, después, la unidad de trabajo de la persona. |
| F | `organizations` y las cinco del plano de control | Directorio y plano de control: lectura para la aplicación y escritura solo mediante sus funciones. |
