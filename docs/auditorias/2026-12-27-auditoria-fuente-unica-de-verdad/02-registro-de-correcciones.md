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
