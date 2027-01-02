# Soluciones frágiles: hallazgos con evidencia y corrección de raíz

Una solución frágil es la que funciona por una razón distinta de la que dice. Por ejemplo, una
comprobación que pasa por accidente, un valor por defecto que esconde un caso no resuelto o un
`catch` que se traga lo que debía detener. Este documento recoge las que se encontraron después de
integrar `main`.

Cada hallazgo trae:

- el archivo y la línea;
- el fragmento;
- la prueba que lo demuestra;
- la corrección de raíz y la prueba que la sostiene.

Estado: I = implementado, P = probado, PG = probado en PostgreSQL real, CI = verificado en CI.

## F-01 · El guard de alcance por empresa juzgaba una búsqueda por las 40 líneas siguientes

**Evidencia.** `tools/verify/tenant-scope-guard.mjs` (antes de esta corrección) leía, para cada
`findOne`/`findOneBy`, las 40 líneas a partir de la llamada:

```js
const forward = code.slice(index, index + WINDOW).join(' ');
// …
if ((UNSCOPED_BY_ID.test(forward) || UNSCOPED_BY_ID_SHORTHAND.test(forward)) && !MENTIONS_TENANT.test(forward))
```

Así, una búsqueda por id sin empresa pasaba si cualquier código dentro de esas 40 líneas mencionaba
`organizationId`, aunque fuera otro método. Caso real: `UsersService.setOnlineStatus` hacía
`this.userRepository.findOneBy({ id: userId })` y pasaba porque el método siguiente leía
`user.organizationId`. Al mover ese método (5d-6), el guard empezó a fallar en una línea que nadie
había tocado. Medido: el guard pasaba en el commit anterior. Acotado a la llamada, falla en 8
sitios.

**Corrección.** Cada búsqueda se juzga por sus propios argumentos. Los lee el parser de TypeScript,
la alternativa oficial que `where-precedence` ya usaba en este repositorio, y se imprimen sin
comentarios. No cuenta el receptor (`this.tenantRepository`) ni un comentario dentro de la llamada.
Sí cuenta `where: { id: organizationId }`, porque ese id es la empresa. La cadena de un query
builder sigue con su ventana, porque no tiene sintaxis que diga dónde acaba: el builder se crea en
una sentencia y recibe su `where` en otra. Ese es el límite conocido del guard, documentado en él,
y allí manda la RLS.

**Los 8 sitios.**

| Sitio | Qué era | Corrección |
|---|---|---|
| `workflows.service.ts`, `announcePending` | Una solicitud de aprobación buscada por id sin empresa | Recibe la empresa y busca dentro de ella. Los cuatro llamadores ya la tenían. |
| `datasheet-variables.service.ts`, tres variables | La fila de la propia empresa por su id, que es la empresa, con una variable llamada `org` | Un solo lector, `ownCompany(organizationId, columnas)`. |
| `users.service.ts`, `setOnlineStatus` | Escribía la presencia de cualquier persona por id | No tenía ningún llamador en `apps`, `libs` ni `tools`; se retira, con su oyente `user.status.changed`. |
| `users.service.ts`, `findBasicById` | `users` es global | Marca con la razón: una identidad sin roles ni empresa, para el código de un solo uso. |
| `is-organization-owner.policy.ts` | Pregunta si el id es una persona | Marca: la autoridad la decide la pertenencia, consultada justo debajo como la empresa del actor. |
| `impersonation.service.ts` | La persona a suplantar, por id | Marca: debajo se rechaza a quien no sea miembro vivo de la empresa, con la misma respuesta que «no existe». |
| `tenant-onboarding.service.ts` | `pending_registrations` por id | Marca: es del plano de control, anterior a toda empresa. |

**Pruebas.**

- `tools/verify/tenant-scope-guard.test.mjs`, 5 pruebas: el caso de `setOnlineStatus` se informa,
  y los casos acotados no. Un comentario o el receptor no acotan nada. Se informa la línea del
  método, que es donde se busca la marca. `npm run verify:tenant-scope` ejecuta estas pruebas
  antes del guard.
- `approval-flow.spec.ts`, «announces a request only to the company that raised it»: nombrada
  como otra empresa dentro de la unidad de la que la creó, la solicitud no se anuncia. Nombrada
  como la suya, sí. PostgreSQL, `virtex_app`.
- `audit-adjustments.spec.ts` comprueba que el anuncio lleva la empresa.

**Limitación que queda.** `users.is_online` no la escribe nadie, ni antes ni ahora: lo que llegaba a
escribirla era `setOnlineStatus`, sin llamadores. La presencia en vivo viaja por el socket
(`user-status-update`). Guardarla exige decidir qué significa con varias pestañas y varias
instancias, y queda como trabajo de producto.

Estado: I · P · PG.

## F-02 · El límite de intentos de un código de un solo uso se contaba en memoria

**Evidencia.** `auth/services/mfa-orchestrator.service.ts`, `verifyPublicCode` (lo mismo en
`verifyEmailOtp`, `verifyPhoneOtp` y en `security-analysis.service.ts`, `validateTwoFactorCode`):

```ts
const record = await this.verificationCodeRepository.findOne({ where: { target, type } });
// …
record.attempts += 1;
if (record.attempts > 5) { /* borra y rechaza */ }
await this.verificationCodeRepository.save(record);
const isValid = await argon2.verify(record.code, code);
```

Cada intento lee la fila, suma uno en memoria y guarda. Los intentos simultáneos leen todos la
misma cuenta. Medido en PostgreSQL 16 como `virtex_app`, con el servicio real y antes de la
corrección: 30 intentos simultáneos con un código erróneo contra un límite de 5 se evaluaron los
30 (`auth.invalid_verification_code` ×30), y la fila quedó en `attempts = 1`. El límite de fuerza
bruta (CWE-307, NIST SP 800-63B §5.2.2) se saltaba con concurrencia. El mismo código estaba copiado
en cuatro sitios.

Del mismo patrón:

- emitir era un DELETE y luego un INSERT, así que dos envíos simultáneos dejaban dos códigos vivos;
- nada borraba un código que no se usaba, y la tabla guardaba la dirección o el teléfono para
  siempre;
- las dos búsquedas no tenían índice.

**Corrección.** La migración `1790201400000-VerificationCodeRowSecurity` (5e-2) hace que la base de
datos cuente:

- `verification_code_attempt` suma el intento en un solo UPDATE y devuelve la cuenta que cada uno
  deja. Dos intentos nunca ven la misma.
- `verification_code_issue` sustituye el código del dueño bajo un bloqueo consultivo de la
  transacción, por dueño y tipo.
- `verification_codes_purge_expired`, cada hora (`VerificationCodeRetentionService`), borra lo
  caducado hace más de una hora.
- Dos índices parciales, uno por cada búsqueda.

El límite y la caducidad se deciden en un solo sitio, `VerificationCodeStore`. Los cuatro sitios
llaman a él.

**Pruebas.**

- `verification-code-row-security.integration.spec.ts`, como `virtex_app`: 30 intentos simultáneos
  dan exactamente 5 `invalid`, y después ni el código correcto entra. Diez envíos simultáneos dejan
  una sola fila.
- `verify:rls-runtime`, con el servicio real del alta: de 12 intentos simultáneos, se evalúan 5.

Estado: I · P · PG.

## F-03 · El corte del barrido de sesiones dependía de la zona horaria del servidor

**Evidencia.** `auth/services/session.service.ts`, `runTokenCleanup`, antes de 5e-3:

```ts
const expirationDate = new Date();
expirationDate.setDate(expirationDate.getDate() - retentionPeriod);
const utcExpiration = new Date(Date.UTC(
    expirationDate.getFullYear(),
    expirationDate.getMonth(),
    expirationDate.getDate()
));
```

`getFullYear`, `getMonth` y `getDate` son de la fecha local. `Date.UTC` los toma como UTC. El
corte cambia con la zona horaria del servidor y con el horario de verano. Además lo calcula el reloj
de la aplicación, y se compara con `"expiresAt"` y `revoked_at` en la base de datos. Medido con
Node, para el mismo instante (`2026-11-20T04:30:00Z`):

| `TZ` | Corte | Horas hacia atrás |
|---|---|---|
| `UTC` | `2026-10-21T00:00:00Z` | 724,5 |
| `America/New_York` | `2026-10-20T00:00:00Z` | 748,5 |

Un día de diferencia según dónde corra, y ninguno es «hace 30 días» (720 h). Para
`2026-12-26T05:00:00Z`, `Pacific/Pago_Pago` da `2026-11-25` y `UTC` da `2026-11-26`.

**Corrección.** El corte lo calcula la base de datos, con el mismo reloj contra el que se compara:
`refresh_tokens_purge(now() - make_interval(days => 30), 1000)`. La función rechaza un corte futuro.

**Pruebas.** `refresh-token-row-security.integration.spec.ts`: el barrido real
(`SessionService.handleTokenCleanup`) borra lo terminado hace 40 días y deja lo revocado hace una
hora y lo vivo. La purga rechaza un corte futuro.

Estado: I · P · PG.

## F-04 · Una rotación cuya familia no aparecía se convertía en una sesión normal

**Evidencia.** `auth/services/token.service.ts`, `familyFacts`, antes de 5e-3:

```ts
const first = await this.refreshTokenRepository.findOne({ where: { sessionId }, order: { createdAt: 'ASC' } });
return {
  impersonatorId: first?.impersonatorId ?? null,
  impersonationOrganizationId: first?.impersonationOrganizationId ?? null,
  openedAt: first?.createdAt ?? new Date(),
  rememberMe: Boolean(first?.rememberMe),
};
```

Una rotación hereda lo que la sesión es (una suplantación, con su empresa fija y su ventana de 30
minutos desde que empezó). Si la familia no aparecía, los valores por defecto la convertían en una
sesión normal de un mes, abierta ahora. Pasaba con una familia purgada, o leída en una unidad de
trabajo que no la ve. Con RLS en `refresh_tokens`, esto último es lo que pasaría si una rotación
corriera fuera de la persona: la suplantación dejaría de serlo, sin error.

**Corrección.** Una rotación sin familia se rechaza (`AuthError.SESSION_EXPIRED`). `generateAuthResponse`
corre en la unidad de trabajo de la persona que autentica (`withinPerson`), y ahí lee la familia.

**Pruebas.** `refresh-token-row-security.integration.spec.ts`: una rotación de una familia que no
existe se rechaza y no escribe ninguna fila. `impersonation-rotation.spec.ts` (como `virtex_app`):
cada rotación de una suplantación conserva el suplantador, la empresa y la ventana.

Estado: I · P · PG.

## F-05 · Los códigos OAuth de los agentes no caducaban nunca de la tabla

**Evidencia.** Un código sirve un minuto (`CODE_TTL_MS = 60_000`, `ai/mcp/mcp-oauth.service.ts`).
En el commit `68fe4523`, ninguna línea del código de la aplicación borra de `mcp_oauth_codes`:

```text
$ git grep -n "codes\.delete\|DELETE FROM mcp_oauth_codes\|mcp_oauth_codes" 68fe4523 -- 'apps/backend/api/src/app/**/*.ts'
#   (sin migraciones, pruebas ni la clasificación)
apps/backend/api/src/app/ai/mcp/entities/mcp-oauth-code.entity.ts:4:@Entity({ name: 'mcp_oauth_codes' })
…
```

Solo aparece la entidad. Cada consentimiento dejaba para siempre una fila con la persona, la empresa
y la dirección del agente, usada o no. Datos personales sin finalidad (RGPD art. 5.1.e, LGPD art.
16, Ley 172-13).

**Corrección.** `mcp_oauth_codes_purge_expired()` (`McpOAuthCodeRowSecurity1790201600000`) borra los
códigos caducados hace más de una hora. La llama cada hora `McpOAuthRetentionService`
(`@ExclusiveJob`, una réplica). La hora conserva la respuesta «caducado» para quien llega tarde.

**Pruebas.** `mcp-oauth-row-security.integration.spec.ts`: el servicio de retención real borra el
código caducado hace dos horas y deja el caducado hace 30 minutos y el vivo.

Estado: I · P · PG.

## F-06 · Una reutilización concurrente de un token de refresco de agente dejaba vivo el par nuevo

**Evidencia.** `ai/mcp/mcp-oauth.service.ts`, `refresh`, en `b228d573`:

```ts
const claimed = await this.tokens.update({ id: row.id, revokedAt: IsNull() }, { revokedAt: new Date() });
if (!claimed.affected) {
  await this.revokeFamily(row.familyId);
  throw new OAuthError('invalid_grant', 'The refresh token was already used; the authorisation has been revoked.');
}
// …
return this.issueTokens(row.clientId, row.userId, row.organizationId, scope, row.familyId);
```

Reclamar el token y escribir el par nuevo eran dos sentencias. Una reutilización que revocaba la
familia entre las dos no veía el par que el ganador escribía después. La autorización que una
reutilización debe terminar seguía viva (RFC 9700 §4.14.2). Medido en PostgreSQL 16 con el servicio
real y `b228d573`: 20 carreras de 10 renovaciones simultáneas del mismo token. En las 20 hubo una
rotación y 9 reutilizaciones. En **10 de las 20** la familia conservó 2 tokens vivos después de
detectar la reutilización.

Del mismo patrón: un alcance más amplio se comprobaba después de reclamar, así que una petición
inválida gastaba el token.

**Corrección.** `mcp_oauth_token_rotate` (`McpOAuthTokenRowSecurity1790201700000`) bloquea el token,
comprueba el alcance antes de gastarlo, y lo gasta y escribe el par en la misma sentencia. Una
reutilización concurrente espera el bloqueo y, con READ COMMITTED, su UPDATE de la familia ve el
par ya confirmado.

**Pruebas.** Las mismas 20 carreras con la corrección: **0 de 20** con tokens vivos.
`mcp-oauth-row-security.integration.spec.ts` lo comprueba en cada ejecución: una rotación, 9
reutilizaciones, ningún token vivo en la familia, y el token de acceso del ganador ya no se
resuelve.

Estado: I · P · PG.

## F-07 · Los tokens de los agentes no se borraban nunca

**Evidencia.** En el commit `68fe4523`, ninguna línea de la aplicación borra de `mcp_oauth_tokens`:

```text
$ git grep -n "tokens\.delete\|DELETE FROM mcp_oauth_tokens" 68fe4523 -- 'apps/backend/api/src/app/**/*.ts'
apps/backend/api/src/app/einvoicing/regimes/do/dgii-counterparty-client.ts:137:        this.tokens.delete(tokenKey(organizationId, authBase));
```

La única coincidencia es un mapa en memoria de otro módulo. Cada autorización dada a un agente
quedaba para siempre, con la persona, la empresa y el agente.

**Corrección.** `mcp_oauth_tokens_purge_expired()` borra las autorizaciones cuyo último token caducó
hace más de un día. Mientras viva alguno se quedan todos, también los gastados, porque son los que
detectan una reutilización. La llama cada hora `McpOAuthRetentionService`.

**Pruebas.** `mcp-oauth-row-security.integration.spec.ts`: se borra la autorización caducada hace
dos días y queda entera la que tiene un token vivo, aunque su otro token caducara hace dos días.

Estado: I · P · PG.

## F-08 · Completar el segundo factor devolvía a la base de datos un código de respaldo ya gastado

**Evidencia.** `auth/services/mfa-orchestrator.service.ts:363-368`, en `035ef052`:

```ts
// Reset attempts on successful 2FA
if (user.security && (user.security.failedLoginAttempts > 0 || user.security.lockoutUntil)) {
   user.security.failedLoginAttempts = 0;
   user.security.lockoutUntil = null;
   await this.userSecurityRepository.save(user.security);
}
```

`user.security` es la copia que se leyó antes de comprobar el código. `save` escribe la fila
entera desde esa copia, y con ella los códigos de respaldo y el último paso TOTP. Lo que otra
petición hubiera cambiado mientras tanto se perdía. Además era redundante:
`TokenService.generateAuthResponse` limpia el contador con una sentencia condicional
(`resetLoginAttempts`).

Medido en PostgreSQL 16 con el servicio real y `035ef052`. Una cuenta con 2 intentos fallidos y los
códigos `[X, Y]`. Otra petición gasta `Y`. Esta completa el segundo factor con `X`:

```text
F08 {"spentByTheOtherRequest":"h:YYYY-YYYY","spentByThisOne":"h:XXXX-XXXX","leftInTheDatabase":["h:YYYY-YYYY"]}
```

El código `Y`, que ya se había usado, volvió a ser válido.

**Corrección.** Se quitó el `save`. El contador lo limpia `resetLoginAttempts` con un UPDATE de sus
dos columnas, como la persona, y los códigos de respaldo los gasta `burnBackupCode` con su propio
UPDATE condicional. Ningún camino guarda ya la fila entera de credenciales desde una copia
(`UserSecurityRowSecurity1790201800000`).

**Pruebas.** `user-security-row-security.integration.spec.ts`, «F-08»: mismo escenario con el
servicio real. Después queda `[]`.

Estado: I · P · PG.

## F-09 · Un enlace para restablecer la contraseña servía dos veces

**Evidencia.** `auth/services/password-recovery.service.ts`, `resetPassword`, en `035ef052`. La
persona se buscaba por el enlace (líneas 93-100) y la fila se guardaba entera al final (línea 153).
En medio están la verificación del segundo factor, la comparación con la contraseña anterior, la
consulta de contraseñas filtradas y el hash Argon2id, que juntas tardan decenas de milisegundos:

```ts
const user = await this.userRepository
  .createQueryBuilder('user')
  .innerJoinAndSelect('user.security', 'security')
  .where('security.passwordResetToken = :tokenHash', { tokenHash })
  .andWhere('security.passwordResetExpires > :now', { now: new Date() })
  .getOne();
// …
user.security.passwordHash = await this.passwordService.hash(password);
user.security.passwordResetToken = null;
// …
const saved = await saveIdentity(this.userRepository.manager, user);
```

Medido con el servicio real y `035ef052`, con 80 ms en el hash, la verificación y la consulta de
filtradas (lo que tardan en producción). Dos restablecimientos simultáneos con el mismo enlace:

```text
F09 {"outcomes":["reset","reset"],"kept":"h:second-new-password"}
```

Los dos respondieron «contraseña cambiada». La primera persona cree que su contraseña es la suya,
y la que queda es la de la otra petición.

**Corrección.** `user_password_reset_holder` dice de quién es un enlace vivo, y nada más. El resto
se hace como esa persona. El hash nuevo y el consumo del enlace van en una sola sentencia,
condicionada al enlace (`CredentialStore.resetPassword`): de varias peticiones con el mismo enlace,
escribe exactamente una. Las demás reciben `auth.verification_token_invalid_or_expired`.

**Pruebas.** `user-security-row-security.integration.spec.ts`, «F-09»: tres restablecimientos
simultáneos, uno escribe y dos se rechazan. El hash que queda es el del que escribió, el enlace se
borra y la versión de token sube una vez.

Estado: I · P · PG.

## F-10 · La caducidad del enlace de restablecimiento dependía de la zona horaria de quien lo escribía

**Evidencia.** `users/entities/user-security.entity.ts:45`, en `035ef052`:

```ts
@Column({ name: 'password_reset_expires', type: 'timestamp', nullable: true })
```

La columna era `timestamp without time zone`. El controlador de `pg` serializa un `Date` en la hora
local del proceso, y la columna descarta el desplazamiento. Ninguna parte de la aplicación ni del
`Dockerfile` fija `TZ`. Medido con el servicio real y `035ef052`: el mismo enlace de 15 minutos,
escrito por procesos en tres zonas y leído contra `now()` en UTC:

| `TZ` del proceso | Valor guardado | Segundos que le quedan |
|---|---|---|
| `UTC` | `2026-12-26 14:40:09` | 900 |
| `America/Santo_Domingo` | `2026-12-26 10:40:20` | **−13 500** (nace caducado) |
| `Asia/Tokyo` | `2026-12-26 23:40:31` | **33 300** (vive 9 h 15 min) |

En un solo proceso con una zona fija la comparación de la aplicación coincidía consigo misma, y por
eso no se veía. Se rompe en cuanto escriben y leen dos procesos con zonas distintas, o cambia la zona
de la imagen, o compara la base de datos.

**Corrección.** La columna pasa a `timestamptz`. La migración la convierte en una transacción con
`TimeZone = UTC`, que coincide con lo que escribió el despliegue actual. Así PostgreSQL 12+ no
reescribe la tabla. La caducidad la calcula la base de datos (`now() + make_interval(…)`) y se
compara con el mismo reloj.

**Pruebas.** `user-security-row-security.integration.spec.ts`, «F-10»: el tipo es
`timestamp with time zone`. Leído en tres zonas de sesión, la diferencia de segundos restantes es de
como mucho 1. La spec completa pasa también con el proceso en `America/Santo_Domingo` y en
`Asia/Tokyo` (11/11 en cada una).

Estado: I · P · PG.

## F-11 · En una ráfaga de intentos fallidos, varios se creían el que bloqueó la cuenta

**Evidencia.** `auth/services/security-analysis.service.ts:203-227`, en `035ef052`:

```ts
// `was_locked` is read from the row as it was BEFORE this statement (the `FROM` subquery sees
// the pre-update snapshot), so the caller can tell the attempt that ENGAGED the lock from the
// ones made while it was already on. Only the first deserves an email to the owner (QA C-09);
UPDATE "user_security" us
   SET "failed_login_attempts" = us."failed_login_attempts" + 1, "lockout_until" = CASE … END
  FROM (SELECT "id", ("lockout_until" IS NOT NULL AND "lockout_until" > now()) AS was_locked
          FROM "user_security" WHERE "id" = $1) prev
 WHERE us."id" = $1 AND prev."id" = us."id"
RETURNING us."failed_login_attempts", us."lockout_until", prev.was_locked
```

El comentario solo vale sin concurrencia. En READ COMMITTED, un UPDATE que espera el bloqueo de la
fila vuelve a evaluar esa fila con su versión nueva, pero la subconsulta del `FROM` conserva la
instantánea de antes de esperar. Todos los intentos que se pusieron en cola detrás del que bloqueó
leyeron «no estaba bloqueada». El contador sí era exacto (`col = col + 1` usa la versión nueva).

Cada intento que se cree «el que bloqueó» envía un correo de desbloqueo con un enlace nuevo, y
cada enlace sustituye al anterior. Medido con el servicio real y `035ef052`: 10 ráfagas de 10
intentos fallidos simultáneos. Las 10 contaron exactamente 10, y esto es cuántos dijeron «bloqueé
yo» en cada ráfaga:

```text
F11 {"lockedNowPerBurst":[3,6,6,6,6,6,6,5,6,6]}
```

Son de 3 a 6 correos por bloqueo, y en todos menos el último el enlace ya no sirve. La espera del
caché de `notifyLocked` (leer y luego escribir) no lo evitaba, porque compite igual.

**Corrección.** `user_sign_in_failed` (`UserSecurityRowSecurity1790201800000`) primero bloquea la
fila con `SELECT … FOR UPDATE` y lee su bloqueo, y después hace el UPDATE. Un intento concurrente
espera el bloqueo y luego ve el que engendró el anterior. La primera versión de esta misma función
copiaba la subconsulta, y la prueba nueva la detectó antes del commit (6 en una ráfaga).

**Pruebas.** `user-security-row-security.integration.spec.ts`: 5 ráfagas de 10 intentos
simultáneos. En cada una, exactamente un intento dice que bloqueó y el contador llega a 10. Con el
cuerpo anterior de la función, la misma prueba falla («Received length: 6»).

Estado: I · P · PG.

## F-12 · La pertenencia de la empresa de casa la escribía el inicio de sesión

**Evidencia.** `organizations/services/membership.service.ts:161-198`, en `01b6b1c9`:

```ts
// Self-heal only a MISSING row. A row that exists but is suspended is a decision, and
// re-adding it here would silently undo it.
!(await this.hasMembershipRow(userId, activeOrganizationId))
…
this.logger.warn(
  { event: 'membership_row_missing', userId, organizationId: activeOrganizationId },
  'Active organization has no user_organizations row; including it and self-healing.',
);
// `user_organizations` tiene política de aislamiento, y este remiendo se ejecuta durante
// el INICIO DE SESIÓN …
await this.db.run(activeOrganizationId, () => this.grant(userId, activeOrganizationId));
```

El propio comentario lo llama remiendo. Que una persona perteneciera a su casa dependía de que la
escribiera el camino que la creó. El alta por SSO (`auth/services/enterprise-sso.service.ts:203-234`)
no la escribía. La pertenencia aparecía en el primer inicio de sesión, desde una lectura, y hasta
entonces nada la tenía.

Medido con el código de `01b6b1c9` y el esquema anterior, como `virtex_app`: una persona dada de alta
por SSO y su primer inicio de sesión.

```text
{"E2_ssoProvisioning":{"membershipRowsNow":1,"writtenBySignInSelfHeal":[{"event":"membership_row_missing",…}]}}
```

La única pertenencia que tenía la escribió el inicio de sesión.

**Corrección.** `users_join_home` (`UserRowSecurity1790201900000`) escribe la pertenencia de la casa
al crear a la persona o al cambiarle la casa, si falta. La migración escribe las que faltaban.
`MembershipService.listFor` ya no escribe nada: la empresa activa que no figura en sus pertenencias
no aparece.

**Pruebas.** `users-row-security.integration.spec.ts`: una persona creada por su empresa tiene su
pertenencia y su fila en el libro, y la aplicación no puede escribir el libro. Con el esquema
anterior la prueba falla («Expected - 3 / Received + 1»).

Estado: I · P · PG.

## F-13 · Una empresa borraba de la plataforma a una persona cuya casa era otra

**Evidencia.** `users/users.service.ts:468-474`, en `01b6b1c9`:

```ts
if ((await this.membershipService.leave(id, organizationId, manager)) === 'gone') {
  // Nothing else refers to this person; the identity itself goes.
  await manager.delete(User, { id });
}
```

`membership_leave` respondía `gone` cuando a la persona no le quedaba ninguna pertenencia, sin mirar
su casa. Una persona con casa en otra empresa y sin pertenencia allí era justo lo que dejaba el alta
por SSO hasta el primer inicio de sesión (F-12). Si una empresa de la que era miembro la quitaba, el
servicio borraba su identidad de toda la plataforma, y con ella su cuenta en su propia empresa.

Medido con el código de `01b6b1c9` y el esquema anterior: la empresa A quita a una persona con casa
en otra empresa.

```text
{"E3_removedByCompanyA":{"personHomedIn":"another company","personRowsLeft":0}}
```

**Corrección.** `membership_leave` decide con la persona bloqueada:

- si le queda otra pertenencia, mueve allí la casa cuando era esta empresa y responde `stays`;
- si no le queda ninguna y la casa era esta empresa o ninguna, borra a la persona y responde `gone`;
- si no le queda ninguna pero la casa es otra empresa, responde `stays`.

Borra la base de datos. Ninguna política de esta versión admite un `DELETE` sobre `users`: el permiso
se conserva solo para la versión anterior, y se retira con ella (`tools/db/awaiting-removal.json`).
`UsersService.remove` llama a `MembershipService.leave` y no borra nada.

**Pruebas.** `users-row-security.integration.spec.ts`: la persona con casa en otra empresa se queda.
Dos bajas simultáneas de la misma persona, en tres rondas: una espera a la otra y responden
`['stays', 'gone']`. Con el esquema anterior fallan las dos («Received: "gone"» y el bloqueo que no
espera).

Estado: I · P · PG.

## F-14 · Al terminar una suplantación, y al dar de alta una segunda empresa, el token salía con versión 0

**Evidencia.** `auth/auth.facade.ts:90-96`, en `01b6b1c9`:

```ts
async stopImpersonation(impersonatingUser: AuthenticatedUser) {
  const adminUser = await this.impersonationService.validateStopImpersonation(impersonatingUser);
  …
  return await this.tokenService.generateAuthResponse(adminUser);
}
```

`adminUser` se leía sin sus credenciales, y el token toma la versión de ellas
(`auth/services/token.service.ts:388`):

```ts
tokenVersion: user.security?.tokenVersion || 0,
```

Lo mismo pasaba con el fundador de una segunda empresa: la identidad ya existía y el alta la leía
sin credenciales. Sin credenciales, el token se firma con versión 0. La renovación
(`session.service.ts:109-110`) y el acceso comparan esa versión con la guardada, así que una persona
que alguna vez cambió su contraseña o cerró todas sus sesiones recibía un token rechazado en su
primera petición. El `|| 0` convertía «no lo cargué» en «versión 0».

Medido con los servicios reales de `01b6b1c9`, con una versión guardada de 2:

```text
{"stored":2,"stopImpersonation":{"credentialsLoaded":false,"tokenVersion":0},
 "secondCompanySignup":{"isNewIdentity":false,"credentialsLoaded":false,"tokenVersion":0}}
```

**Corrección.** El principal de quien termina una suplantación y el del fundador se leen como en
cualquier inicio de sesión, con `UsersService.findUserByIdForAuth`, que trae las credenciales como
la persona. Si la persona ya no existe, se dice (`auth.original_administrator_account_not_found`).

**Pruebas.** `principal-token-version.integration.spec.ts`, con los servicios reales y como
`virtex_app`: los dos caminos emiten la versión guardada (2).

Estado: I · P · PG.

## F-15 · `saveIdentity` no comprobaba que la fila hubiera cambiado

**Evidencia.** `users/persistence/identity-writes.ts:34-45`, en `01b6b1c9`:

```ts
export async function saveIdentity(manager: EntityManager, user: User): Promise<User> {
  …
  delete holder.roles;
  try {
    await manager.save(User, user);
  } finally { … }
```

El `save` de TypeORM emite el UPDATE y no mira cuántas filas cambió. Con las políticas de `users`, una
fila que la unidad de trabajo ve pero no puede cambiar cambia cero filas sin error. Es el caso de un
miembro de la empresa cuya casa es otra, o de la fila propia de una cuenta que no está activa. El
`save` responde como si la hubiera escrito.

Probado en PostgreSQL con el cuerpo anterior, desde una empresa de la que la persona es miembro, con
casa en otra empresa:

```text
{"outcome":"saved without error","stored":"P"}
```

El nombre guardado seguía siendo el anterior. Los caminos de la aplicación comprueban antes la casa
(`assertHomeOrganization`, `isHomeOrganization`), así que el defecto no se veía. Pero un desacuerdo
entre la aplicación y la base de datos acababa en un éxito falso, no en un error.

**Corrección.** `saveIdentity` lee la fila como la unidad de trabajo y escribe solo las columnas que
difieren, con un UPDATE por fila. Hace lo mismo con `security` si viene cargada. Falla si la fila no
es una que la unidad de trabajo lea, o si el UPDATE no cambió exactamente una fila. Nunca escribe una
relación, así que el defecto original del archivo (los roles de las demás empresas) no puede volver.
La fecha de actualización la pone la base de datos y vuelve al objeto de quien llama.

**Pruebas.** `identity-writes.spec.ts`, como `virtex_app`:

- desde la casa, el cambio se escribe, `jsonb` incluido, y los roles de las dos empresas siguen;
- desde la otra empresa, el escritor falla («was read but not changed (firstName)») y nada cambia;
- sin cambios no escribe nada (`xmin` igual);
- una fila que la empresa no ve no se escribe.

Estado: I · P · PG.

## F-16 · La carrera entre el webhook y la confirmación reembolsaba un alta pagada que sí se completó

**Evidencia.** `control-plane/onboarding/tenant-onboarding.service.ts:785-822` y `:748-767`, en
`f08b0f9b`:

```ts
private async materializePaidRegistration(pendingId, subscription) {
  return this.db.transaction(async (manager) => {
    const pending = await manager.findOne(PendingRegistration, { where: { id: pendingId } });
    …
    if (pending.organizationId) { … return already; }
    const { user, organization } = await this.materializeAccount(…);
```

```ts
await this.pendingRegistrationRepository.update(
  { id: pendingId, status: PendingRegistrationStatus.PENDING }, { status: FAILED, … });
…
if (subscription.subscriptionId) {
  await this.paymentService.voidOrphanedSubscription(subscription.subscriptionId, …);
}
```

El webhook de Stripe y la confirmación del navegador completan la misma alta a la vez, por diseño.
Las dos leían la fila sin bloquearla, las dos veían que aún no había empresa y las dos la creaban.
La perdedora fallaba en la identidad fiscal única. Su compensación no miraba si la otra había
terminado:

- el `UPDATE … WHERE status = 'pending'` no cambiaba nada (ya estaba `completed`), sin error;
- a continuación cancelaba y reembolsaba la suscripción, que era la que la ganadora acababa de
  ligar a la empresa nueva;
- y escribía al cliente que su registro había fallado.

El comentario del método prometía «Idempotent: … (e.g. webhook + redirect race)», y eso solo es
verdad si las dos llamadas no se solapan.

Medido en PostgreSQL real como `virtex_app`, con la aplicación entera (`AppModule`) y dos
`completePendingRegistration` simultáneas sobre la misma alta, 3 veces de 3:

```text
{"trial":1,"webhook":"duplicate key value violates unique constraint \"IDX_60302f0898f68a820446bedd7d\"","confirm":"account",
 "voidedThePaidSubscription":true,"toldTheCustomerItFailed":1,"row":{"status":"completed","hasCompany":true,"orphaned":null},"companies":1}
```

Había dos huecos más en la misma compensación:

- **Un alta ya reembolsada se volvía a materializar.** La materialización no miraba el estado
  `failed`: un reintento del webhook creaba la cuenta de una suscripción ya cancelada.
- **Una fila ausente se reembolsaba siempre.** Una vez barrida la fila completada (a las 24 h), un
  reintento tardío del proveedor no la encontraba, y el pago se trataba como huérfano aunque la
  suscripción ya tuviera empresa.

**Corrección** (`PendingRegistrationRowSecurity1790202100000`, 5e-9).

- **Reclamar con bloqueo.** `pending_registration_claim` toma el alta con `FOR UPDATE` dentro de la
  transacción de la materialización. La segunda llamada espera a que la primera confirme y encuentra
  la empresa hecha. `PendingRegistrationStore.claim` se niega a correr fuera de una transacción.
- **Completar una sola vez.** `pending_registration_complete` solo pasa a `completed` un alta que
  espera su pago, y se niega a todo lo demás.
- **Qué queda por deshacer lo decide quien tiene la fila.** `pending_registration_fail` devuelve:
  - `recorded`, con la dirección y el nombre: el alta esperaba su pago y ahora está fallida. Se
    reembolsa y se avisa.
  - `settled`: el alta se completó, o ya no está y su suscripción pertenece a una empresa. No se
    deshace nada, y la llamada responde «ya está completo».
  - `already_failed`: su fallo ya se registró y se deshizo. No se deshace dos veces.
  - `absent`: no hay alta y ninguna empresa tiene la suscripción. Es un cobro sin nada detrás: se
    reembolsa, sin aviso, porque no hay dirección.
- **Un alta fallida no se vuelve a materializar.** Responde `auth.registration_already_failed`.
- **Si el fallo no se puede registrar, no se reembolsa.** No se puede saber si la otra llamada
  completó el alta. Un reembolso a una cuenta viva no tiene vuelta atrás, y el registro de error
  deja el caso para resolverlo a mano.
- **El webhook confirma un alta ya resuelta** (`RegistrationAlreadySettledError`) en vez de pedir
  reintentos.

**Pruebas.**

- `pending-registration-row-security.integration.spec.ts`, como `virtex_app`:
  - con el alta reclamada y sin confirmar, la segunda reclamación espera (`55P03` con
    `lock_timeout`);
  - tras confirmar, la segunda ve `completed` con la empresa;
  - completarla otra vez se rechaza;
  - los cuatro desenlaces de `pending_registration_fail`, incluido el de una suscripción que ya
    tiene empresa.
- `tenant-onboarding.service.spec.ts`: 6 casos nuevos, uno por desenlace, más el alta fallida que no
  se rematerializa y el error que confirma el webhook.
- `verify:provisioning` (CI): dos finalizaciones simultáneas devuelven la misma persona y producen
  una empresa.
- La misma medición de arriba con la corrección, 3 veces de 3:

```text
{"trial":1,"webhook":"account","confirm":"account","voidedThePaidSubscription":false,
 "toldTheCustomerItFailed":0,"row":{"status":"completed","hasCompany":true,"orphaned":null},"companies":1}
```

Estado: I · P · PG. Pendiente: CI.

## F-17 · Un `SET` convertía una conexión de esta versión en la versión anterior

**Evidencia.** common/database/session-declarations.ts, líneas 13-21 y 28-29, en `c3e46169` (el archivo se borra con la corrección):

```ts
 * So each connection says which it is, once, as a startup parameter: before any statement can run
 * on it, and kept by `RESET` and `DISCARD ALL`, which return a setting to its value at connection.
 …
export const DECLARES_PERSON_SETTING = 'app.declares_person';
…
  const options = [`-c ${DECLARES_PERSON_SETTING}=on`];
```

y la política que lo leía, en dieciséis tablas (`1790200200000-AuditLogsRowSecurity.ts:139-154` y
las migraciones de 5d y 5e):

```sql
CREATE FUNCTION public.virtex_session_declares_person() RETURNS boolean …
  SELECT COALESCE(pg_catalog.current_setting('app.declares_person', true), '') OPERATOR(pg_catalog.=) 'on'
CREATE POLICY previous_version_sessions ON "audit_logs" TO virtex_app
  USING (NOT public.virtex_session_declares_person())
  WITH CHECK (NOT public.virtex_session_declares_person());
```

El diseño distinguía las conexiones de la versión anterior por un ajuste que se fijaba al conectar.
Suponía que nadie lo cambiaba después, y eso no lo garantiza nada. `RESET` y `DISCARD ALL` lo
devuelven a su valor de arranque, pero cualquier `SET` lo cambia, porque es un ajuste más de la
sesión. Medido en PostgreSQL real como `virtex_app`, con la conexión exacta de esta versión
(`sessionStartupOptions()`), sin nadie estampado, en una transacción:

```text
{"declared":{"user_security":0,"refresh_tokens":0,"passkeys":0,"verification_codes":0,"users":0,"user_roles":0,"audit_logs":0},
 "afterOneSet":{"user_security":433,"refresh_tokens":414,"passkeys":1,"verification_codes":0,"users":440,"user_roles":276,"audit_logs":10838},
 "passwordHashesReadable":65}
```

**Alcance.** Hace falta ejecutar SQL arbitrario como `virtex_app`. Quien pueda hacerlo también puede
fijar con `SET` el claim de una empresa o de una persona: es el límite conocido de la RLS por ajustes
de sesión, documentado en ADR-0043. Esta política lo ampliaba. Bastaba una sentencia, sin conocer
ningún id, para leer y escribir todas las filas de dieciséis tablas: identidades, hashes de
contraseña, tokens de renovación, passkeys, roles y el rastro de auditoría. La versión a la que
servía (`de0f62de`) nunca se publicó.

**Corrección** (`RetirePreviousVersionSessions1790202200000`, contracción). El software no está en
producción y no hay imagen anterior a la que volver, así que se retira el mecanismo entero, no solo
la puerta:

- las dieciséis políticas `previous_version_sessions` y `virtex_session_declares_person()`;
- la declaración de todas las conexiones (session-declarations.ts) y su comprobación al arrancar
  en `TenantIsolationCheck`;
- la excepción del disparador `user_home_moves_by_leaving` para las conexiones sin declaración:
  ahora la casa solo se mueve al salir de ella, conecte quien conecte;
- los permisos de `virtex_app` que ninguna política suya usa, en diez tablas:
  - los cuatro en `pending_registrations` y en `verification_codes`, y tres en `market_waitlist`;
  - `DELETE` en `users`, `user_security`, `notification`, `organization_invitations`,
    `intercompany_transactions` y `organization_subsidiaries`;
  - `INSERT` y `UPDATE` en `push_subscription`.

  Una escritura que ninguna política admite ahora falla, en vez de no cambiar nada.
- `verify:previous-version` se mide contra la última versión publicada (una etiqueta `v*`). Antes
  caía al commit del que partía la rama, que nunca se desplegó.

**Regla general**, para que no vuelva. `verify:rls` exige que todo permiso de `virtex_app` en una
tabla con RLS lo use alguna política suya. `virtex_app` recibe los cuatro permisos en toda tabla
nueva por omisión, así que la migración que protege una tabla retira los que sus políticas no usan.
ADR-0043 añade la regla de que ninguna política distingue conexiones por un ajuste que la conexión
pueda cambiar.

**Pruebas.**

- `session-settings-open-nothing.integration.spec.ts`, como `virtex_app`, con 3 pruebas:
  - sin nadie estampado, las dieciséis tablas no muestran ninguna fila de nadie, digan lo que digan
    los ajustes (`app.declares_person` a `off` o vacío). Solo se ve el catálogo de roles de la
    plataforma, que es de todos (5d-6);
  - no queda política, función ni permiso de la versión anterior;
  - la casa no se mueve con un UPDATE de la fila, tampoco desde la conexión del administrador.

  Contra el esquema anterior fallan las tres: 414 tokens y 434 filas de `user_security` visibles.
- `verify:rls`: la regla de permisos y políticas, sobre todo el esquema.
- La ida y vuelta de la migración: el mismo esquema. Solo cambia el orden de dos entradas de ACL con
  los mismos permisos.

Estado: I · P · PG. Pendiente: CI.

## F-18 · Cambiar el siguiente número mientras se numeraba el primer documento del año: interbloqueo

**Evidencia.** `apps/backend/api/src/app/shared/number-series/number-series.service.ts`, en `4b10f68b`.
La serie se bloqueaba con `FOR UPDATE` (línea 122):

```ts
      const series = await manager.findOne(NumberSeries, {
        where: { id, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
```

y el contador del período se buscaba y, si no se veía, se creaba (líneas 148-149):

```ts
        const counter =
          (await manager.findOne(NumberSeriesCounter, { where: { seriesId: saved.id, period }, lock: { mode: 'pessimistic_write' } })) ??
          manager.create(NumberSeriesCounter, { seriesId: saved.id, period, organizationId, lastNumber: '0' });
```

Un documento toma los bloqueos en el orden contrario. `allocate` inserta el contador con
`INSERT … ON CONFLICT … DO UPDATE` y después, por la clave foránea hacia la serie, toma `FOR KEY SHARE`
sobre ella. `FOR UPDATE` choca con `FOR KEY SHARE`. Así se cruzaban:

1. Ajustes bloquea la serie y no ve contador para este año.
2. El primer documento del año inserta ese contador y espera a la serie.
3. Ajustes inserta su contador detrás del del documento y espera al documento.

Cada uno esperaba al otro, y PostgreSQL terminaba una de las dos transacciones (40P01). Si el
documento llegaba primero y aún no había confirmado, leer y luego crear insertaba detrás de él.

Reproducido de forma determinista con el servicio real, como `virtex_app` en PostgreSQL. La prueba
retiene la auditoría del cambio de Ajustes (`LOCK TABLE audit.row_changes IN SHARE MODE`)
justo después de que bloquea la serie, y numera el primer documento del año en ese momento:

```text
- "status": "fulfilled",
- "value": "PO-2026-000001",
+ "reason": [QueryFailedError: deadlock detected],
+ "status": "rejected",
```

**Alcance.** Basta que alguien mueva el siguiente número de una serie anual mientras se emite el
primer documento del año de esa serie. Pierde una de las dos operaciones: el documento o el cambio.
No sale ningún número repetido.

**Corrección.** Los dos caminos toman los bloqueos en el mismo orden:

- la serie, con `FOR NO KEY UPDATE`. Es lo que toma un `UPDATE` de columnas que no son clave, y no
  choca con el `FOR KEY SHARE` del documento. Dos cambios de la misma serie siguen turnándose;
- el contador: se abre con `INSERT … ON CONFLICT DO NOTHING` (`orIgnore`, la forma oficial de
  TypeORM), que espera al documento que lo está abriendo y después no hace nada. Luego se bloquea
  con `FOR UPDATE`.

Ningún documento espera a un cambio de serie, y un cambio espera a lo sumo al contador que un
documento abre.

**Regla general.** Leer y luego crear si no se vio no sirve cuando otra transacción puede crear la
misma fila. Se inserta con arbitraje (`ON CONFLICT`) y después se lee con bloqueo. Dos caminos que
bloquean las mismas filas las toman en el mismo orden.

**Pruebas.**

- `number-series.service.spec.ts`, «moves the next number while the year's first document is
  numbered, whichever locks first»: el orden de arriba, de forma determinista. Falla con «deadlock
  detected» contra el código anterior y pasa con la corrección, cuatro veces seguidas.
- Las 16 pruebas del servicio, con la capa de la versión anterior y sin ella.

Estado: I · P · PG. Pendiente: CI.

## F-19 · Una empresa nueva tenía su configuración de dominio solo porque un disparador de compatibilidad la creaba

**Evidencia.** La lectura del modo de emisión distingue «no escrito» de «el valor por defecto»
(`apps/backend/api/src/app/invoices/settings/fiscal-emission-mode.ts`, líneas 11-24, en `4ca3f743`):

```ts
/**
 * The company's emission mode as its settings state it, or null when the settings are not written —
 * a reader that must not guess one (the returns engine, deciding whether a filing is owed).
 */
...
  return row?.mode ?? null;
```

Que una empresa aprovisionada tuviera su fila de `invoicing_settings` no lo garantizaba ningún paso de
aprovisionamiento. Lo garantizaba la rama `INSERT` del disparador que mantenía la copia de la versión
anterior (`1790140600000-DomainOwnedSettings.ts`, líneas 455-493, en `4ca3f743`): insertar
`organization_settings` creaba la fila de cada dominio. Lo decía el propio aprovisionamiento
(`tenant-bookkeeping.provisioner.ts`, líneas 213-216, en `4ca3f743`):

```ts
    // Whether this is the company's first provisioning: its settings are created here. Its ledger
    // settings cannot tell. Inserting `organization_settings` creates them with every default
    // (`virtex_organization_settings_to_domains`, which keeps the previous version's columns in
    // step), so "no ledger settings yet" was never true once the settings below were ensured.
```

Retirar la copia (`1790202600000-SettingsOnlyInTheirDomains`) lo destapa. Una empresa aprovisionada
después no tiene fila de facturación, `organizationEmissionMode` devuelve `null` y el motor de
declaraciones trata como desconocido lo que emite. La prueba nueva lo muestra antes del paso:
`expect(await … organizationEmissionMode(manager, org)).toBeNull()`.

Lo vio primero `financial-audit.spec.ts`. El primer cambio de la política de seguridad dejó de ser
«UPDATE» y pasó a «CREATE»: la fila ya no existía antes.

**Alcance.** Toda empresa aprovisionada después de retirar la copia. Las que ya existían conservan sus
filas. Ninguna se desplegó.

**Corrección.** La fila de cada dominio la abre el aprovisionamiento, no un disparador de la tabla de
Identidad. Volver a crearla desde `organization_settings` devolvería a Identidad la dependencia que
ARQ-03 invirtió.

- `DomainSettingsStore.open()` (`contracts/settings/domain-settings.contract.ts`): da a la empresa su
  fila con los valores por defecto del esquema, si no la tiene. `EntitySettingsStore` la inserta con
  `INSERT … ON CONFLICT DO NOTHING`, con la clave primaria (la empresa) como árbitro. La fila propia de
  la organización no tiene valores por defecto, porque su moneda se declara. Su `open()` la exige y
  rechaza la empresa que llega sin ella.
- `DomainSettingsRegistry.openAll()` abre todas, todo o nada: en una transacción propia sobre la
  conexión, o dentro de la del llamador, como un SAVEPOINT. Un almacén que rechaza no deja filas de
  otros dominios, en cualquier orden de registro.
- Un paso propio del paquete fiscal, `settings.domains`
  (`organizations/provisioning/domain-settings.provisioning.ts`), después del de los libros, que
  escribe la fila de la organización con su moneda. Identidad no conoce las tablas: el registro le
  pide a cada dominio que abra la suya.
- La política de seguridad queda fuera a propósito. Solo la decide el dueño, el registro no la tiene,
  y su fila nace con su primera decisión. La auditoría registra esa decisión como la creación de la
  política, y lo dice.

**Regla general.** Si un lector distingue «sin fila» de «valor por defecto», la fila la crea un paso
nombrado del ciclo de vida, con su prueba. No un efecto lateral de otra tabla.

**Pruebas.**

- `domain-settings-provisioning.composition.spec.ts`, con los almacenes reales como `virtex_app`:
  - la empresa recibe la fila de los ocho dominios del registro, cada una con sus valores por defecto,
    y el modo de emisión pasa de `null` a `BOTH`;
  - lo que la empresa eligió se conserva, y nada se abre dos veces;
  - una empresa sin su fila propia se rechaza y no queda ninguna fila de dominio. Sin la transacción,
    la prueba fallaba con las ocho filas abiertas.
- `financial-audit.spec.ts`: la empresa empieza como la deja el aprovisionamiento. El primer cambio
  de la política es su creación, y los siguientes son cambios.

Estado: I · P · PG. Pendiente: CI.

## F-20 · Las columnas con secretos admitían texto plano y formas viejas, y rotar la clave de datos personales los dejaba ilegibles

Es lo legacy L-1 y L-2. Al retirarlo apareció un defecto que no era de compatibilidad: la rotación de
la clave no funcionaba.

**Evidencia.** El cifrado de columnas de datos personales
(`common/database/encrypted-column.transformer.ts`, en `5d5ae205`):

```ts
const CURRENT_KEY_ID = 'v1';                                    // línea 44
const PREVIOUS_KEY_ID = 'v0';                                   // línea 46
    const derived = crypto.scryptSync('dev-pii-encryption-secret', KEY_SALT, 32);   // línea 86
    parts.length === 4 ? parts : [CURRENT_KEY_ID, ...parts];    // línea 127
    if (!looksEncrypted(value)) return value;                   // línea 155
```

El formato nombraba la clave: `v1` para el secreto actual y `v0` para el anterior. Nada escribía `v0`.
La rotación que describe su propio comentario consiste en apuntar `ENCRYPTION_SECRET` al secreto nuevo
y dejar el viejo en `ENCRYPTION_SECRET_PREVIOUS`. Después de hacerla, cada valor guardado sigue diciendo
`v1`, se abre con el secreto nuevo y falla. Reproducido con el código de `5d5ae205`, sellando con el
secreto A y leyendo con B, con A como anterior:

```
sealed under A: v1.1d8Hp0H-VDWzKfKn.…
-- rotated: ENCRYPTION_SECRET=B, ENCRYPTION_SECRET_PREVIOUS=A
FAILS: Unsupported state or unable to authenticate data
-- plaintext in the column:
read: 001-1234567-8
-- no secret, development:
v1.fQht5myo1…
```

La misma ejecución muestra los otros dos defectos:

- una cédula guardada en claro se leía como si estuviera sellada;
- sin `ENCRYPTION_SECRET`, en desarrollo, se sellaba con una clave escrita en el código fuente.

`CryptoUtil.decrypt` (`shared/utils/crypto.util.ts`, en `5d5ae205`) leía, además de su forma
`v2:iv:ct:tag`:

- las dos formas de tres partes, probando una y luego otra (línea 110);
- la forma AES-256-CBC sin autenticar (línea 123);
- valores sellados con una clave derivada de la sal literal `'salt'` (línea 89).

Ninguna versión publicada escribió esas formas. Ninguna columna decía qué podía guardar: un fixture
guardaba `'x'` como secreto de un proveedor de identidad (`sso-domain-claims.spec.ts`,
`verify:rls-runtime`), y la base de pruebas tenía 54 filas así.

**Alcance.**

- Una rotación de la clave de datos personales habría dejado ilegibles todas las cédulas, las cuentas
  bancarias de empleados y proveedores y los secretos de webhooks.
- Cualquier texto plano en esas columnas se servía como dato sellado.

Nada de esto se desplegó.

**Corrección.**

- Cada columna con secreto tiene un CHECK con el patrón de su cifrador
  (`1790203100000-SealedColumnsHoldOnlySealedValues`, `CHK_<tabla>_<columna>_sealed`, diez columnas).
- La migración cuenta antes los valores fuera de forma. Si hay alguno, se detiene y nombra cada
  columna. No reescribe nada.
- Cada CHECK se añade `NOT VALID` y se valida después, para que las escrituras sigan mientras recorre
  la tabla.
- El código lee con el mismo patrón y nada más:
  - `SEALED_VALUE_PATTERN` en `CryptoUtil`;
  - `SEALED_COLUMN_PATTERN` en el cifrado de columnas.
- En el cifrado de columnas, `v1` nombra el formato y no la clave. Un valor se abre con la clave del
  anillo que lo autentica, actual o anterior, como en `CryptoUtil`. Rotar una vez y otra no exige
  tocar el código.
- Sin `ENCRYPTION_SECRET` no se sella nada, en ningún entorno. El esquema de configuración ya lo exige
  en todos.
- Los dos fixtures sellan con el cifrador real.

**Pruebas.**

- `encrypted-column.transformer.spec.ts` (nuevo): A → B → C. Lo que A selló se lee con B; lo que B
  selló se lee con C; lo de A, ya fuera del anillo, no. Además rechaza:
  - el texto plano;
  - la forma de tres partes, aunque la clave la abriría;
  - un valor manipulado;
  - sellar sin secreto, también en desarrollo.
- `crypto.util.spec.ts`: cada forma vieja, construida byte a byte con la clave actual, se rechaza. Lo
  mismo un valor sellado con la clave de la sal `'salt'`.
- `sealed-columns.integration.spec.ts`, en PostgreSQL:
  - cada columna que mapea el cifrado de columnas, según los metadatos de las entidades, y cada una que
    sella `CryptoUtil` tiene su CHECK validado con el patrón exacto del código. Ninguna otra lo tiene;
  - el patrón, evaluado por PostgreSQL, admite lo que escriben los cifradores y ninguna de las formas
    viejas.
- La migración se detuvo en `virtex_test` con
  «identity_providers.client_secret_encrypted: 54», las filas que dejaron los fixtures. Se volvieron a
  sellar con el cifrador. Ida y vuelta en `virtex_probe`: el mismo esquema.

Estado: I · P · PG. Pendiente: CI.

## F-21 · Dos rutas hacían lo mismo y el step-up de una no protegía nada

Es lo legacy L-15.

**Evidencia.** En `analytical-reporting/analytical-reporting.controller.ts`, en `7d060548`:

- `@Post('refresh-view')` (línea 57) y `@Post('synchronize-view')` (línea 70) llamaban las dos a
  `this.reportingService.rebuildFacts()`.
- Su comentario lo decía: «Se mantienen las dos rutas por compatibilidad con quien ya las llama»
  (línea 29). Ningún cliente las llamaba: ni el navegador, ni el punto de venta, ni las librerías.
- Solo la segunda pedía `@RequireStepUp(StepUpScope.REBUILD_ANALYTICAL_VIEW)` (línea 74). La misma
  operación se alcanzaba por la primera sin step-up, así que el step-up no protegía nada.

Sus cuatro permisos nombraban una vista que ya no existe:

- de inquilino: `analytics:manage_views` y `system:manage_views`;
- de plataforma: `platform:analytics:rebuild_view` y `platform:analytics:refresh_view`.

`rebuildFacts` (`analytical-reporting.service.ts`, líneas 77-78) capturaba cualquier error y lanzaba
`BadRequestError('analytical_reporting.analytical_view_could_not_synchronized_p1', { p1:
error.message })`. Un rechazo de la base se presentaba como error del llamante, un 400, y su texto
salía en la respuesta.

**Corrección.**

- Una ruta, `POST analytical-reporting/rebuild-facts`, con los controles de las dos:
  - permiso de inquilino `analytics:rebuild_facts`;
  - permiso de plataforma `platform:analytics:rebuild_facts`;
  - step-up de un solo uso `rebuild_analytical_facts`.

  No se pierde ningún control: los de cada ruta quedan en esta.
- `1790203200000-AnalyticsRebuildFactsPermission` escribe la palabra nueva en cada rol que guardaba
  una vieja, en su lugar y una vez. El rol de plataforma «Platform Operations» incluido. El down
  devuelve cada palabra nueva como las dos viejas, que juntas alcanzan lo mismo.
- `rebuildFacts` no captura nada. El fallo llega al manejador central con su causa, y el job horario
  ya maneja los suyos por empresa (`forEachTenant`).
- Se retiran el mensaje que llevaba el error y las etiquetas de los permisos viejos. Los comentarios
  que describían la vista (el DTO de dimensiones, `main.ts`) dicen lo que es ahora.

**Pruebas.**

- `analytics-rebuild-facts-permission.migration.spec.ts`, en PostgreSQL, con pasos confirmados: un
  rol con las dos palabras de inquilino, uno con solo `system:manage_views`, uno con un hueco, uno
  ajeno, y el rol de plataforma tal como lo dejó su semilla. Se prueban up, down y up otra vez.
- `analytical-ledger-facts.spec.ts` › «a rebuild that fails reaches the caller as the failure it
  is»: sin empresa, la función se niega con 42501, y ese error es el que llega, no uno con clave de
  mensaje. Con el código anterior llegaba `BadRequestError`.
- `route-authorisation.spec.ts` y las pruebas de step-up del servidor y del navegador, con el
  alcance renombrado.

Estado: I · P · PG. Pendiente: CI.

## F-22 · Cada base migrada reescribía la contraseña de un rol de todo el servidor

**Evidencia.** En `e7c43a8a`, cada vez que se ejecutaban, dos migraciones daban la contraseña del
entorno a un rol:

- `1789002100000-TenantRowLevelSecurity.ts`, líneas 129-134:
  ``ALTER ROLE virtex_app WITH PASSWORD '${appDbPassword…}'``, con `APP_DB_PASSWORD`;
- `1789030000000-AiPlatform.ts`, líneas 406-411: lo mismo para `virtex_ai_engine`, con
  `AI_ENGINE_DB_PASSWORD`.

Un rol no es de una base: PostgreSQL lo guarda una vez para todo el servidor, en `pg_authid`. De ahí
salen tres defectos:

- **Dos bases migradas a la vez chocan.** En una ejecución de la suite, dos sondas de migración en
  paralelo fallaron así: `TenantRowLevelSecurity1789002100000: tuple concurrently updated`.
- **Una base migrada con otro entorno cambia la contraseña de las demás.** Basta migrar una base de
  pruebas en el mismo servidor para que la API de otra deje de entrar.
- **La contraseña viajaba en el texto de la sentencia.** PostgreSQL advierte que puede quedar en el
  log del servidor: `log_statement = ddl` registra un `ALTER ROLE`. `tools/db/set-role-passwords.mjs`
  ya evitaba eso enviando el verificador SCRAM, pero solo para cambiarla después.

El ejemplo de entorno pedía además escribirla a mano: `ALTER ROLE virtex_app WITH PASSWORD '...'`.

La prueba nueva reproduce el choque sin depender del azar. Otra transacción tiene el rol a medio
escribir, como lo tendría la migración de otra base. La migración debe llegar al final sin esperarla.
Con el código anterior, las dos se detienen con `canceling statement due to lock timeout`.

**Corrección.**

- Las dos migraciones crean el rol y no le dan contraseña.
- `npm run db:deploy` ejecuta las migraciones y después `npm run db:role-passwords`, que da las
  contraseñas por su verificador SCRAM.
- Usan ese comando la imagen de migraciones (`apps/backend/api/Dockerfile`), CI,
  `verify:previous-version` y el simulacro de recuperación. La contraseña del simulacro pasa a tener
  los 16 caracteres que la herramienta exige.
- Se corrigen el ejemplo de entorno, el README, `docs/DEPLOYMENT.md`, la tabla de roles de
  `docs/operacion/despliegue-y-monitoreo.md`, la salida `migrate` de Terraform y el README del motor.
- Una base ya migrada no cambia: su rol conserva la contraseña que tenía.

**Pruebas.** `database/role-passwords.migration.spec.ts`:

- Ningún fuente de `migrations/` ni de `migrations/support/` da contraseña a un rol. Antes fallaba
  con los dos archivos.
- En PostgreSQL, en una base propia: cada una de las dos migraciones termina mientras otra
  transacción tiene su rol tomado, con `lock_timeout` de 5 s. El rol queda con `LOGIN` y sin
  `BYPASSRLS`.
- Para que la prueba no pase por la razón equivocada, exige que la variable de la contraseña esté
  definida, como lo está en CI.

Estado: I · P · PG. Pendiente: CI (`db:deploy` con las contraseñas de CI, de 18 y 24 caracteres).

## F-23 · La moneda de una operación entre empresas estaba en dos columnas, y la que se lee podía faltar

Es lo legacy L-3.

**Evidencia.** En `851555e4`:

- `intercompany/entities/intercompany-transaction.entity.ts`:
  - línea 76: «Legacy column, kept in step with `currencyCode` so old rows still read»;
  - línea 78: `currency: string`, un varchar sin longitud ni regla;
  - línea 80: `currency_code`, varchar(3) y **nullable**.
- `intercompany.service.ts`, línea 228: el servicio escribía las dos (`currency: currencyCode`), y
  solo él las mantenía iguales.
- La tabla admitía una fila con solo `currency`, y el código lee `currency_code` (la entidad y, por
  ella, el `currencyProp` del mapa de relaciones). Tres suites insertaban exactamente eso:
  - `consolidation.spec.ts:610`;
  - `intercompany-row-security.integration.spec.ts:32` y `:62`;
  - `tools/verify/rls-runtime.ts:305` y `:315`.
- Ninguna de las dos columnas tenía CHECK ni clave foránea. Facturas, presupuestos, facturas de
  proveedor y activos fijos sí la tienen hacia `currency(code)`.

**Corrección.** `1790203300000-IntercompanyCurrencyCode`:

- Antes de cambiar nada, cuenta lo que no puede resolver: filas con dos monedas distintas en las dos
  columnas, que la fila no permite saber cuál se contabilizó, y códigos que el maestro no conoce. Si
  hay alguna, se detiene y dice cuántas y qué códigos. No adivina.
- Llena `currency_code`, en mayúsculas, desde `currency` donde faltaba.
- `currency_code` pasa a NOT NULL, con `CHK_intercompany_transactions_currency_code` (tres
  mayúsculas) y `FK_intercompany_transactions_currency` hacia `currency(code)`, añadidos `NOT VALID`
  y luego validados.
- Retira `currency`.
- Down la devuelve, igual a `currency_code`. PostgreSQL la añade al final de la tabla: el esquema es
  el mismo salvo esa posición. Comprobado: la definición de la tabla tras down, con la columna en su
  sitio, da la misma huella que antes de up (`62cb5102`).

La entidad declara el CHECK y la relación. El DTO de creación se llama `currencyCode`, como la columna
y como el resto de la API; solo lo usaba `tools/verify/group-operations.ts`, que se actualiza.

**Pruebas.** `intercompany/intercompany-currency-code.migration.spec.ts`, en PostgreSQL, con pasos
confirmados:

- se detiene ante una fila con dos monedas y ante un código desconocido (`XQZ`), sin cambiar nada;
- up llena el código desde la columna vieja, también desde `usd ` en minúsculas y con espacio, y
  retira la vieja;
- después rechaza un código nulo (23502), en minúsculas (23514) y desconocido (23503);
- down y up otra vez.

Estado: I · P · PG. Pendiente: CI.

## F-24 · El registro de entregas fiscales dependía de un texto marcador para lo anterior a él

Es lo legacy L-5.

**Evidencia.** En `b9739aa2`:

- `1790131500000-FiscalSubmissionDeliveryLedger.ts`, línea 183: al crear el registro de entregas, la
  migración escribió por cada documento existente una transición con el motivo
  `'migration.history_starts_here'` y su número de intentos. No escribió ningún intento: el registro
  no decía que esas transmisiones hubieran ocurrido.
- `einvoicing/services/fiscal-submission.service.ts`, líneas 687-692: `priorDelivery` lo suplía con
  una segunda consulta. Si no había intentos en el registro, el documento se había tomado más de una
  vez y estaba el marcador entre sus transiciones, la respuesta era «posiblemente entregado». Un
  texto de motivo era una clave de la lógica, y el registro no era toda la verdad sobre lo que salió.
- Ninguna prueba cubría ese camino.
- En las mismas líneas 664-665, `sealIntact` aceptaba un documento sellado sin huella
  (`!claimed.payloadSha256 || …`), «sellado antes de que existiera la huella». Desde
  `CHK_fiscal_submissions_payload_digest`, `(payload IS NULL) = (payload_sha256 IS NULL)`, eso no
  puede ocurrir: la condición solo podía saltarse la comprobación.

**Corrección.**

- `1790203400000-FiscalLedgerRecordsEarlierTransmissions` escribe en el registro cada transmisión
  anterior a él como lo que es: un intento TRANSMIT, cerrado cuando empezó el registro, con entrega
  UNKNOWN. Lleva `evidence.recordedBy` para que down encuentre solo esos.
  - La regla que lee el registro ya responde «posiblemente entregado» ante una entrega UNKNOWN, así
    que la lectura no cambia.
  - Un intento que el registro ya tenía se deja como está.
  - Las transiciones marcadoras se quedan: son historia, en una tabla que solo crece.
  - Down borra solo lo suyo, con la excepción de conservación que el guardián de los registros
    fiscales ofrece para esto, fijada solo para su transacción.
- `priorDelivery` lee solo el registro. Sin intentos registrados, solo un documento ya UNKNOWN pudo
  haber salido.
- `sealIntact` compara siempre la huella.

En ninguna base del producto existía un documento anterior al registro (0 marcadores en `virtex_test`
y en `virtex_compat`): la migración no escribe nada en ellas, y la huella del esquema no cambia en
ida y vuelta (`17851793`).

**Pruebas.** `einvoicing/fiscal-ledger-records-earlier-transmissions.migration.spec.ts`, en
PostgreSQL:

- un documento tomado tres veces, con su marcador y con el primer intento ya en el registro, recibe
  los intentos 2 y 3 como UNKNOWN; el primero queda igual;
- un documento posterior al registro no recibe nada;
- down borra solo lo escrito, y después el guardián vuelve a impedir borrar un registro fiscal;
- up dos veces da los mismos tres intentos, una vez cada uno.

Las suites de facturación electrónica, que ejercen `priorDelivery` y `sealIntact` con el servicio
real (reemisión, conciliación, envío), pasan.

Estado: I · P · PG. Pendiente: CI.

## F-25 · Un consentimiento sin versión ejecutaba la más nueva, en el servidor y en el navegador

Es lo legacy L-6.

**Evidencia.** `1789006500000-ExtensionCatalogueOwnership.ts`, líneas 37-39: la columna
`consented_version_id` se dejó NULL en los consentimientos existentes, «resolved lazily on first
read». En `b9739aa2`:

- `extensions/entities/tenant-consent.entity.ts`, línea 66: la columna es `nullable: true`. En la
  línea 69, su clave foránea es `onDelete: 'SET NULL'`: borrar una versión dejaba sin versión a
  todo consentimiento que la nombraba.
- `extensions.service.ts`:
  - línea 347: `const resolved = consented ?? newest`. Un consentimiento cuya versión no estaba
    entre las de la extensión ejecutaba la más nueva;
  - líneas 351-361: un consentimiento sin versión se fijaba escribiendo **durante la lectura**, en
    el camino de cada ejecución;
  - líneas 521-528: la interfaz de la extensión montaba la versión **más nueva** para un
    consentimiento sin versión. Es código que corre en el navegador del inquilino, con las
    capacidades que concedió a otra versión;
  - línea 263: `setConsent` guardaba `consentedVersionId = null` para una extensión sin versiones.

Las tres cosas reabrían la actualización automática que la versión fijada existe para impedir.

**Corrección.** `1790203500000-ExtensionConsentsArePinned`:

- Antes de cambiar nada, cuenta los consentimientos de una extensión sin versión, que no hay a qué
  fijar. Si hay alguno, se detiene y dice cuántos.
- Fija cada consentimiento sin versión a la más nueva de su extensión: la que ya ejecutaba, y la que
  `resolveVersion` habría fijado en su siguiente lectura. Nada de lo que corre cambia.
- `consented_version_id` pasa a NOT NULL, con `FK_plugin_consent_consented_version`
  `ON DELETE NO ACTION`, añadida `NOT VALID` y luego validada:
  - una versión que un inquilino ejecuta no se puede borrar;
  - NO ACTION y no RESTRICT, para que borrar una extensión siga llevándose sus versiones y sus
    consentimientos en una sola sentencia.
- En el código:
  - `resolveVersion` ejecuta la versión consentida o, sin fila de consentimiento, la más nueva;
    una versión fijada que no es de esta extensión se rechaza;
  - no escribe nada al ejecutar;
  - la interfaz monta solo la versión consentida;
  - `setConsent` rechaza una extensión sin versión.

**Pruebas.**

- `extensions/extension-consents-are-pinned.migration.spec.ts`, en PostgreSQL:
  - se detiene ante una extensión sin versión;
  - fija el consentimiento sin versión a la más nueva y deja los fijados como estaban;
  - después rechaza un consentimiento sin versión (23502) y borrar la versión que un inquilino
    ejecuta (23503); una versión que nadie ejecuta sí se borra;
  - borrar una extensión sigue llevándose versiones y consentimientos;
  - down y up otra vez.
- `extension-consent.spec.ts`: se ejecuta la versión consentida y no una más nueva, sin escribir
  nada; una versión fijada que no es de la extensión se rechaza. Sustituyen a la prueba que exigía
  fijar «en la primera lectura».

Estado: I · P · PG. Pendiente: CI.

## F-26 · El e-CF adivinaba el municipio del texto de la ciudad y aceptaba la provincia en tres formas

Es lo legacy L-7.

**Evidencia.** En `9bf9fe16`:

- `einvoicing/regimes/do/dgii-issuer.ts`, línea 12: `municipio: municipalityCode(org.state, org.city)`.
  El municipio de cada comprobante salía de `organizations.city`, que es texto libre.
- En `dgii-catalogues.ts`, `municipalityCode` probaba cuatro lecturas del texto de la ciudad:
  - un código de seis dígitos;
  - «the legacy four-digit `PPMM`» (líneas 73 y 75);
  - uno de dos dígitos;
  - un nombre comparado sin acentos (línea 80).

  Una ciudad que el catálogo escribe de otra forma, como «Ciudad Probe», quedaba fuera del
  comprobante y nada lo avisaba.
- Según el comentario de `provinceCode`, la provincia admitía el código de dos dígitos, el de seis
  y «a legacy row holding the name», un nombre que también se comparaba sin acentos (línea 95).
- Esas formas existían porque la edición del perfil de la empresa guardaba `state` sin comprobarlo
  (`organizations/dto/update-organization.dto.ts`, líneas 27-28: solo `@MaxLength(120)`). El alta
  aceptaba solo un código de división.
- Las herramientas de verificación escribían divisiones que ninguna puerta acepta:
  - `tools/verify/registration-provisioning.ts`, línea 103: `'32'` para todo país que no fuera
    EE. UU.;
  - `tools/verify/support/qa-company-session.ts`, línea 58: `'C'` para Argentina, que codifica la
    CABA como `'00'`.

  En las bases locales quedaron 4 empresas de BR, 4 de CL y 4 de MX con `'32'` (virtex_test), y 5
  de AR con `'C'` (virtex_compat).

**Corrección.**

- **Una regla para la división.** `storedDivision(country, value)` en `markets/queries/profile.ts`:
  donde el mercado codifica sus divisiones, solo uno de esos códigos, en mayúsculas. La usan las
  tres puertas que escriben la dirección: el alta, la alta de otra empresa y la edición del perfil.
  La edición rechaza cualquier otra cosa con `organizations.state_not_division_of_country`.
- **El municipio es un dato fiscal codificado.**
  - Es el campo `municipio` del mercado dominicano (`markets/do/identity.ts`), elegido del catálogo
    de la DGII.
  - El contrato del mercado gana `FiscalFieldOption.division`: una opción que es un lugar se ofrece
    y se acepta solo dentro de la división de la dirección, y ninguna antes de elegir una. El
    validador común (`validateFiscalValues`) y la pantalla aplican la misma regla.
  - Mover la provincia vuelve a comprobar las respuestas que son lugares, y solo esas.
  - El catálogo da cada lugar una vez. Excluye la cabecera (`PPMM01`) cuando su municipio está, o
    cuando un código menor de la provincia ya la nombra: Neiba es `030001` y no existe `030100`.
  - Un distrito municipal lleva el nombre de su municipio, porque el nombre solo no identifica un
    lugar: `170102` Matanzas es un distrito de Baní y `170300` es el municipio de Matanzas.
- **El catálogo, en un solo lugar.** `DGII_TERRITORIAL_CODES` pasa a `@virtex/shared/ecf`, marcado
  puro. Así lo leen el mercado y el régimen sin crear un ciclo entre módulos.
- **El e-CF lee una sola forma.**
  - `provinceCode` solo acepta los dos dígitos, y el municipio sale de `fiscal_profile.municipio`.
  - `ecf-validator` rechaza un municipio que no está dentro de la provincia declarada
    (`einvoicing.do.municipality_outside_province`): es la última comprobación antes de firmar.
- **La pantalla.** El alta y el perfil de la empresa ofrecen los municipios de la provincia
  elegida. Al cambiar la provincia, borran el municipio que ya no corresponde y envían el perfil
  con la provincia.
- **La migración.** `1790203600000-AddressDivisionsAreCoded`:
  - antes de escribir, se detiene ante una división que no es de su mercado y dice país, valor y
    número de empresas;
  - convierte el nombre y el `PP0000` dominicanos a dos dígitos;
  - da a cada empresa dominicana el municipio que el lector anterior derivaba de su ciudad, sin
    tocar la respuesta de quien ya contestó. Nada de lo que declaraba un comprobante cambia;
  - down quita `municipio`, que la versión anterior no pregunta.
- **Las herramientas** escriben divisiones de su mercado: `SP`, `RM`, `CMX`, `TX`, `32` y `00`.

**Pruebas.**

- `organizations/address-divisions-are-coded.migration.spec.ts`, en PostgreSQL:
  - se detiene ante `BR «32»` sin cambiar nada;
  - convierte el nombre, el `PP0000` y las minúsculas;
  - deriva el municipio de la ciudad, también una cabecera tecleada y Neiba;
  - no inventa un municipio para una ciudad desconocida y respeta la respuesta dada;
  - down y up otra vez.
- `dgii-catalogues.spec.ts`:
  - la provincia se lee solo en su forma de dos dígitos;
  - cada opción es un código del esquema y nunca una provincia, cada lugar aparece una vez y las
    etiquetas son únicas por provincia;
  - el municipio solo se acepta dentro de su provincia, nunca sin ella y nunca como nombre.
- `fiscal-profile-update.spec.ts`:
  - la edición rechaza un nombre, el `PP0000` y el vacío, y guarda `' cmx '` como `CMX`;
  - mover la provincia vuelve a comprobar el municipio y no las respuestas que no son lugares.
- `ecf-xml-builder.spec.ts`: un municipio de otra provincia, o sin provincia, se rechaza.
- `fiscal-fields.spec.ts` (cliente): se ofrece el municipio solo dentro de la división y se borra
  al moverla.

Estado: I · P · PG. Pendiente: CI.

## F-27 · Dos migraciones de 1789 escribían con el seed de la aplicación, que sigue al esquema actual

Lo destapó L-9. Al dar a la empresa sintética de `verify:upgrade-path` un mercado, la actualización
desde el esquema base se detuvo:

```
✗ TenantWorkingDefaults1789009800000
    column "contributes_to_social_security" of relation "payroll_concepts" does not exist
```

**Evidencia.** En `db6e1530`:

- `1789009800000-TenantWorkingDefaults.ts`, línea 10: importa `'../seeds/tenant-defaults'`. En la
  línea 60 llama a `seedTenantWorkingDefaults` por cada empresa existente.
- `1789010300000-CountryPacks.ts`, línea 5: importa el mismo seed. En la línea 160 llama a
  `seedTenantDefaults`.
- `database/seeds/tenant-defaults.ts`:
  - línea 12: «the SAME seed runs from provisioning … and from the migration»;
  - línea 181: escribe `payroll_concepts."contributes_to_social_security"`.
- `1789480000000-PayrollContributionCatalogue.ts`, línea 76: esa columna nace después, al
  renombrar `contributes_to_tss`.

El seed de la aplicación escribe el esquema de la cabeza de la historia. Una migración que lo llama
falla en cuanto el esquema avanza más allá de ella. Aquí lo hacía cualquier base con una empresa en
un mercado con conceptos de nómina (DO) que subiera a través de 1789.

No se veía por dos motivos:

- en una base nueva no hay empresas que rellenar;
- la empresa de la sonda no tenía país (`tools/verify/upgrade-path.ts`, `insertTenant`).
  `marketFor(null)` es el mercado neutro, cuya nómina es `PAYROLL_NOT_IMPLEMENTED`
  (`markets/neutral.ts`, línea 54). Sin conceptos que escribir, la columna nunca se nombraba.

**Corrección.**

- `database/migrations/support/tenant-defaults-1789009800000.ts` fija lo que esas dos migraciones
  escriben, en el esquema de su punto de la historia (`contributes_to_tss`):
  - los datos de trabajo, los medios de pago y los parámetros de nómina de cada empresa;
  - el catálogo de unidades de medida, que solo esa migración usaba.

  Las filas salen del catálogo de mercados de hoy; las columnas son las de 1789.
- Las dos migraciones lo importan de ahí. El seed de la aplicación queda solo para el
  aprovisionamiento: `seedTenantWorkingDefaults` deja de exportarse y su documentación ya no
  promete que una migración lo ejecute.
- `verify:migration-identities` rechaza que una migración, o un módulo de `migrations/support/`,
  importe `database/seeds/`. Con la importación anterior falla:
  «1789009800000-TenantWorkingDefaults.ts: imports the application's seed».
- La empresa de la sonda de `verify:upgrade-path` tiene mercado (DO) donde existe la columna. Así
  los rellenos por mercado escriben algo y quedan probados.

**Pruebas.**

- `verify:upgrade-path` como propietario del esquema: «✓ Las 348 migraciones se aplican sobre una
  base que ya tiene un inquilino». Medido con las dos migraciones de F-28 ya en el árbol; sin ellas
  son 346.
- `verify:migration-identities`: falla con la importación anterior y pasa con la nueva.
- `database/seeds/tenant-defaults.spec.ts` y `tenant-bookkeeping.provisioner.spec.ts`: 17 de 17.

Estado: I · P · PG. Pendiente: CI.

## F-28 · El país de una empresa estaba en dos columnas, ambas opcionales, y el código las rellenaba con nada

Es lo legacy L-9.

**Evidencia.** En `db6e1530`:

- `organizations` guardaba el mercado dos veces: `country` (texto, opcional) y `fiscal_region_id`
  (uuid, opcional), cuya fila del catálogo vuelve a nombrar un país. Nada exigía que coincidieran,
  ni que existiera alguno.
- Tres caminos del propio código creaban empresas sin mercado:
  - `control-plane/onboarding/tenant-onboarding.service.ts`, líneas 339-340: el alta directa
    capturaba el fallo al buscar la región (`catch { fiscalRegionId = null; }`) y creaba la empresa
    sin libros;
  - `control-plane/onboarding/dev-tenant.seeder.ts`, líneas 122-132: si el alta fallaba, la semilla
    «retrying minimal» creaba una empresa con `countryCode: null`;
  - en el mismo servicio, línea 441, `provisionExistingTenant` existía para reparar en un arranque
    posterior lo que el primer camino dejaba a medias, y el seeder lo llamaba
    (`repairIfUnprovisioned`, línea 148).
- Los lectores compensaban la ausencia:
  - `organizations/contracts/tenant-country.resolver.ts`, líneas 65-68: el país era `country` o, si
    faltaba, el de la región;
  - líneas 86-90: `resolveOrNull` convertía cualquier fallo en `null`, también una empresa que no
    existe;
  - los contratos `companyCountryOf`, `organizationMarket` y `organizationFiscalIdentity`
    devolvían `null` «for a company that has not stated one».
- `organizations/organizations.service.ts`, líneas 80-93: la edición del perfil permitía fijar un
  país «never recorded — legacy rows», con `countryLocked` en la pantalla para lo contrario.
- `control-plane/onboarding/dto/register-user.dto.ts`, línea 103: `fiscalRegionId` se aceptaba
  «for backwards compatibility only», y la pantalla lo seguía enviando.
- El catálogo `fiscal_regions` solo se sembraba al arrancar (`LocalizationService.onModuleInit`).
  CI migra y prueba sin arrancar, así que allí estaba vacío.
- El índice único era `(tax_id, fiscal_region_id)`, y una empresa sin región escapaba de él.
  `einvoicing/regimes/regime-adapters.spec.ts`, línea 88, creaba un emisor con el NIT `900123456`
  en cada prueba y no borraba ninguno. En virtex_test quedaron 190 empresas «Emisor» con la misma
  identidad fiscal.
- Datos locales:
  - empresas sin país ni región: 1578 en virtex_test, 37 en virtex_compat y 103 en virtex_probe;
  - empresas con país y sin región: 425 en virtex_test;
  - altas pendientes sin país: 5 en virtex_test.

**Corrección.**

- **Un dato, obligatorio.** `organizations.country` es `NOT NULL` con
  `FK_organizations_country` → `fiscal_regions("countryCode")` (`ON DELETE RESTRICT`). La
  identidad fiscal es única por `(tax_id, country)` (`UQ_organizations_tax_id_country`), y
  `fiscal_region_id` desaparece. Como los códigos del catálogo van en mayúsculas, la FK también
  rechaza `'do'`. La entidad declara la relación sobre la misma columna
  (`referencedColumnName: 'countryCode'`), así que `check:schema-drift` la compara.
- **El alta nombra su mercado.** `pending_registrations.country_code` es `NOT NULL` con
  `FK_pending_registrations_country`. `pending_registration_open` y `pending_registration_claim`
  pierden `fiscal_region_id`, y `open` rechaza la clave `fiscalRegionId` (`22023`).
- **El catálogo existe sin arrancar.**
  - La proyección mercado → fila (`fiscalRegionRowFor`, en `markets/queries/fiscal-catalogue.ts`)
    la leen los dos escritores: la migración, que siembra los mercados vendidos, y el arranque,
    que mantiene cada fila al día.
  - Vive en `markets` porque una migración solo puede leer el catálogo de mercados.
  - `localization/fiscal-catalogue.integration.spec.ts` falla, nombrando el mercado, si una base
    migrada no registra alguno de los que se venden.
- **Sin caminos a medias.**
  - El alta directa ya no captura el fallo: o se crea todo, o nada.
  - La semilla de desarrollo, si falla, no crea nada y dice por qué.
  - `provisionExistingTenant`, `repairIfUnprovisioned` y la empresa «minimal» se eliminan.
  - `attachDevelopmentEntitlement` sin plan lanza el error en vez de volver en silencio.
  - Un mercado que el catálogo no registra se rechaza antes de cobrar
    (`assertMarketRegistered`).
- **Lectores honestos.**
  - `TenantCountryResolver` tiene un único método, `resolve`, que lanza `NotFoundError` si la
    empresa no existe. Se eliminan `resolveOrNull` y la lectura de la región.
  - `existingCompanyOf`, `companyCountryOf`, `organizationMarket` y `organizationFiscalIdentity`
    devuelven `country: string` y lanzan el error si la empresa no existe.
  - Quitar las ramas «sin país» que aún tienen los lectores es L-9b.
- **La pantalla.** El perfil muestra el país siempre fijo y nunca lo envía. `countryLocked`,
  `UpdateOrganizationDto.country`, `fiscalRegionId` del formulario de alta y seis mensajes
  huérfanos se retiran.
- **Las migraciones.**
  - `1790203700000-CompanyCountryIsOneFact`:
    - siembra el catálogo con `ON CONFLICT DO NOTHING`, así que conserva los ids ya
      referenciados;
    - normaliza el país y lo completa desde la región;
    - antes de restringir, se detiene ante una empresa sin mercado, de un mercado no registrado,
      cuya región nombra otro país, o una identidad fiscal repetida en un mercado;
    - down devuelve `fiscal_region_id` con la fila de cada país.
  - `1790203710000-PendingRegistrationNamesItsMarket` se detiene ante un alta sin país o de un país
    no registrado, rehace las dos funciones y conserva su dueño y sus permisos. Down las devuelve
    con la región.
- **Pruebas y herramientas.**
  - `createTestOrganization` crea cada empresa en un mercado (DO salvo que la suite nombre otro),
    con su huso.
  - Los 49 literales de empresa de las specs, los 17 `INSERT` a mano y las herramientas nombran su
    mercado.
  - `regime-adapters.spec.ts` crea un emisor colombiano por prueba y lo borra, y lo mueve de
    mercado junto con su identificador (`issuerIs('CL', …)`).
- **Datos locales.** No los toca ninguna migración.
  - Los restos de suites recibieron el mercado de su huso: CO para Bogotá y DO para el resto.
  - Los 190 emisores duplicados se borraron con la excepción de retención declarada.
  - Las 5 altas de herramientas sin país recibieron DO.

**Pruebas.**

- `organizations/company-country-is-one-fact.migration.spec.ts`, en PostgreSQL:
  - se detiene ante las cuatro causas, sin cambiar nada;
  - siembra todos los mercados y conserva el id referenciado;
  - normaliza y completa desde la región, y elimina `fiscal_region_id`;
  - rechaza empresa sin mercado (`23502`), `'ZZ'` y `'do'` (`23503`), identidad repetida
    (`23505`) y borrar un mercado en uso;
  - down y up otra vez.
- `control-plane/onboarding/pending-registration-names-its-market.migration.spec.ts`:
  - se detiene ante un alta sin país y otra en `'ZZ'`;
  - abre y reclama por el país, y rechaza `fiscalRegionId`;
  - rechaza un alta sin mercado o de un mercado no registrado;
  - down devuelve la región del catálogo y up otra vez.
- `localization/fiscal-catalogue.integration.spec.ts`: la base migrada registra cada mercado
  vendido, tal como lo describe su paquete.
- `accounting/provisioning/bookkeeping-reprovisioning.service.spec.ts`: `'ZZ'` ya no lleva a una
  moneda de reserva; la base lo rechaza.
- `tenant-onboarding.service.spec.ts`: la identidad fiscal se compara por país, y un mercado no
  registrado se rechaza antes de cobrar.
- Las 116 suites que crean empresas o altas, con el resto de la batería afectada: 1964 pruebas.
- Verificadores como propietario del esquema, todos con salida 0: rls, upgrade-path (después de
  F-27), tenancy-migration, fiscal-identity, tenancy, markets, provisioning, auth-contract,
  invoicing, ledger, purchasing y collections. `verify:rls-runtime` como `virtex_app`.

Huella del esquema en virtex_probe: antes `f08024daa3546556`; después de subir, y de subir otra vez
tras bajar, `725d40ab2ffd207d`. Al bajar, la única diferencia es la columna que vuelve al final de
`pending_registrations`.

Estado: I · P · PG. Pendiente: CI.

## F-29 · Cada módulo leía la fila de la empresa con su propio SQL, y decidía por su cuenta qué significaba un dato ausente

Es lo legacy L-9b. Desde F-28 el país es `NOT NULL` con FK, y los contratos de `organizations`
lanzan `NotFoundError` si la empresa no existe. Pero los lectores seguían escritos para una empresa
sin país, o sin fila.

**Evidencia.** En `fadb7d01`:

- `accounts-payable/vendor-bills-data-transfer.provider.ts`, líneas 186-187, leía
  `SELECT "country", "base_currency" FROM "organizations"`. Esa columna no existe:
  `ERROR: column "base_currency" does not exist`, así que la plantilla de facturas de proveedor
  fallaba para todas las empresas. La prueba nueva («offers a template sample in the company's own
  market and currency») falla con ese `QueryFailedError` en `fadb7d01`.
- `dashboard/dashboard-charts.service.ts`, línea 200, calculaba el día de la empresa con
  `now() AT TIME ZONE COALESCE(NULLIF(o."timezone", ''), 'UTC')`. Pero `'UTC'` es lo que guarda
  la columna cuando la empresa no eligió huso, y `organizationTimeZone` lo lee como «el del
  mercado». En virtex_test hay 307 empresas dominicanas con `timezone = 'UTC'`. Para ellas, «hoy»
  empezaba a las 8 p. m. del día anterior, que es justo el error que el comentario de esa consulta
  daba por corregido.
- `inventory/contracts/sellable-product.contract.ts`, líneas 87-93, buscaba la empresa para saber
  su país y comparaba la vigencia de las tasas con `CURRENT_DATE`, el día del servidor de base de
  datos. Al oeste de Greenwich, el servidor ya está en el día siguiente cada noche.
- `ai/copilot/copilot.service.ts`, línea 325, daba al modelo `countryToday(market.country)`, el
  huso del país. Una empresa con un huso propio recibía el día de un reloj que no es el suyo.
- `chart-of-accounts/account-jobs.processor.ts`, línea 171, fechaba la nota de una fusión de
  cuentas con `fiscalDate('UTC')`, es decir, con el día del servidor.
- `accounting/period-closing.service.ts`, líneas 155-170, tenía su propio `tenantCalendar`, que
  devolvía `{}` si la empresa no existía y caía en el huso por defecto. Su comentario decía que
  el libro mayor no debía depender de identidad, pero `module-boundaries.config.mjs` permite a
  todos los módulos depender de identidad, y sus contratos son superficie pública.
- La lengua de los libros tenía dos reglas:
  - `organizationBooksLanguage` (`books-language.contract.ts`, línea 20) sin país;
  - `provisionedBooksLanguage` (línea 37) con la lengua del país;
  - una tercera copia en `chart-of-accounts.service.ts`, línea 360.
- Ramas que no podían ejecutarse:
  - `dian.builder.ts`, línea 171: `organization.country ?? 'CO'`;
  - `nfe.builder.ts`, línea 203: `?? 'BR'`;
  - `(org.country ?? '').toUpperCase()` en los servicios DGII;
  - `identity?.country ?? '—'` en firma y preparación para firmar;
  - `upper(o."country")` en el archivo fiscal;
  - `payment-terms.provisioning.ts`, línea 43: un `throw` detrás de un contrato que ya lanza.
- Las pruebas escondían lo mismo. Las siete fixtures de emisor de los regímenes (`dian`, `nfe`,
  `afip`, `sii`, `sri`, `cfdi`, `sunat`) eran `{ … } as unknown as Organization` sin país, y el
  constructor ponía `'CO'` por ellas. `copilot.service.spec.ts` no tenía empresa en su base falsa:
  desde `fadb7d01` sus 14 pruebas fallan con `organizations.organization_with_id_not_found`, y no
  estaba entre las 116 suites que se corrieron para F-28.

**Corrección.**

- **Una sola regla para cada dato.** Quien necesita un dato de la empresa lo lee de su contrato:
  - país: `companyCountryOf`;
  - identidad: `organizationFiscalIdentity` y `organizationIssuerParticulars`;
  - día y huso: `organizationToday`;
  - mercado: `organizationMarket`;
  - moneda: `findOrganizationBaseCurrency`;
  - lengua de los libros: `provisionedBooksLanguage`.

  Lo hacen:
  - compras: siete servicios y la plantilla;
  - contabilidad: provisión, cierre de periodo y plan de cuentas con su proceso de fusión;
  - facturación electrónica: DGII, DIAN, NF-e, contingencias, reposiciones, archivo, firma y
    registro de regímenes;
  - facturas y su adaptador fiscal;
  - POS: venta, devoluciones, números sin conexión y política;
  - inventario, notificaciones, facturación SaaS, hojas de datos, copiloto, declaraciones y la
    identidad de la API pública.
- **Contratos que dicen la verdad.**
  - `organizationIssuerParticulars` y `organizationTimeZoneOf` lanzan `NotFoundError` y dicen el
    país;
  - `provisionedBooksLanguage` devuelve `LanguageCode` sin `null`;
  - `OrganizationFiscalIdentity.legalName` es `string` (la columna es `NOT NULL`).
- **La importación recibe el país en su contexto.** `DataTransferContext.country` lo da
  `DataTransferService` con `companyCountryOf`. Así ningún conjunto de datos lee la fila: varios
  viven en `plataforma`, que no lee empresas. `partyTemplateExample(country)` dice honestamente
  que no hay ejemplo para un mercado que el catálogo registra y que esta versión no describe.
- **El día es el de la empresa.**
  - La tasa general vigente y el resumen del tablero reciben el día de `organizationToday` como
    parámetro;
  - el copiloto y la nota de fusión de cuentas también usan ese día;
  - `CURRENT_DATE` y el `COALESCE(…, 'UTC')` desaparecen de esas consultas.
- **La API pública publica lo cierto.** `PublicApiCompany.country` es `string`:
  `docs/api/public-api-v1.openapi.json` se regeneró y `verify:public-api-compat` lo acepta, porque
  estrechar una respuesta no rompe a nadie.
- **Las fixtures son empresas reales.**
  - Cada emisor de régimen tiene su país.
  - El copiloto y el POS tienen una empresa en su base falsa: el POS, una dominicana sin RNC, que
    no entrega comprobante.
  - La prueba de documentos de proveedor ya no prueba una empresa «sin mercado», un estado que la
    FK impide.
- **La guarda.** `tools/verify/company-facts.mjs` (`npm run verify:company-facts`, en CI):
  - fuera de `identidad`, cualquier SQL que lea `organizations` (`FROM` o `JOIN`) falla;
  - la línea base `company-facts.baseline.json` solo baja: 14 archivos y 17 lecturas, cada uno
    con lo que espera;
  - lengua de los libros: L-9d;
  - día de inicio de la empresa: L-9c;
  - lecturas entre empresas y bloqueo de fila: 5e-10;
  - identificadores de un grupo: L-8.

  Con el tablero de `fadb7d01`, falla:
  `dashboard/dashboard-charts.service.ts: reads the company row ×1 (allowed 0)`.
  La entidad `Organization` ya la vigila la regla de importaciones privadas de `verify:boundaries`.
  El SQL crudo era la forma de saltársela.
- **Barrido por tipo, no a ojo.** La regla `@typescript-eslint/no-unnecessary-condition`, con
  proyecto (typescript-eslint 8.76.0), señalaba 138 ramas sobre datos de la empresa en 60 archivos.
  Ahora quedan 19, y ninguna es de la empresa: son contrapartes (`invoice.customer?.…`, con la
  relación tipada como no nula) y tipos que mienten, que corresponden al #34. No se tocó ninguna
  rama que la base no garantice.

**Pruebas.** Las cuatro primeras son nuevas: fallan con el código de `fadb7d01` y pasan con la
corrección.

- `inventory/contracts/standard-sales-tax-rate.spec.ts`: con el reloj de la aplicación el 15 de
  junio de 2020, no se aplica una tasa que entra en vigor el 16. Antes: `Received 0.09`.
- `dashboard/dashboard-charts.spec.ts`: una empresa dominicana con `timezone = 'UTC'`, a las 22:00
  del 14 en Santo Domingo, cuenta las ventas del 14. Antes: `Received 0`.
- `ai/copilot/copilot.service.spec.ts`: una empresa en Tokio, el 14 en Santo Domingo, recibe
  `today: 2026-06-15`. Antes: `today: 2026-06-14`.
- `accounts-payable/vendor-bills-data-transfer.spec.ts`: la muestra de la plantilla está en el
  mercado y la moneda de la empresa. Antes: `column "base_currency" does not exist`.
- `payment-terms/provisioning/payment-terms.provisioning.spec.ts` (ajustada): un id que no es
  empresa hace fallar la fase con `organizations.organization_with_id_not_found`, el error del
  contrato, y no con el del `throw` que se retiró.
- Las 103 suites afectadas: compras, contabilidad, facturación electrónica, todos los regímenes,
  facturas, POS, inventario, importación, copiloto, tablero y API pública. Son 1937 pruebas. Las 7
  suites que comparten un RNC fijo corrieron una a una: compartirlo es F-30.
- Verificadores como propietario del esquema, todos con salida 0: rls, fiscal-identity, tenancy,
  markets, provisioning, auth-contract, invoicing, ledger, purchasing, collections, public-api y
  books-language.
- Estáticos: boundaries (sin regresiones), data-access, company-facts, migration-identities,
  server-calendar, cited-paths, architecture-docs y public-api-compat.

Estado: I · P · PG. Pendiente: CI.

## F-30 · Las suites daban a su empresa un identificador fijo, y dos de ellas no podían correr a la vez

El identificador fiscal de una empresa es único en su mercado: lo exige el índice
`UQ_organizations_tax_id_country` (F-28). Pero las suites que emiten documentos le ponían a su
empresa el RNC del certificado de pruebas que había en disco, y varias usaban el mismo.

**Evidencia.** En `08cbb462`:

- `131190316` era el RNC de la empresa en `offline-signing.integration.spec.ts` (línea 95) y en
  `offline-documents.integration.spec.ts` (línea 64).
- `131234569` estaba en cuatro suites:
  - `einvoicing/services/fiscal-contingency.integration.spec.ts`, línea 171;
  - `einvoicing/services/fiscal-preflight.integration.spec.ts`, línea 167;
  - `contingency-cycle.integration.spec.ts`, línea 52;
  - `self-issued-purchases.integration.spec.ts`, línea 66.
- `130456781` estaba en `einvoicing/services/fiscal-archive.integration.spec.ts` (línea 80) y en
  `database/fiscal-record-retention.integration.spec.ts` (línea 79).
- `101010632` estaba en `einvoicing/regimes/do/dgii-receptor.integration.spec.ts` (línea 38) y en
  `received-document-answers.integration.spec.ts` (línea 47).
- Tenían un identificador fijo propio:
  - `compliance/compliance-till-sales.spec.ts` (`131246753`);
  - `compliance/dgii-reports.integration.spec.ts` (`130000001`);
  - `consolidation/consolidation.spec.ts`, línea 629 (`101010101`);
  - `compliance/returns/mx-electronic-accounting.integration.spec.ts` (RFC `AAA010101AAA`);
  - `einvoicing/regimes/regime-adapters.spec.ts`: el NIT `900123456` (línea 99), un RUT y un CNPJ.
- Dos suites sacaban el RNC del reloj:
  - `dgii-range-void.integration.spec.ts`, líneas 93-96: `` `1${String(Date.now()).slice(-8)}` ``;
  - `process-fiscal-binding.integration.spec.ts`, línea 20.

  Ese número no lleva dígito verificador, así que no es un RNC. Y dos procesos de jest que
  arrancan en el mismo milisegundo sacan el mismo.
- La prueba de SUNAT de `regime-adapters.spec.ts`, línea 313, esperaba que la clave del documento
  llevara `900123456`. Es un NIT colombiano: una factura peruana firmada con la identidad de un
  emisor de otro país.
- Así falló en la batería de L-9b (71 suites, `-w 3`). `offline-documents` y `offline-signing`
  dieron `duplicate key value violates unique constraint "UQ_organizations_tax_id_country"`. Una
  ejecución interrumpida antes de su limpieza había dejado en virtex_test la empresa
  `70c9f3ec-496c-4d99-8b5e-7bfec624a12c`, «Emisor QA SRL», con el RNC 131190316. Las parejas que
  comparten RNC tampoco pueden correr a la vez en dos procesos de jest: por eso hubo que correr
  siete suites con `-w 1`.

**Corrección.** Cada empresa de prueba recibe un identificador que no tiene nadie más.

- `common/database/testing/test-taxpayer.ts` (nuevo):
  - `uniqueTestTaxId(país)` genera un cuerpo al azar con la forma que usa la autoridad de cada
    mercado: RNC, NIT, RUT, RUC, CNPJ o RFC de empresa. Luego prueba las terminaciones posibles
    hasta que el validador del propio mercado acepta una (`validateTaxId`, el mismo que aplica el
    registro), así que la aritmética de cada dígito verificador no está copiada en este archivo.
    Si le piden un mercado para el que no tiene forma, lanza un error en vez de inventar un
    identificador.
  - `createTestTaxpayer` crea la empresa con un identificador nuevo. Si el índice dice que ya lo
    tiene otra empresa, genera otro.
  - `assignTestTaxId` hace lo mismo para una empresa que la suite creó por otro camino.
    Su opción `written` da la grafía con separadores que necesita la consolidación.
- `common/testing/test-signing-certificate.ts` (nuevo) fabrica durante la prueba el PKCS#12
  autofirmado que escribe `tools/dev/generate-test-ecf-certificate.mjs`. El identificador va en
  `serialNumber` y `organizationIdentifier`. Así, la empresa que firma no depende de un archivo
  con el nombre de otro identificador. Los certificados en disco siguen siendo los de las
  contrapartes, que no son empresas de la base.
- `createTestOrganization` escribe el identificador en su única sentencia `INSERT`. Antes, un
  `inTenantOf` que no existía no insertaba nada y aun así devolvía un id. Ahora lanza.
- Las 17 suites usan estas funciones y sus aserciones comparan con el identificador generado. La de
  SUNAT ahora tiene un emisor peruano con RUC.
- `process-fiscal-binding` llamaba dos veces a `dropTestOrganization`. La primera llamada cierra
  la fuente de datos, así que la segunda no borraba nada: en virtex_test quedaron ocho empresas
  «fiscal-other». Ahora borra las dos y cierra una vez. El mismo error en otras suites es F-31.

**Guarda.** `verify:app-role-suites` rechaza cualquier escritura de `organizations.tax_id` en una
suite de base de datos: en SQL (`UPDATE … SET tax_id = …`, `INSERT INTO organizations (… tax_id …)`)
o por la entidad (`getRepository(Organization).save/create/update/insert({ taxId })`). Vaciarlo
(`NULL`) está permitido. Solo está exenta una suite con base propia (`openMigrationProbe`). Contra
`08cbb462`, la guarda señala las 17 suites. `verify:boundaries` no empeora: baja de 702 a 697.

**Pruebas.**

- `common/database/testing/test-taxpayer.spec.ts`, en seis mercados: 200 identificadores por
  mercado, todos aceptados por el validador del propio mercado y casi todos distintos. Un mercado
  sin forma lanza.
- Las 15 suites que compartían RNC pasaron a la vez con `-w 4`: 193/193. Antes, las parejas solo
  podían correr con `-w 1`. Pasaron también `regime-adapters` (26/26) y `mx-electronic-accounting`
  (9/9).
- Las 140 suites que crean empresas con `createTestOrganization`, con `-w 3`: 140/140, 1060
  pruebas. Esa ejecución dejó siete empresas sin borrar, de cinco suites distintas: es F-31.

Estado: I · P · PG. Pendiente: CI.

## F-31 · Las suites dejaban sus empresas en la base, y nada lo veía

**Evidencia** (en `c01b7ea9`):

- virtex_test tenía **2472** empresas que ninguna suite borró.
- Una ejecución de las 208 suites de base de datos, con el detector de abajo y las suites tal como
  estaban, dejó **152** empresas más. Por etiqueta:
  - «PU» ×35, «COB» ×26, «INV» ×24, «OV» ×12, «PROV» ×12, «DC» ×11, «QA-RECORDATORIOS» ×8;
  - y de una a tres en cada una de otras 21 etiquetas.
- `common/database/testing/integration-db.ts:124` y `:139`: `dropTestOrganization` y
  `deleteTestOrganizations` empezaban con `if (!dataSource?.isInitialized) return;`. Una suite que
  cerraba la conexión antes de borrar no borraba nada, y no se enteraba:
  - `manufacturing/production-order-lifecycle.spec.ts:34-35`: `await db?.close();` y después
    `await dropTestOrganization(db?.admin, organizationId);`.
  - Igual en `payroll-concept-lifecycle`, `projects-lifecycle`, `warehouse-lifecycle`,
    `analytical-ledger-facts` y `tenant-unit-of-work.integration`.
- `procurement/procurement.spec.ts:73-79`: crea una empresa en cada `beforeEach`, y su `afterAll`
  solo cierra la conexión. Lo mismo pasaba en `dashboard-charts`, `overview`, `inventory-posting`,
  `collections`, `tenant-bookkeeping.provisioner` y `automatic-reminders`. Las otras 21 etiquetas
  dejaron de una a tres empresas cada una.
- `workflows/approval-flow.spec.ts:51-54` y `accounting/ledger-invariants.spec.ts:24`: la empresa
  tiene un id fijo en el archivo, y la suite empieza borrando ese id (`:125`, `:91`) por si la
  ejecución anterior lo dejó. Ese borrado al empezar escondía la fuga. Además, dos ejecuciones a la
  vez se borraban la empresa la una a la otra.
- `ai/engine/ai-run-notifier.spec.ts:55`: `DELETE FROM organizations … .catch(() => undefined)`. Si
  el borrado fallaba, nadie lo sabía.
- Cada suite creaba la empresa a su manera: `INSERT` en SQL, `getRepository(Organization).save`, o
  `create` con columnas distintas. **Seis suites fallaban desde L-9 (`fadb7d01`)** porque creaban
  empresas sin país: `exchange-rates`, `number-series.service`, `documents`, `fiscal-calendar`,
  `stock-ledger` y `pos-branch-scope`. La batería de L-9 no las corrió; lo dije entonces como
  verificado y no lo estaba.
- Una de esas empresas abandonadas descubrió F-32: no se podía borrar.

**Corrección de raíz.**

- `createTestOrganization(db.admin, etiqueta, { country, inTenantOf, taxId, booksLanguage,
  timezone, address, industry })` es la única forma de crear una empresa en una suite. Escribe la
  fila en una sola sentencia `INSERT`, con el huso del país si no se da otro.
- `deleteTestOrganizations` y `dropTestOrganization` lanzan cuando la conexión está cerrada:
  «The data source is closed, so N company (ids) would be left behind: delete every company first
  (deleteTestOrganizations), then close it once.»
- `jest.global-setup.cts` guarda los ids de las empresas que hay al empezar (`jest.test-database.cts`,
  en el global que Jest comparte entre `globalSetup` y `globalTeardown`).
  `jest.global-teardown.cts` compara al terminar y falla la ejecución si queda alguna empresa
  nueva, agrupada por etiqueta. Compara ids y no fechas, porque hay suites que fechan sus empresas
  un año atrás.
- Las 90 suites afectadas:
  - crean con la fábrica;
  - borran todo lo que crean (en `afterEach` si crean en `beforeEach`), antes de cerrar y una sola
    vez;
  - sortean sus ids por ejecución (`randomUUID()`), incluidas `approval-flow` y `ledger-invariants`.
  - `ai-run-notifier` ya no calla el error del borrado.
- `docs/arquitectura/guias/pruebas-multi-tenant.md`, regla 9.

**Guarda.**

- El detector del final de la ejecución.
- `verify:app-role-suites` rechaza una suite que crea una empresa por su cuenta:
  - `INSERT INTO organizations (`;
  - `save`, `insert` o `create` de la entidad `Organization`;
  - `.into(Organization)`.
- Si el `INSERT` es lo que se prueba, la suite lo declara (`// F-31: inserts companies itself —
  <motivo>`), y el verificador la lista en cada ejecución. Hoy solo `control-plane.spec.ts`, que
  prueba el trigger que coloca a cada empresa en su inquilino.
- Contra la versión de `c01b7ea9` de `procurement.spec.ts`, el verificador sale con 1.

**Pruebas.**

- Las 208 suites de base de datos, con `-w 3`: **208/208, 1891/1891**. El detector no encontró
  ninguna empresa nueva y virtex_test terminó con 0 empresas. Antes de esta ejecución se borraron
  las 2482 que quedaban (`DELETE 2482`, con la autorización de retención fiscal). Ese borrado solo
  fue posible después de F-32.
- La misma ejecución con las suites de `c01b7ea9` y el detector y el rechazo ya puestos:
  - fallan 12 suites y 76 pruebas: las seis de L-9 y las seis que cerraban antes de borrar, ahora
    rechazadas;
  - quedan 152 empresas.
- Las 13 suites corregidas primero (las seis de L-9 y las siete de cierre o doble borrado): 13/13,
  116/116, detector en silencio.
- `verify:app-role-suites`: pasa; con `procurement.spec.ts` de `c01b7ea9` sale con 1.
- `verify:boundaries` baja de 697 a 674. Los specs ya no importan la entidad privada `Organization`
  de otro módulo para crear su empresa, y el baseline queda fijado en 674.
- Pasan `tsc` de la aplicación y de los specs, `architecture-docs`, `cited-paths`, `tenant-scope`,
  `data-access`, `identity-writes`, `function-bodies`, `role-assignment`, `governance`,
  `typescript-prose` y `security`.

Estado: I · P · PG. Pendiente: CI.

## F-32 · No se podía borrar una empresa que hubiera contabilizado un ajuste de inventario

**Evidencia** (en `c01b7ea9`, sobre virtex_test migrada):

```
DELETE FROM organizations WHERE id = <empresa «INV» con un ajuste POSTED>;
ERROR: update or delete on table "products" violates foreign key constraint
       "FK_inventory_adjustment_lines_product" on table "inventory_adjustment_lines"
```

El borrado de una empresa es el camino del offboarding y de toda solicitud de supresión de datos.
Baja por las cascadas desde `organizations` por todos los caminos a la vez, y PostgreSQL ejecuta cada
cascada como una sentencia propia, en un orden que no elegimos. En este caso los productos se fueron
antes que los ajustes cuyas líneas los nombran, y la comprobación inmediata de esa referencia falló.

`TenantErasureCompleteness1789008100000` y `ProtectReferencedMasterData1789007600000` ya habían
fijado la regla: una referencia entre dos tablas de la misma empresa se comprueba al confirmar
(`NO ACTION DEFERRABLE INITIALLY DEFERRED`). Las referencias que llegaron después no la siguieron y
nada lo comprobaba. Esta consulta (está en la guarda de abajo) devolvía **94** referencias
inmediatas entre tablas que se borran con su empresa: 59 `NO ACTION` y 35 `RESTRICT`. Entre ellas:
17 hacia `branches`, 16 hacia `accounts`, 6 hacia `journal_entries`, 5 hacia `vendor_bills`, 5 hacia
`warehouses` y 4 hacia `payment_terms`.

Ninguna suite lo veía porque `inventory-posting.spec.ts` nunca borraba sus empresas (F-31). En cuanto
empezó a borrarlas, 10 de sus 23 pruebas fallaron con ese error.

**Corrección de raíz.**

- `TenantErasureOrderIndependent1790203720000`:
  - lista una por una las 94 referencias (tabla, nombre, columna, destino y acción anterior);
  - una `NO ACTION` solo cambia cuándo se comprueba (`ALTER CONSTRAINT … DEFERRABLE INITIALLY
    DEFERRED`), sin recorrer ni reescribir la tabla;
  - una `RESTRICT` se elimina y se vuelve a crear como `NO ACTION` diferida en la misma transacción;
  - `down` deja cada referencia como estaba.
- Una referencia de una tabla a sí misma que es `NO ACTION` no se toca: las dos filas se van en la
  misma sentencia de cascada.
- Las entidades declaran lo mismo (`onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED'`): 79
  relaciones en 33 archivos de entidad, más `IssuedAtBranch`, que cubre las otras 15 (las de documento
  a sucursal). Así `check:schema-drift` no ve diferencia: «No schema drift beyond the documented
  objects».
- Lo que protegía cada referencia se mantiene. Borrar sola una sucursal, un producto, una cuenta o un
  término de pago que un documento nombra sigue rechazándose, ahora al confirmar.
  `BranchesService.remove` y `PaymentTermsService.remove` borran en una transacción propia, así que
  el rechazo les llega y siguen respondiendo `organizations.branches.in_use` y `payment_terms.in_use`.

**Guarda.** `tenant-deletion.spec.ts`:

- «a company's delete does not depend on the order PostgreSQL cascades in»: calcula las tablas que se
  borran con su empresa (por `ON DELETE CASCADE` desde `organizations`, directamente o a través de un
  padre) y exige que ninguna referencia entre ellas se compruebe al instante. Una referencia nueva que
  no siga la regla hace fallar la prueba con su nombre.
- La siembra de la empresa incluye ahora un conteo físico contabilizado con una línea que nombra el
  producto, y «seeds every table…» lo comprueba.

**Pruebas.**

- `tenant-deletion.spec.ts` contra virtex_test **sin** la migración (después de `migration:revert`):
  fallan 3 de 9, con el error de arriba: «removes a tenant…», «refuses to delete a product…» y la
  guarda nueva. **Con** la migración: 9/9.
- Después de `down`, las 94 referencias del catálogo son idénticas a las de antes de subir (`diff`
  vacío). Al volver a subir, la consulta de la guarda devuelve 0.
- `branches.service.spec`, `payment-terms.service.spec`, `tenant-deletion`, `inventory-posting`,
  `stock-ledger`, `pos-branch-scope` y `same-tenant-references`: 67/67.
- La empresa de virtex_test que no se podía borrar se borra (`DELETE 1`, en una transacción que se
  revierte).

Estado: I · P · PG. Pendiente: CI.

## F-33 · El huso de una empresa valía `'UTC'` cuando no lo había elegido, y su primer día era el del servidor

**Evidencia** (en `b694b67a`):

```
organizations/entities/organization.entity.ts:205   @Column({ default: 'UTC' })
shared/fiscal-clock.ts:76      if (org?.timezone && org.timezone !== 'UTC') return org.timezone;
shared/fiscal-clock.ts:77      return knownMarket(org?.country)?.profile.timeZone ?? DEFAULT_FISCAL_TIME_ZONE;
organizations/organizations.service.ts:484   createOrganizationDto.timezone && createOrganizationDto.timezone !== 'UTC'
libs/shared/types/…/zoned-date.ts:56   const formatter = formatterOf(timeZone) ?? (formatterOf(FALLBACK_TIME_ZONE) …);
shared/database/period-close-due.ts:21   >= (SELECT o."created_at"::date FROM "organizations" o WHERE …)
compliance/fiscal-report-filings.service.ts:102   (SELECT o."created_at"::date FROM "organizations" o WHERE o."id" = $1),
```

- **Un valor con dos significados.** La columna tomaba `'UTC'` por defecto y nada la escribía.
  `organizationTimeZone` (16 llamadas) leía `'UTC'` como «no lo eligió» y devolvía la zona del país, y
  el alta sustituía un `'UTC'` explícito por esa misma zona. Una empresa que de verdad lleva sus
  libros en UTC no podía decirlo.
- **Un país desconocido o una zona inválida se fechaban en UTC sin avisar.** `DEFAULT_FISCAL_TIME_ZONE`
  y `FALLBACK_TIME_ZONE` daban UTC en silencio. Un e-CF firmado a las 20:30 en Santo Domingo queda
  fechado al día siguiente.
- **Lectores que no pasaban por la regla:**
  - `sales/services/quotes.service.ts:452`:
    `fiscalDate(this.zones.get(quote.organizationId) ?? 'UTC')`. Un mapa en memoria se llenaba solo al
    crear una cotización, así que listar o abrir cotizaciones en un proceso que no había creado
    ninguna juzgaba su vencimiento en UTC.
  - `i18n/request-locale.ts:101`: `tenant?.timezone || 'UTC'`.
  - `overview/overview.service.ts:195`: `startOfDay(new Date())`, la medianoche del proceso.
- **El día del servidor en el SQL.** Once consultas comparaban con `CURRENT_DATE`:
  - `accounting/inbox/accounting-inbox.provider.ts:57`
  - `ai/forecasting/forecasting.service.ts:204`
  - `control-plane/control-plane.service.ts:153`
  - `dashboard/dashboard-charts.service.ts:99, 124, 170, 268, 283, 357, 395`
  - `invoices/invoices.service.ts:2870-2871`
- **El primer día de la empresa era el del servidor.** Qué cierres debe y desde cuándo vencen sus
  declaraciones se calculaba con `created_at::date`. `created_at` es una hora de pared en la zona del
  servidor (UTC). Una empresa creada el 30 de septiembre a las 21:00 en Santo Domingo empezaba el 1 de
  octubre, así que septiembre no le tocaba cerrarlo.

**Corrección de raíz.**

- `CompanyCalendarFacts1790203730000`:
  - Una empresa guardada con `'UTC'` recibe la zona de su mercado, la misma con la que ya la leía cada
    lector, así que ninguna fecha cambia. Las 19 zonas están escritas en la migración (F-27).
  - Una empresa en un mercado sin zona en la lista, o con una zona que no lo sea, detiene la migración
    y se nombra.
  - La columna pierde el valor por defecto.
  - `books_opened_on` (date, NOT NULL) es el día en que la empresa empezó, en su zona. Las existentes
    reciben el día de `created_at` en su propio calendario.
  - El disparador `virtex_organizations_calendar_facts` rechaza con 23514 una zona que no sea `UTC` o
    una zona IANA con área (`America/Santo_Domingo`, `Etc/GMT+4`) que PostgreSQL conozca. Al insertar
    sin día de apertura, pone hoy en la zona de la empresa.
  - `down` quita el disparador, la función y la columna y devuelve el valor por defecto; las zonas que
    escribió se quedan.
- **Una sola regla de zona** (`isIanaTimeZone` en la aplicación y en el disparador). Al probar apareció
  que `pg_timezone_names` incluye `localtime` (el reloj del servidor, justo lo que el huso existe para
  dejar fuera), `Factory` y `posixrules`, y que Node no puede leer `Factory`. `pg_timezone_names` por sí
  solo no bastaba.
- **Sin respaldo silencioso:**
  - `zonedDateTime` lanza `UnknownTimeZoneError`.
  - `marketTimeZone(country)` y `countryToday` rechazan un mercado desconocido
    (`organizations.country_country_not_available_yet`).
  - Se retiran `organizationTimeZone`, `DEFAULT_FISCAL_TIME_ZONE`, `TimeZoneBearingOrganization` y
    `FALLBACK_TIME_ZONE`.
- **Alta de empresa:**
  - Toma la zona elegida o la de su mercado, y rechaza una inválida (`organizations.time_zone_unknown`).
  - Una filial toma la zona de su propio mercado, como ya ocurría en la práctica: la de su matriz era
    `'UTC'` y se leía como la del país de la filial.
- **El calendario de la empresa es un contrato** (`organizationCalendar`: zona, hoy y día de
  apertura):
  - `periodCloseDueSql` y `activeSince` reciben el día de apertura como parámetro, y las dos entradas
    L-9c salen de `company-facts.baseline.json` (14 → 12 archivos, 17 → 15 lecturas).
  - Las once consultas reciben el día de la empresa.
  - `QuotesService.view(quote, today)` recibe el día de quien la llama; ya no hay mapa en memoria.
  - El contexto de idioma y `UserResponse.timezone` declaran la zona como siempre presente.
  - `CertificateOwner.timeZone` es obligatorio, y `signer-identity` usa `marketTimeZone`.

**Guardas.**

- `company-calendar-facts.migration.spec.ts` (base propia migrada hasta justo antes):
  - la migración se detiene ante `localtime` y ante un mercado sin zona, sin cambiar nada;
  - `'UTC'` pasa a ser la zona del mercado y una zona elegida se conserva;
  - una empresa creada el 1-10 a las 01:00 del servidor abrió sus libros el **30-09** en Santo Domingo,
    y una de Tokio creada el 30-09 a las 16:00 los abrió el **1-10**;
  - `UTC` explícito se conserva, y sin zona la inserción falla con 23502;
  - siete zonas inválidas fallan con 23514, al insertar y al actualizar;
  - el día de apertura por defecto es hoy en la zona de la empresa;
  - `down` y otra vez `up`.
- `fiscal-clock.spec`: `isIanaTimeZone` acepta y rechaza lo de arriba; un mercado y una zona
  desconocidos se rechazan.
- `fiscal-calendar.spec`: el día de una empresa colombiana sin zona propia es el de Bogotá, y el de una
  que eligió UTC es el día UTC.
- `dashboard-charts.spec`: «reports the month in whose last day the company opened its books, on its
  own calendar». Una empresa creada el 1-10-2025 a las 01:00 UTC (el 30-09 a las 21:00 en Santo
  Domingo) debe el cierre de septiembre. Con el día del servidor (`'2025-10-01 01:00'::timestamp::date`,
  lo que hacía `created_at::date`) la misma prueba falla: «Expected: true, Received: false».

**Pruebas.**

- La migración se aplicó a virtex_test (`migration:run`), se revirtió y se volvió a aplicar.
  - A mano: `localtime` se rechaza; una empresa de Tokio abre sus libros hoy en Tokio; sin zona, 23502
    en `timezone`.
- Tipos: `tsc` de la aplicación y de los specs, salida 0.
- Las 609 suites del backend: **606 pasan, 7362 de 7371 pruebas**, y quedan 0 empresas en virtex_test.
  Los 9 fallos están en tres suites que ya fallaban en `b694b67a` (comprobado en un worktree de ese
  commit): `product-vision.service.spec` (5), `order-mail.handler.spec` (3) y `ai-evaluation/harness.spec`
  (1). Pasan en `1b947dea` y fallan desde L-9 (`fadb7d01`): sus dobles de base de datos no tienen
  empresa. Se corrigen en F-34.

Estado: I · P · PG. Pendiente: CI.

## F-34 · Tres suites y el evaluador de IA probaban contra una base sin empresa

**Evidencia.** En `b694b67a`, `product-vision.service.spec` (5 pruebas), `order-mail.handler.spec` (3) y
`ai-evaluation/harness.spec` (1) fallaban con:

```
NotFoundError: organizations.organization_with_id_not_found
  at existingCompanyOf (src/app/organizations/contracts/company.contract.ts:30:28)
  at organizationMarket (src/app/organizations/contracts/market.contract.ts:21:24)
```

Pasan en `1b947dea` y fallan desde L-9 (`fadb7d01`) y L-9b, cuando los lectores dejaron de tratar una
empresa ausente como «sin mercado» y empezaron a informarlo. `fakeTenantDataSource` no encuentra nada
salvo que la prueba le dé el `findOne`, y su comentario seguía describiendo la regla vieja («a company
with no market stated»).

El mismo doble construye el copiloto de `npm run ai:eval` (`ai-evaluation/harness.ts`), así que la
evaluación real fallaba en **todos** sus casos de copiloto. Al cerrar L-9 di la verificación por
hecha sin haber corrido estas suites, que no usan la base de datos.

**Corrección de raíz.**

- `organizations/contracts/testing/company-double.ts` está junto al contrato que sustituye
  (`companyOf`):
  - `testCompany(id, hechos)` es una empresa en un mercado (DO salvo que se diga otro), con la zona de
    ese mercado (`marketTimeZone`) y su día de apertura;
  - `findOneOverCompanies(...)` responde a `findOne(Organization, { where: { id } })` con esas empresas,
    y a cualquier otra entidad con nada.
- Las dos suites le dan a su doble la empresa para la que actúan.
- El evaluador recibe el caso entero (`evalCopilot(gateway, item)`), y su base contiene la empresa del
  caso, con el país y la lengua de los libros del caso.
- El comentario de `fakeTenantDataSource` describe la regla actual y remite al doble.
- La frontera de módulos no cambia (674 = línea base): el doble se publica en `contracts/`.

**Pruebas.** Las tres suites: 24/24. `tsc` de los specs (incluye `ai-evaluation.eval.ts`): 0.

Estado: I · P. Pendiente: CI.

## F-35 · El alta de desarrollo sin planes respondía con el mensaje de un pago que se revierte

**Evidencia.** En `b694b67a`, `npm run verify:message-params`:

```
✗ 1 message(s) would show a raw {{placeholder}}: the call site does not send it.
  apps/backend/api/src/app/control-plane/onboarding/tenant-onboarding.service.ts:397
  auth.your_plan_could_not_activated_your  — missing: pendingId
```

Al cerrar L-9 (`fadb7d01`), `attachDevelopmentEntitlement` dejó de crear en silencio una empresa sin
plan y pasó a lanzar un error. Para eso reutilicé el mensaje del alta pagada: «Tu pago está registrado
y lo estamos revirtiendo automáticamente. Referencia: {{pendingId}}». En el camino del sembrador de
desarrollo no hay pago ni referencia, así que el mensaje es falso y muestra `{{pendingId}}` sin
sustituir. El verificador lo detectaba, pero no lo corrí al cerrar L-9.

**Corrección de raíz.** El error tiene su propio mensaje, `auth.no_subscription_plan_in_catalogue`
(es, en, pt), que dice lo que falta: el catálogo de planes está vacío y la empresa no se creó.

**Pruebas.**

- `tenant-onboarding.service.spec`, «refuses the tenant when the plan catalogue is empty, saying that
  is what is missing». Es la primera prueba de `provisionTenantDirect`: 27/27.
- `verify:message-params`: «957 keyed messages with placeholders: every one gets its parameters».
- `verify:localized-errors` y las suites de `i18n` (68/68).

Estado: I · P. Pendiente: CI.

## F-36 · Herramientas sin huso tras L-9c, y duraciones que el token y su cookie leían distinto

Al cerrar L-9c, F-34 y F-35 corrí los verificadores de las áreas que tocaba, no todos. Al correr los 77
`verify:*` sobre `4098354c` fallaron seis. Cuatro eran míos o anteriores al código, uno era del
ejecutor y uno es de infraestructura.

**1. Herramientas que L-9c rompió (`1e5b4725`).** `verify:ecf` todavía llamaba a la función que L-9c
retiró:

```
TypeError: (0 , fiscal_clock_1.organizationTimeZone) is not a function
```

`verify:fiscal-identity` creaba la empresa sin huso, y desde `CompanyCalendarFacts1790203730000` la
columna no tiene valor por defecto:

```
QueryFailedError: null value in column "timezone" of relation "organizations" violates not-null constraint
```

`verify:rls`, `verify:upgrade-path` y `verify:cross-tenant-membership` insertaban empresas de la misma
forma. Las cinco herramientas dan ahora el huso que la aplicación da al crear una empresa:
`marketTimeZone(country)`, o el huso dominicano donde la herramienta escribe SQL. `upgrade-path` solo
lo da cuando la columna existe, porque recorre esquemas anteriores.

**2. Duraciones redondeadas a segundos (anterior, `b694b67a`).** `verify:money-rounding`:

```
account-unlock.service.ts:81       Math.round(UNLOCK_LINK_TTL_MS / 1000)
password-recovery.service.ts:90    Math.round(this.convertToMs(expirationTime) / 1000)
pending-registration-store.ts:85   Math.round(ttlMs / 1000)
```

No son importes, pero el verificador acierta en que algo está mal: el redondeo oculta una duración que
no es un número entero de segundos. Debajo había un defecto mayor. Las duraciones de la configuración
se leían con dos analizadores. La cookie usaba `parseDuration`, que acepta `s, m, h, d, w` y formas
compuestas, y rechaza al arrancar lo que no entiende. El JWT, el inicio de sesión suplantado y el
enlace de recuperación usaban `ms`, directamente o a través de `jsonwebtoken`. Los dos discrepan:

```
ms('1h30m')  → undefined     parseDuration('1h30m') → 5 400 000
ms('3600')   → 3600 (3,6 s)  parseDuration('3600')  → Error
```

Con `JWT_ACCESS_EXPIRATION=1h30m`, la cookie duraba hora y media y el token no se podía firmar. Con
`3600`, el token caducaba a los 3,6 segundos.

**Corrección de raíz.** Hay un solo analizador, `parseDuration`. Lo usan `TokenService` (firma RS256 y
HS256, ventana de suplantación, caducidad del refresco), `SessionService`, `PasswordRecoveryService`,
el paso de step-up de `AuthService` y las `signOptions` del `JwtModule`. Ninguno pasa ya una cadena a
`jsonwebtoken`. La conversión a segundos es `wholeSeconds` (`common/dates`): no redondea, y lanza
`RangeError` si la duración no es un número entero y no negativo de segundos. Las tres llamadas
anteriores la usan. Se retiran el `convertToMs` privado y los tres `import ms`. La dependencia `ms`
queda en `package.json`, porque cambiar dependencias no es parte de este hallazgo.

**3. Marca de obligatorio en un campo que no se pide (anterior, `fadb7d01`).**
`verify:required-markers`:

```
company-profile.page.html: "country" is marked required and is not
```

Desde L-9 el país del perfil se muestra bloqueado (control deshabilitado, sin validador) y no viaja en
la edición. El asterisco invitaba a rellenar un campo que no se puede editar, así que se retira.

**4. Ejecutor, no código.** `verify:rls-runtime` se negó a correr: «Este script debe correr como
virtex_app». Mi ejecución lanzó los 77 como `postgres`. CI corre como `virtex_app` los doce que lo
piden, y aquí se repiten de esa forma.

**5. Infraestructura.** `verify:infrastructure-environment` lee la salida de
`terraform test -json -verbose`, y este contenedor no tiene `terraform`. Queda pendiente de
infraestructura; CI lo corre.

**Pruebas.**

- `auth/services/token-lifetime.spec` (nueva, 3/3). Construye `TokenService` con su constructor y
  comprueba lo siguiente:
  - firma un token de acceso que vive lo que dura su cookie, también con `1h30m` y `7d`;
  - el token HS256 vive 5400 s con `1h30m`;
  - `'3600'` se rechaza con «Invalid duration "3600"» en vez de leerse como milisegundos.
  - Sobre `b694b67a` la primera falla: `ms('1h30m')` no da una duración.
- `common/dates.spec` › `wholeSeconds`: 86 400 s en un día. Se rechazan 1500 ms, 999, -1000, NaN e
  infinito.
- Suites de `auth` y `control-plane/onboarding`: 54/54 suites, 540/540 pruebas.
- `verify:money-rounding` ✓, `verify:required-markers` ✓ (152 controles), `typecheck:tools` 0.
- Los seis verificadores repetidos, y los doce del rol de aplicación como `virtex_app`: véase el
  commit.

**Lección.** Un hallazgo no está cerrado hasta que pasan todos los `verify:*`, la ejecución completa
de jest y `typecheck:tools`, no solo los de su área.

Estado: I · P · PG. Pendiente: CI; `infrastructure-environment` pendiente de infraestructura.

## F-37 · El primer día de una cuenta y las ventanas de IA salían del reloj del servidor (L-9e)

**Evidencia.** En `a13e6a10`:

```
accounts.effective_from = ('now'::text)::date        -- pg_attrdef: es CURRENT_DATE
account.entity.ts:236   @Column({ name: 'effective_from', type: 'date', default: () => 'CURRENT_DATE' })
account.entity.ts:237   effectiveFrom: Date;
```

`CURRENT_DATE` es el día del `TimeZone` de la sesión de base de datos. No es el calendario de la empresa
ni uno fijo. La primera prueba de `accounts-state-their-first-day.migration.spec` lo demuestra sobre el
esquema anterior: la misma cuenta, escrita sin fecha desde dos sesiones (`Pacific/Kiritimati` y
`Pacific/Pago_Pago`), recibe dos primeros días distintos. `ChartOfAccountsService.create` resolvía la
fecha (FIN-COA-01), pero el resto de escritores dependía del valor por defecto sin decirlo:

- 23 `INSERT` crudos en 21 suites;
- 36 escrituras por repositorio en 28 suites;
- `verify:ledger-close`.

Alrededor había otros puntos frágiles:

- **Fechas tipadas como instantes.** `chart-of-accounts.service.ts:471-474` escribía
  `effectiveFrom as unknown as Date`. En `:683` y `:686` hacía `new Date(effectiveFrom)`: un día
  convertido en instante, que solo volvía a ser el mismo día porque la sesión corría en UTC.
- **Ninguna regla impedía una vigencia que termina antes de empezar.** La edición cambiaba las dos
  fechas por separado.
- **Presupuesto de IA en UTC.**
  - `ai-settings.service.ts:137` y `:139` usaban
    `date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.
  - `:172` usaba `new Date().toISOString().slice(0, 7)` como clave de las alertas.
- **Pantalla de uso de IA en el mes de la sesión.** `ai.controller.ts:110` usaba
  `date_trunc('month', now())`. Eran dos «este mes» distintos, y ninguno era el de la empresa.
- **Ventana de apertura automática de ejercicios en UTC.** `period-status.ts:267` usaba
  `new Date().getUTCFullYear()`, así que el 31 de diciembre a las 20:00 en Santo Domingo la ventana ya
  estaba en el año siguiente.
- **Año del navegador.** `sequences.page.ts:60` y `signing-certificate-card.component.ts:69` tomaban
  el año del navegador.
- **El verificador solo veía días.** `verify:server-calendar` buscaba `.toISOString().slice(0, 10)` y
  nada más. Con la regla nueva aplicada a `a13e6a10` encuentra diez sitios: estos ocho y dos años de
  copyright.
- **Baseline con entradas muertas.** `date-columns-baseline.json` arrastraba la entrada `expiryDate`
  de una entidad de almacén de inventario (inventory/entities/warehouse.entity.ts) que ya no existe.
  El verificador la contaba como «carried» y dejaba su hueco libre.

**Corrección de raíz.**

- **Migración `AccountsStateTheirFirstDay1790203740000`:**
  - retira el `DEFAULT CURRENT_DATE`, de modo que un `INSERT` sin primer día falla con `23502:
    effective_from`;
  - añade `CHK_accounts_validity` (`effective_to IS NULL OR effective_to >= effective_from`);
  - antes de aplicarse, se detiene si hay cuentas con la vigencia invertida y las lista; no cambia
    ninguna fila;
  - `down` restaura el valor por defecto y retira el check.
- **Entidad.** `effectiveFrom: string` y `effectiveTo?: string | null`, sin valor por defecto y con
  el `@Check`. Sale de la baseline de `date-columns`.
- **Servicio.** `ChartOfAccountsService` escribe los días como días, sin `as unknown as Date` ni
  `new Date(...)`. `assertValidityOrder` rechaza en el idioma de la empresa
  (`chart_of_accounts.validity_ends_before_it_begins`, es/en/pt) lo que el check rechazaría en la base.
  En el guard temporal sobra el «si tiene primer día».
- **Escritores sin fecha.** Declaran su primer día:
  - 26 inserciones, incluidas las de varias líneas y varias filas de `ledger-invariants` y
    `approval-flow`;
  - 38 escrituras por repositorio, incluidas las de `getRepository('accounts')` en `financial-audit`;
  - la herramienta.
  Las que mi barrido no cubría las encontró la base de datos en la ejecución completa, con `23502:
  effective_from`.
- **Calendario de la empresa en SQL.** `shared/database/company-calendar-sql` da los límites de su día
  y de su mes (`startOfCompanyDaySql`, `startOfCompanyMonthSql`, `companyMonthSql`).
  - `AiSettingsService.spend` cuenta el mes y el día de la empresa con su huso, y devuelve el mes
    (`YYYY-MM`) leído en la misma consulta.
  - `afterCall` usa ese mes como clave de las alertas.
  - `AiController.usage` usa el mismo mes.
- **Año de la empresa.** `openYearOf` usa el año de `organizationToday`, y el cliente usa
  `tenantToday()`.
- **`verify:server-calendar` ampliado.**
  - En TypeScript: recortes a año, mes o día de `toISOString()`, y `get(UTC)FullYear/Month/Date/Day()`
    sobre `new Date()`.
  - En SQL: `CURRENT_DATE`, `LOCALTIMESTAMP`, `'now'::date`, `now()::date` y
    `date_trunc('…', now())` sin huso o con `'UTC'` literal.
  - Las migraciones quedan fuera porque son historia. Los dos años de copyright llevan
    `server-calendar-allow` con su motivo.
- **`verify:date-columns` falla con una entrada de la baseline que ya no es cierta.** El trinquete
  solo gira en un sentido.

**Límite documentado.** El verificador lee expresiones, no valores. `const now = new Date();
now.getUTCFullYear()` pasa sin aviso. El calendario de quien recibe una fecha es el del contrato
(`organizationToday`, `organizationCalendar`).

**Pruebas.**

- `accounts-state-their-first-day.migration.spec` (5/5) sobre una base propia:
  - antes, dos sesiones daban dos días;
  - se detiene en una cuenta invertida y la nombra;
  - después: `23502: effective_from`, `23514: CHK_accounts_validity`, y las fechas declaradas se
    respetan desde cualquier huso;
  - ninguna columna del esquema tiene por defecto un día del servidor;
  - `down` y `up` de nuevo.
- `ai-settings.service.spec` › «counts the company's month on its own clock, not the server's». Una
  empresa en `Pacific/Kiritimati` (UTC+14) gasta 1 USD un minuto antes de que empiece su mes y 2 USD un
  minuto después. El mes cuenta 2, y la clave es su `YYYY-MM`. Con la consulta anterior el segundo gasto
  caía en el mes UTC anterior.
- `verify:server-calendar` ✓ (2801 archivos). Sobre `a13e6a10` marca los diez sitios.
- `verify:date-columns` ✓ (14 entradas). Sobre `a13e6a10` marca la entrada muerta.
- Migración aplicada a `virtex_test` y `virtex_appv`. Deriva: «No schema drift beyond the documented
  objects».
- tsc de la aplicación y de las specs: 0. Cliente: 9 suites y 96 pruebas.

Estado: I · P · PG. Pendiente: CI.

## F-38 · La lengua de los libros: siete lectores, siete reglas, y una columna que aceptaba cualquier texto (L-9d)

**Evidencia.** En `31b31b71`:

```
organization.entity.ts:230          @Column({ name: 'books_language', type: 'varchar', length: 5, nullable: true })
tenant-bookkeeping.provisioner.ts:152   await manager.update(Organization, { id: organization.id }, { booksLanguage: language });
books-language.contract.ts:18       return isLanguageCode(language) ? language : DEFAULT_LANGUAGE;
books-language.contract.ts:31       return languageOfCountry(organization.country) ?? DEFAULT_LANGUAGE;
ledger-narrative.service.ts:125     const language = organization?.booksLanguage ?? DEFAULT_LANGUAGE;
ai/language.ts:8                    return names[(booksLanguage ?? '').slice(0, 2).toLowerCase()] ?? 'Spanish';
return-dataset.ts:777               return organization.booksLanguage ?? marketFor(organization.country).profile?.booksLanguage ?? null;
request-locale.ts:103               booksLanguage: tenant?.booksLanguage ?? language,
tenant-defaults.ts:38               return base === 'en' || base === 'pt' ? base : 'es';
locale.store.ts:135                 () => this._tenantContext()?.booksLanguage ?? this._language(),
```

La columna la escribía el aprovisionamiento, con un `UPDATE` posterior a la creación. Un módulo que
sembraba sus maestros en el mismo evento la leía antes de que existiera, y cada lector decidía por su
cuenta qué significaba «sin lengua». Una spec sobre `31b31b71` toma una empresa de EE. UU. creada sin
lengua y pregunta a cada lector:

```
{"stored":null,"organizationBooksLanguage":"es","provisionedBooksLanguage":"en",
 "booksLanguageName":"Spanish","localeForAnEnglishReader":"en","localeForAPortugueseReader":"pt"}
stored fr: fr → organizationBooksLanguage es · provisionedBooksLanguage en
```

- La misma empresa estaba en español para las dimensiones y en inglés para los términos de pago.
- El asistente escribía en español, y la vista de libros seguía la lengua de quien leyera.
- La columna aceptó `fr`, y cada lector lo ignoró a su manera.
- Ya con la lengua escrita, `seedLanguage` cortaba lo que hubiera antes de un guion y daba español a
  todo lo demás.
- Dos lectores de nombres de cuenta (`accountNameIn` y la declaración de `return-dataset`) probaban
  español en segundo lugar, fuera cual fuera la lengua de los libros.
- El plan de cuentas inicial se construía en la lengua del mercado y no en la de la empresa. Una empresa
  dominicana con libros en inglés habría guardado los nombres en español bajo la clave `en`.

**Corrección de raíz.**

- **La base de datos.** Migración `BooksLanguageIsOneFact1790203750000`:
  - `books_language` es NOT NULL y no tiene valor por defecto: quien crea la empresa la declara.
  - `CHK_organizations_books_language` solo admite `es`, `en` y `pt`.
  - `trg_organizations_books_language_fixed` rechaza cambiarla una vez creada la empresa (`23514`).
    Por eso `LedgerNarrativeService` puede guardarla en caché sin riesgo.
  - Los datos existentes:
    - cada valor se reduce a su lengua (`' EN '` → `en`, `PT-BR` → `pt`);
    - una empresa sin lengua recibe la de su mercado, desde una tabla fija en la propia migración;
    - la migración se detiene, sin cambiar nada, ante una lengua que el producto no escribe o un
      mercado sin lengua, y nombra cada empresa.
  - `down` quita el trigger y el check, y vuelve a permitir null. Conserva los valores.
- **Quien la escribe.** `OrganizationsService.create` declara la lengua del mercado salvo que se elija
  otra (`marketBooksLanguage`, en `shared/market-defaults`). Para un mercado que nadie describe, lanza
  error en vez de inventar una. El aprovisionamiento ya no la escribe: la lee.
- **Quien la lee.** Hay una sola regla: `organizationBooksLanguage`. Se retiró
  `provisionedBooksLanguage`, y el plan inicial, los términos de pago, las dimensiones, la narrativa
  contable, la factura, la declaración, el asistente y las semillas leen todos el mismo dato.
  - `Organization.booksLanguage`, `OrganizationMarket.booksLanguage`, `LocaleTenant` y la respuesta
    de sesión pasan a ser `LanguageCode` sin `null`.
  - Sin empresa no hay libros. Solo en ese caso el contexto de idioma y el cliente usan la lengua de
    quien lee, y lo hacen de forma explícita.
  - Los nombres de cuenta usan `localizedNameIn`: la lengua de los libros y, si falta, la que haya.
  - `buildCountryCoaTemplate(country, booksLanguage)` nombra el plan en la lengua de la empresa. Los
    nombres de las instituciones del mercado conservan la lengua del mercado como traducción.
- **Las suites y las herramientas.** Las especificaban después de crear la empresa (11 `UPDATE … SET
  books_language = 'es'`). Ahora `createTestOrganization` y `testCompany` declaran la del mercado, y
  una suite que necesita otra la pide al crear la empresa.
  - `inventory-posting.spec` abre una empresa en inglés en vez de reescribir la lengua de una
    existente. Además prueba que ese cambio se rechaza.
  - `rls-isolation`, `tenancy-migration`, `upgrade-path`, `cross-tenant-membership` y
    `fiscal-identity-roundtrip` la declaran. El último lo encontró `verify:fiscal-identity`
    (`23502: books_language`) en la batería completa, no el barrido por texto: crea la empresa con
    `orgs.create({...})`, que el tipo de la entidad no obliga a completar.

**Límite documentado.** Que el nombre de una cuenta exista en la lengua de los libros es una regla de
la aplicación (`ChartOfAccountsService`, `withTranslations`), no de la base de datos: comprobarlo
cruzaría `accounts` con `organizations`. La plantilla de un mercado sin perfil se sigue escribiendo en
español (`coa-builder.ts`, `booksLanguageOf`). Solo la usan las specs, porque ninguna empresa puede
estar en un mercado sin perfil (`FK_organizations_country`).

**Pruebas.**

- `books-language-is-one-fact.migration.spec` (7/7), sobre una base propia:
  - antes de la migración, la columna aceptaba null, `PT-BR` y `fr`;
  - se detiene ante `fr` y ante un mercado sin lengua, y nombra la empresa sin cambiar nada;
  - reduce `PT-BR` → `pt` y `' EN '` → `en`, da `en` a la empresa de EE. UU. sin lengua y respeta
    el `es` elegido;
  - después: `23502: books_language`, y `23514: CHK_organizations_books_language` para `fr`, `EN` y
    `es-DO`;
  - un cambio de lengua da `23514: trg_organizations_books_language_fixed`; el resto de la fila se
    puede editar;
  - `down` y `up` de nuevo.
- `payment-terms.provisioning.spec`: los términos salen en la lengua del mercado (BR → portugués) o
  en la elegida (DO con `en` → «Net 30»).
- `inventory-posting.spec`: la narrativa sale en la lengua de los libros, la del mercado por defecto, y
  el cambio de lengua se rechaza.
- `coa-country-packs.spec`: un plan dominicano en inglés tiene las mismas cuentas en el mismo orden.
  La AFP aparece como «Pension Contributions Payable», con «AFP por Pagar (TSS)» como traducción.
- `journal-entries-data-transfer.spec` › `accountNameIn`: un nombre sin la lengua de los libros no
  pasa por el español.
- Migración aplicada a `virtex_test` y `virtex_appv`. En `virtex_appv`, las dos empresas sin lengua
  quedaron en `es`.

**También en este commit: tres mensajes que solo estaban en el catálogo generado.**

- `auth.no_subscription_plan_in_catalogue` (F-35, `4098354c`), `organizations.time_zone_unknown`
  (L-9c, `1e5b4725`) y `chart_of_accounts.validity_ends_before_it_begins` (L-9e, `31b31b71`) se
  añadieron a `apps/backend/api/src/app/i18n/messages/*.json`, el catálogo que se genera. No se
  añadieron a su fuente, `libs/shared/locales/src/base/`.
- `npm run i18n:verify`, y la spec `locale-source.spec` de `ui-i18n`, fallaban sobre esos tres
  commits:
  - «raises … which no base catalogue defines»;
  - «3 generated files differ from the source».
  - Mi lista de comprobaciones antes de cada commit no incluía ninguno de los dos, y los 77 `verify:*`
    no leen los catálogos.
- Corrección:
  - las tres claves están en su fuente, y `node tools/i18n/build-catalogues.mjs` regenera los
    catálogos del API y del cliente;
  - `time_zone_unknown` dice «recognized», con la ortografía del producto. `verify-catalogues`
    rechazaba «recognised».
  - `i18n:verify` y las specs de `ui-i18n` pasan a formar parte de la verificación de cada commit.

Estado: I · P · PG. Pendiente: CI.

## F-39 · El identificador de un cliente, proveedor o empleado podía no decir qué documento era (L-8a)

**Evidencia.** En `46c2597e` (sin cambios desde `31b31b71`):

```
customer.entity.ts:68-72      CK_customers_identity_document_pair: (type IS NULL AND country IS NULL) OR (type IS NOT NULL AND country IS NOT NULL)
customer.entity.ts:136-137    «Null falls back to the tenant's country, which is the ordinary domestic case.»
identity-document.service.ts:267   const code = input.typeCode?.trim().toUpperCase() || (await this.inferType(country, raw, input))?.code;
identity-document.service.ts:313-315   if (accepted.length === 0) return fallback;
                                       return accepted.find((row) => row.isDefault) ?? accepted[0];
customers.service.ts:95-96    if (!dto.taxId?.trim()) return { taxId: undefined, identityDocumentTypeCode: null, identityDocumentCountry: null };
suppliers.service.ts:69-70    if (!dto.taxId?.trim()) return { country, identityDocumentTypeCode: null, identityDocumentCountry: null };
employee.entity.ts:154-155    «`(country, code)` is the catalogue's natural key and the pair is what the foreign key points at.»
1789005200000-EmployeeIdentityDocumentCatalogue.ts:40-45   «It is not a FOREIGN KEY … TypeORM emits no constraint for a composite relation that references non-primary columns»
```

- **La base no ataba el número a su documento.** El CHECK solo emparejaba el código con el país. Sobre
  `31b31b71` (base `virtex_l8ev`):
  - un número sin documento se acepta;
  - un documento sin número se acepta;
  - el código no apunta a nada: `pg_constraint` no tiene ninguna clave hacia `identity_document_types`,
    aunque la entidad del empleado diga que sí.
- **El resolvedor elegía por el orden del catálogo.** El NIT colombiano 900123456 con su dígito 8,
  escrito sin guion (`9001234568`), es a la vez un NIT válido y una cédula de ciudadanía válida (CC:
  6 a 10 dígitos, sin dígito de control). Las dos son predeterminadas, y ganaba la primera:

  ```
  resolveParty('9001234568')  → {"ok":true,"value":"9001234568","typeCode":"CC","countryCode":"CO"}
  resolveParty('900123456-8') → {"ok":true,"value":"9001234568","typeCode":"NIT","countryCode":"CO"}
  ```

  El mismo número, guardado igual, era una persona natural o una empresa según se tecleara el guion.
- **Borrar el número no lo borraba.**
  - Cliente: `resolveIdentityDocument` devolvía `taxId: undefined`, que para `save` significa «no
    tocar». El número se quedaba y su tipo y país se borraban: el estado «número sin documento».
  - Proveedor: el resultado no incluía `taxId`, y quedaba guardado el `''` del formulario.
- **Los dos motivos para no tener la clave ya no eran ciertos.**
  - «TypeORM no emite la restricción»: con la relación `@ManyToOne` compuesta sobre `31b31b71`,
    `check:schema-drift` informa exactamente `ADD CONSTRAINT "FK_customers_identity_document_type"
    FOREIGN KEY ("identity_document_country", "identity_document_type_code") REFERENCES
    "identity_document_types"("country_code","code")`. TypeORM 0.3.31 sí la emite.
  - «Rechazaría a un comprador extranjero»: el resolvedor guarda el país de la propia fila del
    catálogo (`XX` para pasaporte o identificador extranjero), así que no deja pasar ningún par que
    esté fuera del catálogo.

**Corrección de raíz.**

- **Base de datos.** Migración `PartyIdentifiersStateTheirDocument1790203760000`, en `customers`,
  `suppliers` y `employees`:
  - `CK_<tabla>_identity_document`: un número y el documento que es, o ninguno de los dos. Un número
    en blanco cuenta como ningún número. La rama del número dice `IS NOT NULL` de forma explícita: con
    solo `btrim(número) <> ''`, un número nulo daba NULL, y un CHECK que da NULL se acepta (lo
    detectó la spec de la migración).
  - `FK_<tabla>_identity_document_type` hacia `identity_document_types (country_code, code)`.
  - El catálogo lo siembra la aplicación al arrancar (`IdentityDocumentService.seed`). La migración
    escribe antes las 40 filas de su época, congeladas en ella y con `ON CONFLICT DO NOTHING`: la clave
    las necesita, y CI corre las suites sobre una base recién migrada. Es la misma razón que en L-9
    con `fiscal_regions`, pero sin leer la declaración viva (#68).
  - Los datos: un número en blanco pasa a NULL. Un número sin documento, o un documento sin número,
    detiene la migración sin cambiar nada y nombra cada fila. Decidir qué documento es un número es
    trabajo de los validadores, que viven en la aplicación.
  - `down` quita las claves y los checks y repone los de par. Conserva los datos y el catálogo.
- **El resolvedor.**
  - `ResolvedPartyDocument` lleva en el tipo «número y documento, o nada», así que ningún llamador
    puede guardar solo una mitad.
  - `recognise` sustituye a `inferType`:
    - si un solo documento acepta el valor, ese es su tipo;
    - si lo aceptan varios, responde `type_ambiguous` con sus nombres, y quien lo tiene dice cuál es;
    - si no lo acepta ninguno, nombra el documento esperado para que el rechazo lo diga.
- **Los tres servicios.**
  - Clientes, proveedores y empleados rechazan la ambigüedad con su propio mensaje:
    `contacts.customer_form.document_type_ambiguous`,
    `masters.supplier_form.document_type_ambiguous` y `hcm.identity_document_type_ambiguous`, en
    es, en y pt.
  - Sin número, devuelven `taxId: null`.
- **Las entidades.**
  - Declaran el nuevo CHECK y la relación `identityDocumentEntry` con la FK compuesta. No se llama
    `identityDocumentType` porque el DTO de empleado ya usa ese nombre para el código, y
    `merge(employee, dto)` habría escrito un texto sobre la relación (lo detectó `tsc`).
  - `taxId` es `string | null` con `type: 'varchar'` explícito.
  - Se corrigieron dos comentarios: el «null = país de la empresa» y la clave que no existía.
  - La entidad del catálogo llega a las demás por el contrato
    `localization/contracts/identity-document-catalogue.contract.ts`, no por su ruta interna. Se
    importaba por `entities/` desde el empleado y `hcm.service`, y la relación nueva la habría
    importado también desde clientes y proveedores (`verify:boundaries` +2). Ahora las cuatro pasan
    por el contrato y la línea base baja de 674 a 671.

**Límite documentado.**

- Un valor que aceptan varios documentos necesita que se diga su tipo. Una importación sin la
  columna `tipo_documento` rechaza esas filas con el mensaje de ambigüedad.
- El país donde está establecido un cliente (`customers.country`) sigue siendo texto libre. Es otro
  dato y va en #34.

**Pruebas.**

- `party-identifiers-state-their-document.migration.spec` (5/5), sobre una base propia:
  - antes, se aceptaban un número sin documento, un documento sin número y un código inexistente;
  - se detiene ante las 4 filas con media identificación y las nombra;
  - un número en blanco pasa a NULL;
  - después, en las tres tablas: `23514: CK_<tabla>_identity_document` para el número sin documento,
    el documento sin número y el código sin país; `23503: FK_<tabla>_identity_document_type` para
    un código inexistente y para el RNC bajo `CO`; un RNC, un pasaporte `XX` y una cédula se
    aceptan;
  - `down` y `up` de nuevo.
- `party-identity-documents.integration.spec` (7/7, como `virtex_app`; en la raíz porque prueba
  clientes y proveedores juntos). Sobre `31b31b71` fallan 4:
  - el NIT ambiguo se guardaba como `CC`;
  - el cliente conservaba `131246796`;
  - el proveedor guardaba `''`;
  - el rechazo de la ambigüedad no existía.
- `identity-document-inference.spec` (4/4) sigue reconociendo el RNC y la cédula dominicanos sin tipo.
- `check:schema-drift`: «No schema drift beyond the documented objects», con las tres FK compuestas
  declaradas en las entidades.
- 14 suites escribían números sin documento y la restricción las detuvo. Cada fixture dice ahora qué
  documento es su número: RNC o cédula dominicanos, EIN estadounidense, CUIT argentino o NIT
  colombiano, e identificador extranjero `XX` para el que no tiene forma nacional. La suite de los
  seis regímenes usaba un número `20123456789` que no es ningún NIT válido; ahora usa el NIT
  900123456-8 y cada régimen pone el documento de su mercado. Suite completa: 614/614 suites,
  7406 pruebas.

## F-40 · Una factura o una venta del TPV nombraba a su comprador por un número cuyo documento se adivinaba (L-8b1)

**Evidencia.** En `879ea24c` (sin cambios desde `31b31b71`):

```
invoice.entity.ts                         CK_invoices_customer_tax_id_document: (type IS NULL AND country IS NULL)
                                          OR (type IS NOT NULL AND country IS NOT NULL AND customer_tax_id IS NOT NULL)
pos-sale.entity.ts                        customer_tax_id varchar(20): sin tipo ni país
return-dataset.ts:162-163                 counterpartyTaxId: document.customerTaxId ?? document.customer?.taxId ?? null,
                                          counterpartyName: document.customerName ?? document.customer?.companyName ?? null,
return-dataset.ts:290, :369               // A till records the number alone; its kind is read from its shape.
sales-607.ts:232-246                      return { id: digits, type: identificationType(digits) };   (9 dígitos → 1, 11 → 2)
dgii-buyer.ts:49-54                       if (buyer.documentType && country) return country === DOMINICAN;
                                          if (buyer.taxpayerType === TaxpayerType.FOREIGN) return false;
                                          return !/[A-Za-z]/.test(raw);
dgii.adapter.ts:840-841                   pais: dgiiCountryName(invoice.customerCountry ?? invoice.customer?.country)
                                          razonSocial: invoice.customerName || invoice.customer?.companyName
dgii.adapter.ts:1030-1039                 const taxId = invoice.customerTaxId ?? invoice.customer?.taxId ?? null;
                                          documentType: sameNumber ? customer?.identityDocumentTypeCode : null,
invoice-renderer.service.ts:279-283       : invoice.customer?.identityDocumentTypeCode && (!invoice.customerTaxId || …)
                                            ? { code: invoice.customer.identityDocumentTypeCode, … }
invoice-rejection.service.ts:343-371      try { resolve(sin tipo) } catch { resolve(con el tipo anterior) }
self-issued-purchase-document.ts:57-60    customerTaxIdCountry: documentCountry ?? (documentType ? counterparty.country : null)
pos.service.ts:455                        const buyerTaxId = dto.customerTaxId?.replace(/[\s-]/g, '').toUpperCase() || null;
pos-rejection.service.ts:76               sale.customerTaxId = dto.customerTaxId?.replace(/[\s-]+/g, '') || null;
pos-sale-fiscal-document.ts:100, :173     currencyCode: 'DOP',
```

- **La base aceptaba un número sin documento.** Sobre `31b31b71` (base `virtex_l8ev`):
  - el CHECK de `invoices` ata el tipo al país, no el número a su tipo: un número sin tipo se acepta;
  - `pg_constraint` no tiene ninguna clave de `invoices` hacia `identity_document_types`;
  - `pos_sales` solo tiene `customerName` y `customer_tax_id`, así que una venta del TPV no puede decir
    qué documento le dio el comprador.
- **Cada lector adivinaba el documento a su manera.** Las tres reglas se ejecutaron sobre `31b31b71`
  con una spec temporal:

  ```
  607, número sin tipo 123456789                          → ["123456789","1"]      (un RNC)
  dgiiBuyerIdentification('123456789', sin tipo)          → {"rnc":"123456789"}
  posSaleAsInvoice(venta, 'America/Lima').currencyCode    → "DOP"
  ```

  Un número fiscal extranjero de nueve dígitos, guardado sin tipo, se declaraba en el 607 y en el e-CF
  como un RNC dominicano. Todas las líneas del TPV en el 607 se juzgaban por su forma, porque la
  venta no guardaba otra cosa.
- **Un documento se declaraba con el cliente del día del informe.** El conjunto de datos de las
  declaraciones tomaba el número y el nombre del cliente vivo cuando la factura no los tenía. El
  adaptador DGII y la plantilla impresa hacían lo mismo con el documento: un cliente editado
  después cambiaba lo que decía una factura ya emitida.
- **La corrección de un rechazo decidía el tipo con un `catch`.** Primero resolvía el número sin
  tipo. Si eso fallaba por cualquier motivo, lo volvía a intentar con el tipo anterior de la
  factura. El flujo dependía del error, no de una regla.
- **El TPV guardaba lo que se tecleara.** Solo quitaba espacios y guiones. Nueve dígitos con un dígito
  de control equivocado se guardaban como identificador del comprador. El documento fiscal de la
  venta estaba en pesos dominicanos fueran cuales fueran el país y la moneda de la empresa.

**Corrección de raíz.**

- **Base de datos.** Migración `DocumentBuyersStateTheirDocument1790203770000`:
  - `invoices`: `CK_invoices_customer_tax_id_document` pasa a «un número no vacío con su tipo y su
    país, o ninguno de los tres», y se añade `FK_invoices_customer_tax_id_document` hacia
    `identity_document_types (country_code, code)`;
  - `pos_sales`: columnas `customer_tax_id_type` y `customer_tax_id_country`, con la misma regla
    (`CK_pos_sales_customer_tax_id_document`) y su clave (`FK_pos_sales_customer_tax_id_document`);
  - datos:
    - un número en blanco pasa a NULL;
    - una factura cuyo número es el de su cliente toma el documento del cliente, que lo tiene desde
      L-8a;
    - cualquier otro número sin documento detiene la migración sin cambiar nada y nombra cada fila,
      porque qué documento era no se puede recuperar del número;
  - `down` repone el CHECK anterior y quita las columnas del TPV. Conserva los documentos que las
    facturas tomaron de su cliente.
- **Un solo resolvedor.** El puerto `PartyDocumentResolver`
  (`localization/contracts/identity-document-catalogue.contract.ts`) lo implementa
  `IdentityDocumentService` y lo exporta `LocalizationProvisioningModule`. Clientes, proveedores y el
  TPV lo usan por el puerto, no por la ruta interna del servicio.
- **El TPV.**
  - `tillBuyerDocument` (`pos/till-buyer.ts`) resuelve el identificador del comprador entre los
    documentos del mercado de la empresa y guarda el número canónico, su tipo y su país.
  - Un valor que aceptan dos documentos se rechaza hasta que el cajero dice cuál es
    (`customerTaxIdType`, opcional en `ProcessSaleDto` y en la corrección de un rechazo).
  - Un valor que no acepta ningún documento se rechaza antes de sacar número
    (`pos.buyer_document_*`, en es, en y pt).
  - La corrección de un rechazo usa la misma función, y `assertBuyerQualifies` recibe el país del
    documento.
  - `posSaleAsInvoice` y `posReturnAsInvoice` copian el tipo y el país, y reciben la moneda de la
    empresa (`organizationBaseCurrency`) en vez de `'DOP'`.
- **Los lectores leen solo el documento.**
  - Conjunto de datos: el comprador de una factura es el suyo, sin `relations: ['customer']`, y las
    filas del TPV seleccionan `customer_tax_id_type` y `customer_tax_id_country`.
  - 607: el tipo sale de `DOMINICAN_IDENTIFICATION_TYPES` (`RNC` 1, `CEDULA` 2). Un documento
    emitido fuera de la República Dominicana es un 3. Un número sin documento es un error de
    invariante, igual que una línea sin tipo de ingreso, porque la base ya no lo admite.
  - e-CF: `dgiiBuyerIdentification` recibe `{número, tipo, país} | null`. `buyerIdentityOf`, el país y
    la razón social salen de la factura.
  - Plantilla impresa y numeración: `documentToNumber` y `customerDoc` toman el documento de la
    factura.
  - `buyerSnapshotOf` congela el número, el tipo y el país del cliente al redactar.
- **La corrección de un rechazo decide antes de comprobar.**
  1. El documento que nombra la corrección.
  2. Si no nombra ninguno y el comprador tenía un documento de otro Estado, ese mismo.
  3. Si no, los documentos propios del mercado.

  Se pregunta al catálogo una sola vez, sin `try/catch`.
- **Compras autoemitidas.** El país del documento es el del proveedor. Sobra la suposición «si tiene
  tipo, el país es donde está establecido», porque `CK_suppliers_identity_document` ya exige los dos.
- **Pruebas sin base de datos.** `localization/contracts/party-document-resolver.testing.ts`
  (`partyDocumentsAsDeclared`) es el resolvedor real sobre las filas que siembra el arranque
  (`identityDocumentRowOf`, ahora exportada), con el mismo patrón que `tax-calculation.testing.ts`.
  No es un doble que acepte cualquier cosa: un número que ningún documento declarado acepta se
  rechaza igual que en producción.

**Límite documentado.**

- El correo y el contacto del comprador en el e-CF siguen saliendo del cliente vivo. Son datos de
  entrega, no de identificación, y la factura no los copia (I-04).
- Los seis constructores de los otros regímenes (DIAN, SRI, SUNAT, AFIP, NF-e, CFDI y SII) siguen
  leyendo al cliente vivo y deducen su tipo por la clase de contribuyente. Es L-8b2.
- El 606 identifica al proveedor por la longitud de su número (`identificationType`), porque el
  documento de compra no guarda el tipo. Es L-8c.

**Pruebas.**

- `document-buyers-state-their-document.migration.spec` (5/5), sobre una base propia:
  - antes, una factura con número sin documento y una venta del TPV con número se aceptan, y
    `pos_sales` no tiene columnas de tipo;
  - se detiene ante la factura cuyo cliente ya no tiene ese número y ante la venta del TPV con
    comprador, las nombra y no cambia nada;
  - un número en blanco pasa a NULL, y la factura con el número de su cliente toma `RNC`/`DO`;
  - después, en las dos tablas:
    - `23514` (CHECK) para un número sin documento, un documento sin número y un número en blanco;
    - `23503` (FK) para un código inexistente y para el RNC bajo `CO`;
    - un RNC, un pasaporte `XX` y ningún comprador se aceptan;
  - `down` y `up` de nuevo.
- `dgii-foreign-buyer.spec`: el e-CF nombra al comprador que congeló la factura (pasaporte `XX`)
  aunque el cliente tenga hoy un RNC. Un identificador extranjero de solo dígitos va como
  `IdentificadorExtranjero`, nunca como `RNCComprador`.
- `returns.spec` (607):
  - un pasaporte va como tipo 3 con sus letras;
  - una cédula, como tipo 2 porque así la registró la venta;
  - un número sin documento y un documento dominicano sin tipo de identificación se rechazan con su
    motivo.
- `invoice-rejection.service.spec`: cuatro pruebas de la regla:
  - el documento nombrado;
  - el pasaporte que se conserva;
  - el reconocimiento propio del mercado;
  - una sola consulta, cuyo resultado se guarda.
- `pos.service.spec` y `pos-rejection.spec`: el TPV guarda `RNC`/`DO` junto a `131246796`, y rechaza
  `131000001` (dígito de control inválido) con `pos.buyer_document_invalid` sin sacar número.
- `contingency-cycle.integration.spec` y `offline-documents.integration.spec`, como `virtex_app`
  con el catálogo de la base: la venta con crédito fiscal, en papel o firmada sin conexión, queda con
  `RNC`/`DO`.
- Nueve suites escribían compradores sin documento, y la nueva restricción las detuvo. Cada fixture
  dice ahora qué documento es: `dgii-reports`, `compliance-till-sales`, `fiscal-archive`,
  `fiscal-preflight`, `issued-invoice-snapshot`, `returns.service`, `invoice-ecf-amounts.property`,
  `dgii-adapter-parties` y `pos-sale-fiscal-document`.

## F-41 · Los siete constructores de factura electrónica deducían la clase de persona del comprador y su documento a partir del cliente vivo (L-8b2)

**Evidencia.** En `9e6e7d87`:

```
regime-adapter.base.ts:57          protected async customerOf(context): Promise<Customer>   (el cliente de hoy, no el de la factura)
buyer-document.ts:27-30            regimeDocumentCode(regime, { …, kind: taxpayerKindOf(customer.taxpayerType) })
buyer-document.ts:42-48            case WITHHOLDING_AGENT: case GOVERNMENT: return TaxpayerKind.COMPANY;
afip.builder.ts:247-250            return code ? Number(code) : 99;
sunat.builder.ts:202               return buyerRegimeDocumentCode('sunat', customer, 'PE') ?? '0';
sunat.builder.ts:81                this.party(…, ruc, '6');
sri.builder.ts:293                 return buyerRegimeDocumentCode('sri', customer, 'EC') ?? '07';
dian.builder.ts:173                regimeDocumentCode('dian', { countryCode: country, kind: TaxpayerKind.COMPANY }) ?? '31';
dian.builder.ts:176                const buyerScheme = buyerRegimeDocumentCode('dian', customer, country) ?? '31';
dian.builder.ts:283-287            INDIVIDUAL → '2'; cualquier otra clasificación → '1'; sin clasificación, '1' si el código es 31
nfe.builder.ts:203                 buyerRegimeDocumentCode('nfe', customer, organization.country) ?? 'CPF';
sii.builder.ts:78, :118            .ele('RR', {}, this.rut(customer.taxId))   ·   RUTRecep: cualquier número
cfdi.builder.ts:120-122            .att('Rfc', customer.taxId) · .att('DomicilioFiscalReceptor', customer.postalCode)
cfdi.builder.ts:267-271            (customer as unknown as { fiscalProfile? }).fiscalProfile?.['regimenFiscal'] ?? '616'
```

- **La clase de persona no se guardaba en ningún sitio.** `customers` no tenía columna para decir si
  el cliente era una persona jurídica o una persona física. Los constructores la deducían de
  `taxpayer_type`. Esa columna mezcla la clase de persona con designaciones de la autoridad:
  - un agente de retención era siempre una «empresa», y la DIAN designa personas naturales;
  - un extranjero no tenía clase de persona.

  `taxpayer_type` aceptaba además cualquier texto, porque no tenía CHECK.
- **El documento del comprador se deducía.** Cuando el catálogo no daba código para el documento
  guardado, cada constructor elegía uno propio. Una spec temporal sobre `9e6e7d87` dio:

  ```
  AFIP, comprador con pasaporte                   → DocTipo 99 (consumidor final), DocNro = los dígitos del pasaporte
  SUNAT, comprador con pasaporte                  → tipo "0" (DOC.TRIB.NO.DOM.SIN.RUC)
  SRI, comprador con RNC dominicano               → "07" (consumidor final) con el RNC como número
  NF-e, comprador con pasaporte                   → <CPF>
  DIAN, comprador con RNC dominicano              → "31" (NIT colombiano), con el último dígito separado como DV
  DIAN, NIT sin clasificación                     → AdditionalAccountID "1"
  DIAN, NIT de un agente de retención             → "1", aunque sea una persona natural
  AFIP, CUIT sin tipo de documento                → "80", deducido por la clasificación
  CFDI, receptor persona moral                    → RegimenFiscalReceptor "616" (sin obligaciones fiscales)
  ```

- **Se leía al cliente vivo.** `customerOf` cargaba al cliente en el momento de construir el
  documento. Al reenviar un documento ya emitido, por ejemplo tras una contingencia, salían el
  número, el documento, la ciudad, la provincia y el código postal del cliente de ese día, no los de
  la venta. `invoices` no guardaba ciudad, provincia, código postal ni clase de persona.
- **El cast del CFDI no leía nada.** `customer.fiscalProfile` no existe en `Customer`. El cast
  `as unknown as` siempre devolvía `undefined`, así que todo receptor iba como `616`. El comentario
  decía que una persona moral sin régimen se rechazaba, y no era así.

**Corrección de raíz.**

- **Base de datos.** Migración `BuyersStateTheirKind1790203780000`:
  - `customers`:
    - `CK_customers_taxpayer_type` limita la clasificación a las cinco del producto; antes la
      migración se detiene y nombra cada fila con otra;
    - columna `taxpayer_kind` (`company` | `individual`) con `CK_customers_taxpayer_kind` (dominio, y
      número ⇒ clase);
    - `CK_customers_taxpayer_kind_type`: un `INDIVIDUAL` es una persona física, y un `COMPANY` o un
      `GOVERNMENT` una persona jurídica.
  - `invoices`: `customer_taxpayer_kind` (con `CK_invoices_customer_taxpayer_kind`),
    `customer_city`, `customer_state_or_province` y `customer_postal_code`.
  - Datos:
    - la clase sale del documento cuando el catálogo lo emite a una sola clase
      (`identity_document_types.applies_to`); si no, de la clasificación cuando esta implica una;
    - la factura toma la clase de su documento o, si no, la de su cliente, y copia la ciudad, la
      provincia y el código postal del cliente;
    - un número cuya clase no se puede saber, o una clase que contradice al documento, detiene la
      migración y nombra cada fila.

      Que un NIT sea de una empresa o de una persona no se lee del número. Por eso se pregunta en vez
      de suponerlo.
  - Disparadores `TRG_customers_taxpayer_kind_document` y
    `TRG_invoices_customer_taxpayer_kind_document`, sobre la función
    `virtex_party_kind_serves_document()`:
    - quien escribe un documento emitido a una sola clase recibe esa clase;
    - una clase que lo contradice se rechaza con `check_violation`, nombrando la restricción.

    El CHECK no puede consultar el catálogo; el disparador sí, antes del CHECK.
  - `SET CONSTRAINTS ALL IMMEDIATE` tras el relleno. Las claves diferidas que el relleno pone en cola
    se comprueban entonces, y la tabla se puede alterar en la misma transacción.
  - `down` deshace todo en orden inverso.
- **Una sola regla para la clase de persona.** `partyKind` (`markets/queries/identity.ts`):
  1. Un documento emitido a una sola clase decide.
  2. Si no, decide la clase declarada.
  3. Si no, la que implica la clasificación (`taxpayerKindImpliedBy`). Un agente de retención y un
     extranjero no implican ninguna.
  4. Si no, la conocida, que es la del cliente o la que congeló la factura que se corrige.
  5. Un documento emitido a las dos clases sin ninguna de esas fuentes se rechaza.

  Una contradicción se rechaza nombrando contra qué choca: contra el documento o contra la
  clasificación. Una clasificación que implica otra clase que la registrada no cambia la clase:
  cambiar de clase es declararla.
- **El código del documento sale del catálogo.** `regimePartyDocument`:
  1. El código del propio documento para el régimen.
  2. Si no lo tiene, un documento fiscal de otro mercado atendido es, para ese régimen, un
     identificador fiscal emitido en el exterior: el código `FOREIGN_TAX_ID` que declara el mercado.
  3. Si no, nada, y el constructor lo rechaza por su nombre
     (`einvoicing.buyer_document_not_declared_for_regime`).

  Perú declara sus códigos supranacionales según el Catálogo N.° 06 del Anexo 8 de SUNAT:
  `PASSPORT` 7 y `FOREIGN_TAX_ID` 0.
- **La factura congela todo el comprador.**
  - `buyerSnapshotOf` y `buyerSnapshotFrom` copian la clase, la ciudad, la provincia y el código
    postal.
  - `documentBuyerOf` (`einvoicing/regimes/document-buyer.ts`) da a los constructores el comprador
    tal como lo guardó la factura. Se retiran `customerOf` y la carga del cliente en los adaptadores.
- **Los siete constructores** reciben `buyer: DocumentBuyer`:

  | Régimen | Comprador con documento | Sin número |
  | --- | --- | --- |
  | AFIP | código del catálogo | 99 con `DocNro` 0 |
  | SUNAT | código del catálogo, número tal como está guardado | se rechaza (`einvoicing.pe.buyer_document_required`) |
  | SRI | código del catálogo | `07` con `9999999999999` |
  | DIAN | código del catálogo; `AdditionalAccountID` de la clase congelada (sin clase, `einvoicing.buyer_kind_unknown`) | se rechaza |
  | NF-e | etiqueta del catálogo, sin `?? 'CPF'`; dirección de la factura | se rechaza |
  | SII | solo un RUT chileno (`requireBuyerDocument`) | se rechaza |
  | CFDI | solo un RFC mexicano (`requireBuyerDocument`); `DomicilioFiscalReceptor` de la factura | se rechaza |

  El emisor de la DIAN y de la SUNAT toma el código del identificador fiscal del mercado
  (`issuerRegimeDocumentCode`), no un literal.
- **El cliente declara su clase.**
  - `CreateCustomerDto.taxpayerKind`.
  - `CustomersService.resolveIdentityDocument` aplica `partyKind`. En una edición, la clase
    registrada responde cuando no se declara otra.
  - La importación tiene la columna `clase_persona`.
  - El formulario la pregunta solo si el documento elegido se emite a las dos clases, y no envía la
    que quedó en el selector oculto.
  - Mensajes `contacts.customer_form.taxpayer_kind_*` en es, en y pt.
- **La corrección de un rechazo** acepta `customerTaxpayerKind` y, si no se indica, conserva la clase
  que congeló la factura.
- **El cast del CFDI se retira.** `receiverRegime()` devuelve `616` con un comentario veraz:
  `RegimenFiscalReceptor` y `UsoCFDI` son datos que el comprador declara, y eso es L-8b3.

**Límite documentado.**

- **SUNAT, adquirente sin documento.** Se rechaza. El código `0` es el documento del no domiciliado,
  no «sin documento», y el código para un adquirente anónimo no está verificado en una fuente
  oficial. El producto no lo declara hasta verificarlo.
- **AFIP, pasaporte y documento extranjero.** No tienen código declarado en el catálogo, así que se
  rechazan en vez de ir como `99`. Los manuales de WSFEv1 que se consultaron no publican la tabla de
  valores.
- **CUFE de la DIAN.** La composición no cambia: usa los dígitos del número del comprador. Que
  `NumAdq` vaya sin DV para documentos que no son NIT no se pudo contrastar con el anexo técnico.
- **L-8b3** queda pendiente: los datos fiscales que cada mercado pide al comprador.
  - CFDI: `RegimenFiscalReceptor` y `UsoCFDI` (`G03`).
  - NF-e: IE e `indIEDest`, que hoy se deduce de que el documento sea un CNPJ.
  - SII: `GiroRecep`.
  - AFIP: `CondicionIVAReceptorId`.
  - DIAN: `TaxLevelCode` y el `AdditionalAccountID` del emisor, hoy `'1'` porque
    `organizations.taxpayer_kind` puede ser nulo.
- **Otros límites.**
  - Los documentos que el TPV y las compras autoemitidas arman en memoria van solo a la DGII, que no
    pide la clase de persona.
  - La clase del proveedor es L-8c.

**Pruebas.**

- `buyers-state-their-kind.migration.spec` (6/6), sobre una base propia:
  - antes, un NIT sin clase y una clasificación inventada se aceptan;
  - se detiene ante la clasificación desconocida y ante cada NIT sin clase (también el de un agente
    de retención), los nombra y no cambia nada;
  - el relleno da RNC → `company`, cédula → `individual`, NIT `INDIVIDUAL` → `individual`, NIT
    `GOVERNMENT` → `company`, y nada para el cliente sin número;
  - la factura con pasaporte de un cliente con RNC queda `individual`, y la ciudad, la provincia y el
    código postal se copian;
  - después, `23514` para un NIT sin clase, un RNC de persona física, un pasaporte de empresa, una
    clase inexistente y `INDIVIDUAL`/`company`. El disparador escribe `company` en un RNC sin clase;
  - `down` y `up` de nuevo.
- Constructores (125/125), con el comprador que congeló la factura:
  - AFIP: DNI 96 con su número; pasaporte y NIT colombiano rechazados.
  - SUNAT: DNI 1, pasaporte 7, RUT chileno 0, todos con el número guardado; sin documento,
    rechazado.
  - SRI: RNC dominicano `08`; sin número, `07` + `9999999999999`; documento sin código, rechazado.
  - DIAN: RNC dominicano `50`, sin DV partido; NIT de persona natural `2`; sin clase y documento sin
    código, rechazados.
  - NF-e: pasaporte y RNC rechazados; dirección tomada de la factura.
  - SII: pasaporte rechazado.
  - CFDI: NIT colombiano rechazado.
- `party-kind.spec` (10/10): `partyKind`, `taxpayerKindImpliedBy` y `regimePartyDocument`, por
  régimen y mercado.
- `party-identity-documents.integration.spec` (11/11), como `virtex_app` con el catálogo de la base:
  - se pide la clase de un NIT;
  - un `GOVERNMENT` es `company`, y `INDIVIDUAL` con `company` se rechaza;
  - una cédula es `individual`, y `company` sobre ella se rechaza;
  - en una edición:
    - la clase registrada se conserva;
    - una clasificación que la contradice se rechaza;
    - declarar otra clase la cambia.
- `invoice-rejection.service.spec`: la corrección guarda la clase declarada o la que congeló la
  factura.
- `buyer-snapshot.spec`: la clase y la dirección completa se congelan.
- `customer-form.spec` (cliente): el selector aparece con un NIT y no con una cédula, y la clase del
  selector oculto no se envía.
- Dos suites guardaban clientes con un documento emitido a las dos clases sin decir la clase, y la
  nueva restricción las detuvo:
  - `market-numbering.integration` (CUIT): el cliente declara su clase;
  - `regime-adapters` (NIT): el cliente declara su clase, y el documento que se construye lleva el
    comprador que congeló `buyerSnapshotOf`, no un número suelto. `buyerIs` cambia las dos cosas.

## F-42 · Una empresa con identificador fiscal no decía si era una persona jurídica o una persona física, y el emisor de la DIAN siempre era «jurídica» (L-8b3a)

**Evidencia.** En `abf72f6e`:

```
organization.entity.ts:49            taxpayerKind: string | null;                 (sin CHECK en la tabla)
pending-registration.entity.ts:68    taxpayerKind: string | null;                 (sin CHECK en la tabla)
organizations.service.ts:382         if (!validateTaxId(country, createSubsidiaryDto.taxId))   (sin clase)
organizations.service.ts:423-426     this.create({ legalName, taxId, country, taxIdVerifiedAt })  (sin clase)
organizations.service.ts:125-129     taxpayerKind === COMPANY ? COMPANY : === INDIVIDUAL ? INDIVIDUAL : undefined
organizations.service.ts:160, :182   la misma normalización, para el perfil fiscal
dian.builder.ts:176                  this.party(AccountingSupplierParty, …, '1', …)   (todo emisor, «jurídica»)
company-profile.page.ts:222          la clase se leía y nunca se mostraba ni se podía corregir
tenant-onboarding.service.ts:210-235 organizationsService.create({ taxId, … })   y después
                                     organization.taxpayerKind = …; manager.save(Organization, …)
```

- **La columna aceptaba cualquier cosa.** `organizations.taxpayer_kind` y
  `pending_registrations.taxpayer_kind` no tenían CHECK. Podían quedar nulas al lado de un
  identificador. Los lectores normalizaban, así que una palabra que no fuera `company` ni
  `individual` contaba como «sin clase».
- **La filial no tenía clase.** `createSubsidiary` comprobaba el identificador contra todos los
  esquemas del mercado a la vez:
  - un RFC de persona física pasaba como el de una persona moral;
  - la filial se creaba sin clase.
- **La DIAN declaraba a todo emisor persona jurídica.** El `AdditionalAccountID` del emisor era el
  literal `'1'`. Una persona natural inscrita como obligada firmaba como persona jurídica.
- **En la base.** `virtex_appv` tenía 12 empresas con identificador y sin clase. Las había creado
  `verify:invoicing-lifecycle` con `organizations.create` sin clase: 4 de República Dominicana, 4 de
  Colombia y 4 de Estados Unidos. La migración nueva las rechazó, nombrando cada una (más abajo).
- **El cliente.** El perfil de la empresa leía la clase para filtrar los regímenes, pero no la
  mostraba. El formulario de filial no la pedía.
- **El alta en dos escrituras.** `completePendingRegistration` creaba la empresa con su
  identificador y le escribía la clase, el perfil fiscal y la fecha de verificación en un segundo
  `save`. Entre una escritura y otra, la fila tenía un número sin clase. Con la restricción nueva,
  toda alta pagada con identificador fallaba en el primer INSERT
  (`23514 CK_organizations_taxpayer_kind`). No lo vio ninguna prueba unitaria, porque
  `organizationsService.create` está simulado. Lo vio `verify:books-language` ejecutado como
  `virtex_app`, que completa un alta de verdad.

**Corrección de raíz.**

- **Base de datos.** Migración `IssuersStateTheirKind1790203790000`:
  - `CK_organizations_taxpayer_kind` y `CK_pending_registrations_taxpayer_kind`:
    - la clase es `company` o `individual`;
    - una fila con identificador la declara.

    Un alta en espera lleva la misma regla que la empresa que creará.
  - Datos: una clase fuera de las dos, o un identificador sin clase, detiene la migración y nombra
    cada fila con su país y su número. No se deduce nada: Colombia emite NIT a las dos clases.
  - `down` retira las dos restricciones. No se reescribe ninguna fila.
- **Entidades.** `Organization.taxpayerKind` y `PendingRegistration.taxpayerKind` son
  `TaxpayerKindValue | null`, con su `@Check`. También están tipados así el contrato
  `OrganizationFiscalIdentity`, la respuesta del perfil y el alta. Los lectores ya no normalizan.
- **Filial.**
  - `CreateSubsidiaryDto.taxpayerKind` es obligatoria (`validation.taxpayer_kind.state_company_or_individual`).
  - El identificador se comprueba con el esquema de esa clase, y la filial se crea con ella.
- **Perfil.** `UpdateOrganizationDto.taxpayerKind` es opcional:
  - declararla o corregirla vuelve a comprobar el identificador con esa clase;
  - el perfil fiscal se juzga de nuevo con la clase nueva. El 601 del SAT es de personas morales y
    el 612 de personas físicas;
  - un identificador sin clase se rechaza (`organizations.taxpayer_kind_required`).
- **Alta.** La empresa nace con toda su identidad fiscal en la fila que la crea: identificador,
  clase, perfil fiscal y fecha de verificación van en `organizationsService.create`, sin segundo
  `save`.
- **DIAN.** `issuerAccountType` escribe `1` para una persona jurídica y `2` para una persona
  natural. Sin clase se rechaza (`einvoicing.issuer_kind_unknown`).
- **Cliente.**
  - El formulario de filial pide la clase y no la supone.
  - El perfil de la empresa muestra la clase y deja corregirla. Al cambiarla, los regímenes ofrecidos
    se recalculan y las respuestas viajan juntas.
  - Mensajes `settings.subsidiaries.*` y `settings.company_profile.taxpayer_kind*` en es, en y pt.
- **Fixtures y sondas.**
  - `createTestOrganization` escribe `taxpayer_kind` cuando hay identificador o la suite la nombra.
    Por defecto es `company`: el fixture es una empresa.
  - `assignTestTaxId` la escribe con el identificador. El que sortea es el de una empresa.
  - `invoicing-lifecycle` (tres empresas), `protocolo-certificacion`, `group-operations` (la filial
    por la API) y la tabla de `registration-provisioning` declaran la clase.

**Datos de desarrollo.** Para migrar `virtex_appv` se declaró `company` en las 12 empresas de
`invoicing-lifecycle`, sondas creadas como sociedades (`Sonda Facturación …`, `Probe Invoicing US …`),
y la migración se ejecutó de nuevo. `virtex_test` no tenía ninguna fila así.

**Límite documentado.** Las sondas de verificación crean empresas y no las borran; `probe-cleanup`
solo libera el identificador. En `virtex_appv` había 284 empresas y 192 cuentas `@example.test`
después de varias ejecuciones. Se corrige aparte, en F-43 (al final de este documento): cada sonda
borra lo que crea, y `probe-cleanup` ya no existe.

Esa limpieza, además, libera el identificador de **toda** empresa de sonda, también de una que sigue
en marcha. Durante la verificación de este cambio, `verify:load` (QA-CARGA, creada a las
19:42:19) dio 57 de 300 ventas numeradas. Una ejecución de diagnóstico de `verify:inflation-adjustment`
sobre la misma base (QA-AJUSTE, 19:42:36) vació su `tax_id` a mitad de la carga. Desde entonces la
caja no encontró el RNC (`pos.service.ts:658`) y dio tiques sin número. Ejecutado solo, pasa:
300 de 300 y 300 de 300 entre cajas. F-43 debe retirar esta interferencia: cada sonda borra su
empresa y no toca las demás.

**Hallado al verificar: `verify:inflation-adjustment` dependía del reloj.** En `abf72f6e`,
`tools/verify/inflation-adjustment.ts:77-206` fijaba el año en el código: índices `2026-01`,
`2026-02` y `2026-10`, asientos del `2026-01-10` al `2026-02-15`, reexpresión `period: '2026-10'`,
reverso `2026-10-31`. Además, «un mes que no ha empezado» era `2999-01`. El 1 de enero de 2027 la
empresa de la sonda se creó ese día, con el plan de cuentas desde el 2027-01-01 (L-9e). Los tres
asientos se rechazaron con `financial_reporting.account_code_not_valid_until_effective`
(`{code:"1110", effectiveFrom:"2027-01-01"}`), como `422,422,422`. No lo causa este cambio: lo
expuso el paso de año. La corrección sigue el patrón de `verify:fixed-assets`:

- el año de la prueba es el anterior del calendario de la empresa (`organizationToday`), en el que
  todos los meses, octubre incluido, ya empezaron;
- su ejercicio existe (`ensureFiscalYearWithPeriods`);
- las cuentas a las que asienta (caja, capital, equipo y ventas) declaran por la API que empiezan el
  1 de enero de ese año (`PATCH /chart-of-accounts/:id` con `effectiveFrom`), como una empresa que
  trae su historia;
- el mes que aún no ha empezado es el siguiente al de hoy, no una fecha lejana escrita a mano.

Como `virtex_app` pasa entera (27 de 27) el 1 de enero de 2027, con la reexpresión de `2026-10`.

**Pruebas.**

- `issuers-state-their-kind.migration.spec` (5/5), sobre una base propia:
  - antes, un identificador sin clase y una clase inventada se aceptan;
  - se detiene ante una empresa con identificador y sin clase, la nombra
    (`organizations <id> (DO 131246753, no kind)`) y no crea ninguna restricción;
  - se detiene ante un alta en espera con la clase `moral`, y la nombra;
  - después:
    - `23514` al dar un identificador sin clase, con la clase `moral`, o al borrar la clase de una
      empresa con identificador;
    - con `individual`, se acepta;
    - una empresa y un alta sin identificador no necesitan clase;
  - `down` y `up` de nuevo.
- `fiscal-profile-update.spec`, nuevo bloque «the kind of person»:
  - un identificador sin clase se rechaza, y con la clase se guarda;
  - un RFC de 12 caracteres declarado de persona física se rechaza;
  - corregir la clase a persona física con un régimen 601 se rechaza, y con el 612 se guarda.
- `subsidiary-create.spec` (2/2):
  - la petición exige la clase;
  - un RFC de persona física declarado de persona moral se rechaza, y como persona física pasa la
    comprobación del identificador.
- `tenant-onboarding.service.spec` (28/28): el alta crea la empresa con el identificador, la clase,
  el perfil fiscal y la fecha de verificación en la misma llamada, y no guarda la empresa otra vez.
  Con el código anterior, la prueba falla.
- `dian.spec` (23/23): el emisor persona jurídica va `1`, el persona natural `2`, y sin clase se
  rechaza.
- `company-profile.spec` (cliente, 6/6):
  - se muestra la clase registrada;
  - la corrección viaja con el perfil fiscal;
  - sin clase no se guarda.

  Los dobles se limpian entre pruebas. Antes, las llamadas de una prueba contaban en la siguiente.
- `subsidiaries.page.spec` (cliente, nuevo, 2/2):
  - sin clase no se crea la filial;
  - con clase, viaja junto al identificador.

## F-44 · La condición de IVA del comprador no se pedía, no llegaba a la numeración y AFIP nunca la recibía (L-8b3b)

**Evidencia.** En `8c2486a7`:

```
market-fiscal.adapter.ts:293     taxpayerKind: !customer?.taxpayerType ? null : … === INDIVIDUAL ? 'individual' : 'company'
market-fiscal.adapter.ts:294-295 // A buyer's market-specific fiscal data (a VAT condition) is not recorded on the customer yet.
                                 fiscalAttributes: null,
markets/ar/documents.ts:61-62    const buyerRegistered = document.buyer.fiscalAttributes?.['condicionIva'] === '1';
                                 const cls = originalClass ?? (issuer === 'C' ? 'C' : buyerRegistered ? 'A' : 'B');
afip.builder.ts:50-68            interface AfipRequest … MonId, MonCotiz, Iva?, CbtesAsoc?   (sin CondicionIVAReceptorId)
afip.builder.ts:133-134          MonCotiz: …, ...(associated ? { CbtesAsoc } : {})             (sin la condición)
afip.builder.ts:196              «An A invoice goes to a responsable inscripto, a B to a consumidor final or monotributista»
market-numbering.spec.ts:203     expect(typeOf('AR', responsable)).toBe('6');                  (comprador desconocido ⇒ B)
customers-data-transfer.provider.ts:27-50   columnas fijas: una hoja no podía declarar la condición
customer-quick-create.component.ts:83-89    companyName, country, identityDocumentTypeCode, taxId, email   (sin clase)
```

- **La condición del comprador no existía.** `customers` no tenía dónde guardar datos que la
  autoridad pide del comprador. El adaptador entregaba `fiscalAttributes: null` a la numeración en
  toda factura, y la numeración leía a todo comprador como «no inscripto».
- **Toda factura de un responsable inscripto era B.** Con `null`, `buyerRegistered` siempre era
  falso: una venta entre dos responsables inscriptos salía como factura B. Según la tabla de
  condiciones de ARCA, el código 1 solo es válido para las clases A y C, así que AFIP la rechaza
  (10243).
- **La regla, además, estaba mal.** Aun con el dato, solo la condición 1 daba A. La tabla oficial
  admite para la clase A los códigos 1, 6, 13 y 16 (inscripto, monotributo, monotributista social,
  monotributo trabajador independiente promovido), y para la B los códigos 4, 5, 7, 8, 9, 10 y 15.
  El comentario de `afip.builder.ts:196` decía lo contrario: que el monotributista recibe B. La
  prueba de `market-numbering.spec.ts:203` daba por buena una B para un comprador desconocido, en
  vez de negarse a decidir.
- **AFIP no recibía la condición.** `FECAEDetRequest` no llevaba `CondicionIVAReceptorId`. La
  RG 5616 la hace obligatoria en todo comprobante: sin ella, AFIP rechaza con 10245 y 10246.
- **La clase de persona se leía del cliente vivo.** `taxpayerKind` salía de la clasificación de
  retenciones del cliente en el momento de numerar (`taxpayerType`), no del comprador que el
  documento congeló en L-8b2. Un agente de retención que es persona física se leía como empresa.
- **Sin forma de contestar.** No lo pedían el formulario, ni la importación, ni la API pública, ni la
  reemisión de un documento rechazado.
- **Hallado al verificar: el alta rápida no preguntaba la clase.** El diálogo de alta rápida no
  preguntaba si el cliente era empresa o persona. Para un documento que se expide a las dos (un NIT,
  un pasaporte), el servidor lo rechaza desde L-8b2 (`taxpayer_kind_required`), y el diálogo solo
  podía mostrar ese rechazo, sin ningún campo con el que contestarlo.
- **Hallado al verificar: un spec del cliente no compilaba.** En `8c2486a7`,
  `npx tsc -p apps/core/client-web/tsconfig.spec.json` falla en
  `fiscal-fields.spec.ts:52` (`'320100'` no es asignable a `never`). El grupo se creaba con
  `fb.group({})` sin tipo, así que sus controles no aceptaban ningún valor.

**Fuente oficial.** ARCA, manual para el desarrollador de factura electrónica v4.8, revisión del
01/12/2026:

- `CondicionIVAReceptorId`, `Int(2)`, va después de `MonCotiz` y `CanMisMonExt` y antes de
  `CbtesAsoc`.
- Es obligatoria según la RG 5616. Errores 10242 (no permitida), 10243 (no válida para la clase),
  10245 y 10246 (obligatoria).
- La tabla `FEParamGetCondicionIvaReceptor` tiene 11 códigos con sus clases; está transcrita en
  `markets/ar/identity.ts` (`RECEIVER_VAT_CONDITIONS`) y en `markets/ar/documents.ts`
  (`RECEIVER_CLASS`).
- `CanMisMonExt` es opcional y no se envía. `MonCotiz` se envía siempre.

**Corrección de raíz.**

- **El mercado declara qué pide del comprador.**
  - `MarketIdentity.buyerFiscalFields` es obligatorio en los 20 mercados y en el neutral. La AR
    declara `condicionIva`, obligatoria, con los 11 códigos oficiales. Los demás mercados declaran
    `[]` hasta sus propios cambios: SII (L-8b3c), NF-e (L-8b3d), DIAN (L-8b3e) y CFDI (L-8b3f).
  - El comprador por defecto de cada mercado contesta esas preguntas
    (`documents.defaultCustomer.fiscalProfile`). El «Consumidor final» de AR contesta 5.
  - Consultas nuevas: `buyerFiscalFieldsFor`, `validateBuyerFiscalFields`,
    `normalizeBuyerFiscalFields` y `buyerFiscalFieldProblems`. Comparten la validación del perfil
    de la empresa (`normalizeFiscalValues`).
- **Base de datos.** Migración `BuyersStateTheirFiscalData1790203800000`:
  - `customers.fiscal_profile` y `invoices.customer_fiscal_profile`, `jsonb NOT NULL DEFAULT '{}'`.
  - `CK_customers_fiscal_profile` y `CK_invoices_customer_fiscal_profile`: un objeto cuyos valores
    son todos texto (`jsonb_path_exists`, inmutable).
  - Datos: el «Consumidor final» de cada empresa argentina contesta `{"condicionIva":"5"}`. Sus
    borradores lo congelan. Un documento emitido queda como se emitió, y no se deduce nada de
    ningún otro cliente.
  - `down` retira las dos restricciones y las dos columnas.
- **El documento congela la respuesta.** `buyerSnapshotOf` copia el perfil del cliente al
  redactar, y `buyerSnapshotFrom` copia el del documento original en las notas. `documentBuyerOf`
  lo entrega a los constructores. La numeración lee el comprador congelado, no el cliente vivo:
  `taxpayerKind` es `invoice.customerTaxpayerKind`, y `fiscalProfile` es el perfil congelado.
- **La numeración se niega a adivinar.**
  - `MarketFiscalAdapter.assign` rechaza, antes de decidir el tipo, a un comprador que no contestó
    (`invoices.buyer_fiscal_field_missing`) o que contestó un código que la autoridad no publica
    (`invoices.buyer_fiscal_field_invalid`). El mensaje nombra el campo y la autoridad.
  - `typeOf` de AR decide la clase con la tabla oficial. Sin condición del comprador, devuelve
    `null`.
- **AFIP recibe la condición.** `FECAEDetRequest.CondicionIVAReceptorId` va donde el manual lo
  coloca y sale de la respuesta congelada. El constructor aplica la misma regla que la numeración y
  rechaza, nombrando el campo, en vez de enviar una condición inventada. Se retiró el comentario
  equivocado.
- **La clase y la condición coinciden por construcción:**
  - al emitir, la clase sale de la condición;
  - una nota sigue la clase de su original y congela el perfil de ese original;
  - una reemisión que corrige la condición vuelve a decidir la clase (abajo).
- **Cliente (servidor).**
  - `CreateCustomerDto.fiscalProfile`: el servicio lo juzga entero contra el mercado de la empresa y
    la clase de persona del cliente, y lo guarda normalizado. Si lo rechaza, nombra cada campo
    (`customers.fiscal_profile_refused`).
  - Una actualización que lo trae lo reemplaza entero. Una que cambia la clase sin traerlo vuelve a
    juzgar el que había.
  - `assertImportable` aplica la misma regla.
- **Reemisión.** `ReissueRejectedDto.customerFiscalProfile` corrige la respuesta, juzgada igual que
  la de un cliente. Si cambia, el mercado decide otra vez el tipo: una A cuyo comprador resultó
  consumidor final se reemite como B, con un número nuevo, y el anterior vuelve a su rango.
- **Importación.** `DataTransferDataset.marketColumns(country)`: columnas que añade el mercado de la
  empresa. La hoja, la plantilla y la exportación de una empresa argentina llevan
  `fiscal_condicion_iva`, obligatoria. La de una dominicana no. `property` acepta una ruta
  (`fiscalProfile.condicionIva`), y el servicio lee y escribe solo esa entrada. Una columna del
  mercado que repita una clave fija es un defecto del conjunto y se rechaza; no se resuelve por el
  orden.
- **API pública (contrato 1.1.0).** `PublicCustomer` muestra `taxpayerKind` y `fiscalProfile`,
  y `CreatePublicCustomer` los acepta, por el mismo servicio.
  - `fiscalProfile` es un tipo con nombre, `BuyerFiscalProfile`, no un objeto abierto. Tiene una
    propiedad por cada pregunta que algún mercado hace al comprador, con el mercado, la autoridad y
    los códigos que publica (`enum`).
  - Se escribe a partir de las declaraciones de los mercados (`buyerFiscalQuestions`). Un mercado
    que empieza a preguntar algo cambia el contrato publicado en el mismo cambio, y la prueba del
    contrato lo exige.
  - Como todo lo que se envía, una clave que no está descrita se rechaza
    (`additionalProperties: false`).
  - Sube la versión menor del contrato. En Argentina, un cliente creado por la API ya debe traer
    la condición, igual que por la pantalla; la v1 aún no tiene integradores.
- **Paquete del país.** `customers.fiscalAttributes` publica los campos del comprador. El campo y
  sus opciones llevan `appliesTo`.
- **Cliente web.**
  - El formulario del cliente y el alta rápida dibujan los campos con `vx-fiscal-fields`, y
    `fiscalFieldOfPack` traduce su declaración.
  - Los controles siguen a los campos y a la clase de persona.
  - El cliente existente muestra su respuesta, llegue antes el paquete o el cliente.
  - Se envía la respuesta entera (`answeredFiscalFields`). Sin el campo obligatorio no se guarda.
  - El alta rápida pregunta la clase cuando el documento se expide a las dos, y la exige mientras la
    pregunta.
  - `vx-fiscal-fields` lee las claves de catálogo (`labelKey`, `helpKey` y el `labelKey` de cada
    opción) y, donde no las hay, muestra la redacción de la autoridad.
- **Mensajes** en es, en y pt:
  - `fiscal.help.ar_receiver_vat_condition`;
  - `invoices.buyer_fiscal_field_missing` e `invoices.buyer_fiscal_field_invalid`;
  - `customers.fiscal_profile_refused`.

**Despliegue y recuperación.**

- Despliegue: la migración añade dos columnas con su valor por defecto y escribe solo el
  «Consumidor final» argentino y sus borradores.
- Recuperación: `down` retira las columnas. Una versión anterior no las lee.
- Efecto al desplegar: una empresa argentina cuyos clientes no contestaron ve rechazada la emisión
  con el nombre del campo. Es el mismo rechazo que AFIP daría, pero antes de consumir un número.

**Pruebas.**

- `buyers-state-their-fiscal-data.migration.spec` (3/3), sobre una base propia:
  - el «Consumidor final» argentino contesta 5 y su borrador lo congela;
  - el dominicano no contesta nada, y ningún otro comprador argentino se deduce;
  - un documento emitido no cambia;
  - `23514` ante un valor que no es texto o un perfil que no es objeto, y `23502` ante `NULL`;
  - `down` y `up` de nuevo.
- `markets/fiscal-fields.spec` (41/41): los 11 códigos de AR; los rechazos; la normalización; los
  problemas al emitir; el comprador por defecto de cada mercado contesta lo que su mercado pide.
- `market-numbering.spec` (67/67):
  - A para 1, 6, 13 y 16, B para 4, 5, 7, 8, 9, 10 y 15, `null` sin condición, y todo código
    ofrecido tiene clase;
  - la numeración lee el perfil congelado, no el del cliente vivo;
  - rechaza, nombrando el campo, a un comprador que no contestó o que contestó un código inválido;
  - México no pide nada y no rechaza.
  - La aserción antigua (`typeOf('AR', responsable) === '6'`) se corrigió: con el código anterior,
    la prueba nueva falla.
- `market-numbering.integration.spec`, con rangos y RLS: un consumidor final recibe B (`6`), un
  responsable inscripto identificado por CUIT recibe A (`1`), y un comprador que no contestó se
  rechaza nombrando a AFIP.
- `buyer-snapshot.spec`: el documento congela una copia de la respuesta (un cambio posterior del
  cliente no la alcanza), y la nota la copia del original.
- `public-api-document.spec` (7/7): el contrato publicado es el que se genera, `BuyerFiscalProfile`
  lista los 11 códigos de AFIP, y toda propiedad tiene un tipo.
- `afip.spec`: la condición congelada va en el detalle justo después de `MonCotiz` y antes de
  `CbtesAsoc`; un consumidor final anónimo va con 5; se rechaza un comprador que no contestó o que
  contestó el código 2.
- `party-identity-documents.integration.spec`, como `virtex_app` con RLS:
  - se pide a todo comprador argentino, con los códigos de AFIP;
  - no se pide nada en República Dominicana, y allí una respuesta se rechaza;
  - una actualización que trae la respuesta la reemplaza entera, y una que no la trae la conserva.
- `invoice-rejection.service.spec` (12/12):
  - corregida la condición, el mercado decide otra vez y la reemisión sale como B con número nuevo;
  - con la misma respuesta se conservan el tipo y el número;
  - una respuesta inválida se rechaza y no se reemite nada.
- `regimes/{br,cl,co,ec,mx,pe}/*.spec`: sus compradores de prueba contestan `{}`, lo que su
  mercado pide hoy; cambiarán en L-8b3c a L-8b3f.
- `data-transfer.spec`: las columnas del mercado aparecen en la lista, la plantilla, la exportación
  y la importación, en una entrada del registro; una columna obligatoria del mercado que falta
  rechaza el archivo; una clave repetida es un defecto.
- Cliente:
  - `customer-form.spec`: pide la condición, no guarda sin ella y envía la respuesta; muestra la
    respuesta del cliente aunque el paquete llegue después.
  - `customer-quick-create.spec`: pide la clase solo para un documento que se expide a las dos; pide
    la condición y no envía sin ella; donde no se pide nada, envía `{}`.
  - `fiscal-fields.spec`: compila.

**Hallado al verificar: tres pruebas fallan desde el 1 de enero de 2027, sin relación con este
cambio.** Fallan igual en `8c2486a7`:

- `accounts-payable.spec`: debit notes, y voids de pagos;
- `inventory-posting.spec`: `dates the kardex like the document`.

Las de cuentas por pagar leen el saldo al 2026-12-31, pero la nota y la anulación se fechan con
el día de hoy. La de inventario fecha el ajuste el 2 de enero del año en curso, que el 1 de enero
aún es futuro. Se corrigen de raíz en F-45.

## F-45 · «Hoy» salía del reloj del servidor o del navegador, no del calendario de la empresa

**Evidencia.** `verify:server-calendar` daba por limpio `2bf62cc7` (2806 archivos): no leía los
specs, y solo reconocía `new Date()` cortado en el mismo renglón. El verificador ampliado de este
cambio, sobre el mismo commit, encuentra 60 sitios: 25 de producción y 35 en specs. A ellos se
suman los que llegan por `todayIso()` («Today, in UTC», `common/dates.ts:206`), que él tampoco veía.

```
tenant-bookkeeping.provisioner.ts:377  const year = reference.getUTCFullYear();     (primer ejercicio: año UTC)
tenant-bookkeeping.provisioner.ts:460  const today = toIsoDate(new Date());          (diagnóstico de la empresa)
audit.service.ts:291,294               log.timestamp >= :from … `${filters.to}T23:59:59.999Z`   (el día del filtro, en UTC)
audit-query.dto.ts:33,38               @IsISO8601()                                  (aceptaba un instante por un día)
recurring-journal-entries.service.ts:172   organizationToday(…).catch(() => todayIso())   (tragaba el error y fechaba en UTC)
fiscal-year-archiving.service.ts:53    addMonthsIso(todayIso(), -12 * archiveYears)
reconciliation.service.ts:1023         date: toIsoDate(new Date())                   (reversión al deshacer)
purchase-orders.service.ts:201,319     toIsoDate(dto.orderDate ?? new Date()), orderDate: toIsoDate(new Date())
accounts-payable.service.ts:2085,2125  toIsoDate(dto.reversalDate ?? new Date())     (anulación de factura de proveedor)
customer-payments.service.ts:628       toIsoDate(dto.reversalDate ?? new Date())     (anulación de cobro)
period-closing.service.ts:140-141      currentPeriod(…, on = new Date()) … on.toISOString().slice(0, 10)
dashboard.service.ts:63,73             const asOf = new Date(); … asOf.toISOString().slice(0, 10)
price-indices.service.ts:235           toIsoMonth(todayIso())                        (mes «futuro» de un índice)
price-index-values-data-transfer.provider.ts:166   toIsoMonth(addMonthsIso(todayIso(), -1))
auto-reversal.service.ts:40,45         @Cron('0 4 1 * *') … Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)
quota-window.ts:29                     DateTime.fromJSDate(now).toUTC().startOf('month')
manager-report.builder.ts:95           report.period ?? previousMonth()              (mes UTC si faltaba)
users.service.ts:854,946               expiresAt.setDate(expiresAt.getDate() + 7)    (día local del servidor)
zoned-date.ts:16                       formatterOf(timeZone) con timeZone undefined → el huso del runtime
web  fiscal-returns.page.ts:75         private readonly today = new Date()           (año, meses y vencimientos del navegador)
web  quote-form.page.ts:584            now.getFullYear() … now.getDate()             (fecha de la cotización)
web  periods.page.ts:68                localIsoDate(new Date())
web  depreciation-run.page.ts:16, tax-depreciation.page.ts:29, runs.page.ts:170, budget-form.page.ts:22,
     manager-report.page.ts:16         el mes del navegador como mes por defecto
web  treasury.page.ts:57, aging.page.ts:59, accounts-payable/form/form.page.ts:633   toIsoDate(new Date())
```

- **Qué pasaba.** Desde las 20:00 en Santo Domingo, y todo el 1 de enero, el día UTC ya es mañana:
  - una orden de compra, una anulación sin fecha o la reversión de una conciliación se fechaban en
    un día al que la empresa no había llegado;
  - el panel leía los asientos de mañana y cortaba el año en curso un día tarde;
  - la barra de estado mostraba el período siguiente;
  - la cuota mensual de un plan sin suscripción se renovaba a las 20:00 del último día del mes.
- **Las reversiones automáticas** corrían a las 04:00 UTC del día 1. En Ciudad de México son las
  22:00 del último día: las provisiones se revertían a un día futuro, y una provisión asentada esa
  misma noche esperaba un mes entero.
- **El primer ejercicio** de una empresa dada de alta la noche del 31 de diciembre se abría en el
  año siguiente.
- **El filtro de la auditoría** leía `from`/`to` en UTC: la tarde de un día en Santo Domingo caía en
  el día siguiente.
- **En la web**, el calendario de declaraciones, la cotización, los cierres, la depreciación, la
  nómina, los presupuestos y el informe gerencial partían del día del navegador. Un lector en Madrid
  veía el mes siguiente de una empresa dominicana desde las 18:00.
- **Un huso ausente no fallaba.** `Intl` lee un `timeZone` ausente como el del runtime. Una empresa
  cuyo huso no se cargó (una fila parcial, un mock sin él) se fechaba en el reloj del servidor sin
  aviso.
- **Tres pruebas fallaban por la fecha, no por el código.** Fallaban desde el 1 de enero de 2027,
  también en `8c2486a7`: dos de cuentas por pagar y la del kárdex de inventario (ver F-44). Las
  suites tomaban «hoy» del reloj del servidor y elegían días del año en curso que la empresa aún
  no había vivido.

**Corrección de raíz.**

- **Servidor.** Cada sitio lee el calendario de su empresa:
  - `organizationToday` (orden de compra, anulaciones, reversión de conciliación, archivado,
    diagnóstico, panel, período actual);
  - `organizationCalendar().booksOpenedOn` para el primer ejercicio;
  - `countryToday(series.country)` para el mes de un índice, y `countryToday(context.country)`
    para el ejemplo de la plantilla.
  - Las recurrentes ya no tienen el `.catch`: una empresa cuyo calendario no se puede leer es un
    fallo de ese tenant y lo informa `forEachTenant`.
- **La auditoría filtra por días de la empresa.**
  - `startOfCompanyDateSql` y `endOfCompanyDateSql` (`shared/database/company-calendar-sql.ts`)
    dan el intervalo semiabierto de un día en el huso de la empresa.
  - `AuditQueryDto.from/to` exige un día (`@IsIsoDate`): un instante o un día inexistente se
    rechaza.
- **Reversiones automáticas.** Corren a las 12:00 UTC del día 1, el primer instante en que el mes
  terminó en todas partes, como la depreciación. Cada empresa revierte hacia su propio mes, y la
  clave de ejecución es su mes.
- **Cuota mensual.** `monthlyQuotaWindow(…, timeZone, now)`: sin suscripción viva, es el mes de la
  empresa desde su medianoche, y un huso ilegible se rechaza. Con suscripción sigue anclada al
  periodo de facturación, que es un instante.
- **Informe gerencial.** Un informe sin mes es un fallo del informe, no un mes UTC. Los dos que lo
  crean ya lo indican.
- **Invitaciones.** Siete días son un instante más 604 800 000 ms, no un día local del servidor.
- **Usos de UTC intencionados, con marca y motivo.** La clave de ejecución de los trabajos entre
  tenants (archivado, depreciación, informe mensual) y las tasas de referencia de la plataforma: una
  tabla para todas las empresas, fechada en el día UTC. Qué día lee cada empresa de ella es L-10.
- **`todayIso` se retiró.** Ya no queda ningún «hoy» sin calendario.
- **Un huso ausente o vacío es un error.** `formatterOf` lo rechaza y `zonedDate` lanza
  `UnknownTimeZoneError`.
- **Web.**
  - Cada pantalla parte de `tenantToday()`: el calendario de declaraciones (año, meses abiertos,
    vencimientos y el mes por defecto), la cotización, los cierres, la depreciación y la depreciación
    fiscal, la nómina, los presupuestos, el informe gerencial, la tesorería, la antigüedad de saldos
    y la factura de proveedor.
  - La aritmética de días y meses sobre texto ISO vive en un solo módulo,
    `libs/shared/types/src/lib/calendar/iso-calendar.ts` (`addDaysToIsoDate`, `addMonthsToIsoMonth`,
    `previousIsoMonth`). Cuenta en UTC, así que un cambio de hora a medianoche no mueve el día. La
    copia que tenía `payment-schedule` se retiró.
- **Verificador.** `verify:server-calendar` ahora:
  - lee los specs del API, la web y el TPV;
  - reconoce el instante pasado a un ayudante de `common/dates` o `date.util`, también como valor
    por defecto (`toIsoDate(x ?? new Date())`);
  - sigue un nombre ligado a `new Date()` (una constante, un campo de clase, un parámetro por
    defecto) hasta donde se corta.
- **Pruebas.**
  - Cada suite toma «hoy» de la empresa que creó (`organizationToday`, `countryToday`, o un huso
    declarado en los mocks), o declara sus días.
  - Las suites de inventario y de cuentas por pagar abren el año de la empresa y el anterior: un día
    pasado, el 1 de enero, está en el año anterior.
  - Dos marcas documentadas:
    - el patrón prohibido que un test de migración busca en los valores por defecto;
    - `pending_registrations.created_at`, que la purga compara con `localtimestamp` porque es una
      columna sin huso. Se corrige en F-46: 122 columnas de 69 tablas guardan un instante sin su
      huso.

**Pruebas (fallan con el código anterior).** Con reloj congelado a las 02:00 UTC del 1 de enero de
2027 (22:00 del 31 de diciembre en Santo Domingo), salvo donde se indica otra hora:

- `fiscal-clock.spec`: una fecha sin huso, vacía o `null` se rechaza.
- `auto-reversal.service.spec` (3/3): a las 04:00 UTC del 1 de febrero, Ciudad de México revierte
  diciembre, no enero. A las 12:00 UTC revierte enero, la prueba de control que también pasa con
  el código anterior. El cron es `0 12 1 * *`.
- `period-close.spec`: el período actual es diciembre, no enero. Un índice de Argentina para enero
  es futuro a las 23:00 del 31 de diciembre en Buenos Aires.
- `dashboard-kpis.spec`: el año en curso se lee hasta el 2026-12-31.
- `quota-window.spec`: a las 22:00 del 30 de noviembre en Santo Domingo la clave es `2026-11`; con
  el código anterior era `2026-12`. En Madrid ya es `2026-12`. Un huso ilegible se rechaza.
- `tenant-bookkeeping.provisioner.spec`: una empresa cuyo primer día es el 2025-12-31 abre 2025.
- `financial-audit.spec`: el día 10 de la empresa cubre desde las 04:00 UTC del 10 hasta las 04:00
  UTC del 11. Un instante o un día inexistente en `from` se rechaza.
- `fiscal-returns.page.spec` (web): el calendario abre en 2026 con sus 12 meses, el mes por defecto
  es diciembre, diciembre aún no vence y noviembre sí.
- `iso-calendar.spec` (4/4): días a través de meses, años y bisiestos; el cambio de hora de Santiago
  del 6 de septiembre de 2026; meses desde un día o un mes; rechazo de lo que no es ISO.
- Las tres pruebas que fallaban el 1 de enero pasan el 1 de enero.
- `verify:server-calendar`: 3752 archivos, ningún sitio.

**Hallado al verificar: `pos.service.spec` fechaba sus ventas en el huso del servidor.** La suite
completa (621 suites) falló en 19 pruebas de `pos.service.spec`, todas con `UnknownTimeZoneError`:

- sus empresas simuladas no tenían huso, aunque la columna es `NOT NULL` desde L-9c;
- la anulación devolvía un producto como empresa.

Con el código anterior pasaban porque `Intl` leía el huso ausente como el del runtime. Ahora
`TillOrganization.timezone` es obligatorio, así que una empresa simulada sin huso no compila, y la
anulación devuelve la empresa con su huso: 46/46.

**Hallado al verificar: la bitácora leía el huso importando Identidad.** `verify:boundaries` falló
con cuatro pares peores que la línea base:

- `audit.service.ts` (plataforma) importaba `organizationTimeZoneOf` de `organizations/contracts`
  (identidad). Era una dependencia prohibida, y con ella aparecía el ciclo identidad ↔ plataforma.
- Dos specs de plataforma hacían lo mismo: `financial-audit.spec` y `number-series.service.spec`.
- `auto-reversal.service.spec` importaba la entidad `Organization` solo para distinguir la llamada.

Corrección: se usa el contrato de plataforma que ya existía para la numeración.

- `OrganizationClock` ofrece ahora `timeZone()` además de `today()`, e Identidad lo implementa
  (`OrganizationCalendarClock`).
- `AuditTrailService` recibe el reloj por inyección.
- Las 31 suites que construían la bitácora a mano la piden a `auditTrailFor` (`audit.testing.ts`).
- El reloj real para pruebas vive junto al arnés, en `common/database/testing/organization-clock.ts`,
  y `numberSeriesFor` también lo toma de ahí. Así la plataforma lo alcanza a través de la
  plataforma.
- `tsconfig.app.json` excluye `*.testing.ts`, como ya excluía `testing/`: no se despliegan y la
  compilación de la API no los necesita.

`verify:boundaries` queda sin regresiones.

## F-49 · La factura del SII no decía el giro del comprador, y el emisor se describía con datos de otra cosa (L-8b3c)

**Evidencia.** En `c6fe76af`:

```
sii.builder.ts:113       emisor.ele('GiroEmis', {}, (organization.industry ?? '').slice(0, 80));
sii.builder.ts:114       emisor.ele('Acteco', {}, input.activityCode);
sii.builder.ts:121-123   RznSocRecep, y DirRecep / CmnaRecep solo «if (buyer.address)» / «if (buyer.city)»   (sin GiroRecep)
sii.builder.ts:240       if (!input.activityCode?.trim()) throw … economic_activity_code_sii_requires_document
sii.adapter.ts:64-67     exige settings.activityCode, settings.originComuna y settings.originCity
sii.adapter.ts:100-104   activityCode: settings.activityCode … address: organization.address ?? ''
markets/cl/identity.ts:66-73   codigoActividadEconomica: campo obligatorio del perfil fiscal, '^\d{6}$'
markets/cl/identity.ts:75      buyerFiscalFields: []
fiscal-regime-settings.entity.ts:133-141   activity_code varchar(16), origin_comuna varchar(64), origin_city varchar(64)
```

Fuentes: *Formato de Documentos Tributarios Electrónicos* v2.5 (SII, 2026-02), pp. 16–20, y su
esquema `docs/fiscal/cl-chile/02-xsd/schema_dte_extraido/DTE_v10.xsd` (actualizado el 06/02/2026).

- **GiroRecep nunca se escribía.** El campo 57 es obligatorio (código 1) en la factura afecta (33)
  y en la exenta (34), y opcional (código 3) en las notas. Sin él el SII rechaza el DTE. El producto
  no tenía dónde guardar el giro de un cliente: toda factura que construía era una que el SII
  rechaza.
- **GiroEmis era el sector de la empresa.** `organizations.industry` es la pregunta del producto
  sobre qué pantallas mostrar. Se cortaba a 80 caracteres y, si faltaba, se escribía vacío. El giro
  que la empresa declaró en su perfil fiscal (`markets/cl/identity.ts`) no se leía nunca.
- **El código de actividad estaba dos veces.** Una vez en el perfil fiscal, validado por el mercado
  (`^\d{6}$`), y otra en `fiscal_regime_settings.activity_code`, un texto libre de 16 caracteres.
  El DTE leía la copia sin validar.
- **La comuna de origen estaba fuera de la dirección.** `origin_comuna` repetía una línea de la
  dirección de la empresa, y DirOrigen se escribía vacío cuando la empresa no tenía dirección.
  Ninguna longitud se comprobaba contra el esquema (DirOrigen y DirRecep 70, CmnaRecep y
  CiudadOrigen 20, según `SiiTypes_v10.xsd`).
- **La dirección del comprador se escribía si estaba.** En una factura la calle y la comuna del
  receptor son obligatorias (campos 60 y 61). El DTE las omitía sin avisar, y la comuna era el texto
  de la ciudad.

**Corrección.**

- **El mercado declara lo que pide del comprador.** `markets/cl/identity.ts` añade el campo de
  comprador `giro` (`^.{3,40}$`, la longitud de GiroRecep) con `requiredOf: 'identified'`: es
  obligatorio para un comprador que indica un RUT y opcional para el que no. Todo DTE del producto
  nombra un RUT (`requiresBuyerTaxId` en los cuatro tipos), así que al «Consumidor final» no se le
  pide un giro que no tiene. La misma regla se aplica en:
  - el servicio de clientes, que además vuelve a juzgar las respuestas cuando el cliente pasa a
    indicar un RUT o deja de hacerlo;
  - la reemisión;
  - la numeración y el constructor;
  - los formularios (`buyerFieldsBinding`).
- **Cada tipo de documento declara la dirección que lee.** `FiscalDocumentTypeSpec.buyerAddress`
  dice qué parte es obligatoria y su longitud máxima: calle 70 y comuna 20 obligatorias en 33 y 34,
  opcionales en 56 y 61. `MarketFiscalAdapter.assertBuyerAddress` lo comprueba **antes de gastar un
  folio**, nombra la parte que falta y nunca la recorta. Los mensajes son claves literales
  (`BUYER_ADDRESS_REFUSALS`), de modo que `i18n:verify` las ve.
- **La localidad de una dirección chilena es la comuna.** `MarketAddressModel.locality` la declara.
  El paquete de país la publica (`locality`, `localityLabel`), los tres formularios la rotulan
  «Comuna» y el DTE la escribe en CmnaRecep y CmnaOrigen.
- **El emisor se lee de donde se declaró.**
  - `SiiRegimeAdapter.issuerOf` valida el perfil con la regla del mercado y entrega giro y Acteco;
    si falta uno, nombra cuál (`einvoicing.missing.cl.giro` / `acteco`).
  - `originOf` toma la dirección y la comuna de la empresa, comprobadas contra el esquema
    (`origin_address`, `origin_commune`).
  - La configuración solo guarda la ciudad de origen, que es opcional (`origin_city` varchar(20)).
- **Migración `SiiIssuerStatesItsDataOnce1790203900000`:**
  - copia un `activity_code` de seis dígitos al perfil fiscal cuando el perfil no tiene respuesta;
  - lleva la comuna a la línea de localidad de la dirección, y la ciudad que esa línea tenía a
    `origin_city` cuando la configuración no declara una;
  - se detiene, diciendo cuántas, si una ciudad no es ni la comuna ni la ciudad de origen (perdería
    una de las dos) o si una ciudad de origen no cabe en 20 caracteres;
  - reduce `origin_city` a 20 y retira `activity_code` y `origin_comuna`.

  `down` vuelve a crear las dos columnas desde donde ahora viven los datos.

**Despliegue y recuperación.** La migración corre antes que la aplicación nueva. Si se detiene,
nada cambia (una transacción) y el mensaje dice qué decidir. La aplicación anterior falla al leer la
configuración de facturación electrónica sobre el esquema nuevo (pide dos columnas que ya no
existen): para volver a ella se corre antes `migration:revert`, que recrea las columnas desde el
perfil fiscal y la dirección. Se probó hacia atrás y hacia
adelante en `virtex_test` y `virtex_appv`, y `check:schema-drift` no muestra deriva.

**Pruebas.**

- `sii-issuer-states-its-data-once.migration.spec` (PostgreSQL real, 4/4), que comprueba que:
  - el código pasa al perfil y una respuesta vacía no cuenta;
  - la comuna pasa a la dirección y conserva la ciudad que desplaza;
  - otro mercado no se toca;
  - queda solo `origin_city(20)`, y PostgreSQL rechaza 21 caracteres;
  - `down` y `up` dan el mismo resultado;
  - la migración se detiene por una ciudad ambigua y por una ciudad demasiado larga.
- `sii.spec`:
  - GiroEmis, Acteco, DirOrigen, CmnaOrigen y CiudadOrigen salen de lo declarado, en el orden del
    esquema, y el sector no aparece;
  - GiroRecep va detrás de RznSocRecep, con DirRecep y CmnaRecep;
  - un comprador sin giro se rechaza nombrando el campo;
  - una nota sin dirección del comprador sale sin ella.
- `regime-adapters.spec`:
  - el DTE firmado lleva emisor y receptor como cada uno se declaró;
  - ocho casos de emisor incompleto o demasiado largo, cada uno con su clave.
- `market-numbering.integration.spec`:
  - cinco rechazos de una factura (sin giro, sin calle, sin comuna, calle de 71, comuna de 21), cada
    uno **sin gastar el folio**;
  - una nota de crédito sin dirección sí se numera.
- `fiscal-fields.spec`:
  - el «Consumidor final» de cada mercado responde lo que su mercado le pide;
  - el giro chileno se pide solo a quien indica un RUT.
- `party-identity-documents.integration.spec`:
  - un cliente chileno con RUT y sin giro se rechaza;
  - el «Consumidor final» se edita sin giro;
  - al pasar a indicar un RUT se le exige el giro aunque la actualización no lo mencione.
- `customer-form.spec` (web): el giro es obligatorio exactamente mientras el cliente indica un RUT.

**Queda aparte (F-47, F-48).** Esta revisión encontró, en el mismo módulo, defectos que no son de
datos del emisor ni del comprador, y se registran por separado:

- F-47: el DD del timbre no incluye CAF ni TSTED; el sello se calcula sobre UTF-8 y el SII lo
  verifica sobre ISO-8859-1; TmstFirma se inventa a las 12:00; la tasa tiene un `?? 19` por
  defecto; MntNeto se escribe en la exenta; no se comprueba la longitud de los nombres (100).
- F-48: el envío es un POST del DTE suelto, sin EnvioDTE, Carátula, semilla, token ni DTEUpload.

**Hallado al verificar: dos fallos de los verificadores.**

- **`verify:security` fallaba desde F-45.** `subscription-writes` llamaba «código de ejecución» a
  todo lo que no fuera `.spec.ts`, así que `audit.testing.ts` y `number-series.testing.ts` contaban
  como código que importa el arnés de pruebas. Esos dos archivos son soporte de pruebas:
  `tsconfig.app.json` los deja fuera de la compilación y boundaries impide que producción los
  importe. El verificador ahora cuenta como soporte de pruebas lo mismo que la compilación: el arnés
  y los `*.testing.ts` de cada módulo. Además comprueba que ningún archivo de ejecución importe un
  `*.testing`, porque esa es la garantía en la que se apoya la exención. Se probó con un archivo de
  ejecución temporal que importaba `./audit.testing`: el verificador lo detectó, y el archivo se
  borró.
- **El adaptador del SII importaba la entidad de Identidad.** `verify:boundaries` subió de 58 a 59
  el par ventas → identidad, porque `issuerOf` y `originOf` tipaban la empresa como la entidad
  `Organization`. Ahora la tipan con los contratos públicos `OrganizationFiscalIdentity` y
  `OrganizationIssuerParticulars`, y el verificador vuelve a quedar sin regresiones.
- **El contrato público cambia de forma compatible.** `BuyerFiscalProfile` se genera a partir de
  lo que preguntan los mercados, así que gana el campo opcional `giro`. `verify:public-api` falló
  hasta que se regeneró `docs/api/public-api-v1.openapi.json` (`WRITE_PUBLIC_API_CONTRACT=1` con
  `public-api-document.spec`). La descripción dice la regla tal como es: «required, when `taxId` is
  stated», y el patrón `^.{3,40}$`. Decir «required of every buyer» habría sido falso.
  `public-api-compat` confirma que el contrato respeta todo lo que prometía en HEAD.

## F-50 · La anulación de una nota de débito se fechaba en el día UTC del servidor

**Evidencia.** La suite completa falló a las 00:46 UTC del 2 de enero de 2027, con la empresa de
prueba todavía en el 1 de enero en Santo Domingo (UTC−4):

```
● accounts payable › annulment › debit notes › reduces what is owed, and a void gives it back and reverses the entry
    Expected: -11800
    Received: -10800
      > 1483 |           expect(await signedBalance('payable', today)).toBe(-11_800);
```

La causa está en `apps/backend/api/src/app/accounts-payable/vendor-debit-notes.service.ts:372`
(en `38501a40`):

```ts
date: (dto.reversalDate ?? new Date().toISOString()).slice(0, 10),
```

Una anulación sin fecha indicada fechaba su reversión en el día UTC del servidor. De 20:00 a
medianoche en Santo Domingo ese día ya es mañana. La reversión caía fuera del saldo «a hoy», fuera
del período si era el último día de un mes o de un año, y en un mes que la empresa aún no había
vivido. El pago del proveedor (`vendor-payments.service.ts:180`) y la factura
(`accounts-payable.service.ts:1985`) ya tomaban el día de `organizationToday`. La nota de débito
era la única que no.

`verify:server-calendar` no la detectaba. Su patrón exigía el corte inmediatamente después de
`toISOString()`, y aquí hay un paréntesis en medio, el del `??`.

**Corrección.**

- La reversión usa el día indicado o, si no hay, el día de hoy en el calendario de la empresa
  (`organizationToday(manager, organizationId)`), como los otros dos documentos.
- `verify:server-calendar` reconoce el instante actual cortado tras los paréntesis que lo rodean,
  tanto escrito directamente como a través de un nombre. La lógica del verificador se extrajo a
  `serverCalendarLines(source)`, que ahora tiene su propio test (`server-calendar.test.mjs`, con
  `node --test` dentro de `npm run verify:server-calendar`). El test cubre:
  - el corte directo;
  - el día como respaldo tras `??` y `||`;
  - el respaldo a través de un nombre;
  - lo que no es un día (un instante, el calendario de la empresa, un corte por hora);
  - la marca `server-calendar-allow` y los comentarios.

  Ampliado así, el verificador encuentra exactamente esa línea en los 3755 archivos, y ninguna más.

**Prueba de la corrección.** `accounts-payable.spec.ts` añade «dates the reversal of a void on the
company calendar, not on the UTC day the server is already in (F-50)». Fija el reloj (solo `Date`)
en las 00:30 UTC del día siguiente a `today` y comprueba antes que en el huso de la empresa siga
siendo `today`. Después anula una nota y espera que la reversión quede fechada en `today` y que el
saldo a `today` la incluya. La prueba no depende de la hora a la que se ejecute la suite, como sí
dependía la que falló.

## F-47 · El DTE del SII no era un DTE: timbre sin CAF, sello sobre otros bytes, firma fuera del perfil del SII

**Evidencia.** Con el código de `b37c75d9` (una copia de trabajo en ese commit), se construyó una
factura exenta (tipo 34) para un comprador «FERRETERÍA PEÑALOLÉN LTDA». Se selló y firmó tal como
lo hacía `SiiRegimeAdapter` y el resultado se validó contra el esquema oficial del SII,
`docs/fiscal/cl-chile/02-xsd/schema_dte_extraido/DTE_v10.xsd`, con libxml2. El esquema lo rechaza
con cinco violaciones:

```
- Element 'DD': Missing child element(s). Expected is ( CAF ).
- Element 'SignatureMethod', attribute 'Algorithm': [facet 'enumeration'] The value
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256' is not an element of the set
  {'http://www.w3.org/2000/09/xmldsig#rsa-sha1', 'http://www.w3.org/2000/09/xmldsig#dsa-sha1'}.
- Element 'Transform': This element is not expected.
- Element 'DigestMethod', attribute 'Algorithm': The value 'http://www.w3.org/2001/04/xmlenc#sha256'
  does not match the fixed value constraint 'http://www.w3.org/2000/09/xmldsig#sha1'.
- Element 'X509Data': This element is not expected. Expected is ( KeyValue ).
```

El mismo documento contenía además:

```xml
<Totales><MntNeto>0</MntNeto><MntExe>1000000</MntExe><TasaIVA>19.0</TasaIVA><IVA>0</IVA><MntTotal>1000000</MntTotal></Totales>
<TmstFirma>2026-06-10T12:00:00</TmstFirma>
```

Ningún DTE que produjera el producto era aceptable para el SII. Las causas, línea a línea en
`b37c75d9`:

1. **El timbre no llevaba el CAF ni su hora** (`cl/sii.builder.ts:85-103`). `ted()` construía el
   `DD` con RE, TD, F, FE, RR, RSR, MNT e IT1 y terminaba. El Instructivo de Emisión exige después
   el `CAF` tal como lo entregó el SII y `TSTED`. Sin el CAF, el SII no puede verificar el timbre
   con la llave pública que autorizó esos folios.
2. **El timbre se sellaba sobre otros bytes** (`xml-signature.service.ts:107`,
   `signer.update(plaintext, 'utf8')`). El SII calcula la firma sobre los bytes ISO-8859-1 del DD
   y el documento se declara en ISO-8859-1 (`cl/sii.builder.ts`, `encoding: 'ISO-8859-1'`). Con una
   Ñ o una tilde en RSR o IT1, los bytes firmados no eran los que el SII lee, y el timbre no
   verificaba. Además, el DD se sacaba del documento ya serializado con una expresión perezosa
   (`cl/sii.adapter.ts:210`, `/<DD>[\s\S]*?<\/DD>/`) y la firma se insertaba con otra
   (`:214-217`).
3. **Las glosas del timbre se cortaban después de escapar el texto.** `slice(0, 40)` sobre
   `buyer.name` y la descripción (`cl/sii.builder.ts:96`, `:100`) contaba caracteres del texto sin
   escapar, pero `xmlbuilder` escapa después: `&` pasa a ser `&amp;`. Nada garantizaba que los 40
   caracteres del Instructivo fueran los que quedaban en el timbre.
4. **La hora de firma era inventada** (`cl/sii.builder.ts:199` y `:285`). Si la fecha no traía hora,
   `TmstFirma` era `${issueDate}T12:00:00`: mediodía del día de emisión, fuera cual fuera el momento
   real de la firma.
5. **La exenta declaraba IVA** (`cl/sii.builder.ts:145-149`). `MntNeto`, `TasaIVA` e `IVA` se
   escribían siempre. Según el Formato DTE v2.5 (campos 107, 111 y 112), en un tipo 34 no
   corresponden. La tasa salía de `headlineRate()` (`:252-256`), que devolvía la primera tasa de
   las líneas o, si no había ninguna, `19` (`rates[0] ?? 19`).
6. **Los textos se cortaban sin decir nada.** `NmbItem` (`cl/sii.builder.ts:162`,
   `slice(0, 80)`) y `RazonRef` (`:190`, `slice(0, 90)`) perdían el resto del texto.
7. **El folio de referencia podía inventarse** (`cl/sii.builder.ts:186`). Si el documento
   referenciado no tenía secuencia registrada, `FolioRef` se leía de los dígitos de su número
   (`modifiedNumber.replace(/\D/g, '') || modifiedNumber`).
8. **El CAF se leía con expresiones regulares** (`cl/sii.adapter.ts:257`,
   `/<RSASK>([\s\S]*?)<\/RSASK>/`, y `:264`, `/<FA>([^<]+)<\/FA>/`). No se comprobaba el archivo:
   la llave no se contrastaba con la pública que el SII autorizó, ni el RUT, el tipo o el rango con
   los de la empresa. El archivo que usaban las pruebas ni siquiera tenía la forma del SII. Ponía
   `RSASK` dentro del `CAF` y no tenía `RSAPK`, `IDK` ni `FRMA`
   (`regime-adapters.spec.ts:408-419`). Las pruebas verificaban el sello sobre UTF-8 (`:495-496`),
   igual que el código, así que el error pasaba las pruebas.
9. **El rango se registraba sin comprobar su autorización**
   (`services/fiscal-range.service.ts:641-686`). El cliente enviaba `secretKind` junto al texto
   (`fiscal-ranges-card.component.ts:136`) y el servidor se limitaba a cifrarlo. Un rango chileno
   podía registrarse sin CAF, con el CAF de otra empresa o con el de otro rango. El error aparecía
   recién al emitir, o nunca, si el SII rechazaba el timbre.
10. **La firma del documento no seguía el perfil del SII** (`xml-signature.service.ts:66-80`):
    RSA-SHA256, un digest SHA-256, dos transformaciones y solo `X509Data`. El esquema del SII
    (`xmldsignature_v10.xsd`, que `DTE_v10.xsd` importa) fija RSA-SHA1 y un digest SHA-1, admite
    una sola transformación y exige un `KeyInfo` con `KeyValue/RSAKeyValue` seguido de
    `X509Data/X509Certificate`.

**Corrección.**

- **La autorización se lee y se comprueba como un documento.** `cl/authorised-folios.ts`
  (`readAuthorisedFolios`) analiza el archivo de forma estricta con xmldom. Exige cada parte
  (`AUTORIZACION/CAF/DA` con RE, RS, TD, RNG/D, RNG/H, FA, RSAPK e IDK; `FRMA`; `RSASK`; `RSAPUBK`)
  y la nombra cuando falta (`einvoicing.cl.caf_part_missing`). Comprueba que la llave privada
  entregada sea la pareja de la pública autorizada (`caf_keys_do_not_match`). Conserva el `CAF`
  byte a byte, sin el espacio entre etiquetas, que es lo que entra en el timbre.
  `assertAuthorises` compara RUT, tipo y rango (`caf_not_for_company`, `caf_not_for_type`,
  `caf_range_differs`).
- **El tipo de material del rango lo decide el mercado.** `FiscalRangeService.register` deriva
  `secretKind` de `market.einvoicing.rangeSecret`; el DTO y el cliente ya no lo envían.
  `services/range-secrets.ts` (`checkedRangeSecret`) comprueba el material con un `switch`
  exhaustivo:
  - **CAF del SII:** contra el RUT de la empresa y el rango que se registra;
  - **clave técnica de la DIAN:** un único token.

  Si el mercado exige material y no se envía, se rechaza con `einvoicing.range_secret_required`; si
  se envía en un mercado que no lo emite, con `range_secret_not_issued_by_authority`. Así, un rango
  que no sirve no llega a registrarse.
- **La base de datos aplica la misma regla.** Antes, la tabla solo comprobaba los límites y el
  cursor de un rango (`CK_fiscal_document_ranges_bounds` y `_cursor`), y un rango chileno sin CAF
  era una fila válida. La migración `RangeSecretIsItsMarkets1790204000000` añade dos restricciones:
  - `CK_fiscal_document_ranges_secret_of_market`: el tipo de material es el que emite la autoridad
    del mercado del rango (CAF en Chile, clave técnica en Colombia, ninguno en los demás);
  - `CK_fiscal_document_ranges_secret_sealed`: no hay tipo sin cifrado ni cifrado sin tipo, y no se
    nombra una llave de bóveda sin un cifrado.

  Si alguna fila existente incumple una de las reglas, la migración se detiene e indica cuántas
  hay: un CAF que falta no se puede inventar, y el material de otro mercado no le toca borrarlo a
  la migración. `down` retira las dos restricciones sin modificar ninguna fila.
  `range-secret-of-market.migration.spec.ts` prueba, contra PostgreSQL, que la restricción acepta
  para cada uno de los mercados del registro exactamente el tipo que declara su
  `einvoicing.rangeSecret`. Si un mercado cambia lo que emite su autoridad, esa prueba falla hasta
  que una migración lo refleje.
- **El timbre se escribe como lo define el Instructivo.** `SiiBuilder.timbreData` escribe el `DD`
  a mano y en orden: RE, TD, F, FE, RR, RSR, MNT, IT1, CAF y TSTED. Las glosas se cortan a 40
  caracteres antes de escapar (`firstCharacters`) y se escapan con las 5 entidades predefinidas. El
  `CAF` va tal como se entregó y `TSTED` es la hora real de la firma. El adaptador sella
  exactamente esa cadena (`sealSha1Latin1`, SHA1withRSA sobre sus bytes ISO-8859-1), y `build`
  inserta la misma cadena y su `FRMT` en el `TED`. El sello rechaza cualquier carácter que
  ISO-8859-1 no tenga; el constructor lo rechaza antes, indicando el campo
  (`einvoicing.cl.character_not_in_latin1`).
- **La hora es la del calendario de la empresa.** `isoLocalTimestamp(organization.timezone)` da la
  hora local en `AAAA-MM-DDTHH:MI:SS`; el constructor rechaza cualquier otro formato. Esa hora es a
  la vez `TSTED` y `TmstFirma`, y queda guardada (`signedAt`). `restoreSealed` reenvía en un
  segundo intento el DTE sellado en el primero, sin volver a sellar el mismo folio.
- **Los totales dependen del tipo de documento:**
  - una exenta lleva solo `MntExe` y `MntTotal`, y se rechaza si el documento trae impuesto
    (`exempt_invoice_bears_vat`);
  - una afecta lleva `MntNeto` si tiene base gravada, `MntExe` si tiene parte exenta, y `TasaIVA` e
    `IVA` con la tasa que llevan sus líneas gravadas (si son dos tasas distintas, se rechaza con
    `vat_rate_not_single`);
  - las líneas exentas llevan `IndExe` 1;
  - los descuentos de línea van en `DescuentoMonto` y el del documento en `DscRcgGlobal`, con su
    parte exenta en `IndExeDR`;
  - los montos son pesos enteros: un monto con centavos se rechaza (`amount_not_whole_pesos`) y un
    documento en otra moneda también (`currency_not_supported`).
- **Ningún texto se corta sin avisar.** Cada campo se acota a lo que admite el esquema. Si se
  excede, el error nombra el campo (`einvoicing.cl.text_too_long`). La única excepción es
  `NmbItem`: lleva los primeros 80 caracteres y `DscItem` lleva la descripción completa.
- **La referencia usa el folio registrado.** `requiredSequence` (`regimes/modified-document.ts`)
  rechaza una referencia sin secuencia (`modified_document_has_no_authority_sequence`), y también
  una sin tipo (`modified_document_has_no_authority_type`).
- **La firma sigue el perfil del SII.** `XmlSignatureService.signForSii` firma con RSA-SHA1, digest
  SHA-1 y una única transformación, C14N. La referencia apunta al `Documento` por su atributo `ID`.
  El `KeyInfo` lleva `KeyValue/RSAKeyValue` (módulo y exponente del certificado) y
  `X509Data/X509Certificate`. El id del documento sale de la clave guardada (`siiDocumentId`), no
  de una expresión sobre el XML.
- **El cliente lee el archivo con su codificación.** El archivo del SII viene declarado en
  ISO-8859-1. `authorityFileText` decodifica según la codificación declarada (UTF-8 estricto o
  ISO-8859-1 exacto, no windows-1252) y rechaza cualquier otra, así que la Ñ de la razón social
  llega intacta. En Chile, el formulario pide el archivo y no deja registrar el rango sin él.
- `xml-scan.ts` pasó de `regimes/do/` a `regimes/`: lo comparten el DGII y la lectura del CAF.

**Prueba de la corrección.**

- `cl/sii.spec.ts` (30 pruebas) valida la factura afecta, la exenta y la nota de crédito firmadas
  contra `DTE_v10.xsd` (`siiSchemaViolations`, libxml2 con el esquema y sus importaciones,
  `XML_PARSE_NONET`) y exige cero violaciones. También comprueba que el mismo documento firmado con
  el perfil anterior sigue siendo rechazado. El resto de las pruebas fija:
  - el orden del DD, el CAF intacto y TSTED;
  - un `FRMT` que verifica sobre los bytes ISO-8859-1 de «FERRETERÍA PEÑALOLÉN» y no sobre UTF-8;
  - las glosas de 40 caracteres con sus entidades;
  - que la llave nunca aparezca en el documento;
  - `TmstFirma`;
  - los totales de la exenta y del documento mixto, la tasa única, los descuentos, los centavos y
    la moneda;
  - los textos demasiado largos, por campo;
  - la referencia sin folio.
- `regime-adapters.spec.ts` emite un DTE completo contra PostgreSQL real, con la empresa, su
  comprador, un rango registrado con su autorización y el certificado cifrado en la bóveda, y exige:
  - cero violaciones del esquema;
  - la firma del documento verificada con xml-crypto;
  - el sello del timbre verificado con la llave pública autorizada sobre ISO-8859-1;
  - `TSTED` igual a `TmstFirma` igual a `signedAt`;
  - el reenvío del DTE sellado.

  Además, el registro de un rango se rechaza en seis casos: sin autorización, con la de otra
  empresa, con la de otro tipo, con la de otro rango, con una llave que no es la autorizada o con
  un archivo que no es un CAF. En ningún caso queda la fila. Una actualización que deje un rango chileno sin CAF, o uno
  colombiano sin clave técnica, la rechaza la base de datos.
- `authorised-folios.spec.ts` cubre la lectura y cada rechazo del archivo;
  `market-numbering.integration.spec.ts` cubre el cifrado en reposo y el tipo derivado del mercado;
  `authority-file-text.spec.ts` y `fiscal-ranges-card.component.spec.ts` cubren la lectura del
  archivo en el cliente.

**Limitaciones.**

- La `FRMA` del `DA` (la firma del SII sobre la autorización, con la llave `IDK`) no puede
  verificarse: el SII no publica esas llaves. El producto comprueba lo que sí es verificable, que
  la llave privada entregada es la pareja de la pública autorizada y que RUT, tipo y rango
  coinciden.
- El sobre `EnvioDTE`, la semilla y el token, el envío por `DTEUpload` y la validación contra el
  esquema en producción antes de enviar son de F-48.
- La clave técnica de la DIAN solo se comprueba como un token sin espacios. Su relación con el
  CUFE o el CUDE de las notas es de #85.

## F-48 · El envío al SII no seguía su protocolo, y el DTE no sobrevivía a su propio sobre

El SII no recibe un DTE suelto. Recibe un `EnvioDTE` firmado, que se sube por `DTEUpload` con un
token obtenido de una semilla firmada, y cuyo resultado se consulta con `QueryEstUp`. F-48 se hace
en tres partes: el formato del DTE (F-48a), el sobre (F-48b) y el protocolo (F-48c).

### F-48a · Un DTE firmado solo no verificaba dentro de su sobre, y firmarlo reescribía su timbre

**Evidencia.** En `e21f8a04` (F-47), `SiiBuilder.build` declaraba en la raíz solo el espacio de
nombres del SII (`cl/sii.builder.ts:137`, `.att('xmlns', SII_NS)`). El Instructivo (A.3.1) exige
que la segunda línea del `EnvioDTE` declare `xmlns:xsi` y el `schemaLocation`. Se firmó un DTE
solo, como lo firma el adaptador, se metió en un `EnvioDTE` con esas dos líneas y se verificó la
firma del DTE con `xmlsec1` (libxml2, independiente del firmante):

```
== dte-plain.xml          (el DTE solo)
OK
== dte-plain-in-env.xml   (el mismo DTE dentro del EnvioDTE)
func=xmlSecOpenSSLEvpDigestVerify:file=digests.c:line=355:obj=sha1:subj=unknown:error=12:invalid data:data and digest do not match
FAIL
== dte-xsi-in-env.xml     (el DTE con xmlns:xsi en su raíz, dentro del EnvioDTE)
OK
```

xml-crypto da el mismo resultado. La causa está en el esquema de firma del SII,
`xmldsignature_v10.xsd:42`: fija la canonicalización C14N inclusiva
(`http://www.w3.org/TR/2001/REC-xml-c14n-20010315`). Esa canonicalización escribe todos los
espacios de nombres en ámbito de `Documento`. Dentro del sobre, `xsi` es uno de ellos; en el DTE
solo, no lo era. El digest del `Documento` y la forma canónica de `SignedInfo` cambiaban, así que
cada DTE que el producto enviara habría llegado al SII con una firma inválida.

Además, firmar reescribía el documento. `signForSii` devolvía `signer.getSignedXml()`
(`xml-signature.service.ts:146`), que es la serialización que xmldom hace del documento que
xml-crypto analizó, no el documento recibido. xmldom escribe un `&quot;` o un `&apos;` de un
texto como comilla sin escapar:

```
entrada:  <RSR>A &quot;B&quot; &amp; C&apos;s &gt; &lt;</RSR>
salida:   <RSR>A "B" &amp; C's &gt; &lt;</RSR>
```

El Instructivo (A.2.4) exige esas entidades en `RSR` e `IT1`, y el SII calcula el digest del timbre
sobre el texto tal como lo escribe el documento. Para un comprador «SOCIEDAD "EL ROBLE"» o un
ítem «Cajón de O'Higgins», el `FRMT` se había sellado sobre `&quot;` y el documento firmado
llevaba `"`. El timbre dejaba de verificar. La prueba del adaptador de F-47 no lo veía porque su
comprador no tenía comillas.

Por último, el documento salía en una sola línea (`cl/sii.builder.ts:197`, `pretty: false`), y los
valores base64 (`FRMT`, `SignatureValue`, `Modulus`, `X509Certificate`; `:194` y
`xml-signature.service.ts:128-129`) salían sin cortes de línea. El Instructivo pide lo contrario:
un salto de línea después de cada etiqueta («se debe evitar enviar el archivo XML como un único
texto continuo», A.3.1) y base64 en líneas de como máximo 76 caracteres (A.2.4 y A.3.1).

**Corrección.**

- La raíz del DTE declara `xmlns:xsi` (`cl/sii.builder.ts`). `Documento` tiene así los mismos
  espacios de nombres solo y dentro de cualquier `EnvioDTE`, y su firma verifica en los dos casos.
- `signForSii` ya no devuelve la serialización del firmante. Calcula la firma con xml-crypto y la
  coloca en el texto recibido como último hijo de la raíz, donde `computeSignature` la añadió; el
  resto del documento queda carácter a carácter. Se rechaza un documento cuya raíz no sea el
  elemento indicado. Antes de devolverlo, el servicio verifica la firma sobre el documento tal como
  quedó escrito, y si no verifica, no lo entrega.
- `SignatureValue`, `Modulus` y `X509Certificate` se escriben en líneas de 76 (`base64Lines`,
  `regimes/base64-lines.ts`). El valor se lee del propio elemento de firma y se sustituye una sola
  vez; si aparece más de una vez, se rechaza. Ninguno de esos valores está cubierto por el digest, y
  un base64 dice lo mismo con sus saltos de línea (RFC 2045; `base64Binary`).
- El DTE se escribe con un salto de línea después de cada etiqueta, y su `FRMT` en líneas de 76,
  antes de firmarse: la firma cubre esos caracteres, y nada se añade después. El `DD` queda como se
  selló.

**Pruebas.**

- `cl/sii.spec.ts`:
  - el DTE firmado verifica solo y dentro de un `EnvioDTE` con las dos líneas del Instructivo;
  - el mismo DTE sin `xmlns:xsi` en su raíz (la forma de F-47) verifica solo pero no dentro del
    sobre;
  - con comprador «SOCIEDAD "EL ROBLE" O'HIGGINS LTDA» e ítem «Cajón "premium" de O'Higgins», el
    `DD` del documento firmado es idéntico al sellado y lleva `&quot;` y `&apos;`; el `FRMT`
    verifica sobre sus bytes ISO-8859-1 y el esquema no tiene violaciones;
  - el encabezado va con una etiqueta por línea, y `FRMT`, `SignatureValue` y `X509Certificate` en
    líneas de 76 como máximo.
- `xml-signature.spec.ts`:
  - el documento firmado, sin su firma, es exactamente el recibido (entidades, `>` sin escapar,
    saltos de línea), y la firma es el último hijo de la raíz y verifica;
  - la misma entrada pasada por `getSignedXml()` de xml-crypto sale con la comilla sin escapar;
  - los tres valores base64 van en líneas de 76 como máximo, y el certificado con sus saltos de
    línea sigue siendo el certificado;
  - se rechaza una raíz que no es la indicada.
- Las 67 suites de `einvoicing` e `invoices/adapters` (973 pruebas) pasan. Entre ellas, el DTE
  completo contra PostgreSQL real de `regime-adapters.spec.ts`.

### F-48b · El producto no sabía escribir el sobre que el SII recibe, y el esquema solo se comprobaba en las pruebas

**Evidencia.** En `7464dd53` (F-48a), el adaptador del SII enviaba el DTE firmado, solo, como cuerpo
de un POST (`cl/sii.adapter.ts:223-233`: `this.transport.send('CL', document.payload, …)`). El SII
no recibe un DTE suelto. Recibe un `EnvioDTE` (`EnvioDTE_v10.xsd`):

- una carátula con `RutEmisor`, `RutEnvia` (la persona cuyo certificado firma el envío),
  `RutReceptor` (el SII, `60803000-K`), `FchResol` y `NroResol` (la resolución con la que el SII
  autorizó a la empresa), `TmstFirmaEnv` y un `SubTotDTE` por tipo de documento;
- de 1 a 2000 DTE;
- la firma del envío sobre `SetDTE`, por su `ID`.

Nada en el producto escribía ese sobre. La resolución del emisor no existía en ninguna tabla: la
carátula no se podía llenar con datos de la empresa.

Además, la validación contra el esquema oficial existía solo para las pruebas. En `7464dd53`, el
ayudante de pruebas `git show 7464dd53:apps/backend/api/src/app/einvoicing/regimes/cl/sii-schema.testing.ts`
lanzaba un proceso aparte (`execFileSync(process.execPath, [CHECK, SCHEMA])`) que ejecutaba un
script de comprobación de esquema, también de pruebas. Ningún código de producción lo
llamaba: `SiiRegimeAdapter.seal` (`cl/sii.adapter.ts:164`) firmaba y devolvía sin validar. Un DTE
que el esquema rechaza se habría descubierto cuando el SII lo devolviera con un folio ya gastado. El
DGII, en cambio, valida en producción con su propio motor (`do/dgii-schema-engine.ts`, un worker
con libxml2-wasm), que solo sabía leer un esquema de un único archivo en texto.
`EnvioDTE_v10.xsd` incluye `DTE_v10.xsd`, que incluye `SiiTypes_v10.xsd` e importa
`xmldsignature_v10.xsd`, cada uno por su nombre de archivo.

**Corrección.**

- **Un motor de esquemas compartido.** `regimes/xsd-engine.ts` (antes `do/dgii-schema-engine.ts`)
  es genérico en el nombre del esquema. Recibe el esquema como texto (DGII) o como ruta (SII). Con
  una ruta, el worker (`regimes/xsd-engine.worker.mjs`) registra los proveedores de archivos de
  libxml2 y compila el esquema con su URL, así que los `include` e `import` se resuelven junto a
  él. La red queda prohibida (`XML_PARSE_NONET`). El documento se entrega como bytes cuando el
  régimen lo exige: el DTE va en ISO-8859-1 (`latin1Bytes`, que rechaza un carácter que ese
  juego no tiene y es ahora también el codificador de `sealSha1Latin1`). `DgiiSchemaEngine` queda
  como una subclase de tres líneas; sus pruebas no cambian.
- **La puerta del esquema en producción.** `SiiSchemaValidatorService` (registrado en
  `EinvoicingModule`) valida contra los archivos oficiales, que webpack copia a `sii-xsd` junto al
  bundle. `SiiRegimeAdapter.seal` firma y luego valida el DTE contra `DTE_v10.xsd`. El esquema
  exige la firma, así que no puede juzgar el documento antes. Un DTE que no cumple es
  `FiscalDocumentRefusedError`, con cada violación como `einvoicing.cl.document_fails_sii_schema`:
  una falla del dato que ningún reintento envía, y se detecta antes de guardarlo o enviarlo.
  Se borraron los dos archivos de pruebas de `7464dd53` (el ayudante y su script): las pruebas
  usan el validador de producción.
- **El sobre.** `cl/sii-envelope.ts` escribe el `EnvioDTE` sin firmar:
  - las dos primeras líneas exactas del Instructivo (A.3.1) y una etiqueta por línea;
  - la carátula con los `SubTotDTE` contados a partir de los documentos, en el orden en que
    aparecen;
  - cada DTE tal como se firmó, sin su declaración XML, carácter a carácter, porque su firma y su
    timbre cubren esos caracteres.

  Rechaza lo que el SII no puede recibir: un RUT que no lo es, un DTE de otra empresa o de otro
  tipo que el declarado, algo que no es un DTE como lo escribe el constructor, un sobre dentro de
  otro, una resolución de más de seis dígitos, un instante con zona horaria, 0 o más de 2000 DTE, o
  más de 20 tipos. La firma se añade con `signForSii(…, { appendTo: 'EnvioDTE', elementId:
  'SetDoc' })`, el mismo perfil del SII que el DTE.
- **La resolución del emisor es un dato de la empresa.**
  - Migración `1790204100000-SiiIssuerResolution` con `fiscal_regime_settings.issuer_resolution_number`
    (`integer`) e `issuer_resolution_date` (`date`).
  - `CHK_fiscal_regime_settings_issuer_resolution`: los dos o ninguno, el número entre 0 y 999999
    (`NroResolType`), y solo en la configuración de Chile.
  - La entidad declara el mismo `@Check` (sin deriva), y el DTO valida entero, rango y fecha
    estricta `YYYY-MM-DD`.
  - `FiscalRegimeSettingsService.upsert` rechaza por nombre, antes que la base, media resolución
    (`einvoicing.cl.issuer_resolution_incomplete`), una resolución fuera de Chile
    (`einvoicing.issuer_resolution_not_in_market`) y una fechada después de hoy en el calendario de
    la empresa (`einvoicing.cl.issuer_resolution_in_future`).
  - El mercado de Chile declara los dos campos (`markets/cl/einvoicing.ts`), y la página de
    configuración los pide con su explicación. Envía el número como número: el 0 se envía, no se
    descarta como vacío.

**Despliegue y recuperación.** La migración es de un paso y no escribe filas: ninguna configuración
existente tiene resolución, así que la restricción se cumple. `down` elimina la restricción y las dos
columnas. Los valores son los que el SII publica y se vuelven a ingresar desde su sitio.

**Pruebas.**

- `cl/sii.spec.ts`:
  - un `EnvioDTE` con una factura, una exenta y otra factura, firmado, no tiene violaciones de
    `EnvioDTE_v10.xsd`, y las cuatro firmas verifican (las tres de los DTE y la del envío);
  - cada DTE aparece en el sobre carácter a carácter;
  - las dos primeras líneas son las del Instructivo, y la carátula es exacta, con `SubTotDTE` 33×2
    y 34×1;
  - el esquema rechaza un sobre sin DTE, y el constructor se niega a escribirlo;
  - se rechazan los siete casos de sobre que el SII no puede recibir;
  - las pruebas del DTE dentro de su sobre (F-48a) usan ahora el sobre real.
- `regime-adapters.spec.ts`: el DTE sellado por el adaptador cumple `DTE_v10.xsd`, y un DTE con un
  `Folio` que no es número se rechaza en `seal` como `FiscalDocumentRefusedError`, con el campo
  `Folio` y la clave `einvoicing.cl.document_fails_sii_schema`.
- `sii-issuer-resolution.migration.spec.ts` (PostgreSQL, base propia): sube sin tocar las filas;
  acepta 0, 80 y 999999 con fecha, y la ausencia de ambos; rechaza medio dato, 1000000, −1 y una
  resolución en Perú; baja eliminando las columnas y vuelve a subir.
- `fiscal-regime-settings.integration.spec.ts` (PostgreSQL, rol de la aplicación, empresa en
  `Pacific/Kiritimati`):
  - guarda y devuelve la resolución, el 0 incluido, con la fecha como día;
  - otro campo no la toca, y los dos `null` la borran;
  - rechaza por nombre la mitad del dato, una fecha de mañana en el calendario de la empresa (y
    acepta la de hoy) y una resolución en otro mercado;
  - lo rechazado no queda guardado.
- `einvoicing-regime.page.spec.ts`: la página envía `{ issuerResolutionNumber: 0,
  issuerResolutionDate: '2026-01-15' }`, muestra lo guardado, y no llama al servidor con un número
  de siete dígitos.

**Lo que seguía (F-48c, abajo).** El envío en sí: semilla y token, `DTEUpload` multipart con los
bytes ISO-8859-1 del sobre, `QueryEstUp` y la conciliación antes de reenviar. El `RutEnvia` sale del
titular del certificado guardado (`signing_certificates.holder_tax_id`).

### F-48c · El envío al SII era un POST inventado, su estado una consulta que el SII no define, y un reenvío no preguntaba antes

**Evidencia.** En `2b4a3c1d` (F-48b):

- `SiiRegimeAdapter.transmit` (`cl/sii.adapter.ts:228-240`) enviaba `document.payload` —el DTE
  solo, no el `EnvioDTE` que F-48b ya sabía escribir— con `this.transport.send('CL', …, {
  contentType: 'application/xml', trackingKeys: ['TRACKID', 'trackid', 'TrackId'] })`: un POST al
  endpoint que la empresa configurara (`markets/cl/einvoicing.ts:9`, `channel: 'ENDPOINT'`),
  buscando un `TRACKID` en cualquier respuesta. El SII no tiene tal endpoint. Recibe por `DTEUpload`
  (`/cgi_dte/UPL/DTEUpload`), un formulario multipart con `rutSender`, `dvSender`, `rutCompany`,
  `dvCompany` y el archivo, autenticado con la cookie `TOKEN` que da `GetTokenFromSeed` a cambio de
  la semilla de `CrSeed` firmada con el certificado de quien envía.
- `checkStatus` (`:242-250`) enviaba `<getEstUp><TRACKID>…</TRACKID></getEstUp>`, una petición que
  ningún servicio del SII define. `QueryEstUp` es un servicio SOAP con `RutCompania`,
  `DvCompania`, `TrackId` y `Token`, y su respuesta (`SII:RESPUESTA`) dice el estado del envío
  (`EPR` con los conteos de aceptados, rechazados y reparos; `RSC`, `RFR`, `RCT` si se rechazó antes
  de revisar los DTE; `-11` si el envío no es de la empresa).
- El adaptador no declaraba `reconcilesBeforeResend`, así que la cola reenviaba a ciegas lo que
  pudo haber llegado (`services/fiscal-submission.service.ts:777`). Eso solo es seguro donde la
  autoridad deduplica, y el SII no lo hace: un segundo envío con el mismo folio se rechaza por folio
  repetido, y el producto habría registrado como rechazo un DTE que el SII sí tiene.
- La autenticación con semilla, la caché de la ficha, el bloqueo entre instancias y la memoria de
  rechazos eran código de la DGII (`do/dgii-auth.service.ts`, `do/dgii-session.ts`,
  `do/dgii-delivery.ts`). Dos de sus fallos eran silenciosos: `await this.atomic.reset(lock).catch(()
  => undefined)` (`do/dgii-auth.service.ts:184`) y `catch { return null; }` al leer un rechazo
  compartido (`:142`).

**Corrección.** En tres partes, cada una con sus pruebas.

- **F-48c1 (`a9b1e2c4`). Lo que toda autoridad con semilla comparte.**
  - `regimes/authority-token-broker.ts`: `AuthorityTokenBroker`, con la política de cada autoridad.
    La ficha se guarda cifrada en la caché compartida y pertenece al certificado que la obtuvo: la
    de otro certificado no se presenta. Solo una instancia la pide a la vez. Un rechazo de
    credenciales se recuerda por certificado.
  - Los dos silencios de la DGII pasan a ser eventos en el registro
    (`<autoridad>_token_lock_release_failed`, `<autoridad>_token_cache_error`), y se valida la forma
    del valor guardado.
  - `regimes/authority-session.ts`: la sesión que renueva la ficha una vez cuando la autoridad la
    rechaza.
  - `regimes/authority-delivery.ts`: `AuthorityTransportError` y `deliveryOf`, la lectura de un
    fallo de HTTP o de socket como «no llegó» o «pudo llegar»; ahora también `failureEvidence`, la
    evidencia que guardan el DGII y el SII.
- **F-48c2 (`587c44c8`). El cliente del SII.**
  - `cl/sii-endpoints.ts`: los hosts publicados por ambiente (Maullín para certificación, Palena
    para producción).
  - `cl/sii-config.service.ts`: el ambiente de cada empresa, y la URL de desarrollo solo en
    desarrollo o con un canal de proceso vinculado.
  - `cl/sii-soap.ts`: SOAP 1.1 y una lectura estricta (`strictDocument`: sin DOCTYPE ni entidades, y
    cualquier aviso del parser es un error).
  - `cl/sii-auth.service.ts`: `CrSeed` y `GetTokenFromSeed`, con la semilla firmada en el perfil del
    SII (`signSeedForSii`).
  - `cl/sii-upload.ts`: el multipart de `DTEUpload`, con el sobre como bytes ISO-8859-1.
  - `cl/sii-transport.service.ts`: `DTEUpload`, `QueryEstUp` y `QueryEstDte`, con la fecha en
    `DDMMAAAA`.
  - `cl/sii-session.ts`: la sesión del SII sobre la común.
  - Cada estado del SII se lee por lo que dice; lo que no se conoce es un error, no un éxito.
- **F-48c3 (este commit). El adaptador y la cola.**
  - `SiiRegimeAdapter.transmit` lee los hechos del DTE sellado (`cl/sii-dte-facts.ts`: tipo,
    folio, fecha, RUT del emisor y del receptor, total). Toma `RutEnvia` del titular del
    certificado guardado, y la resolución de la configuración; si falta, es `RegimeNotConfigured`
    con `einvoicing.missing.cl.issuer_resolution`. Escribe y firma el `EnvioDTE`
    (`TmstFirmaEnv` en el calendario de la empresa), lo valida contra `EnvioDTE_v10.xsd` y lo sube.
  - **Conciliación antes de reenviar** (`reconcilesBeforeResend = true`). Con `priorDelivery`
    `POSSIBLY_DELIVERED`, pregunta primero a `QueryEstDte` por los datos del DTE:
    - `FAU` o `FNA` (no recibido) → envía;
    - `DOK`, o modificado por una nota → adopta el documento como aceptado
      (`einvoicing.cl.adopted_existing_document`) sin enviarlo otra vez;
    - `DNK` (otros datos) o `FAN` (anulado) → lo deja a revisión;
    - si la pregunta falla → `UNKNOWN`, y no se reenvía.
  - **`DTEUpload`, estado por estado:**
    - `0` con `TRACKID` → `PENDING`;
    - `1`, `6` y `8` (remitente, empresa o firma no autorizados) → `NOT_CONFIGURED` con
      `credentialsRefused`, que suspende el intercambio hasta que se corrija;
    - `2`, `3` y `9` (envío incompleto, recepción bloqueada) → `CONTINGENCY`: no se registró;
    - `7` (esquema) → `REJECTED` con los errores del SII y el folio sin gastar;
    - cualquier otro, o `0` sin `TRACKID` → `UNKNOWN`.

    Un envío cuya respuesta se pierde es `UNKNOWN` y se concilia. Uno que no llegó
    (`deliveryOf`) no se registra como enviado.
  - **El veredicto.** `checkStatus` pregunta a `QueryEstUp` por el `TRACKID`:
    - `SOK`, `CRT`, `FOK` o `PDR` → pendiente;
    - `RSC`, `RFR` o `RCT` → `REJECTED` con las palabras del SII y el folio sin gastar;
    - `EPR` con un DTE aceptado → `ACCEPTED`, o `ACCEPTED_WITH_OBSERVATIONS` si hay reparos;
    - `EPR` con el DTE rechazado → se confirma con `QueryEstDte`, porque ese rechazo puede ser el de
      un folio que el SII ya tiene de un envío anterior cuya respuesta se perdió: `DOK` lo adopta y
      `FAU` es el rechazo;
    - conteos incoherentes, o un `TRACKID` desconocido (`-11`) → `UNKNOWN` para una persona.

    La cola pasa a `checkStatus` el documento sellado guardado (`FiscalRegimeContext.sealed`) para
    que pueda preguntar por sus datos.
  - **El mercado.** Chile es `channel: 'CERTIFICATE'`, como la DGII: no hay credencial que
    contratar. `TransmissionConfigService.save` no guardaba solo lo que se leía: aceptaba un endpoint
    y una credencial para cualquier mercado (`services/transmission-config.service.ts:110`, en
    `587c44c8`, sin mirar el canal del mercado), y en la República Dominicana, y ahora en Chile,
    quedaban cifrados sin que nada los leyera. Ahora rechaza por nombre un canal donde el mercado no
    lo tiene: `einvoicing.transmission.certificate_channel` (DGII, SII) y
    `einvoicing.transmission.no_regime` (sin régimen).
  - `.env.example` documenta `EINVOICE_CL_ENVIRONMENT` y `EINVOICE_CL_BASE_URL`.
- **El cliente.**
  - La tarjeta de rangos recibía de la página el tipo de material de la autoridad
    (`secretKind = input(null)`). La página fiscal no se lo pasaba (`features/settings/fiscal/fiscal.page.html:7-14`
    en `978ca2a0`), así que en esa pantalla un rango chileno se pedía sin su CAF y el servidor lo
    rechazaba. Ahora la tarjeta lo lee del paquete del mercado (`CountryPackService.einvoicingRegime().rangeSecret`),
    sea cual sea la página que la muestre, y lo exige en cuanto el paquete llega.
  - La página del régimen, en un mercado de certificado, dice dónde están el certificado y los rangos.
    Si el régimen pide campos (el SII: la resolución y la ciudad de origen), muestra también el
    formulario de configuración. No muestra la tarjeta de transmisión.

**Despliegue y recuperación.** No hay migración. El software no está en producción: ningún envío
real quedó con un `trackingId` del POST anterior. En una base de desarrollo, un `trackingId` que no
es un `TRACKID` (`isAuthorityHandle`: de 1 a 15 dígitos) se pregunta por los datos del DTE
(`QueryEstDte`), y uno numérico que el SII no conoce (`-11`) queda a revisión: ninguno se toma por
un veredicto. Un endpoint y una credencial guardados antes para Chile o la República Dominicana
quedan en su fila sin leerse, y no se pueden volver a guardar. Volver atrás es revertir el commit.

**Pruebas.**

- `cl/sii-fake-server.testing.ts`: un SII de prueba que lee cada petición como el SII. Comprueba la
  firma de la semilla, el formulario multipart y cada firma del envío (la de cada DTE y la del
  `SetDTE`). Procesa los envíos como él: rechaza un folio que ya tiene de un envío aceptado, y puede
  retener el proceso (`holdProcessing`) para reproducir la carrera entre una respuesta perdida y un
  reenvío.
- `cl/sii-client.spec.ts` (11): la ficha reutilizada; la semilla firmada en otro perfil y el envío
  alterado después de firmar, rechazados; `-07` recordado; la `Ñ` como un byte; una renovación; un
  segundo rechazo; los conteos de `EPR`; `DOK`, `DNK` y `FAU` con la fecha `DDMMAAAA`; un envío
  cortado, que es `UNKNOWN` aunque el SII lo guardó; `EXTERNAL_EFFECTS=none`, que no llama; un 404.
- `cl/sii.adapter.integration.spec.ts` (20; PostgreSQL con el rol de la aplicación, el CAF, la
  resolución y el certificado de una empresa real de la suite):
  - el envío verifica, contiene el DTE carácter a carácter y cumple `EnvioDTE_v10.xsd`, y su
    veredicto es `ACCEPTED`;
  - un reenvío de lo que pudo llegar adopta el DTE sin un segundo envío, y un `FAU` concluyente lo
    envía;
  - la carrera (el primer envío sin procesar cuando se pregunta, el segundo rechazado por folio
    repetido) termina en `ACCEPTED` por confirmación;
  - un rechazo confirmado no gasta el folio;
  - `RSC`, `RFR` y `RCT` con las palabras del SII;
  - pendiente mientras se revisa, y un `TRACKID` desconocido a revisión;
  - `DTEUpload` `1`, `6`, `8`, `3`, `9`, `7` y otro estado, cada uno con su lectura;
  - credenciales rechazadas sin enviar nada;
  - sin efectos externos, nada se envía;
  - sin resolución, nada se envía y no está configurado.
- `transmission-config.spec.ts`: guardar un canal en `DO`, `CL` (certificado) o `US` (sin
  régimen) se rechaza con su clave, y no se escribe nada.
- `fiscal-ranges-card.component.spec.ts`: la tarjeta exige el CAF cuando el paquete de Chile llega
  después de mostrarse, y no pide archivo donde la autoridad no lo emite.
- `einvoicing-regime.page.spec.ts`: Chile ve el aviso y el formulario de la resolución, sin la
  transmisión ni los rangos; la República Dominicana no tiene nada que llenar; la tarjeta de rangos
  de Colombia pide su clave técnica.
- `regime-adapters.spec.ts` construye el adaptador como el módulo. `authority-token-broker.spec.ts`,
  `do/dgii-auth.service.spec.ts` y las dos suites del SII usan la misma caché en memoria
  (`regimes/authority-token-store.testing.ts`).

**Pendiente.** `signing_certificates.holder_tax_id` admite `NULL` («certificados cargados antes de
que se comprobara»). Un certificado sin titular no puede enviar al SII, y se rechaza por nombre
(`einvoicing.missing.cl.certificate`). La columna pasa a `NOT NULL` en L-16 (F-51).

## F-51 · Un certificado guardado podía no decir a quién se emitió, y entonces firmaba para cualquier identificador (L-16)

**Evidencia.** En `3ada136e`:

- `signing_certificates.holder_tax_id` y `holder_kind` admitían `NULL`
  (`einvoicing/entities/signing-certificate.entity.ts:85-93`: «Null for certificates loaded before
  this was checked»), y la restricción lo aceptaba (`:15`, `"holder_kind" IS NULL OR …`). Ningún
  código escribe ese estado: la carga toma los dos datos de `assessCertificate`, cuya respuesta
  siempre los tiene (`services/certificate-inspector.ts:40`, `:46`, `:200`, `:225`).
- Cada lector decidía qué significaba el `NULL`:
  - `assertStoredCertificateUsable` omitía la comprobación de que el certificado sigue siendo de la
    empresa (`services/certificate-inspector.ts:273`, `cert.holderTaxId && …`). Un certificado sin
    titular firmaba para cualquier identificador.
  - La vista convertía la ausencia en `null` (`services/signing-certificate.service.ts:172`, `:186`),
    y la tarjeta del cliente no mostraba ningún titular
    (`signing-certificate-card.component.html:60`, `@if (c.holderTaxId)`).
  - El adaptador del SII no podía escribir el `RutEnvia` (F-48c).

**Corrección.**

- Migración `1790204200000-CertificateHolderIsKnown`:
  - las dos columnas son `NOT NULL`;
  - `CK_signing_certificates_holder_kind` solo admite `company` o `person`;
  - `CK_signing_certificates_holder_tax_id` no admite un identificador en blanco.

  Una fila sin titular no se completa desde la migración: el titular está en el certificado, cifrado
  con una clave que la migración no tiene, y una migración no ejecuta el analizador de la
  aplicación. Así que la migración se DETIENE sin cambiar nada (corre en su propia transacción) y
  nombra cada certificado (id, régimen, empresa).
- La entidad declara los dos datos como obligatorios, con las mismas restricciones (sin deriva).
- `assertStoredCertificateUsable` compara siempre el titular de una empresa con su identificador
  actual.
- La vista y el tipo del cliente (`FiscalCertificateView`) llevan el titular sin `null`, y la tarjeta
  lo muestra siempre.

**Despliegue y recuperación.** Antes de la migración: `SELECT id, organization_id, regime FROM
signing_certificates WHERE holder_tax_id IS NULL OR btrim(holder_tax_id) = '' OR holder_kind IS
NULL`. Las bases de prueba no tienen ninguna (`virtex_test`: 0 de 0; `virtex_appv`: 0 de 52). Si
hay alguna, la empresa vuelve a cargar su certificado en Configuración › Fiscal (eso registra el
titular y retira la fila anterior) o lo retira, y la migración se vuelve a ejecutar. `down` permite
otra vez el `NULL` y restaura la restricción anterior; los valores se conservan.

**Pruebas.**

- `certificate-holder-is-known.migration.spec.ts` (PostgreSQL, base propia):
  - se detiene ante un certificado sin titular y ante uno en blanco, nombra los dos y no cambia nada;
  - con todos completos, los dos datos pasan a obligatorios y las filas se conservan;
  - rechaza un certificado sin identificador, sin clase, en blanco o de otra clase;
  - baja y vuelve a subir.
- Las suites que guardan un certificado lo guardan con su titular, como la carga:
  `signing-key-rotation.integration`, `dgii-receptor.integration`,
  `received-document-answers.integration` y `regime-adapters.spec`.
- `certificate-inspector.spec.ts` sigue rechazando el certificado de una empresa cuyo identificador
  cambió, ahora sin la excepción del titular ausente.

## F-52 · F-47 y F-48 dejaron al SII dentro del núcleo compartido y cuatro controles en rojo

**Evidencia.** La verificación completa de F-48 (todos los `verify:*` sobre `d718dcb3`) falló en
cuatro controles que pasaban antes de F-47. Los introdujeron `e21f8a04`, `587c44c8` y `2b4a3c1d`:

- `verify:country-neutrality`: 15 apariciones, con línea base 0.
  - El perfil de firma del SII vivía en el servicio genérico: `signForSii`, `signSeedForSii` y
    `siiSigned` (`einvoicing/regimes/xml-signature.service.ts:138`, `:155`, `:165`).
  - El servicio compartido de rangos importaba al conductor chileno
    (`einvoicing/services/range-secrets.ts:6`, `from '../regimes/cl/authorised-folios'`) y contenía
    el formato del CAF.
  - La configuración genérica del régimen decidía por país (`services/fiscal-regime-settings.service.ts:107`,
    `countryCode !== 'CL'`).
  - Siete claves que se leen en los 19 mercados nombraban al SII:
    - `settings.pages.einvoicing.issuer_resolution_{number,date,hint}`;
    - `settings.fiscal.authority_file_{load,hint,unreadable}`;
    - `einvoicing.issuer_resolution_not_in_market`.

    Un usuario de Colombia que abría la pantalla de rangos leía «O carga el archivo del SII».
- `verify:money-rounding`: la tasa del IVA se calculaba con
  `Math.round(Number(line.taxRate) * 10_000) / 100`, es decir, en coma flotante
  (`regimes/cl/sii.builder.ts:308`).
- `verify:date-validators`: la fecha de la resolución se validaba por su forma
  (`dto/fiscal-regime-settings.dto.ts:102-103`, `@IsISO8601` + `@Matches`), no como un día que
  existe.
- `verify:cited-paths`: la sección F-48b citaba como rutas dos archivos de pruebas que ella misma
  había borrado.

**Por qué no se vio antes.** Cada subcommit de F-47 y F-48 corrió sus pruebas, los dos `tsc`,
`verify:boundaries` y el drift, pero no los demás controles estáticos. La verificación completa se
corre ahora sobre cada punto cerrado, y estos cuatro controles quedan en la lista fija de cada
subcommit que toca un régimen.

**Corrección.**

- **La firma se nombra por su perfil, no por su autoridad.** `XmlSignatureService` ofrece
  `signSha1ById` (un elemento por su atributo `ID`) y `signSha1Document` (el documento entero).
  Los dos escriben el perfil SHA-1 en el lugar: RSA-SHA1, un solo `Transform` y `KeyInfo` con la
  clave y luego el certificado, la firma insertada en el texto original y verificada antes de
  devolverla.

  El SHA-1 sigue en métodos propios que llevan su nombre, y no es un parámetro de `sign`: ningún
  régimen llega a él pasando un argumento, y cada llamada dice que firma con SHA-1. Por qué el SII
  lo exige lo explica su conductor (`cl/sii.adapter.ts`, `cl/sii-auth.service.ts`).
- **Cada autoridad comprueba lo que emite.**
  - `regimes/range-secret.ts` define el contrato (`RangeSecretSubject`, `RangeSecretCheck`).
  - `regimes/cl/authorised-folios.ts` exporta `checkAuthorisedFolios` y
    `regimes/co/technical-key.ts` exporta `checkTechnicalKey`.
  - `regimes/range-secret-checks.ts` los registra por clase, en un tipo mapeado sobre
    `FiscalRangeSecretKind`: una clase nueva sin su comprobación no compila.
  - `services/range-secrets.ts` solo despacha y no conoce el formato de ninguna autoridad.

  El registro es un archivo propio que importa solo las comprobaciones. No está dentro de
  `fiscal-regime.registry.ts` porque los adaptadores dependen de `FiscalRangeService`, y a través
  del registro se habría formado un ciclo de importación. Se añadió a `MARKET_ASSEMBLY`
  (`tools/verify/country-neutrality.config.mjs`) y a `docs/ARQUITECTURA_MERCADOS.md`, con su razón.
- **El mercado declara si su régimen usa una resolución del emisor.** La regla es
  `knownMarket(cc).einvoicing.settingsFields` (que incluya `issuerResolutionNumber` e
  `issuerResolutionDate`). Los mensajes tienen claves neutrales:
  `einvoicing.issuer_resolution_incomplete` y `einvoicing.issuer_resolution_in_future` reemplazan
  a sus versiones `einvoicing.cl.*`.
- **Los textos genéricos son neutrales, y la redacción del SII va en su parche regional.** Las
  siete claves dicen «la autoridad tributaria» y «la resolución del emisor».
  `libs/shared/locales/src/regional/es-CL.json` conserva la redacción chilena («del SII», «folios»,
  «carátula»), y la compilación la emite para el servidor y el cliente (`regional.json`).
- La tasa se calcula con `multiplyAmount(Number(line.taxRate), 100, 2)`, exacta. La fecha usa
  `@IsIsoDate`. Las dos rutas borradas se citan por su commit.

**Pruebas.**

- `verify:country-neutrality` da 0 (línea base 0). También pasan `verify:money-rounding`,
  `verify:date-validators` (119 validadores) y `verify:cited-paths` (156 documentos).
- `xml-signature.spec.ts`, `cl/` (cliente, adaptador contra el SII de prueba, DTE y sobre), `co/`,
  `range-secrets.spec.ts` (el CAF y la clave técnica a través del despachador),
  `fiscal-regime-settings.integration.spec.ts` (la resolución se rechaza en un mercado que no la
  declara y se acepta en Chile) y `regime-adapters.spec.ts`: 176 pruebas. La carpeta completa de
  facturación electrónica también se ejecutó.
- `i18n:verify`; los catálogos se reconstruyeron (8 archivos, incluidos los dos `regional.json`).

**Nombres anteriores.** Las secciones F-47 y F-48 mencionan `signForSii` y `signSeedForSii` con
los nombres que tenían en sus commits. Hoy son `signSha1ById` y `signSha1Document`.


## F-54 · La NF-e declaraba a todo emisor del régimen normal y a todo CNPJ contribuyente de ICMS (L-8b3d)

**Evidencia** (`cd5605ca`, `einvoicing/regimes/br/nfe.builder.ts`):

- `:194` `emit.ele('IE', {}, organization.fiscalProfile?.['inscricaoEstadual'] ?? '')`. La
  Inscrição Estadual del emisor se escribía como estaba guardada, con puntos y guiones, o vacía
  cuando el perfil no la tenía. El esquema (`TIe`) solo admite dígitos o `ISENTO`.
- `:196` `emit.ele('CRT', {}, organization.fiscalProfile?.['crt'] ?? '3')`. El mercado pide el
  régimen con la clave `regimeTributario` (`markets/br/identity.ts`), y nada escribe `crt`. Por eso
  el CRT era siempre `3`: toda empresa del Simples Nacional se declaraba del régimen normal.
- `:218` `dest.ele('indIEDest', {}, buyerTag === 'CNPJ' ? '1' : '9')`. La situación del
  destinatario ante el ICMS se deducía del tipo de su documento: todo CNPJ era contribuyente y todo
  CPF no lo era. La IE del destinatario no se enviaba nunca, aunque la SEFAZ la exige a un
  contribuyente. El mercado no le pedía nada al comprador (`markets/br/identity.ts:115`,
  `buyerFiscalFields: []`).
- `:236-238`. Toda línea iba en el grupo `ICMS00` con `cstIcms ?? '00'` y `origem ?? '0'`.
  - Una línea que el producto declaraba exenta (CST 40) viajaba en el grupo de tributación
    completa, que el esquema rechaza.
  - Una empresa del Simples Nacional declaraba un CST que no puede usar (rechazo 590).
  - Toda mercancía importada se declaraba nacional.
- `:246-247`. `ICMSTot` tomaba `vBC` y `vICMS` del total de la factura (`taxedTotal ?? subtotal`,
  `tax ?? 0`), no de los grupos que declaran ICMS. La SEFAZ concilia esos totales con las líneas
  (rechazos 531 y 532).
- La IE del emisor se validaba con `^(ISENTO|[0-9.\-/]{2,20})$` (`markets/br/identity.ts:101`).
  Admitía veinte caracteres de solo separadores o más de catorce dígitos.

**Corrección.**

- **Una dependencia entre campos del mercado, genérica y con una sola regla.**
  - `FiscalFieldSpec.dependsOn` (`markets/contracts/identity.ts`) hace que un campo sea
    obligatorio o se rechace según la respuesta a otro campo (`requiredFor`, `refusedFor`).
    Con otra respuesta, el campo es opcional.
  - `validateFiscalValues` (`markets/queries/identity.ts`, `bindingOf`) aplica esa regla.
    Añade el motivo `not_applicable` para un campo que la respuesta excluye y que vino contestado.
  - El contrato público del paquete del país (`CountryPackFiscalField.dependsOn`) la publica.
  - El cliente la aplica con la misma regla (`fiscal-field-controls.ts`, `dependentBinding`).
    - La IE se pide a un contribuyente y se ofrece a un no contribuyente.
    - A un exento no se le pide, y su respuesta se descarta.
    - Los formularios de cliente y de alta rápida recalculan los campos con cada respuesta.
  - La descripción del contrato público (`docs/api/public-api-v1.openapi.json`) dice cuándo se pide
    y cuándo se omite la IE.
- **El comprador declara lo que la NF-e dice de él.** `markets/br/identity.ts` pide dos campos:
  - `indicadorIE`: los códigos 1, 2 y 9 del MOC, con la redacción del manual. Se exige al
    comprador que tiene CPF o CNPJ.
  - `inscricaoEstadual`: de 2 a 14 dígitos (`TIeDestNaoIsento`), obligatoria con el indicador 1 y
    rechazada con el 2.

  El constructor las lee del comprador que la factura congeló, con la misma regla
  (`buyerFiscalFieldProblems`). Si falta una, rechaza el documento nombrándola; no la suple. Escribe
  la IE en dígitos y solo donde la situación la admite.
- **El emisor declara su CRT y su IE, y el adaptador los comprueba con la regla del mercado.**
  `NfeRegimeAdapter.issuerOf` valida el perfil con `validateFiscalFields('BR', …)`. Si falta uno o la
  regla lo rechaza, lanza `RegimeNotConfigured` con `einvoicing.missing.br.tax_regime` o
  `einvoicing.missing.br.state_registration`. El constructor recibe los dos ya resueltos
  (`NfeIssuer`). La regla de la IE del emisor es ahora la de `TIe`: `ISENTO` o de 2 a 14 dígitos.
- **El grupo del ICMS sigue al régimen del emisor y al código del producto, sin valores por
  defecto.**
  - En el Simples Nacional (CRT 1 o 4) se usa el CSOSN:
    - 102, 103, 300 y 400 van en `ICMSSN102`;
    - 500 va en `ICMSSN500`.
  - En el régimen normal (CRT 2 o 3) se usa el CST:
    - 00 va en `ICMS00`, con base, alícuota y valor;
    - 40, 41 y 50 van en `ICMS40`;
    - 60 va en `ICMS60`.
  - Cualquier otro código se rechaza por su nombre (`einvoicing.br.icms_situation_not_supported`),
    con el código que declaró el producto. Nunca se escribe en un grupo que lo tergiverse.
  - El origen y el CST o CSOSN son obligatorios en cada línea, y la que no los tiene se rechaza
    nombrando el elemento del layout (`orig`, `CST`, `CSOSN`).
  - `ICMSTot` suma los grupos que declaran ICMS, con aritmética decimal exacta (`sumAmounts`,
    `multiplyAmount`).

**Limitaciones documentadas.** Esta corrección no modela:

- los grupos con base reducida, con sustitución por recaudar, o con crédito del Simples Nacional
  (CST 10, 20, 30, 51, 70 y 90; CSOSN 101, 201, 202, 203 y 900). Se rechazan por su nombre;
- PIS, COFINS, `pag`, el `endereço` completo, `dhEmi` y la validación contra el XSD oficial;
- `indFinal`, que sigue siendo `1`.

Todo esto es F-53 (#100), que lleva la NF-e al layout 4.00 completo.

**Pruebas.**

- `markets/fiscal-fields.spec.ts`:
  - la situación y la IE del comprador en cada combinación (obligatoria, rechazada, libre, formato);
  - nada se pide a un comprador sin documento;
  - una dependencia solo nombra un campo del mismo mercado que se contesta antes, y con códigos que
    ese campo ofrece.
- `einvoicing/regimes/br/nfe.spec.ts`:
  - el CRT y la IE que resolvió el adaptador;
  - contribuyente con IE en dígitos, exento sin IE, empresa no contribuyente, no contribuyente con IE;
  - cinco rechazos del destinatario;
  - `ICMS00`, `ICMS40`, `ICMS60`, `ICMSSN102` y `ICMSSN500`;
  - los totales de tres líneas mixtas;
  - origen y CST faltantes, y cuatro códigos sin grupo.
- `einvoicing/regimes/regime-adapters.spec.ts`, contra PostgreSQL:
  - el emisor declara su IE en dígitos y su CRT, y el destinatario su situación y su IE;
  - `ISENTO`;
  - cinco perfiles del emisor rechazados, cada uno nombrando lo que falta.
- `invoices/adapters/market-numbering.integration.spec.ts`: la numeración no gasta ningún número
  en un comprador que no declaró su situación, en un contribuyente sin IE ni en un exento con IE.
- Cliente: `fiscal-fields.spec.ts` (la regla de la dependencia) y `customer-form.spec.ts` (el
  formulario pide, ofrece u oculta la IE según la situación, y envía lo que el servidor acepta).
- `docs:public-api` regeneró el contrato; `public-api-compat` confirma que el contrato de HEAD
  sigue cumplido.

## F-56 · La factura de la DIAN no declaraba ninguna responsabilidad fiscal y declaraba a toda parte responsable del IVA (L-8b3e)

**Evidencia** (`a6c87b7b`):

- `einvoicing/regimes/co/dian.builder.ts:280`:
  `legal.ele('cac:TaxScheme').ele('cbc:ID', {}, '01').up().ele('cbc:Name', {}, 'IVA')`.
  - `party()` escribía el mismo tributo, `01 IVA`, para el emisor y para el adquiriente. Una
    empresa responsable del INC, o de ningún tributo, se declaraba responsable del IVA.
  - El Anexo técnico 1.9 (Resolución 000165 de 2023) pide el tributo de cada parte, con su código
    y su nombre de la tabla 13.2.6.2: reglas FAJ39–41 para el emisor y FAK39–41 para el adquiriente.
- El mismo `party()` no escribía `cbc:TaxLevelCode`.
  - La regla FAJ26 del anexo lo exige al emisor (1..1, rechazo): son las responsabilidades que
    registra su RUT, separadas por `;`.
  - La regla FAK26 lo pide al adquiriente.
  - El perfil fiscal de la empresa ya pedía `responsabilidadesFiscales`, pero nada lo leía.
- `markets/co/identity.ts:79`: `{ code: 'R-99-PN', label: 'No responsable de IVA' }`.
  - La tabla 13.2.6.1 dice «No aplica – Otros»: es lo que declara quien no tiene ninguna de las
    otras cuatro responsabilidades. Por eso va sola.
  - «No responsable de IVA» es otro hecho: una empresa puede no ser responsable del IVA y ser a la
    vez gran contribuyente.
  - El validador aceptaba `O-13,R-99-PN`, una lista que se contradice.
- `markets/co/identity.ts:101`: `buyerFiscalFields: []`. El mercado no le pedía nada al
  adquiriente.
- `markets/queries/identity.ts:414`: `if (field.required) errors.push(...)`. La rama de los
  campos de varios valores solo miraba `field.required`: no aplicaba `dependsOn` (F-54) y no podía
  rechazar una combinación.
- `common/validators/fiscal-profile.validator.ts:255` y `:263`: los mensajes estaban en un
  `Record<string, string>` con `?? 'validation.fiscal.field_not_for_country'`.
  - Todo motivo que el mapa no conocía caía en «no corresponde a este país». El motivo
    `not_applicable`, añadido en F-54, ya caía ahí.

**Corrección.**

- **Una opción que va sola, genérica.**
  - `FiscalFieldOption.exclusive` (`markets/contracts/identity.ts`) marca una respuesta que no se
    combina con otras en un campo de varios valores.
  - `validateFiscalValues` añade el motivo `not_combinable` cuando esa opción se elige junto a
    otra.
  - La rama de varios valores ahora usa `bindingOf`, como la de un solo valor. Una dependencia la
    obliga o la rechaza igual.
  - El contrato del país (`CountryPackFiscalOption.exclusive`) la publica. La descripción del
    contrato público lo dice (`, alone`) y dice que la respuesta va en códigos separados por comas.
  - El cliente añade el validador `exclusiveOptions` al control (`fiscal-field-controls.ts`) y su
    mensaje `fiscal.fields.not_combinable`. El componente elige el mensaje por el motivo
    (`errorKey`), no «formato inválido» para todo lo que no es «obligatorio».
- **Un mensaje por motivo, exhaustivo por tipo.** El mapa de `fiscal-profile.validator.ts` es un
  `Record<FiscalFieldError['reason'], string>`, sin valor por defecto.
  - Los motivos nuevos tienen su clave: `validation.fiscal.field_not_applicable` y
    `validation.fiscal.field_not_combinable`.
  - Un motivo futuro sin mensaje no compila.
- **El mercado colombiano declara las dos tablas del anexo.**
  - `FISCAL_RESPONSIBILITIES` usa la redacción de la tabla 13.2.6.1. `R-99-PN` se llama «No aplica
    – Otros» y es `exclusive`.
  - `PARTY_TAX_SCHEMES` es la tabla 13.2.6.2: `01 IVA`, `04 INC`, `ZA IVA e INC` y `ZZ No aplica`.
    - La etiqueta es el `cbc:Name` que el documento escribe con el código. Así el código y el
      nombre no pueden contradecirse.
    - Los códigos son del UBL y no del RUT (el RUT numera 48 y 49), así que ninguna pantalla los
      muestra (`hideCodes`).
  - La empresa contesta también `tributo`.
  - El adquiriente contesta `responsabilidadesFiscales` y `tributo`, obligatorios cuando se
    identifica con un documento (`requiredOf: 'identified'`).
- **El documento escribe lo que cada parte declaró, sin valor por defecto.**
  - `DianRegimeAdapter.issuerOf` valida el perfil de la empresa con la regla del mercado y entrega
    un `DianPartyTaxProfile` ya resuelto. Lo que falta lo nombra con `RegimeNotConfigured`:
    `einvoicing.missing.co.tax_responsibilities` o `einvoicing.missing.co.party_tax_scheme`.
  - El builder resuelve el perfil del adquiriente con `buyerFiscalFieldProblems`, la misma regla
    que aplicó la numeración.
  - `party()` escribe `cbc:TaxLevelCode` (los códigos unidos por `;`) entre `cbc:CompanyID` y
    `cac:TaxScheme`, como ordena el anexo. Escribe `cac:TaxScheme` con el código y el nombre de la
    parte.
  - `partyTaxProfileOf` toma el nombre del tributo de la opción del mercado. No hay una segunda
    tabla.
- **La numeración rechaza primero.** `MarketFiscalAdapter.assertBuyerAnswered` ya aplica los campos
  del comprador de cada mercado (L-8b3b). Un adquiriente que no contestó, o que combinó «No aplica
  – Otros», no gasta ningún número.

**Lo que no cubre.** Todo esto pasa a F-55 (#101), que lleva la factura de la DIAN al anexo 1.9
completo.

- El consumidor final. El comprador por defecto del mercado (`markets/co/documents.ts`) no tiene
  documento, y el builder lo rechaza por su nombre, como antes. La DIAN pide el tipo 13 con el
  número `222222222222`, `R-99-PN` y `ZZ`.
- `cac:PartyLegalEntity` (FAJ42), `cac:RegistrationAddress` (FAJ28) y el correo del adquiriente
  (FAK55).
- La validación contra el XSD oficial.

**Pruebas.**

- `markets/fiscal-fields.spec.ts`:
  - los campos del adquiriente y sus dos tablas;
  - obligatorios solo con documento;
  - `not_combinable`, `unknown_option` y el almacenamiento en orden;
  - la empresa con la misma regla;
  - una opción `exclusive` solo existe en un campo de varios valores, y nunca es la única opción.
- `control-plane/onboarding/dto/register-user.dto.spec.ts`: el alta nombra cada problema con su
  propio mensaje.
- `einvoicing/regimes/co/dian.spec.ts`:
  - el `TaxLevelCode` y el `TaxScheme` de cada parte, en el orden del anexo;
  - `R-99-PN` con `ZZ`;
  - cuatro adquirientes rechazados, cada uno nombrando el campo.
- `einvoicing/regimes/regime-adapters.spec.ts`, contra PostgreSQL:
  - el emisor y el adquiriente escriben lo que declararon;
  - cinco perfiles del emisor rechazados, cada uno nombrando lo que falta;
  - un adquiriente sin tributo, rechazado.
- `invoices/adapters/market-numbering.integration.spec.ts`: la numeración no gasta ningún número en
  un adquiriente sin respuestas, sin tributo o con «No aplica – Otros» combinado.
- Cliente, `fiscal-fields.spec.ts`: el control rechaza la combinación, y el componente dice por qué.
- `docs:public-api` regeneró el contrato; `public-api-compat` confirma que el contrato de HEAD
  sigue cumplido.

## F-57 · El CFDI declaraba a todo receptor «sin obligaciones fiscales» con «gastos en general», un par que el catálogo del SAT rechaza (L-8b3f)

**Fuentes oficiales.**

- `catCFDI_V_4_20261231.xls`, descargado de la página del Anexo 20 del SAT (publicado el 31/12/2026):
  - hojas `c_RegimenFiscal` (con su tipo de persona) y `c_UsoCFDI` (con su tipo de persona y la
    columna «Régimen Fiscal Receptor»).
- `MatrizDeErrores_CFDI_v40_20260325.xls`: reglas CFDI40140, 40141 y 40157–40161.
- `Anexo_20_Guia_de_llenado_CFDI.pdf`:
  - `RegimenFiscalReceptor`: «la clave vigente del régimen fiscal del contribuyente receptor»;
  - `UsoCFDI`: «la clave que solicite el receptor».

**Evidencia** (`b13d7649`):

- `einvoicing/regimes/mx/cfdi.builder.ts:125` y `:278-279`: `RegimenFiscalReceptor` era
  `receiverRegime()`, que devolvía `'616'` para todo receptor, incluidas las empresas.
  - `616` es un régimen solo de persona física, así que una persona moral se declaraba con un
    régimen que no es de su tipo (CFDI40158).
- `cfdi.builder.ts:128`: `.att('UsoCFDI', 'G03')` para todo receptor.
  - La columna «Régimen Fiscal Receptor» del catálogo para `G03` no incluye `616`, así que el par
    que el builder escribía siempre lo rechaza el propio catálogo (CFDI40161).
- `markets/mx/identity.ts:116`: `buyerFiscalFields: []`. El mercado no le pedía nada al receptor.
- `einvoicing/regimes/mx/cfdi.adapter.ts:68`: `issuerRegime: organization.fiscalProfile?.['regimenFiscal'] ?? ''`.
  - El régimen del emisor se escribía tal como estaba guardado. Solo el vacío se rechazaba, en
    el builder (`cfdi.builder.ts:238`), como una segunda regla.
  - Un régimen fuera del catálogo (CFDI40140), o de otro tipo de persona (CFDI40141), se timbraba.
  - El adaptador no leía el tipo de persona (`:54`).
- `markets/mx/identity.ts:90`: `623` Opcional para Grupos de Sociedades seguía en el catálogo del
  producto. El catálogo del SAT cierra su vigencia el 1/1/2027 (número de serie 46388).
  - `:92` y `:93` no usaban la redacción del catálogo («Régimen de las Actividades Empresariales…»,
    y «Régimen Simplificado de Confianza» sin «(RESICO)»).
- `apps/core/client-web/.../fiscal-fields.spec.ts:120`, `:133` y `:190`: las pruebas del cliente
  que añadió `b13d7649` (F-56) no compilaban.
  - `fb.group({})` sin tipo hace que el control no acepte ningún valor. La comprobación de tipos
    de los specs del cliente fallaba.
  - Se dio por buena porque el comando leía el código de salida de `head`, no el de `tsc`.
  - Jest las ejecutaba sin comprobar tipos.

**Corrección.**

- **Una opción que solo se ofrece junto a otra respuesta, genérica.**
  - `FiscalFieldOption.onlyWith` (`markets/contracts/identity.ts`) contiene la clave del campo
    del que depende y los códigos con los que se ofrece.
  - `validateFiscalValues` rechaza con `not_applicable` una opción que la otra respuesta excluye
    (`ruledOut`), tanto en campos de un valor como de varios.
  - Si el campo del que depende no se ha contestado, la opción no se descarta: ese campo informa
    su propia ausencia.
  - Se publica en el país (`CountryPackFiscalOption.onlyWith`).
  - La descripción del contrato público dice, por opción, con qué respuestas se admite y para qué
    tipo de persona.
  - En el cliente, `buyerFieldsBinding` solo ofrece las opciones que las respuestas dejan
    (`offeredBeside`). La sincronización de controles borra un uso que el nuevo régimen ya no
    admite.
- **El mercado mexicano declara los dos catálogos oficiales.**
  - `TAX_REGIMES` usa la redacción y el tipo de persona del catálogo, sin `623`.
  - `CFDI_USES` son los 22 usos de un ingreso o un egreso, cada uno con su tipo de persona y su
    lista de regímenes.
  - `CP01` (recibo de pago) y `CN01` (nómina) no se incluyen: el producto no emite esos
    comprobantes.
  - El receptor contesta `regimenFiscal` y `usoCfdi`, obligatorios cuando se identifica con su RFC.
    El régimen va primero porque el uso depende de él.
- **El CFDI escribe lo que cada parte declaró.**
  - `CfdiBuilder.receiverAnswers` lee el régimen y el uso congelados con el comprador y los
    comprueba con `buyerFiscalFieldProblems`, la misma regla que la numeración. Rechaza nombrando
    el campo.
  - `CfdiRegimeAdapter.issuerRegimeOf` valida el régimen del emisor con la regla del mercado:
    vigente y de su tipo de persona. Lo hace antes de abrir el certificado y nombra lo que falta
    (`einvoicing.missing.mx.tax_regime`).
  - El builder escribe el régimen tal como lo recibe. Su segunda regla y su mensaje
    (`einvoicing.mx.issuer_tax_regime_missing_set_under`) se retiraron.
- **Pruebas del cliente que compilan.** Los grupos de formulario de las pruebas se declaran
  `FormGroup`, como el resto del archivo. La comprobación de tipos se lee ahora por el código de
  salida del propio `tsc`.

**Lo que no cubre.**

- **El uso por comprobante.** El SAT dice que el uso lo pide el receptor para cada comprobante.
  - Aquí el cliente declara el uso que pide, y la factura lo congela con el resto del comprador.
  - Para emitir una factura con otro uso hay que cambiar el cliente primero.
  - Que una factura declare su propio uso, con el del cliente como valor por defecto, requiere
    atributos del comprador a nivel de documento. Pasa a F-58 (#102).
- **El receptor sin RFC.** `XAXX010101000` (público en general, con `InformacionGlobal`) y
  `XEXX010101000` (extranjero) se siguen rechazando por su nombre, como antes.
  - Ambos exigen `616`, `S01` y `DomicilioFiscalReceptor` igual a `LugarExpedicion` (CFDI40149,
    CFDI40159). Pasa a F-58 (#102).

**Pruebas.**

- `markets/fiscal-fields.spec.ts`:
  - los campos del receptor, y los 22 usos con su columna de regímenes;
  - `623` queda fuera;
  - los rechazos por tipo de persona (`unknown_option`) y por régimen (`not_applicable`), y los
    dos a la vez;
  - una opción con `onlyWith` nombra un campo del mismo mercado que se contesta antes, con códigos
    que ese campo ofrece.
- `einvoicing/regimes/mx/cfdi.spec.ts`:
  - el régimen y el uso declarados;
  - una deducción personal de una persona física;
  - `616` con `G02`;
  - seis receptores rechazados, cada uno nombrando el campo.
- `einvoicing/regimes/regime-adapters.spec.ts`, contra PostgreSQL:
  - el emisor y el receptor escriben lo que declararon;
  - tres emisores rechazados: sin régimen, `623` y `605` en una empresa.
- `invoices/adapters/market-numbering.integration.spec.ts`: la numeración no registra ningún
  comprobante para un receptor sin régimen, sin uso o con un uso de otro tipo de persona.
- Cliente, `fiscal-fields.spec.ts`: se ofrecen solo los usos del régimen, y se borra el que deja
  de ofrecerse.
- `docs:public-api` regeneró el contrato; `public-api-compat` confirma que el contrato de HEAD
  sigue cumplido.

## F-59 · La factura de compra no decía con quién era: los libros y el e-CF leían la ficha viva del proveedor (L-8c1)

**Evidencia** (`a0f6c6dd`):

- `accounts-payable/purchase-fiscal-records.provider.ts:138-140` y `:177-179`: el 606 tomaba el
  nombre, el número y el país del proveedor de la ficha (`bill.vendor`), no de la factura.
  - Si la ficha se corregía después de declarar el mes, el 606 reenviado nombraba a otro proveedor
    con el mismo NCF.
  - El número llegaba sin su tipo de documento ni el Estado que lo emitió, así que cada lector
    tenía que deducirlo del largo del número (se corrige en L-8c2).
- `purchase-fiscal-records.provider.ts:102`: el 609 decidía que una compra era del exterior con
  `UPPER(COALESCE(vendor.country, :home)) <> :home`, leyendo el país que la ficha tiene hoy.
  - Pasarlo a mayúsculas al leer tapaba que `create-supplier.dto.ts:79-83` aceptaba `do` (solo
    `@Length(2, 2)`), y que la columna no tenía ninguna regla.
- `accounts-payable.service.ts:398`, `:455`, `:887` y `:893`: al enviar el borrador, al registrar
  el NCF de una factura contabilizada y al comprobar el documento propio, la factura se juzgaba
  con la ficha (`bill.vendor`).
- `accounts-payable/self-issued-bills.service.ts:164` y `:186`: el e-CF de compras (E41, E47)
  nombraba a la contraparte según la ficha del momento de construirlo, no según la compra.
- `accounts-payable/vendor-bills-data-transfer.provider.ts:119-120`: la exportación hacía lo mismo.
- `database/migrations/1789510000000-SupplierTaxIdAndNcfUniqueness.ts:59`: `issuer_tax_key`, la
  clave que impide registrar dos veces el mismo comprobante, se copiaba de la ficha al insertar.
  - Si el RNC del proveedor cambiaba, la clave de sus facturas anteriores dejaba de ser la de su
    comprobante, y la comprobación de duplicados dejaba de encontrarlas.

**Corrección.**

- **La factura congela a su proveedor** (`1790204300000-PurchaseBillsStateTheirSupplier`):
  - columnas `supplier_name` (obligatoria, no vacía), `supplier_tax_id`, `supplier_tax_id_type`,
    `supplier_tax_id_country` y `supplier_country`;
  - `CK_vendor_bills_supplier_tax_id_document`: el número, su tipo y el Estado emisor van los tres
    juntos o ninguno;
  - `FK_vendor_bills_supplier_tax_id_document` → `identity_document_types (country_code, code)`;
  - `CK_vendor_bills_supplier_country` y `CK_suppliers_country`: el país es un código ISO en
    mayúsculas. El DTO lo normaliza y lo valida con `@IsISO31661Alpha2()`, como el país del
    documento;
  - las facturas existentes toman su proveedor. Si la clave de una factura ya no coincide con el
    número de su proveedor, no se puede saber qué documento llevaba: la migración se detiene y
    nombra esas facturas. Hace lo mismo con un país que no es un código.
- **Un solo punto que toma la foto.** `supplierSnapshotOf` (`accounts-payable/supplier-snapshot.ts`)
  copia los cinco datos tal como están en la ficha. Se aplica al crear la factura y en cada
  corrección del borrador.
- **Congelada al salir del borrador** (`TR_vendor_bills_supplier_frozen`):
  - ni el proveedor (`vendor_id`) ni su foto cambian; un proveedor equivocado se corrige anulando
    la factura y registrándola de nuevo;
  - `virtex.fiscal_retention_override` es la excepción deliberada, como en todo registro fiscal;
  - una segunda excepción, acotada: la compra que documenta la propia empresa puede retomar la
    ficha del proveedor mientras ninguno de sus documentos esté aceptado. Es el caso de un e-CF
    rechazado que se reemite corregido, o del que sustituye al papel de una contingencia. El
    trigger comprueba que los valores nuevos sean exactamente los de la ficha, que exista un envío
    fiscal de la factura y que ninguno esté aceptado.
- **La clave de duplicados sale del número de la factura.** `virtex_vendor_bills_fiscal_keys`
  calcula `issuer_tax_key` a partir de `supplier_tax_id`, con la misma normalización.
- **Todos los lectores leen la factura.**
  - Los registros fiscales de compras (606), incluidas las notas de crédito, y el 609, filtrado por
    `supplier_country`. El proveedor no se carga.
  - `PurchaseFiscalDocument` y `ReturnPurchaseRecord` llevan `supplierTaxIdType` y
    `supplierTaxIdCountry`, que `return-dataset.ts` pasa a los formatos.
  - El envío del borrador, el NCF registrado después, y `assertDocumentable`, a través de
    `billSupplier`.
  - El e-CF de compras toma la identidad de la factura. La dirección, el correo y el contacto
    siguen viniendo de la ficha, porque no son datos del documento.
  - La exportación de facturas.
- **Corregir un documento propio rechazado.** `SelfIssuedPurchaseSource.restateCounterparty`
  retoma la ficha antes de volver a construir el documento: en `SelfIssuedBillsService.reissue`,
  y en la sustitución de contingencia y su reemisión (`ContingencyReplacementsService`). Una
  venta se corrige en la propia venta (`InvoiceRejectionService`), así que allí no se retoma nada.

**Lo que no cubre.**

- **La recuperación pierde un dato.** `down` vuelve a calcular la clave desde la ficha solo para
  las facturas nuevas, igual que la versión anterior. Si una factura declaró un número distinto
  del que tiene su proveedor, volver a migrar se detiene y la nombra. La prueba de la migración
  comprueba este límite.
- **Los lectores de la República Dominicana siguen deduciendo el tipo por el largo** (606, IT-1,
  IR-1, régimen simplificado, 623, E41). Los datos ya están en el registro; el cambio va en L-8c2
  (sección siguiente).

**Pruebas.**

- `purchase-bills-state-their-supplier.migration.spec.ts`, en una base propia migrada hasta justo
  antes, con pasos transaccionales:
  - se detiene ante una factura con un número que su proveedor ya no tiene, y ante un país que no
    es un código, nombrando la fila y sin cambiar nada;
  - copia el proveedor a cada factura y pasa el país a mayúsculas;
  - rechaza una factura sin nombre, un número sin su tipo, un tipo desconocido y un país en
    minúsculas;
  - calcula la clave a partir del número de la factura;
  - una factura contabilizada no cambia de proveedor ni de foto, y la excepción deliberada sí
    puede cambiarla;
  - la compra documentada por la empresa retoma la ficha tal como está mientras su envío está
    rechazado; no acepta un nombre cualquiera, y deja de poder retomarla cuando se acepta;
  - vuelve atrás y adelante, con el límite de recuperación descrito.
- `accounts-payable.spec.ts` («who the bill is with»): la foto se toma al crear y en cada
  corrección del borrador. Una vez enviada, ni la ficha renombrada ni una escritura directa la
  cambian.
- `purchase-fiscal-records.integration.spec.ts`: el 606 y el 609 nombran al proveedor congelado
  aunque la ficha cambie de nombre, de número y de país.
- `purchase-fiscal-records.provider.spec.ts`: el registro lleva el tipo y el Estado del documento.
- `self-issued-purchases.integration.spec.ts`: el e-CF rechazado se reemite con el nombre
  corregido en la ficha, y una sustitución se rechaza, sin gastar número, por lo que la ficha
  corregida ya no permite declarar.

## F-60 · Los lectores adivinaban qué documento es un número por cuántos dígitos tiene (L-8c2)

Después de L-8b y L-8c1, cada factura de venta, cada venta del TPV y cada factura de compra guardan
el documento junto al número (tipo y Estado emisor). Pero los lectores seguían sin usarlo: miraban
el largo del número o lo probaban contra cada documento del mercado hasta que uno lo aceptara.

Así, un número extranjero de nueve dígitos que pasa el dígito verificador del RNC contaba como RNC,
y una empresa con once dígitos se declaraba como persona física.

**Evidencia** (`a0f6c6dd`, `apps/backend/api/src/app/`):

- **606**:
  - `markets/do/returns/formats.ts:65-67`: `identificationType` decide «1 RNC / 2 cédula» por
    `taxId.length === 9` o `=== 11`;
  - `purchases-606.ts:174` lo escribe en cada línea;
  - `purchases-606.ts:121` toma solo los dígitos del proveedor;
  - `purchases-606.ts:145` exige al proveedor informal un número «personal», también por su forma.
- **IT-1**: `markets/do/returns/itbis-it1.ts:816`: `taxId.length === 11` decide que el servicio es
  de una persona física (casilla 39).
- **Régimen simplificado**: `markets/do/returns/simplified-regime-return.ts:81`:
  `isPerson(filer)` es `digitsOnly(filer.taxId).length === 11`, y de ahí sale RS1 o RS2.
- **IR-1 e IR-2**:
  - `markets/do/returns/income-tax-ir1.ts:98`: la persona física se reconoce por `id.length !== 11`;
  - `income-tax-ir2.ts:86` acepta cualquier número válido, sea RNC o cédula.
- **623**:
  - `markets/do/returns/state-withholdings-623.ts:128` reconoce al Estado que retuvo por
    `payer.length !== 9`;
  - `compliance/returns/return-dataset.ts:497` toma su número de la ficha viva del cliente
    (`c."taxId"`), no de la factura pagada.
- **Crédito fiscal**: `markets/do/documents.ts:55`: un comprador es contribuyente si
  `digits.length === 9 || digits.length === 11`; si la factura no dice el Estado emisor, no se
  comprueba nada más.
- **E41 (compra a un informal)**:
  - `markets/do/purchases.ts:285` usa `acceptsCounterpartyTaxId: isPersonalDominicanTaxId`, que
    decide por el largo;
  - `accounts-payable/self-issued-bill.rules.ts:134`: fuera de la República Dominicana prueba
    `validateTaxId(home, taxId, 'individual')` contra cada documento.
- **Número en el TPV y en la corrección de un rechazo**:
  - `invoices/adapters/market-fiscal.adapter.ts:98` (TPV) y `:296` (tipo que pide comprador
    contribuyente);
  - `einvoicing/services/fiscal-rejection.service.ts:398`;
  - los cuatro prueban el número contra cada documento del mercado con `validateTaxId`;
  - `pos/pos.service.ts:512` solo pasaba el número.
- **Proveedor conocido por la autoridad**: `accounts-payable/accounts-payable.service.ts:398` y
  `:508` dicen que el proveedor está identificado si su número pasa «algún» documento.

**Corrección.**

- **Un solo lector tipado por mercado.**
  - `markets/do/identity.ts`:
    - `dominicanIdentifierOf(taxId, tipo, Estado)` devuelve `{ number, document: 'RNC' | 'CEDULA' }`
      solo si el documento es dominicano, está en el catálogo y su número pasa el dígito
      verificador de ese documento (no de «alguno»);
    - `dominicanDocumentForKind(kind)` lee del catálogo (`appliesTo`) qué documento identifica a una
      empresa y cuál a una persona;
    - `isPersonalDominicanIdentifier` reemplaza a `isPersonalDominicanTaxId`.
  - La regla genérica es `statedDocumentServes(país, documento, clase?)` en
    `markets/queries/identity.ts`: el documento es uno de los que el país usa para registrar
    contribuyentes (de esa clase, si se indica), y su número pasa la regla de ese documento.
  - `StatedDocument` (`markets/contracts/identity.ts`) es la forma común: número, tipo y Estado
    emisor.
- **Quién declara** (`ReturnFiler.taxpayerKind`):
  - se toma de `organizations.taxpayer_kind`, que `CK_organizations_taxpayer_kind` exige junto al
    número;
  - `filerIdentifierOf(filer)` (`formats.ts`) da el documento de esa clase, comprobado.
- **Cada declaración**:
  - el 606 escribe el tipo 1 o 2 según el documento (`DOMINICAN_IDENTIFICATION_TYPES`, ahora en
    `formats.ts` y compartido con el 607). Un proveedor sin RNC ni cédula dominicana deja la línea
    sin identificar y el archivo se rechaza nombrando la factura;
  - las líneas que nombran a la propia empresa (B13, B17 y sus e-CF) se rechazan con
    `compliance.report_606_filer_tax_id_invalid` si el número de la empresa no es su documento;
  - el IT-1 clasifica como servicio de persona física si el documento congelado es cédula o RNC de
    extranjero;
  - RS1 o RS2 sale de la clase declarada; el IR-1 exige persona física con cédula válida y el IR-2
    empresa con RNC válido;
  - el 623 lee al Estado que retuvo de la factura pagada (`invoices.customer_tax_id`, su tipo, su
    Estado y `customerName`) y exige que sea un RNC. La clasificación del pagador (`taxpayer_type`)
    sigue viniendo del cliente, porque es un dato de la ficha y no del documento.
- **Las demás comprobaciones**:
  - el crédito fiscal y las comprobaciones que piden comprador contribuyente (factura, TPV y
    corrección de rechazos) usan el documento congelado;
  - el TPV pasa `{ taxId, type, country }` de la venta (`tillBuyerStated`), y la factura
    `buyerDocumentOf(invoice)`;
  - `acceptsCounterpartyDocument(documento)` reemplaza a `acceptsCounterpartyTaxId(número)`;
  - `SelfIssuedBillSupplier` lleva `documentType` y `documentCountry`, y el alta y la corrección de
    la factura pasan la foto (`billSupplier`, `supplierParty`);
  - `billSupplier(bill, clasificación)` ya no lee `bill.vendor?.taxpayerType ?? null`: quien llama
    pasa la clasificación del proveedor que cargó, así que ninguna comprobación se salta la regla
    de «proveedor registrado» porque faltó cargar la relación.
- **Proveedor conocido por la autoridad**: `assertSupplierDocumentPresent` y `assertFiscalIdentity`
  usan `statedDocumentServes` sobre el documento de la factura.

**Lo que no cubre.**

- **Lo que no trae tipo.**
  - El formato del e-CF (`ecf-validator.service.ts:458`) acepta RNC o cédula en `RNCComprador` por
    definición del campo, así que valida la forma del XML.
  - La lectura de un documento recibido por IA (`checkSupplierTaxId`) y la inspección de un
    certificado trabajan con números sin tipo declarado; allí la forma es el único dato.
  - Los tres son entradas externas, no registros propios.
- **Validación al escribir.** `validateTaxId` sigue validando lo que alguien escribe (empresa,
  filial, alta) con la clase que declara al mismo tiempo. No es un lector.

**Pruebas.**

- `simplified-regime-return.spec.ts`: el mismo número da RS1 o RS2 según la clase declarada. Se
  rechaza una cédula declarada por una empresa y un RNC declarado por una persona.
- `income-tax-ir1.spec.ts` e `income-tax-ir2.spec.ts`: la persona física y la empresa se reconocen
  por la clase declarada, no por el largo.
- `state-withholdings-623.spec.ts`: se rechazan un NIT colombiano con los mismos nueve dígitos, una
  cédula y un pagador sin documento (columna 1).
- `returns.spec.ts` (606):
  - una cédula se escribe como tipo 2;
  - un número extranjero de nueve dígitos y una cédula congelada como RNC dejan la línea sin
    identificar;
  - una empresa cuyo número es una cédula no puede nombrarse en su B13.
- `self-issued-bill.rules.spec.ts`: el E41 no acepta un número congelado como documento de otro
  Estado, ni uno sin documento, ni una cédula que no es válida.
- `market-numbering.spec.ts`: hay crédito fiscal solo si la factura congeló un RNC o una cédula
  válidos; en el TPV, un RNC declarado como pasaporte o una cédula declarada como RNC se rechazan
  sin gastar número.
- `fiscal-rejection.service.spec.ts`: la corrección de un rechazo lee el documento, no el número.

## F-43 · Las sondas de verificación dejaban todo lo que creaban, y la única limpieza deshacía la empresa de otra sonda en marcha

**Problema.** Cada verificador que prueba el producto sobre una base real (`verify:invoicing`,
`verify:load`, `verify:auth-contract` y otros diecinueve) crea empresas de verdad: por el alta, con su
plan de cuentas, sus impuestos, sus documentos y sus personas. Ninguno las borraba.

- **Lo que quedaba.** Medido en `virtex_appv` antes de este cambio: 640 empresas, 618 inquilinos del
  plano de control, 433 personas (431 con buzón `@example.test`) y 212 altas abiertas, todas
  `@example.test`.
- **La única limpieza no limpiaba.** `purgeProbeAccounts`, del archivo que este cambio retira
  (`git show fa5b4d8d:tools/verify/probe-cleanup.ts`, línea 32), corría *antes* de una sonda:
  - tomaba toda empresa con identificador (`:36`) que tuviera un miembro de sonda (`:44`);
  - les vaciaba el identificador (`:54-56`, `UPDATE "organizations" SET "tax_id" = NULL`);
  - su propio comentario lo admite: «What it does NOT do is delete the tenants» (`:15`).
- **Deshacía la empresa de otra sonda en marcha.** La limpieza alcanzaba también a las empresas de
  una sonda que seguía corriendo. La sección F-42 (L-8b3a) lo registró: `verify:load` perdió su RNC a
  mitad de la carga y numeró 57 de 300 ventas. La llamaban:
  - `support/qa-company-session.ts:153`, salvo con `besideOthers` (`:114`);
  - `auth-http-contract.ts:131`;
  - `collections-plan.ts:94`;
  - `registration-provisioning.ts:64` y `:249`;
  - `fiscal-identity-roundtrip.ts:79`.
- **Identificadores del reloj o fijos.** Eran válidos, pero ninguno era único. La limpieza existía
  para que la segunda ejecución pudiera volver a usarlos.
  - Sacados del reloj:
    - `qa-company-session.ts:57`: `dominicanRnc(String(13400000 + (stamp % 500000)))`;
    - `collections-plan.ts:109`;
    - `invoicing-lifecycle.ts:104`, el NIT de `:1145` y el EIN `12-${stamp % 1e7}` de `:1192`.
  - Fijos:
    - `registration-provisioning.ts:39` (`'131190316'` y uno por mercado);
    - `auth-http-contract.ts:149` y `:276` (`'130862346'`).
- **Fijos y compartidos entre dos verificadores.**
  - `rls-isolation.ts:43` fijaba dos empresas, `aaaaaaaa-…` y `bbbbbbbb-…`, y dos personas.
  - Las escribía con `ON CONFLICT DO NOTHING` (`:70`, `:76`) y no las borraba nunca.
  - `rls-runtime.ts:59-61` usaba las mismas («Sembradas por `verify:rls`, que corre antes»). Solo
    pasaba si `verify:rls` había corrido antes sobre la misma base.
  - Cada comprobación nueva añadía a `rls-isolation.ts` un `DELETE` más de lo que la ejecución
    anterior había dejado, tabla por tabla.
- **El borrado al final se saltaba si algo fallaba.** `cross-tenant-membership.ts:122` borraba sus
  dos empresas en la última línea. Un fallo antes de llegar ahí las dejaba, y su persona
  (`shared-${stamp}@example.com`, `:40`) no tenía buzón de sonda.
- **Un `process.exit` se saltaba cualquier borrado.** `support/pos-capacity-instance.ts:97` terminaba
  el proceso en cuanto llegaba la orden de parar.

**Corrección.** Cada sonda es una ejecución (`tools/verify/support/probe-run.ts`) que borra lo que
creó y nada más.

- **Cómo corre.** `runProbe(nombre, cuerpo)` ejecuta el verificador. El cuerpo devuelve cuántas
  comprobaciones fallaron y no termina el proceso. La ejecución termina con 1 si falló una
  comprobación, si el cuerpo lanzó un error o si el borrado falló.
- **Qué borra.** Lo que la sonda nombra al crearlo:
  - `run.adopt(empresa)`;
  - `run.adoptPerson(persona)`;
  - `run.adoptSignup(alta)`.

  Al terminar, pase o falle, lo borra en una sola transacción y comprueba que no queda nada. Si
  queda algo, la ejecución falla. Las personas de sonda de sus empresas se borran con ellas, y solo
  las que ya no pertenecen a ninguna otra.
- **Quién borra.** El dueño del esquema (`DB_MIGRATION_USERNAME`, la conexión de `data-source.ts`),
  con la excepción de conservación fiscal declarada y su motivo, como el `admin` de las suites de
  integración.
  - Si ese rol no puede borrar una empresa (`rolsuper OR rolbypassrls` y `DELETE` sobre
    `organizations`), la sonda se rechaza antes de crear nada.
  - Los inquilinos del plano de control se liberan con su última empresa
    (`trg_organizations_release_tenant`).
- **Identidades únicas.** `run.unusedTaxId(país)` sortea un identificador válido para su mercado.
  Es el mismo sorteo de las suites (`uniqueTestTaxId`, ahora en
  `common/database/testing/test-tax-identifier.ts`, con AR y US añadidos) y se repite mientras
  alguna empresa lo tenga. Ya no hay nada que liberar, así que el archivo de `purgeProbeAccounts`
  desaparece.
- **Identificadores que son el punto de la prueba.** `verify:fiscal-identity` necesita identificadores
  concretos, así que no los sortea. Con `run.holderOf(identificador, país)` pregunta antes si alguien
  lo tiene. Si lo tiene una empresa ajena, la sonda la nombra como lo que es y no la toca.
- **Un par por ejecución.**
  - `support/rls-pair.ts` (`arrangeRlsPair`) arma para cada ejecución de `verify:rls` y de
    `verify:rls-runtime` sus propias dos empresas, dos personas, dos roles y la llave de acceso, con
    ids aleatorios.
  - Las escribe el dueño con `run.arrange`: ninguna puerta de la aplicación crea en un paso a una
    persona miembro de una empresa con un rol en otra.
  - Se borran con la ejecución. `verify:rls-runtime` ya no depende de `verify:rls`, y ninguna de las
    dos limpia lo de otra ejecución.
- **`pos-capacity`.** La orden de parar termina el cuerpo, no el proceso, así que cada instancia borra
  su empresa. El coordinador espera a que cada una salga y cuenta como fallo una que no sale o sale
  con error.
- **Inspeccionar un fallo.** Con `VERIFY_KEEP_FAILED_PROBES=true`, una ejecución que falla conserva
  sus empresas para poder inspeccionarlas, imprime sus ids y sigue fallando. Se borran con
  `npm run verify:probe-residue -- erase <id…>`.

**El residuo se mide.** `tools/verify/probe-residue.ts` (`verify:probe-residue`) tiene tres modos:

- `record` guarda qué empresas, personas, altas e inquilinos hay;
- `check` falla si hay alguno nuevo desde ese censo, lo lista agrupado y da la orden que lo borra;
- `erase` borra empresas, personas de sonda y altas por id, con el mismo borrado de las sondas.

En CI, `ci.yml` toma el censo antes de `verify:rls`, la primera sonda. Lo comprueba después de la
última (`verify:control-plane-access` como `virtex_app`), también cuando una sonda falló. El entorno
del flujo declara `DB_MIGRATION_USERNAME`/`DB_MIGRATION_PASSWORD`, porque los pasos como
`virtex_app` solo cambian `DB_USERNAME`.

**Hallado al verificar: las pruebas del motor de IA no creaban su empresa desde L-9.**

- En `fa5b4d8d`, `apps/ai-engine/tests/test_integration_db.py:38` insertaba una empresa sin país, sin
  huso y sin lengua de los libros. Los tres son `NOT NULL` sin valor por defecto desde L-9
  (`fadb7d01`), L-9c y L-9d.
- El paso «AI engine — tests» de CI falla en su primera línea: `NotNullViolation: null value in
  column "country" of relation "organizations"`. Reproducido contra `virtex_test`.
- El ensayo local no lo veía porque no ejecuta las pruebas de Python.
- Corrección: el dato de prueba declara los tres, como un alta. Las pruebas del motor pasan contra
  la base real.

**Lo que no cubre.**

- **`demo:tenant`** (`tools/verify/demo-tenant.ts`) siembra una empresa de demostración para el
  desarrollo local, y esa empresa debe quedarse. No es una sonda.
- **`tools/dgii/protocolo-certificacion.ts`** lo ejecuta el titular del certificado contra su propio
  entorno. La empresa que crea guarda los e-CF enviados a la DGII y los rangos consumidos, que son
  la evidencia de la certificación. No se borra.
- **`verify:upgrade-path` y `verify:tenancy-migration`** trabajan en una base propia que crean y
  eliminan.
- **Las suites de jest** borran las empresas que crean (F-31), pero no todas las personas. En
  `virtex_test` quedan 947 cuentas. Se corrige aparte, en F-43b.
- **Lo que quedó antes de este cambio** en las bases de desarrollo no lo borra ninguna sonda. En
  `virtex_appv` se borró con `verify:probe-residue -- erase`; el resultado está en «Pruebas».

**Pruebas.**

- **`verify:probe-run`** (`tools/verify/probe-run-check.ts`, nuevo, en CI después del censo). Cada
  escenario es una ejecución real en su propio proceso (`support/probe-run-fixture.ts`), y después
  se busca en la base. Sus 22 comprobaciones pasan contra `virtex_test`:
  - una ejecución que pasa termina en 0 y borra su empresa y la persona de sonda de su empresa;
  - una que falla una comprobación termina en 1 y borra igual;
  - una cuyo cuerpo lanza un error termina en 1 y borra lo que adoptó antes;
  - adoptar una cuenta que no es de sonda (`@example.com`) hace fallar la ejecución, dice por qué y
    no borra nada, ni la cuenta ni la empresa;
  - con `VERIFY_KEEP_FAILED_PROBES=true`, la ejecución que falla conserva su empresa y da la orden
    que la borra;
  - con `virtex_app` como dueño, la ejecución se rechaza sin crear nada y dice qué definir;
  - una empresa creada fuera de toda ejecución hace fallar `verify:probe-residue -- check`, que la
    nombra. `erase` la borra, y un id que no existe no borra nada y falla.
- **Las sondas convertidas, contra `virtex_test`, entre dos censos.**
  - Todas pasan:
    - como dueño: `rls`, `fiscal-identity`, `tenancy`, `markets`, `provisioning`, `auth-contract`,
      `invoicing`, `public-api`, `ledger`, `purchasing`, `collections`, `journal-api`,
      `chart-import`, `inflation-adjustment`, `exchange-rates`, `books-language`, `fixed-assets`,
      `stored-pictures`, `group-operations` y `control-plane-access`;
    - como `virtex_app`: `rls-runtime`, `public-api`, `load`, `journal-api`, `chart-import`,
      `inflation-adjustment`, `exchange-rates`, `books-language`, `fixed-assets`, `stored-pictures`,
      `group-operations` y `control-plane-access`;
    - además, `measure:pos-capacity` con una instancia.
  - Cada una informa lo que borró: `verify:markets` 19 empresas, `verify:provisioning` 6 empresas y
    6 personas, `verify:fiscal-identity` las 4 del par que no colisiona, y así las demás.
  - El censo final dice «ninguna sonda dejó nada»: 0 empresas, como antes.
- **`verify:rls` y `verify:rls-runtime` ya no dependen una de otra.** Cada una crea y borra su par,
  2 empresas y 2 personas. `verify:rls-runtime` como `virtex_app` pasa sin haber corrido antes
  `verify:rls`.
- **El residuo anterior en `virtex_appv`.** Había crecido a 703 empresas, porque la verificación
  completa de L-8c corrió con el código anterior. Se borró con `verify:probe-residue -- erase`: 703
  empresas, 471 personas de sonda y las altas. Las 245 altas completadas se fueron con su empresa (clave foránea en cascada).
  - Quedan 0 empresas, 0 inquilinos y 0 altas.
  - Las dos cuentas fijas de la versión anterior de `verify:rls` (`persona-a-rls@example.com`,
    `persona-b-rls@example.com`) no tenían buzón de sonda. Se borraron a mano.
  - El cierre de cada empresa con registros fiscales en período de conservación quedó en
    `fiscal_retention_closures`, con su motivo: 85 filas con «Verification probe
    verify:probe-residue (F-43)».
- **Las pruebas del motor de IA pasan contra `virtex_test`.** La suite completa, incluida
  `test_integration_db.py`. Antes fallaba en la primera inserción.
- **El sorteo de identificadores.** `test-taxpayer.spec.ts` añade AR y US. Comprueba además que el
  módulo sin jest que cargan las sondas da el mismo sorteo.

## F-43b · Las suites de jest borraban sus empresas y dejaban a sus personas

**Problema.** F-31 hizo que cada suite borre las empresas que crea, y que la ejecución falle si
queda alguna. Borrar una empresa no borra a sus personas, y nada lo comprobaba.

- **Por qué quedaban.** En `2c13d3d0`:
  - `deleteTestOrganizations` (`common/database/testing/integration-db.ts:196`) borraba solo la
    empresa (`:202`, `DELETE FROM organizations WHERE id = $1`);
  - la casa de una persona es `ON DELETE SET NULL` (`user.entity.ts:115`) y su pertenencia cae en
    cascada;
  - así que cada persona de cada empresa de prueba quedaba, sin empresa y sin nada que la borrara.
- **Nadie lo veía.** El detector de fin de ejecución (`jest.global-teardown.cts:42`) contaba
  empresas, no personas ni altas.
- **Lo que quedaba.** En `virtex_test` había 980 cuentas, todas sin empresa: 694 con buzón
  `@example.test` y 286 `ov-…@ejemplo.do`. Por el patrón de su buzón vienen de:
  - `overview.spec.ts:70` (`ov-…`, con un buzón que no es de prueba);
  - `audit-adjustments.spec.ts:109` (`auditor-…`);
  - `organization-invitations.service.spec.ts:89` y `:106` (`inviter-…`, `person-…`);
  - `identity-writes.spec.ts:84` (`iw-…`);
  - `invitation-redemption.spec.ts:71` (`inv-…`);
  - `impersonation-rotation.spec.ts:63` y `session-kinds.spec.ts:64` (`operator-…`, `target-…`);
  - `tenant-roles.provisioning.spec.ts:61` (`tr-…`).

**Corrección.**

- **Un solo borrado para suites y sondas, en el módulo dueño de las tablas.**
  `organizations/testing/test-erasure.ts` (`eraseTestRecords`) no depende de jest. Lo usan
  `deleteTestOrganizations` y el borrado de las sondas (`tools/verify/support/probe-run.ts`, F-43),
  que antes tenía su propia copia. En una sola transacción, dentro de la excepción de conservación
  declarada con su motivo:
  - borra las empresas;
  - borra las personas de prueba (`TEST_MAILBOX`, `%@example.test`) que se quedan sin ninguna
    empresa, tanto las de su casa como las miembros;
  - una persona que aún pertenece a una empresa que no se borra ahí se queda, y se va con esa;
  - una cuenta que no es de prueba no se borra nunca, aunque sea miembro;
  - dársela por nombre echa atrás todo el borrado.
- **`deleteTestPeople`**, para la persona que una suite crea fuera de toda empresa: una invitada que
  nunca entró, por ejemplo. Solo acepta cuentas de prueba.
- **El andamiaje de la plataforma no escribe las tablas de identidad.** `integration-db.ts` es de la
  plataforma, que no depende de ningún módulo; empresas, personas y altas son de identidad. El
  andamiaje declara solo la costura (`common/database/testing/test-record-eraser.ts`) y llama a lo que
  hay instalado en ella. `jest.test-erasure.cts`, en los `setupFiles` de jest, instala el borrado de
  identidad en cada archivo de prueba. Sin él, la primera limpieza falla y nombra ese archivo. Con
  esto, `verify:boundaries` baja `foreign-raw-write:spec plataforma → identidad` de 3 a 2: el
  `DELETE FROM organizations` que el andamiaje tenía en `2c13d3d0` (`integration-db.ts:202`) ya no está.
- **Una sola definición de «andamiaje de pruebas» para los verificadores.** El build
  (`apps/backend/api/tsconfig.app.json`) deja fuera toda carpeta `testing/` y todo `*.testing.ts`.
  En `2c13d3d0`, tres verificadores llevaban cada uno su copia, y no coincidían:
  - `module-boundaries.mjs:133` contaba cualquier carpeta `testing/`;
  - `subscription-writes.mjs:58` y `:98` solo `common/database/testing/`;
  - `data-access.mjs:43`, también solo esa.

  Al mover el borrado a `organizations/testing/`, dos lo trataban como código de ejecución y uno
  como andamiaje. Ahora los tres importan `tools/verify/support/test-support.mjs`. Ese módulo
  comprueba al cargarse que el build sigue excluyendo exactamente esas rutas, y si no, detiene a
  todos los verificadores. Cambiar una sin la otra ya no pasa.
- **`overview.spec.ts`** usa el buzón de prueba.
- **El detector cuenta también personas y altas.** `jest.global-setup.cts` anota las empresas, las
  personas y las altas que hay antes de la primera suite. `jest.global-teardown.cts` hace fallar la
  ejecución si al final hay alguna nueva, y la nombra por el patrón de su buzón (`inv-…@example.test`).
  El patrón dice qué suite la creó.

**Pruebas.**

- **`test-erasure.spec.ts`** (nuevo, contra PostgreSQL real). Comprueba que:
  - una empresa se lleva a sus personas de prueba, las de su casa y las miembros;
  - una persona que sigue en otra empresa se queda y se va con la última;
  - una cuenta `@example.com` miembro de la empresa no se borra;
  - dársela por nombre falla y no borra nada, tampoco la empresa;
  - `deleteTestPeople` borra a una persona sin empresa;
  - si alguien nombrado no puede irse, la ejecución falla y no borra nada.
- **El detector, de punta a punta.** Una suite de prueba, creada solo para esto y retirada
  después, crea una persona y no la borra. Jest termina en 1:

  ```
  This run left 0 companies, 1 person(s) and 0 signup(s) behind in virtex_test (F-31, F-43b).
      «olvidada-…@example.test» ×1
  ```
- **Las ocho suites que dejaban personas** pasan (57 pruebas) y no dejan ninguna cuenta nueva.
- **El jest completo del backend**, con el detector nuevo, pasa: 634 suites y 7750 pruebas, y al
  terminar `virtex_test` tiene 0 empresas, 0 personas y 0 altas.
- **La definición única, comprobada.** Con el build alterado (sin `src/**/*.testing.ts`),
  `data-access.mjs` termina en 1 con «test-support.mjs and apps/backend/api/tsconfig.app.json
  disagree on test support». Un archivo de ejecución que importa `./testing/test-erasure` hace
  fallar `subscription-writes` («runtime code imports test support»). Sin él vuelve a 0.
  `verify:data-access`, `verify:security`, `verify:boundaries` y `module-boundaries.test.mjs` pasan.
- **`verify:probe-run`** sigue pasando sus 22 comprobaciones con el borrado común, y
  `verify:rls-runtime` como `virtex_app` también.
- **Lo que quedaba en `virtex_test`.** Las 694 cuentas de prueba se borraron con
  `verify:probe-residue -- erase`, y las 286 `ov-…@ejemplo.do`, que no son de prueba, a mano. Quedan
  0 cuentas.

## F-61 · Los índices de integridad de las fuentes fiscales oficiales se escribían a mano y nadie los comprobaba

Se publicó como «F-59» en `875d45c9`, un número que ya tenía la sección de L-8c1. Se renumera aquí.

**Problema.** `docs/fiscal/` guarda las fuentes oficiales contra las que el producto valida: los esquemas
de la DGII, del SII y de la SEFAZ, los montos del ISC de la DGII, la tabla de CFOP. Sus índices
(`SHA256SUMS.txt` e `INDICE-GLOBAL.csv`) son lo que permite demostrar que una copia es la de la
autoridad. Se escribían a mano, y ninguna herramienta los leía: en `b7c95376`, `grep` de
`SHA256SUMS\|INDICE-GLOBAL` en `tools/` y `apps/` solo encuentra archivos que escriben índices propios
(`tools/dgii/protocolo-certificacion.ts:396`, `einvoicing/services/fiscal-archive.service.ts:199`),
ninguno que lea estos. En `b7c95376` las carpetas de los países tenían 629 archivos y el índice global
listaba 515:

- **115 archivos no estaban listados:** 113 dominicanos y 2 ecuatorianos.
- **`sha256sum -c SHA256SUMS.txt` falla.** Cinco hashes ya no son los de su archivo:
  `do-republica-dominicana/INDICE-CONTROL-DOCUMENTAL.csv`, `do-republica-dominicana/README.md`,
  `do-republica-dominicana/SHA256SUMS.txt` y las guías de Panamá y Perú.
- **Un archivo no se puede abrir.** `sha256sum` no abre
  `ec-ecuador/01-ficha-tecnica/FICHA TÉCNICA COMPROBANTES ELECTRÓNICOS ESQUEMA OFFLINE Versión 2.34.pdf`:
  el índice escribe sus acentos compuestos (NFC) y el nombre del archivo los tiene descompuestos (NFD).
- **Ningún documento oficial había cambiado.** Los cinco hashes que no coinciden son de archivos que
  escribe el proyecto, y la ficha ecuatoriana tiene el mismo hash con su nombre real.
- **Solo la República Dominicana tenía índice propio.** El `README` decía «hashes en `SHA256SUMS.txt`
  de cada país».

**Corrección.**

- **`tools/docs/fiscal-sources.mjs` genera los índices a partir de los archivos:**
  - el `SHA256SUMS.txt` de cada país, con rutas relativas a su carpeta;
  - el global, con las rutas tal como están en disco;
  - `INDICE-GLOBAL.csv` (RFC 4180, CRLF, como estaba).

  El orden es el de los bytes, el mismo en cualquier máquina. Una carpeta de país que la herramienta no
  declara es un error, no una fila sin etiqueta.
- **El registro de control de cada país se comprueba, no se genera.** `INDICE-CONTROL-DOCUMENTAL.csv`
  dice de dónde salió cada documento, con su URL, sus fechas y su SHA-256. Cada fila debe nombrar un
  archivo que existe, con el hash que ese archivo tiene. La herramienta nunca lo reescribe: si un
  documento cambió, lo decide una persona.
- **`npm run fiscal-sources:index` regenera; `npm run verify:fiscal-sources` comprueba.** El segundo
  corre en CI y nombra cada diferencia.
- **Índices regenerados.** `sha256sum -c` pasa en la raíz y en cada uno de los nueve países. Los cambios
  de hash son todos de archivos del proyecto y se ven en el diff de `SHA256SUMS.txt`, como en un
  lockfile.

**Pruebas.**

- **`tools/docs/fiscal-sources.test.mjs`.** Comprueba que:
  - un campo CSV se cita solo cuando hace falta y se lee de vuelta igual;
  - los índices listan cada archivo de cada país en orden de bytes;
  - una carpeta sin país es un error;
  - una fila del registro que nombra un archivo que no existe, o con otro hash, se informa con su línea.
- **Con los índices de `b7c95376`**, `verify:fiscal-sources` termina en 1, con las líneas que faltan y
  las obsoletas de cada índice. Con los regenerados termina en 0: 637 archivos en 9 países.
- **`sha256sum -c --quiet SHA256SUMS.txt`** pasa en `docs/fiscal/` y en cada carpeta de país.

## F-53a · La NF-e se firmaba con un algoritmo que su esquema rechaza, y nada la validaba contra el esquema oficial

F-53 lleva la NF-e al leiaute 4.00 completo. F-53a es su primera parte: que cada NF-e se pueda
validar contra el esquema oficial de la SEFAZ, y que la firma sea la que ese esquema fija. Los demás
bloques del leiaute se corrigen en los commits siguientes de F-53a. Los tributos tipados son F-53b y el
protocolo de la SEFAZ es F-53c.

**Problema 1: la firma.** `nfe.adapter.ts:153` en `b7c95376`:

```ts
payload: this.signatures.sign(document.payload, certificate, {
  appendTo: 'NFe',
  referenceUri: `#${infId}`,
}),
```

`sign()` firma con el perfil genérico del producto (`xml-signature.service.ts:41-42` y `:72`, `:86`):
RSA-SHA256 (`http://www.w3.org/2001/04/xmldsig-more#rsa-sha256`) y digest SHA-256. Pero el esquema de
firma de la NF-e (`docs/fiscal/br-brasil/02-xsd/PL_010i_v1.03/NFe/xmldsig-core-schema_v1.01.xsd`) fija
cada uno de esos valores:

- `SignatureMethod` es `http://www.w3.org/2000/09/xmldsig#rsa-sha1` y `DigestMethod` es
  `http://www.w3.org/2000/09/xmldsig#sha1`;
- hay exactamente dos transformaciones, enveloped-signature y C14N;
- `KeyInfo` contiene solo `X509Data/X509Certificate`.

Se firmó con `sign()` un documento que, por lo demás, cumple el esquema. `xmllint --schema nfe_v4.00.xsd`
lo rechazó (exit 3):

```
Element '{http://www.w3.org/2000/09/xmldsig#}SignatureMethod', attribute 'Algorithm': The value
'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256' does not match the fixed value constraint
'http://www.w3.org/2000/09/xmldsig#rsa-sha1'.
```

El mismo error aparece para `DigestMethod` (`http://www.w3.org/2001/04/xmlenc#sha256`). Firmado con el
perfil de la NF-e, el mismo documento pasa (exit 0). Así, la SEFAZ rechazaba por esquema toda NF-e que
el producto firmaba, aunque el resto del documento fuera correcto.

**Problema 2: nada validaba contra el esquema oficial.** En `b7c95376` el repositorio no tenía el
esquema de la NF-e: `docs/fiscal/` no tenía carpeta de Brasil, y `git grep -l "nfe_v4.00\|leiauteNFe"`
no devuelve nada. Las pruebas del constructor comparaban fragmentos de texto, así que un documento
podía pasarlas sin cumplir el esquema. Se validó contra el esquema oficial la salida del constructor
para una factura del fixture de pruebas. `xmllint` da seis errores, cada uno con su causa en el
constructor:

| Error de `xmllint` | Causa en `nfe.builder.ts` (`b7c95376`) |
|---|---|
| `xBairro`: se esperaba `nro` | `:211-213`: `enderEmit` no escribe `nro`, y `xBairro` lleva la ciudad |
| `xMun`: se esperaba `nro` | `:237-241`: `enderDest` solo escribe `xLgr`, `xMun`, `UF` y `CEP` |
| `xProd`: se esperaba `cEAN` | `:253-264`: `prod` no escribe `cEAN`, `cEANTrib`, `uTrib`, `qTrib` ni `vUnTrib`, y `uCom` vale `'UN'` si falta |
| `vProd`: se esperaba `vICMSDeson` | `:284-289`: `ICMSTot` solo escribe `vBC`, `vICMS`, `vProd`, `vDesc` y `vNF` |
| `infNFe`: falta `cobr` o `pag` | no se escribe `pag`, que el leiaute exige (1..1) |
| `NFe`: falta `Signature` | el documento sin firmar; la firma es parte del esquema |

El constructor tiene además problemas que el esquema no ve, porque se refieren a las reglas del MOC y
no a la forma del XML:

- `NFref` va antes de `cMunFG` (`:194`), y el leiaute lo pone después de `verProc`;
- `dhEmi` lleva `12:00:00` o la hora UTC, etiquetadas `-03:00` (`:400-404`);
- `cNF` sale de un dato de configuración (`:132`), cuando la regla B03-10 lo exige aleatorio y
  distinto de `nNF`;
- `indFinal`, `indPres` y `verProc` van fijos (`:203-206`);
- si el comprador no tiene estado, `destination()` devuelve `'1'`, una operación interna (`:302`), y
  nunca devuelve `'3'`, la operación con el exterior.

Esos bloques se corrigen en los commits siguientes de F-53a.

**Corrección de este commit.**

- **Las fuentes oficiales, en el repositorio** (`docs/fiscal/br-brasil/`), con su URL, su fecha y su
  SHA-256 en el registro de control y en los índices (F-61):
  - el paquete de esquemas PL_010i v1.03, publicado el 21/12/2026, y su contenido sin cambios;
  - el MOC 7.0 Anexo I;
  - la NT 2025.002 v1.62;
  - las tablas de CFOP y de medios de pago.
- **El perfil de firma de la NF-e.** `XmlSignatureService.signSha1EnvelopedById` firma un elemento por
  su `Id` con exactamente lo que fija el esquema: RSA-SHA1, digest SHA-1, C14N, las dos
  transformaciones y solo el certificado en `KeyInfo`. La firma sobre el DTE del SII comparte con él el
  núcleo (`sha1SignedInPlace`), y ahora ese núcleo escribe `KeyValue` solo para quien lo pide.
  `NfeRegimeAdapter.seal` firma con ese perfil.
- **Un validador contra el esquema oficial.** `NfeSchemaValidatorService` usa el mismo motor XSD que
  el DTE del SII (`XsdEngine`, libxml2 en un worker), con los archivos del paquete oficial
  (`nfe-xsd.ts`). El bundle lleva una copia de la carpeta `NFe/` (`webpack.config.js`).
  - `violations()` devuelve los errores del esquema.
  - `assertValid()` rechaza el documento con `FiscalDocumentRefusedError`, nombrando el esquema y el
    error (`einvoicing.br.document_fails_nfe_schema`, en es/en/pt).

  El adaptador lo llamará al firmar cuando el constructor cumpla el esquema: hoy rechazaría toda NF-e.

**Pruebas.**

- **`regimes/br/nfe-schema.spec.ts`**, contra el esquema oficial:
  - una NF-e completa, firmada con el perfil de la NF-e, no tiene ningún error;
  - la misma NF-e firmada con `sign()` da errores que nombran el algoritmo;
  - sin firma, se rechaza nombrando `Signature`;
  - sin `pag`, se rechaza nombrando `pag`;
  - `assertValid` lanza `FiscalDocumentRefusedError` con la clave y el esquema.
- **`regimes/xml-signature.spec.ts`, el perfil de la NF-e**:
  - la firma es el último hijo de `NFe` y verifica;
  - los algoritmos y las transformaciones son exactamente los del esquema;
  - `KeyInfo` solo tiene `X509Data`;
  - el documento no cambia, y uno alterado no verifica.
- **`regimes/regime-adapters.spec.ts`**: `seal` escribe `SignatureMethod` RSA-SHA1.
- **El DTE del SII**, que comparte el núcleo de firma, sigue pasando sus pruebas
  (`cl/sii.spec.ts`, con `KeyValue`).

### Segundo bloque: `ide`, la fecha, la clave y la aplicación emisora

**Problema.** En `7e1215c8`, el bloque `ide` de `nfe.builder.ts` y el adaptador tenían cinco defectos:

- **`NFref` fuera de su lugar.** Se escribía después de `cMunFG` (`nfe.builder.ts:194`), con un
  comentario que daba ese orden como «fijo» (`:191`). El esquema oficial (`leiauteNFe_v4.00.xsd`,
  `TNFe/infNFe/ide`) lo pone después de `verProc`, el último elemento de `ide` que lo precede. Así, el
  esquema rechazaba toda devolución y toda complementar.
- **`dhEmi` no era ningún momento real.** Se tomaba de la fecha de emisión (`:172`), con la hora
  `12:00:00`, o la hora UTC, etiquetada siempre `-03:00` (`:400-404`). Una venta de las 20:00 en São
  Paulo quedaba fechada tres horas después. En Manaus (−04:00), Rio Branco (−05:00) y Fernando de
  Noronha (−02:00), el desfase era siempre falso.
- **El mes de la clave salía de otro dato.** El AAMM salía de `issueDate` (`:124`), aparte del
  momento que declara `dhEmi`. La SEFAZ rechaza una clave cuyo mes no es el de la emisión
  (rejeição 561).
- **`cNF` era un dato de configuración.**
  - Un solo código, tecleado una vez, iba en cada NF-e (`nfe.adapter.ts:74`, `:96`;
    `markets/br/einvoicing.ts:10`). La clave de la siguiente NF-e era la de la anterior con el número
    avanzado.
  - El código que usaban las pruebas, `12345678` (`br/nfe.spec.ts:111`, `regime-adapters.spec.ts:697`),
    es uno de los que la regla B03-10 prohíbe por nombre (rejeição 897).
  - El adaptador no tenía `restoreSealed`, así que cada reintento construía y firmaba de nuevo.
- **`verProc` era un valor fijo.** Decía `virtex-1.0` (`:206`), una versión que el producto nunca
  tuvo.

**Corrección.**

- **`NFref` después de `verProc`.** El comentario cita el esquema.
- **`dhEmi` es `invoice.issuedAt` en el huso de la empresa, con el desfase que ese reloj tenía en
  ese momento.**
  - `zonedOffsetTimestamp` (`libs/shared/types`) calcula el desfase del propio reloj de pared, no de
    una tabla, así que es exacto con cambio de horario y con desfases de media hora.
  - `fiscal-clock.isoOffsetTimestamp` lo expone sin un «ahora» por defecto: el momento es siempre el
    del documento.
  - Un documento sin `issuedAt` se rechaza (`einvoicing.document_has_no_issue_moment`); no se fecha a
    mediodía.
- **El AAMM de la clave sale del mismo `dhEmi`.**
- **`cNF` se genera para cada NF-e.** `drawNfeNumericCode` saca ocho dígitos del generador
  criptográfico del sistema y vuelve a sacar si la regla B03-10 los rechaza: dígito repetido, una de
  las diez secuencias, o el propio `nNF`.
  - Tras 16 rechazos seguidos lo informa como fallo (`einvoicing.br.numeric_code_not_drawn`), en
    lugar de repetir sin fin.
  - El constructor vuelve a comprobar la regla (`einvoicing.br.numeric_code_refused`).
  - Brasil ya no declara `numericCode` entre sus campos de configuración, así que la pantalla no lo
    pide.
  - `NfeRegimeAdapter.restoreSealed` reenvía el documento sellado tal como se selló: una NF-e cuya
    respuesta se perdió puede estar ya autorizada, y la misma numeración con otra clave se rechaza
    (rejeição 539).
- **`verProc` es `Virtex <versión>`.** La versión es la que la publicación incluye en la imagen
  (`APP_VERSION`), leída por `IssuingApplication`. Un proceso construido sin versión, o con una que no
  cabe en los 20 caracteres de `verProc`, no emite: el adaptador nombra lo que falta
  (`einvoicing.missing.br.application_version`).
- **Traducción corregida.** La traducción al español de
  `einvoicing.br.ibge_codes_issuing_state_municipality_missing` estaba en portugués.

**Pruebas.**

- **`libs/shared/types/src/lib/calendar/zoned-date.spec.ts`.** El desfase:
  - nombra el mismo instante;
  - mantiene una venta nocturna en su día y su mes;
  - es el de cada huso de Brasil;
  - sigue el cambio de horario de Santiago;
  - admite `+05:30` y `-03:30`;
  - no redondea el segundo;
  - rechaza un huso desconocido en lugar de usar UTC.
- **`shared/fiscal-clock.spec.ts`.** `dhEmi` en São Paulo y en Manaus cerca de la medianoche UTC de
  fin de mes.
- **`br/nfe-numeric-code.spec.ts`.** La generación:
  - rechaza los veinte valores que la regla enumera y el propio número;
  - vuelve a sacar cuando hace falta;
  - rellena con ceros;
  - informa un generador que no es aleatorio;
  - con el generador real, mil códigos son válidos.
- **`br/nfe.spec.ts`.**
  - `NFref` va entre `verProc` y el cierre de `ide`.
  - `dhEmi` usa el desfase de la empresa: −03:00 en São Paulo, −04:00 en Manaus.
  - Una venta de las 22:10 del 30 de junio lleva `2606` en la clave.
  - Un documento sin momento de emisión se rechaza.
  - Se rechazan cinco `cNF` prohibidos, cada uno con su regla.
  - `verProc` se declara, y se rechazan tres valores que no caben en él.
- **`regime-adapters.spec.ts`.**
  - Dos construcciones generan dos `cNF` válidos.
  - `restoreSealed` devuelve el documento sellado.
  - `dhEmi` es `2026-09-07T15:45:00-03:00`, y la clave lleva `2609` y `Virtex 1.4.0`.
  - Sin versión, o con una demasiado larga, se rechaza nombrando lo que falta.

**Limitaciones documentadas.**

- **La fecha de la factura y el día de emisión pueden diferir.** La NF-e se fecha con el momento en
  que se emitió, y la factura puede tener otra `issueDate`. Ninguna regla de emisión los alinea
  todavía en los mercados cuyo documento declara el momento: queda pendiente en F-53a.
- **La regla B09-20 no se comprueba.** La SEFAZ rechaza una NF-e normal cuyo `dhEmi` tiene más de
  30 días. Emitir en contingencia es del protocolo (F-53c).
- **Un `numeric_code` ya guardado en la configuración de una empresa brasileña quedaba sin lector.**
  Resuelto en F-62: cada campo de la configuración fiscal solo se guarda en el mercado que lo declara,
  y la migración borra esos códigos.

### Tercer bloque, primera parte: el catálogo de estados y municipios del IBGE

**Problema.** En `7eeb6cd0`, la NF-e nombraba un lugar por código IBGE (`cUF`, `cMun`, `cMunFG`) sin
que el producto tuviera el catálogo:

- **Las 27 UF se escribieron a mano** en `markets/br/profile.ts:8-36`, sin su código IBGE.
- **Ningún archivo de `markets/` tenía los municipios.** El código del municipio del emisor era un
  dato de la configuración que nadie comprobaba, y `xMun` salía de la ciudad escrita libremente
  (`nfe.builder.ts:223`).

**Corrección.**

- **La fuente oficial, tal como llegó.** `docs/fiscal/br-brasil/04-tabelas/IBGE-Localidades-Municipios-2027-01-02.json`
  y `…-Estados-2027-01-02.json` son las respuestas de la API de Localidades del IBGE, con sus filas
  TAB-03 y TAB-04 en el registro de control.
- **Un catálogo generado, no escrito.** `tools/markets/catalogues.mjs` genera
  `markets/br/profile/ibge-localities.json` con 27 UF y 5.571 municipios, y registra el hash de cada
  fuente. Rechaza, nombrando el problema:
  - un municipio cuyo código no empieza por el de su UF;
  - una UF que la lista de estados no tiene;
  - un código repetido o de otra longitud;
  - un nombre que no está en NFC o tiene espacios de más.

  Un municipio creado después de las microrregiones (Boa Esperança do Norte, 2025) toma su UF de su
  región inmediata. `npm run verify:market-catalogues` corre en CI y falla si el catálogo no es el
  que producen sus fuentes.
- **Una API del mercado.** `markets/br/profile/localities.ts` responde con la UF por sus dos letras y
  su código IBGE, el municipio por su código con su UF, y los municipios de una UF ordenados por
  nombre. Las UF del perfil del mercado salen del catálogo.

**Pruebas.**

- **`tools/markets/catalogues.test.mjs`.** Comprueba el orden por código y la UF de un municipio
  posterior a las microrregiones; nueve fuentes que se rechazan, cada una con su motivo; una fila por
  línea; el hash de cada fuente; y que una fuente que falta se informa.
- **`markets/br/profile/localities.spec.ts`.** Comprueba que:
  - el hash de cada fuente es el del archivo en disco;
  - hay 27 UF, y `sp` o `XX` no se adivinan;
  - São Paulo es `3550308` y Brasília `5300108`;
  - se encuentra un municipio de 2025;
  - São Paulo tiene 645 municipios ordenados por nombre, y el país 5.571;
  - las UF del perfil salen del catálogo.

### Tercer bloque, segunda parte: una regla de dirección por país en cada entrada

**Problema.** En `413dfd21`, una dirección eran cinco líneas de texto, y cada entrada las leía a su
manera:

- **La NF-e no tenía de dónde sacar las partes de la dirección.**
  - `nfe.builder.ts:221` escribe el bairro del emisor con su ciudad.
  - `:223` escribe `xMun` con la ciudad en texto libre.
  - No escribe `nro` en ninguna de las dos direcciones.
  - `:248` escribe la `UF` del destinatario tal como se tecleó.
- **El país de un cliente era cualquier texto.** `create-customer.dto.ts:153-155` solo exigía
  `IsString IsNotEmpty`. El documento adivinaba el país: `buyer-snapshot.ts:59` lo leía con
  `isoCountry()` (`:81`), que devuelve `null` para todo lo que no parezca un código. Además, la
  división de un cliente nunca se comprobaba contra las de su país.
- **La edición del perfil de la empresa solo comprobaba la división.**
  `organizations.service.ts:100-112` dejaba pasar el código postal, que el alta exige, y cualquier
  otra línea.
- **El alta descartaba una división ilegible.** `tenant-onboarding.service.ts:479` y `:605`
  guardaban `storedDivision(...)`, que devuelve `null` si el valor no es un código. Una división mal
  escrita se guardaba como «ninguna», sin avisar. Las pruebas lo ocultaban: el alta de prueba de
  `tenant-onboarding.service.spec.ts:616` enviaba `state: 'DN'`, que no es una provincia dominicana,
  y se aceptaba.

**Corrección.**

- **El modelo de dirección del mercado declara sus partes.** `MarketAddressModel` tiene ahora:
  - `parts`: número, complemento y barrio, cada uno con su palabra, su longitud y si la empresa debe
    darlo;
  - `locality.catalogue`: el catálogo de localidades de la autoridad, con la forma del código y la
    división de cada prefijo;
  - `streetMaxLength`.

  Brasil declara las tres partes con el límite de 60 caracteres de la NF-e, el municipio por el
  catálogo del IBGE (`IBGE_MUNICIPALITIES`) y la calle de hasta 60 caracteres.
- **Una sola regla.** `markets/queries/address.ts` (`storedAddress`) devuelve la dirección en la
  forma en que se guarda, o todos sus problemas, cada uno con su línea y su motivo. Nada se traduce
  ni se adivina:
  - el país debe ser un código ISO 3166-1;
  - una parte que el mercado no declara no se guarda;
  - la división debe ser uno de los códigos del mercado;
  - un municipio brasileño va por su código, dentro de la UF que indica la dirección; sin UF, se
    toma la del municipio;
  - el nombre del municipio es el del catálogo, y una ciudad en texto no se busca en el catálogo;
  - el código postal debe tener la forma del mercado.

  La dirección de la empresa emite sus documentos, así que en todo mercado debe dar la calle, la
  localidad y la división, y además las partes y el código postal que su mercado exige. La de un
  cliente puede quedar incompleta.
- **Todas las entradas la usan** (`shared/addresses/stored-address.ts`, `assertStoredAddress`):
  - el alta (`profile-registration.strategy.ts`), y la fila pendiente hasta el pago, que guarda la
    forma ya revisada;
  - la edición del perfil de la empresa, que revisa la dirección entera cuando cambia una línea;
  - el alta, la edición y la importación de clientes;
  - la API pública.

  Cada entrada rechaza con el mismo error, `addresses.refused`. El error nombra cada línea con la
  palabra de su mercado, traducida a la lengua del lector, y lleva cada problema para que el cliente
  marque el campo.
- **Columnas y restricciones en PostgreSQL** (`AddressesStateTheirParts1790204500000`):
  - `organizations`, `customers`, `invoices` (el comprador congelado) y `pending_registrations`
    ganan número, complemento, barrio y código de localidad.
  - `CHK_*_address_market` guarda una parte solo en el mercado que la declara. Guarda un código de
    localidad solo donde hay catálogo, con su forma y dentro de la división.
  - `CHK_*_division_coded` guarda como división solo uno de los códigos del mercado.
  - `CHK_customers_country_iso` exige que el país sea un código de dos letras.
  - Las expresiones son los literales de ese día. `shared/database/address-checks.ts` las genera
    desde el registro de mercados para las entidades.
- **El comprador se congela entero.** `buyer-snapshot.ts` copia las partes y el código, y el país
  del cliente pasa tal cual: la regla ya lo guarda como código. `isoCountry()` desaparece.
  `DocumentBuyer` lleva las partes a los constructores de documentos.
- **La migración.** Primero comprueba, sin tocar nada, los valores tal como se guardarán y los
  nombra tal como se escribieron. Si hay un país que no es un código o una división que no es de su
  mercado, se detiene nombrando cada fila. Si no hay ninguno, pasa a mayúsculas el país del cliente
  y la división de un mercado que codifica las suyas, solo cuando es el mismo código escrito de otra
  forma. La división de un país que no es mercado del producto se deja como está. El `down`
  devuelve las funciones del alta pendiente a como las dejó `PendingRegistrationNamesItsMarket1790203710000`.

**Pruebas.**

- **`markets/queries/address.spec.ts`:**
  - una dirección brasileña completa;
  - la UF que se toma del municipio, y dos lugares que no encajan;
  - un código que el IBGE no publica o que tiene otra forma;
  - una ciudad escrita sin código, y un nombre distinto del catálogo;
  - lo que se exige a la empresa y lo que no se exige a un cliente;
  - partes y códigos fuera de su mercado;
  - longitudes, la forma del CEP y un país que no es un código.
- **`addresses-by-market.integration.spec.ts`, en PostgreSQL.** Prueba los 19 mercados en las tres
  tablas:
  - cada parte;
  - cada una de las 428 divisiones, un nombre y un código en minúsculas;
  - el primer municipio de cada una de las 27 UF, dentro y fuera de su UF;
  - un código mal formado, sin división y con un prefijo inexistente;
  - un país que no es mercado.

  Cada prueba se deshace en un savepoint y comprueba que la rechaza la restricción esperada y no
  otra cosa. Control negativo: si se declara un barrio en la República Dominicana sin migración, la
  prueba falla en las tres tablas.
- **`addresses-state-their-parts.migration.spec.ts`:**
  - se detiene nombrando un país y una división tal como se escribieron, y no cambia nada;
  - normaliza `' br '`/`'sp'` y deja `Madrid` en texto;
  - instala las columnas, las restricciones y las funciones del alta pendiente;
  - el `down` lo devuelve todo como estaba.

  Esta prueba encontró un fallo real: el `UPDATE` que normaliza combinaba `AND … IS NULL OR (CASE …)`
  sin paréntesis, y pasaba a mayúsculas la división en texto de un país que no es mercado.
- **`customer-address.integration.spec.ts` (en la raíz de `app/`, como toda prueba que cruza módulos), como `virtex_app` con RLS:**
  - un cliente brasileño completo;
  - un municipio de otra UF, rechazado sin tocar la fila;
  - el cambio de país, que revisa de nuevo la dirección;
  - un país que no es un código, rechazado por el servicio y por la tabla.
- **`address-update.spec.ts` y `fiscal-profile-update.spec.ts`:** la edición del perfil de la
  empresa.
- **`registration-strategy.spec.ts`:** el alta.
- **`pending-registration-row-security.integration.spec.ts`:** la fila pendiente conserva las partes
  hasta el pago.

**Límites documentados.**

- **`customers.country` sigue admitiendo nulo.** Unas 25 suites insertan clientes sin país. Hacerlo
  obligatorio es L-17; mientras tanto, lo protegen la restricción ISO y la validación del DTO.
- **Sucursales.** Una sucursal tiene dirección propia pero no identificador fiscal, y el emisor de
  la NF-e es la empresa. La emisión por establecimiento queda fuera de este bloque.
- **Filiales.** Una filial se crea sin dirección y la da después en su perfil, bajo la misma regla.
  Un documento que necesita una línea de la dirección de su emisor se rechaza antes de numerarse
  (3c).
- **F-63.** `customer_addresses` no tiene servicio que la escriba ni la lea. Se retira o se
  implementa aparte (la `entrega` de la NF-e).
- **Los formularios del cliente** no pedían las partes ni el municipio, así que un alta brasileña
  desde la interfaz se rechazaba con `addresses.refused` en vez de guardarse incompleta. La tercera
  parte, a continuación, lo resuelve.

### Tercer bloque, tercera parte: un modelo de dirección por país, publicado y seguido por cada formulario

**Problema.** En `f0a4aea6` el servidor ya tenía una sola regla de dirección (`storedAddress`), pero
los formularios del cliente no la conocían:

- **Ningún formulario pedía las partes de la dirección.** En
  `step-configuration.html` (alta y «añadir empresa») y en `company-profile.page.html` solo hay
  controles para `address`, `city`, `state` y `postalCode` (`:84-134` y `:123-151`). Una empresa
  brasileña no podía dar el número, el bairro ni el municipio que la NF-e exige. El servidor la
  rechazaba con `addresses.refused` y la persona no tenía dónde corregirlo.
- **El formulario de clientes seguía el mercado de la empresa, no el país del cliente.**
  `customer-form.page.ts:166-177` calcula `divisions` y `locality` con
  `pack.countryCode === this.customerCountry() ? … : []`. Un cliente de una empresa dominicana con
  domicilio en São Paulo recibía líneas en texto libre: la UF como texto y una ciudad sin código.
  El servidor rechaza exactamente eso, porque Brasil nombra sus UF por código y sus municipios por
  el código del IBGE.
- **Dos formas de la misma información.** `localization.service.ts:280-282` traducía en el
  servidor las palabras de las líneas (`divisionLabel`, `localityLabel` y `postalCodeLabel`, como
  texto en la lengua de la petición). Para las mismas líneas, `public-country-pack.ts:88-92`
  enviaba `label` y `labelKey`. Cada formulario leía una de las dos.
- **El perfil de la empresa no validaba nada de su dirección.** `company-profile.page.ts:137-138`
  crea `state` y `postalCode` sin validadores, así que la regla solo se veía al guardar.
- **El alta comprobaba el código postal de otra forma que el servidor.** `company-form.ts:69-70`
  aplica `Validators.pattern` sobre el valor tal como se escribió. El servidor lo recorta y lo
  pasa a mayúsculas antes de compararlo (`address.ts:130`, `:222`). Un código canadiense en
  minúsculas se rechazaba en el cliente y se aceptaba en el servidor.

**Corrección.**

- **Un contrato compartido, `PublicAddressModel`**
  (`libs/shared/types/src/lib/contracts/address-model.contract.ts`), que compilan el servidor y el
  cliente. Por cada línea dice su palabra (texto de la autoridad y clave de catálogo), su longitud
  y si la empresa debe darla. Dice también si la localidad va por código, la lista de divisiones y
  la forma del código postal. `ADDRESS_PARTS` y los nombres de sus campos son las mismas
  constantes que declara el mercado (`markets/contracts/profile.ts` las reexporta).
- **El servidor lo construye desde el mercado** (`localization/fiscal/public-address-model.ts`) y
  lo publica en dos rutas públicas:
  - `GET /localization/countries/:countryCode/address-model` da el modelo de cualquier país ISO.
    Un país que no es mercado del producto recibe el modelo libre, sin nada obligatorio.
  - `GET /localization/countries/:countryCode/divisions/:division/localities` da los municipios de
    una división, ordenados en la lengua del mercado.

  Un país que no es un código, un país sin catálogo o una división ajena se rechazan con su propio
  error (`addresses.unknown_country`, `addresses.localities_not_coded`, `addresses.unknown_division`).
  La configuración del país (`CountryConfig.address`) es ahora este mismo modelo. El pack de la
  empresa ya no lleva `locality`: su único lector era el formulario de clientes, que ahora lee el
  modelo del país del cliente.
- **Una sola aplicación del modelo en el cliente** (`shared/components/address-lines`):
  - `applyAddressModel` pone en el formulario lo que el servidor exige a esa clase de titular
    (empresa o cliente): obligatoriedad, longitudes, y la forma del código postal comprobada como
    la comprueba el servidor (`postalCodeShape`).
  - Si el país no tiene una parte, la vacía y la marca como cambiada, para que no se envíe una línea
    que el nuevo país no tiene. Lo mismo hace con una división que ya no es del país.
  - `bindAddressLines` sigue el modelo y la división. Pide los municipios de la UF elegida, escribe
    en la ciudad el nombre del catálogo y vacía un municipio que no es de la nueva UF.
  - Si el modelo o la lista no se pueden leer, lo dice (`modelFailed`, `localitiesFailed`) en vez de
    dejar el campo vacío sin explicación.
  - `AddressModelService` guarda cada respuesta en caché y no guarda un error.
- **Los tres formularios lo usan:** el paso de configuración del alta (también «añadir empresa»), el
  perfil de la empresa y la ficha del cliente. La ficha del cliente sigue el país del cliente. Los
  tres muestran las partes del mercado, el selector de municipio donde la localidad va por código, y
  la ciudad en texto solo donde no lo va.

**Pruebas.**

- **`public-address-model.spec.ts`.** Para cada uno de los 19 mercados construye la dirección
  completa de una empresa a partir del modelo publicado y comprueba que `storedAddress` la acepta.
  Después quita cada línea que el modelo marca como obligatoria y comprueba que la regla la rechaza
  exactamente por esa línea y con `required`. La excepción es la división donde la localidad va por
  código, que la regla toma del municipio, y la prueba lo afirma. Quitar una línea que el modelo no
  exige se acepta, y a un cliente nunca se le exige nada. Así el modelo publicado pide exactamente
  lo que pide el servidor, ni más ni menos. También prueba:
  - Brasil, la República Dominicana, Chile y un país que no es mercado;
  - los 645 municipios de São Paulo, ordenados en pt-BR;
  - los tres rechazos.
- **`address-lines.spec.ts`:**
  - lo que se exige a una empresa brasileña y a un cliente;
  - el vaciado al cambiar de país;
  - el modelo libre;
  - el código postal en mayúsculas;
  - los municipios de la UF, el nombre escrito en la ciudad y el vaciado al cambiar de UF;
  - un municipio guardado que se conserva mientras carga su lista;
  - los dos avisos de fallo.
- **Los formularios:**
  - `step-configuration.spec.ts`, con el catálogo real en español: las palabras de Brasil, el
    selector de municipio, la petición por UF y el aviso de fallo;
  - `company-profile.spec.ts`: muestra lo guardado sin marcarlo como cambiado, envía el municipio
    con su nombre y no guarda sin el bairro;
  - `customer-form.spec.ts`: el cliente brasileño de una empresa dominicana, y el vaciado al cambiar
    de país.

**Dos controles que esta parte corrigió.**

- **El escáner de prosa contaba dobles de prueba.** `scan-typescript-prose.mjs` solo excluye los
  `.spec.ts` (`:60` en `f0a4aea6`). Contaba `src/testing/country.service.mock.ts`, que
  `tsconfig.app.json` excluye de la aplicación, y habría contado el doble nuevo del modelo, que
  lleva las palabras de la autoridad tal como las envía el servidor («Município»). Nadie lee ese
  texto. Ahora el escáner deja fuera los dobles de prueba: una carpeta `testing/`, un
  `*.testing.ts` y `test-setup.ts`. Esa exclusión vale solo mientras nada que se publica importe un
  doble, y el escáner lo comprueba: si un archivo de la aplicación importa uno, falla y nombra la
  importación. Control negativo: un archivo de `core/api` que importa
  `address-model.service.testing` hace fallar la verificación. La línea base baja de 30 a 27.
- **Dos sondas no compilaban desde 3b1.** `PendingApplicant` ganó las cuatro partes en `f0a4aea6`,
  pero `tools/verify/rls-runtime.ts:876` y `tools/verify/support/probe-signup.ts:12` seguían
  construyendo la forma anterior. Los verificadores corrían igual porque se ejecutan sin comprobar
  tipos. `typecheck:tools`, que forma parte de la puerta completa y no de la de un subcommit, lo
  encontró. Ahora las dos sondas declaran las cuatro partes.

**Límites documentados.**

- **Guardar el perfil exige la dirección completa del emisor.** Como el servidor juzga la dirección
  entera cuando cambia una línea, y el formulario exige lo mismo, una empresa no puede guardar un
  cambio de su dirección sin completarla. Una filial creada sin dirección tiene que completarla la
  primera vez que la edita. Así tiene que ser, porque el emisor de un documento necesita todas sus
  líneas.
- **La lista de municipios se pide por división.** En Brasil la mayor tiene 853 municipios. No se
  busca por texto: el selector nativo ya permite escribir para saltar a un nombre.

## F-62 · Un dato de la configuración fiscal se guardaba en cualquier mercado, y sobrevivía al régimen que dejaba de leerlo

**Problema.** Cada mercado declara lo que su régimen pide a la empresa (`settingsFields`), pero en
`fd581189` nadie lo hacía cumplir, salvo la resolución del SII:

- **El servicio guardaba lo que recibía.** `FiscalRegimeSettingsService.upsert` copiaba la petición a la
  fila (`fiscal-regime-settings.service.ts:92`, `Object.assign(row, rest)`). Solo la resolución del
  emisor comprobaba su mercado (`:105-111`). Una empresa chilena podía guardar códigos IBGE, y una
  peruana un código numérico del SRI.
- **La declaración no estaba tipada.** `settingsFields` era `readonly string[]`
  (`markets/contracts/einvoicing.ts:28`): un nombre mal escrito en un mercado compilaba y la pantalla
  no pedía nada.
- **Un dato retirado quedaba guardado.** Desde F-53a la NF-e genera su `cNF` para cada documento, y
  Brasil ya no declara `numericCode`. Los códigos ya guardados para empresas brasileñas seguían en
  `fiscal_regime_settings.numeric_code`, sin pantalla que los mostrara ni lector que los usara.
- **`inbound_authentication` no tenía mercado.** Solo el receptor de la DGII define el servicio de
  autenticación (`dgii-receptor-auth.service.ts`), pero cualquier empresa podía declarar que lo exige
  (`dto/fiscal-regime-settings.dto.ts:114`).
- **La base de datos solo protegía la resolución.** Lo hacía nombrando el país en la entidad
  (`fiscal-regime-settings.entity.ts:75`, `"country_code" = 'CL'`).

**Corrección.**

- **Lista cerrada.** `FISCAL_SETTINGS_FIELDS` y el tipo `FiscalSettingsField` (`markets/contracts`) son
  la lista de datos que un mercado puede declarar, y `settingsFields` tiene ese tipo.
  `SETTINGS_FIELD_COLUMNS` es un `Record` sobre esa lista: un dato nuevo sin columna no compila.
- **El receptor se declara aparte.** `MarketEInvoicing.inboundAuthentication` lo declara, y solo la
  República Dominicana lo hace. No va en `settingsFields`: para un mercado por certificado, un campo
  declarado ahí hace que la pantalla muestre un formulario vacío
  (`einvoicing-regime.page.html:35`).
- **Una regla, sin países.** `assertDeclaredByMarket` juzga la fila tal como se guardaría, así que
  nombra tanto un dato recibido ahora como uno que quedó de antes
  (`einvoicing.setting_not_in_market`, con el dato y el país). Reemplaza la comprobación propia de la
  resolución, que conserva el par y la fecha.
- **La base de datos lo comprueba.** `CHK_fiscal_regime_settings_market_fields` se construye con las
  mismas declaraciones (`marketFieldsCheck`), así que la entidad no nombra ningún país.
  `CHK_fiscal_regime_settings_issuer_resolution` conserva el par y el rango.
- **La migración `FiscalSettingsBelongToTheirMarket1790204400000`:**
  - borra el `numeric_code` de los mercados que no son Ecuador, el valor que F-53a retiró;
  - se detiene ante cualquier otro dato fuera de su mercado, nombrando la fila y la columna, porque es
    un valor que alguien escribió y solo esa persona sabe dónde va;
  - instala las dos restricciones;
  - con `down`, restaura la restricción anterior de la resolución. Los códigos brasileños borrados no
    vuelven: ninguna versión posterior a F-53a los lee.
- **Registro y migración no pueden divergir.** Un mercado que declara un dato nuevo necesita una
  migración nueva: la prueba en PostgreSQL de abajo falla mientras no exista.

**Pruebas.**

- **`fiscal-regime-settings.integration.spec.ts`, como el rol de la aplicación.** Comprueba que:
  - se rechaza un `numericCode` brasileño, con el dato y el país, y no se guarda nada;
  - se guardan los códigos IBGE de Brasil y los datos del SRI de Ecuador, y un `null` borra un dato;
  - una empresa dominicana puede exigir autenticación y una peruana no, aunque puede enviar `false`;
  - la resolución en una empresa peruana se rechaza con la clave genérica.
- **Comprobación en PostgreSQL de todos los mercados.** Para cada mercado que conoce el producto y cada
  dato, un `INSERT` en su propio `SAVEPOINT` se acepta si y solo si el mercado lo declara, y cuando se
  rechaza es esta restricción la que responde. La prueba compara con las declaraciones de los mercados,
  no con la expresión de la entidad. Para comprobar que detecta una divergencia, volví a declarar
  `numericCode` en Brasil temporalmente: la prueba falló con «BR numericCode: declared true, stored
  false».
- **`fiscal-settings-belong-to-their-market.migration.spec.ts`, en una base migrada hasta justo antes.**
  Comprueba que:
  - la migración se detiene ante una fila chilena con `state_code`, la nombra y no cambia nada;
  - luego borra el código brasileño, conserva el ecuatoriano e instala las restricciones, que rechazan
    la resolución y la autenticación fuera de su mercado, y la restricción del par sigue respondiendo;
  - `down` vuelve a la restricción anterior.
- **`check:schema-drift`** no encuentra diferencias entre las entidades y las migraciones.
