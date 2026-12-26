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
