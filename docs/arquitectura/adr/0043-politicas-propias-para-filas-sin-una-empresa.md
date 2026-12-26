# ADR-0043 · Las filas que no son de una sola empresa llevan políticas propias, y la conexión lleva a la persona

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** hallazgo AUDIT-008 de la auditoría de parches; [ADR-0041](0041-unidad-de-trabajo-explicita.md); migraciones `1790200000000-IntercompanyTransactionsRowSecurity`, `1790200100000-OrganizationSubsidiariesRowSecurity` y `1790200200000-AuditLogsRowSecurity`

## Contexto

La política `tenant_isolation` dice «esta fila es de una empresa». Veinticinco tablas no encajan en
esa frase y estaban clasificadas como `CROSS_TENANT_TABLES`, sin ninguna política:

- **Filas de dos empresas:** una operación intercompañía tiene emisor y receptor. Un enlace de
  grupo tiene matriz y subsidiaria.
- **Filas de una persona:** una notificación, una suscripción push, una pertenencia o una passkey
  pertenecen a una persona, que puede trabajar en varias empresas.
- **Filas que se leen antes de que haya empresa:** credenciales, tokens y códigos de un solo uso.
- **Filas que pueden no ser de ninguna empresa:** el rastro de auditoría registra también un inicio
  de sesión, un intento fallido o un cambio de plataforma.

La clasificación lo justificaba con frases como «toda consulta filtra por…». Era una promesa de
disciplina, no una garantía. Bastaba un `findOne({ id })` sin filtro para leer la financiación
intragrupo de otro cliente (IDOR).

El supuesto de fondo era falso: una fila de dos empresas o de una persona **sí admite** política.
Lo que faltaba era que la conexión llevara a la persona además de la empresa.

## Decisión

1. **La conexión lleva cinco claims, siempre los cinco.** Toda unidad de trabajo estampa estos
   ajustes de sesión:
   - `app.current_organization`: la empresa.
   - `app.current_user_id`: la persona.
   - `app.current_impersonator_id`: quien suplanta, si hay suplantación.
   - `app.current_origin`: el origen, por ejemplo `request POST /invoices/:id/issue` o `job`.
   - `app.current_api_key_id`: la clave de API con la que un programa envió la petición de la
     persona, si la hubo. Solo la leen los triggers de auditoría: `audit_logs` la nombra (R-16) y el
     registro del trigger del mismo cambio también. Ninguna política la lee: una clave actúa con los
     permisos de su persona, en la empresa de su persona.

   Un claim ausente se estampa vacío, nunca se deja como estaba. Al devolver la conexión,
   `returnTenantConnection` los reinicia en una sola ida y vuelta y los relee. Si sobrevive
   alguno, la conexión se destruye. Un id de persona que no es un uuid no se estampa, porque una
   política que lo convirtiera fallaría en cada consulta.
2. **Una persona sin empresa tiene su propia unidad de trabajo.** `runAsPerson` y
   `TenantUnitOfWork.asPerson` llevan `app.current_user_id` y la empresa vacía. Sirven para lo que
   una persona lee de sí misma antes de tener una empresa en juego. El id debe venir de algo ya
   verificado, como la firma de un token o una credencial comprobada.
3. **Las tablas con filas de dos empresas o de una persona llevan políticas propias.** Se nombran
   en `SCOPED_TABLES`, cada una con:
   - sus políticas;
   - a quién deja ver cada fila;
   - la migración que las instala.

   `coverageGaps`, el arranque y `verify:rls` exigen RLS activado y forzado y todas las políticas
   declaradas. Una tabla declarada sin inquilino no puede llevar ninguna política. Una tabla con
   políticas propias no puede llevar ninguna política que no declare, `tenant_isolation` incluida:
   las políticas permisivas se combinan con OR, y una de más abriría lo que las propias acotan.
   La lectura de la empresa, donde una tabla con políticas propias la tiene, lleva un nombre propio
   (`row_changes_company_read`, `organization_people_company_read`) y se declara como las demás.

   Hasta la contracción hubo dos excepciones, las dos para la versión anterior:
   - `companyReadNamedTenantIsolation`: esa lectura se instalaba con el nombre `tenant_isolation`,
     solo `FOR SELECT`, el nombre con el que la versión anterior reconocía una tabla de empresa al
     arrancar. La retira `1790203000000-RowChangesInTheAuditSchema`.
   - `previousVersion`, para sus políticas (punto 8).
