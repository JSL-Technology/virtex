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
