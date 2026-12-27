# 02. Registro de correcciones

De cada hallazgo corregido: qué se pensó antes de tocarlo (las cuatro preguntas del [README](README.md)), qué cambió, qué lo demuestra y qué impide que vuelva.

## FU-08 · La regla de la contraseña

**Antes de corregir**
- *¿Desaparece la copia?* Sí. Mantener las dos expresiones «sincronizadas» era lo que ya se había intentado, con un comentario. Se descartó también que el cliente pidiera la regla por la red (`GET /auth/password-policy` ya existía y nadie la llamaba): la pantalla de alta tendría que esperar una respuesta para decir «al menos 12 caracteres».
- *¿Quién es el dueño?* `libs/shared/util-auth/src/lib/password-policy.ts`, que usan la API y el cliente: una lista de requisitos, cada uno con su nombre y su comprobación.
- *¿Qué impide que vuelva?* El compilador, porque el medidor pinta la lista y no una propia, y una prueba que recorre todos los cuerpos de petición.
- *¿Se puede desplegar sin parar?* Sí. No hay base de datos, y una contraseña ya guardada no se vuelve a comprobar: quien entró por invitación con 8 caracteres sigue entrando.

**Qué cambió**
- La API declara dos reglas y nada más: `@IsNewPassword()` donde se elige una contraseña y `@IsGivenPassword()` donde se escribe la que ya se tiene (solo limita el largo, para que una regla nueva no deje a nadie fuera).
- **La invitación exige lo mismo que el alta.** Aceptaba 8 caracteres.
- `_` cuenta como símbolo, y una letra es una letra en cualquier alfabeto (`Ñ`, `ç`).
- El medidor ya no dice «Fuerte» mientras falte un requisito.
- La recuperación enseñaba la clave del catálogo en vez de la frase del error.
- Se retiran `auth/dto/password-policy.ts` y `GET /auth/password-policy`.

**Prueba**

La misma contraseña del hallazgo, `Contrasena_larga`:

![El medidor y el formulario coinciden](capturas/fuv-contrasena-corregida.png)

La invitación, con la API en marcha y un token inventado:

| Contraseña | Antes | Ahora |
|---|---|---|
| 8 caracteres | pasaba la regla | 400, `validation.password.new`, mínimo 12 |
| 16 caracteres | — | 401, invitación no válida: pasó la regla y falló el token |

**Control.** `password-policy.spec.ts` (todos los caracteres imprimibles, el mismo veredicto), `password-strength.component.spec.ts` (el medidor nunca dice «Fuerte» con un requisito pendiente) y `password-fields.spec.ts`: lee cada `*.dto.ts`, y un campo de contraseña con una regla propia, o uno nuevo que nadie declaró, rompe la prueba.

## FU-31 · Quién tiene un permiso

**Al ir a corregirlo apareció más.** La auditoría citaba cuatro consultas. La regla «este rol cuenta en esta empresa» estaba escrita en unos quince sitios, y otros tres respondían distinto:

| Dónde | Qué hacía |
|---|---|
| `saas/listeners/billing-notifications.listener.ts:100` | Avisaba del cobro y del límite del plan también a quien está suspendido |
| `organizations/organizations.service.ts:248` | Al vincular una filial, decidía quién la administra por el **nombre** del rol |
| `procurement/own-document.rule.ts:34` | Contaba como compañero a quien está suspendido: si es el único, nadie puede aprobar tu documento |

**Antes de corregir**
- *¿Desaparece la copia?* Añadir el filtro que faltaba en dos consultas habría sido un parche: seguían siendo quince sitios. Ahora la regla está una vez, en sus tres formas (SQL, consulta del ORM y en memoria).
- *¿Quién es el dueño?* `roles/contracts`: `role-scope.contract.ts` dice qué rol cuenta y `member-access.contract.ts`, quién trabaja en la empresa, qué puede hacer y quién la administra.
- *¿Qué impide que vuelva?* `verify:role-scope`. Sobre el código anterior señala 38 líneas; ahora, ninguna.
- *¿Se puede desplegar sin parar?* Sí: son lecturas.

**Qué cambió**
- Flujos, avisos, facturación del plan, usuarios, invitaciones, sesión, suplantación, filiales y aprobaciones de compras preguntan al mismo sitio. Se retira `notifications/recipients.ts`.
- Un administrador es quien puede gestionar a las personas y los roles, se llame como se llame su rol. Para vincular una filial hace falta además poder cambiar los ajustes de esa empresa, que es lo que la ruta pide en la que la recibe.
- Un rol leído sin su empresa lanza un error, en vez de contar como de plataforma. Eso destapó tres pruebas que fabricaban roles sin empresa.
- El aviso de un flujo que falla llegaba como mucho a 50 personas sin decirlo; ya no tiene tope.
- Un paso de aprobación solo puede nombrar un rol de la propia empresa. La regla de las políticas admitía también los de plataforma y el motor que las ejecuta los rechazaba.

**Prueba.** `member-access.contract.spec.ts` y `workflow-directory.service.spec.ts`, contra la base, con cinco personas: quien vende en A y administra B no decide nada en A; quien está suspendido o bloqueado no cuenta; quien suma los dos permisos con dos roles es administrador; el motor de flujos da la misma respuesta. `subsidiary-link.spec.ts`: un rol llamado ADMINISTRATOR que solo mira facturas ya no puede entregar la empresa.

**Control.** `verify:role-scope`, dentro de `verify:security`.