4. **Una migración por tabla, con su verificación.** Cada migración:
   - deja la tabla en `SCOPED_TABLES` en el mismo commit;
   - lleva pruebas de sus políticas como `virtex_app` y, donde aporta, una comprobación en
     `verify:rls-runtime`;
   - tiene un `down` que restaura el estado anterior.
5. **El código que leía la estructura completa desde un solo contexto lee cada parte como su
   dueño.** Es la regla que `GroupScope` ya aplicaba a los libros de cada empresa del grupo. No se
   amplía ninguna política para que una lectura cómoda funcione.
6. **Lo que se escribe sin empresa pasa por una función acotada, con un dueño acotado.** Una fila
   de ninguna empresa no puede entrar por una política abierta a cualquier conexión. Entra por una
   función `SECURITY DEFINER` que:
   - solo inserta, y siempre sin empresa;
   - pertenece a un rol sin inicio de sesión (`virtex_audit_writer`), con INSERT en esa tabla y
     nada más, y con una política que solo le deja anexar filas sin empresa;
   - solo puede ejecutarla `virtex_app`.

   Es el patrón de `virtex_inbound_lookup` (`inbound_mailbox_by_token`). Un defecto en la función no
   puede escribir en el rastro de una empresa ni leer nada.

   La misma forma sirve a una política que necesita saber de quién es una fila de otra tabla con
   RLS propia. `user_roles` pregunta de qué empresa es un rol a `virtex_role_of_acting_company` y a
   `virtex_role_is_platform`. Su dueño, `virtex_role_directory`, solo lee `roles.id` y
   `roles.organization_id`, por una política suya. Las demás políticas de `roles` son
   `TO virtex_app`, así que leer `roles` desde la política de `user_roles` no vuelve a evaluar
   `roles_held_reads`, que lee `user_roles`: no hay recursión.

   También sirve a lo que se lee antes de que haya persona. Un inicio de sesión con passkey parte
   sin nadie: el autenticador presenta el id de una credencial y hace falta su clave pública.
   `passkey_for_sign_in(credential)` responde solo por ese id. Su dueño,
   `virtex_passkey_sign_in`, solo lee las seis columnas que la comprobación necesita. Probada la
   firma, el inicio de sesión se anota como la persona (`asPerson`), por su política.

   Si toda escritura de una tabla debe ser atómica, la aplicación no tiene política propia y llega
   solo por las funciones. Es el caso de `verification_codes`: el intento se cuenta en un solo
   UPDATE dentro de `verification_code_attempt`, y emitir sustituye el código bajo un bloqueo por
   dueño y tipo. Un `save` desde la aplicación volvería a contar en memoria.

   Una función que admite a más de uno compara con lo que estampa la conexión, y eso puede faltar.
   Su condición no puede ser NULL: `IF NOT (person = acting_person OR …)` no se ejecuta cuando no
   hay nadie, porque `NOT NULL` es NULL. `refresh_sessions_end_all` (las sesiones,
   `refresh_tokens`) usa `coalesce(person = acting_person, false) OR …`, y su prueba de PostgreSQL
   llama sin nadie y exige el rechazo con el mensaje de la función, no solo el código 42501.

   Si lo que se escribe depende de lo que se leyó bajo bloqueo, lo escribe la misma función, en la
   misma sentencia. `mcp_oauth_token_rotate` gasta el token de refresco y escribe el par nuevo
   juntos. Con dos sentencias, una reutilización concurrente revocaba la familia antes de que el
   ganador escribiera su par, y el par quedaba vivo.

   Lo que se decide según el estado de una fila se lee después de bloquearla. En READ COMMITTED,
   un UPDATE que espera el bloqueo vuelve a evaluar la fila que cambia, pero una subconsulta de su
   `FROM` conserva la instantánea de antes de esperar. `user_sign_in_failed` (las credenciales,
   `user_security`) bloquea la fila con `SELECT … FOR UPDATE`, lee si ya estaba bloqueada y después
   cuenta el intento. Con la subconsulta, de 3 a 6 intentos de cada ráfaga de 10 decían «bloqueé
   yo», y cada uno enviaba un enlace que dejaba sin valor al anterior (F-11).

   Una tabla que toda persona debe tener tiene su fila por invariante de la base de datos, no por
   cada camino que la necesite. El disparador diferido `users_open_credential` crea la de
   `user_security` al confirmar la transacción que crea a la persona, si esta no la escribió. Así
   ningún camino la crea tarde, y el que la encuentre ausente lo dice como el invariante roto que
   es.

   Lo mismo vale entre dos tablas. La pertenencia de la empresa de casa la escribe
   `users_join_home` con la persona; antes la escribía el inicio de sesión cuando faltaba (F-12).
   Y quién deja de tener a una persona lo decide una sola función con la persona bloqueada
   (`membership_leave`): ninguna empresa borra la fila de alguien cuya casa es otra (F-13).

   Lo que una empresa debe poder nombrar después de que una persona se vaya no depende de que
   siga siendo miembro. `organization_people` registra cada empresa en la que alguien entró, la
   escribe la base de datos, y `organization_people_names` da sus nombres y nada más.

   Una escritura que las políticas no admiten no se da por hecha. Un UPDATE sobre una fila
   visible pero no modificable cambia cero filas sin error, y el `save` de TypeORM lo da por
   escrito. `saveIdentity` escribe solo lo que cambió y exige que cambiara exactamente esa fila
   (F-15).
7. **Dentro de `actAsTenantWithin`, el código ve la empresa con la que actúa la conexión.** La
   función cambiaba la empresa de la conexión y dejaba la del contexto de la petición. Lo que el
   código preguntaba (`organizationId()`, un `TenantRepository`, `withTenant`) respondía otra
   empresa que la de la conexión. Ahora el trabajo corre en una unidad de trabajo de esa empresa,
   sobre el mismo manager, con la persona y el origen de quien llama.

8. **La versión anterior conservó lo suyo, y se retiró sin haberse publicado** (contracción,
   `RetirePreviousVersionSessions1790202200000`). Las tablas de persona no tenían RLS en la versión
   anterior, y esa versión nunca estampa `app.current_user_id`. Para que una vuelta atrás funcionara,
   se distinguían sus conexiones de las de esta versión:
   - cada conexión de esta versión declaraba al abrirse `app.declares_person=on`, como parámetro de
     arranque;
   - `previous_version_sessions`, para `virtex_app`, daba a una conexión que no lo declaraba lo que
     le daba su propio esquema: todas las filas;
   - `TenantIsolationCheck` no arrancaba sin la declaración.

   El diseño suponía que la declaración no se podía cambiar después, y no era así. Un parámetro de
   arranque es un ajuste como cualquier otro, y un `SET LOCAL app.declares_person = off` en una
   conexión de esta versión leía todas las filas de las dieciséis tablas, hashes de contraseña y
   tokens de renovación incluidos (F-17). La versión anterior, `de0f62de`, nunca se publicó: no hay
   etiqueta `v*`, y solo `release.yml` publica imágenes, y solo desde una. La contracción retira las
   dieciséis políticas, la función, la declaración, su comprobación al arrancar y los permisos de
   `virtex_app` que ninguna política suya usa. `verify:previous-version` se mide desde entonces
   contra la última versión publicada.

   **Regla para lo que venga.** Una política no distingue conexiones por un ajuste que la propia
   conexión puede cambiar. Si una versión futura necesita convivir con la anterior en una tabla con
   RLS, la distingue por el rol: la versión anterior conecta con el suyo, y la política se escribe
   `TO` ese rol. `verify:rls` exige además que todo permiso de `virtex_app` en una tabla con RLS lo
   use alguna política suya.

**Límite que no se elimina aquí.** Las políticas leen los claims de la unidad de trabajo
(`app.current_organization`, `app.current_user_id`) de ajustes de sesión. La aplicación los fija y
los reinicia, y ningún camino suyo los toma de la petición. Pero quien consiguiera ejecutar SQL
arbitrario como `virtex_app` podría fijarlos con `SET`, y leer así como cualquier empresa o
persona cuyo id conozca. La RLS protege de un filtro olvidado en la aplicación, no de una inyección
de SQL. Contra esa protegen las consultas parametrizadas y el análisis de CodeQL (`codeql.yml`). La opción que
lo cerraría es firmar los claims con una clave que la base de datos verifica y la conexión no
conoce. Tiene coste en cada política, y queda anotada como candidata en el informe final.

## Políticas instaladas

| Tabla | Lectura | Escritura | Garantías añadidas |
|---|---|---|---|
| `intercompany_transactions` | Emisor o receptor | La registra solo el emisor; cualquiera de las dos partes la actualiza | Un trigger impide cambiar las partes; sin política de borrado |
| `organization_subsidiaries` | Las empresas del tenant de sus dos partes, es decir, el cliente del grupo | La crea y la edita solo la matriz, y dentro de su tenant | Índice único: una sola matriz activa por empresa; sin política de borrado |
| `audit_logs` | El rastro de la empresa, para la empresa. Un evento sin empresa, solo para la persona que lo hizo | Una conexión anexa solo filas de su empresa. Un evento sin empresa entra solo por `audit_append_without_company` | Sin UPDATE ni DELETE: ni permiso, ni política, y un trigger que lo rechaza (ya existía) |

La pertenencia al tenant la resuelve `organization_in_current_tenant(id)`.
- Es `SECURITY DEFINER`, con un `search_path` fijo, y solo se concede ejecutarla a `virtex_app`.
- Responde únicamente si una empresa está en el tenant de la empresa actual.
- Sin empresa en la conexión, responde que no.

Así la política no depende de cómo se proteja `organizations`.

## Alternativas descartadas

- **Dejar las tablas sin política y reforzar la revisión estática.** Las 56 anotaciones
  `tenant-scope-guard-allow` muestran a dónde lleva eso: el aislamiento depende de quien revisa.
- **Para las subsidiarias, solo «matriz o subsidiaria es la empresa actual».** Es más estrecha,
  pero rompe dos preguntas que necesitan la estructura completa del cliente:
  - si dos hermanas pueden operar entre sí;
  - si un enlace nuevo cerraría un ciclo.

  Habría que responderlas con funciones `SECURITY DEFINER` específicas, o cambiando de contexto en
  cada nivel del árbol. El límite real del grupo es el cliente, y `GroupScope.confine` ya lo
  exigía.
- **`RESET ALL` al devolver la conexión.** Reiniciaría también cualquier ajuste de sesión que no es
  de la unidad de trabajo, como uno que el pool ponga al conectar. Y no ahorra la relectura: lo que
  hay que comprobar son los claims. Se reinician solo los cuatro, y se releen.

## Consecuencias

- La consolidación lee cada operación intercompañía como su emisor. Una consolidación de N
  empresas abre hasta N conexiones breves más. Es un informe pesado y el coste es aceptable.
- Tres caminos leían la estructura sin la empresa adecuada y se corrigieron:
  - `ControlPlaneService.joinGroup` lee las empresas que controla la adquirida como la
    adquirida. Antes, su filial se habría quedado en el tenant antiguo.
  - `BillingStateService.billingParentOf`, llamado desde el webhook de pago, lee como cada
    pagadora. Antes, el aviso de cobro fallido habría llegado a las subsidiarias.
  - `linkSubsidiary` comprueba la matriz actual de la empresa como esa empresa.
- Un enlace plantado a una empresa de otro cliente ya no hace fallar la consolidación con un
  error: la matriz no lo ve y la empresa ajena nunca se lee. `GroupScope.confine` sigue
  rechazando una lista de miembros que la nombre.
- Un evento que no nombra empresa pertenece a la de la unidad de trabajo. Antes no pertenecía a
  ninguna, así que bloquear una cuenta para contabilizar y fusionar dos cuentas escribían filas que
  el rastro de la empresa nunca mostraba. La fusión escribe ahora su fila en su propia transacción
  (`ChangeAuditPort.recordChangesWithin`, el contrato de `contracts/audit`). Las filas antiguas sin empresa se quedan como están: el rastro se corrige
  con filas nuevas, nunca editando las antiguas.
- **Un error tragado dentro de una transacción podía deshacer en silencio el trabajo de quien
  llamaba.** Comprobado en PostgreSQL 16: tras un INSERT fallido la transacción queda abortada, y el
  `COMMIT` posterior responde `ROLLBACK` sin lanzar ningún error. TypeORM no mira esa respuesta. El
  subscriber de auditoría y `AuditTrailService.record` registraban el fallo y seguían, de modo que
  un cambio dado por guardado podía haber desaparecido con su rastro. Con las políticas habría más
  rechazos posibles, así que se corrige aquí:
  - el subscriber propaga el error dentro de una transacción: el cambio y su fila se confirman
    juntos o no se confirma ninguno;
  - fuera de una transacción (un `insert()` en autocommit) el cambio ya está confirmado: lanzar
    solo diría que falló cuando no falló, así que se registra el error con la tabla y el registro;
  - `record` escribe en un savepoint de la transacción de quien llama, de modo que su fallo es solo
    suyo. El savepoint no hace fiable el rastro: por eso un cambio financiero se registra dentro
    de su transacción (`ChangeAuditPort.recordChangesWithin`) y falla con su fila.
- `AuditTrailService.getLastLogin` se elimina. No tenía ningún llamador desde que el análisis de
  seguridad pasó a leer `refresh_tokens`, y leía los inicios de sesión de una persona en todas las
  empresas.

## Estado en el código

- Claims y unidad de trabajo de persona: `shared/tenancy/tenant-connection.ts`,
  `shared/tenancy/tenant-job.ts` (`runAsPerson`, `withPerson`) y
  `shared/tenancy/tenant-unit-of-work.ts` (`asPerson`, `withinPerson`, `personId`).
- Clasificación: `SCOPED_TABLES` en `shared/tenancy/tenant-table-classification.ts`.
- Rastro de auditoría: `audit/audit.service.ts` (`appendTrailEvents`, `APPEND_WITHOUT_COMPANY_SQL`) y
  `audit/financial-audit.subscriber.ts`.
- Las tablas que siguen en `CROSS_TENANT_TABLES` y el plan para cada una:
  [fase 5 de la remediación](../remediacion/05-fase-5-tablas-cruzadas-y-auditoria.md).

## Cómo se verifica

Todas las pruebas corren en PostgreSQL 16 como `virtex_app`.

- `tenant-connection.spec.ts`: el texto de los claims, su reinicio y la destrucción de la conexión
  si sobrevive alguno.
- `tenant-unit-of-work.integration.spec.ts`:
  - una petición estampa los cuatro claims y ninguno sobrevive a la devolución;
  - la unidad de trabajo de una persona no ve ninguna empresa.
- `intercompany-row-security.integration.spec.ts`: visibilidad por parte, registro por el emisor,
  partes inmutables y ausencia de borrado.
- `corporate-group.contract.spec.ts`:
  - otro cliente no ve la estructura;
  - un enlace entre clientes no forma grupo;
  - solo la matriz enlaza;
  - una sola matriz activa.
- `verify:rls`: las tablas con políticas propias las tienen instaladas y con FORCE.
- `audit-log-row-security.integration.spec.ts`:
  - cada empresa ve su rastro y no el de otra; sin empresa no se ve ninguno;
  - una empresa no anexa filas de otra, ni filas sin empresa;
  - un evento sin empresa entra solo por la función, y solo lo ve su persona;
  - la aplicación no modifica ni borra ninguna fila;
  - el fallo de `record` dentro de una transacción no deshace el trabajo de quien llama;
  - un lote mixto se escribe en la transacción de quien llama, o no se escribe nada.
- `financial-audit-actor.spec.ts`: el subscriber propaga el error dentro de una transacción y
  escribe sin empresa por la función.
- `account-merge.integration.spec.ts`: la fusión aparece en el rastro de su empresa, con su autor.
- `verify:rls-runtime`:
  - la receptora ve la operación del emisor y no puede registrar una en su nombre;
  - la empresa ve su rastro de auditoría y otra no;
  - un evento sin empresa no entra sin la función acotada.
