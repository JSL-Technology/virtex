# Cambiar el secreto de cifrado (`ENCRYPTION_SECRET`)

Para quien opera el despliegue. Resuelve los hallazgos FU-38 y FU-40 de la [auditoría de fuente única de verdad](../auditorias/2026-12-27-auditoria-fuente-unica-de-verdad/README.md). La clave de los certificados de firma es otra y tiene [su propia guía](rotacion-clave-certificados-firma.md).

## 1. Qué cifra

| Dato | Columnas |
|---|---|
| Documentos de identidad y cuentas bancarias de empleados y proveedores | `employees.identity_document`, `employees.bank_account_number`, `supplier_bank_accounts.account_number` |
| Secretos con los que se firman los webhooks de cada empresa | `webhook_endpoints.secret`, `previous_secret` |
| Segundos factores | `user_security.two_factor_secret`, `pending_two_factor_secret` |
| Credenciales de proveedores de identidad y de la autoridad fiscal | `identity_providers.client_secret_encrypted`, `fiscal_regime_settings.credential_ciphertext` |
| Dirección IP de cada sesión | `refresh_tokens.encrypted_ip` |

La lista sale de las entidades (`common/security/sealed-columns.ts`). Una prueba falla si aparece una columna cifrada que no está en ella (`resealing.integration.spec.ts`).

De este secreto dependen otras tres cosas:

- **La huella del documento de un empleado** (`identity_document_hash`), que impide registrar dos veces a la misma persona. Se vuelve a calcular con lo demás.
- **Los enlaces firmados a archivos.** Los que estén abiertos caducan al cambiarlo; la página pide otros al recargar.
- **Las huellas de personas en los registros.** Lo registrado antes se busca con el secreto anterior (apartado 5).

## 2. Cambiarlo

1. Genera el nuevo: `openssl rand -hex 32`.
2. Configura los dos y despliega:

   ```
   ENCRYPTION_SECRET=<secreto nuevo>
   ENCRYPTION_SECRET_PREVIOUS=<secreto anterior>
   ```

   Lo nuevo se cifra con el nuevo, y lo anterior se sigue leyendo.
3. Espera a la pasada de las 04:41. `ResealingService` recorre las empresas y vuelve a cifrar todo lo que esté con el anterior. Solo escribe una fila si sigue teniendo lo que leyó: lo que alguien cambió mientras tanto no se toca. Si no puede esperar: `npm run ops:reseal`, con la configuración del despliegue.
4. Mira el registro de esa pasada (`event: resealed`):
   - «`ENCRYPTION_SECRET_PREVIOUS` is no longer needed»: sigue.
   - «is still needed»: hay filas que no se pudieron cambiar (`failed`, cada una con su propia línea `reseal_failed`: tabla, columna e id) o empresas que no se visitaron (`notVisited`, porque no están en servicio). Resuélvelo antes de seguir.
5. Quita `ENCRYPTION_SECRET_PREVIOUS`, despliega y destruye el anterior. **Guarda una copia mientras conserves copias de seguridad de antes del cambio:** al restaurar una, sus datos están con el secreto de entonces.

`AUTH_SALT` no se cambia nunca: interviene en las claves de los segundos factores y las credenciales, y no hay «salt anterior».

> **Despliegue por réplicas.** La versión nueva y la vieja del *programa* se leen entre sí. Con dos *secretos* no pasa: una réplica que todavía tiene solo el anterior no abre lo que cifró una que ya tiene el nuevo. Dura lo que tarda el despliegue. Para que no pase nada, hazlo en dos: primero despliega con `ENCRYPTION_SECRET` = anterior y `ENCRYPTION_SECRET_PREVIOUS` = nuevo, y después intercámbialos. En el primero todas aprenden a leer con el nuevo y ninguna cifra con él.

## 3. En AWS (`deploy/terraform`)

El grupo `encryption` de Secrets Manager lo genera `foundation` una vez, y **no se cambia subiendo un número**: se perdería el valor anterior.

1. Escribe el valor anterior en el secreto `provided`, con el nombre `ENCRYPTION_SECRET_PREVIOUS`, y añade ese nombre a `extra_secrets` de `services`.
2. **Protege la versión que creó Terraform**, solo la primera vez:

   ```bash
   aws secretsmanager list-secret-version-ids --secret-id <nombre>/encryption
   aws secretsmanager update-secret-version-stage --secret-id <nombre>/encryption --version-stage terraform --move-to-version-id <la que existe>
   ```

   Terraform vuelve a escribir ese secreto, con valores inventados, si su versión deja de existir. AWS puede borrar una versión que se queda sin etiquetas ([ListSecretVersionIds](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_ListSecretVersionIds.html)), y al segundo cambio esa se quedaría sin ninguna.
3. Escribe en el secreto `encryption` una versión nueva con el `ENCRYPTION_SECRET` nuevo y **el mismo `AUTH_SALT`**. Mientras exista la versión de Terraform y no cambie su número, Terraform no la toca (`secret_version.go` del proveedor, 6.75).
4. Aplica `services` en las dos regiones y sigue desde el paso 3 del apartado anterior. La pasada nocturna corre dentro de la API: no hace falta lanzar nada.
5. Al terminar, quita el nombre de `extra_secrets`, aplica, y bórralo de `provided`.

## 4. Si se filtró

Hay que cambiarlo igual y sin esperar a la noche. Pero volver a cifrar no protege lo que ya salió: quien tenga el secreto **y** una copia de la base puede leerla. Trata como expuesto lo del apartado 1, y según el alcance:

- cambia las credenciales de los proveedores de identidad, de la autoridad y de los webhooks, que son las que dan entrada;
- pide a las personas que configuren de nuevo su segundo factor;
- valora con asesoría legal la obligación de avisar (*verificar con abogado local*).

## 5. Buscar a una persona en los registros

En los registros no hay correos, teléfonos ni direcciones IP: hay una huella de 16 caracteres, la misma en todas partes. Para saber cuál es la de alguien, el valor se escribe en la entrada, no como argumento, porque los argumentos quedan en el historial:

```bash
read -r QUIEN && printf %s "$QUIEN" | npm run -s ops:fingerprint
```

Sin el secreto no se puede ir de una huella a una persona probando valores; por eso la orden se ejecuta con la configuración del despliegue.

## 6. Cómo se verificó

- `resealing.integration.spec.ts`, contra PostgreSQL:
  - cambiar el secreto, seguir leyendo todo, volver a cifrarlo y retirar el anterior;
  - una fila que ninguna clave abre se cuenta, se registra y no se toca;
  - un valor que alguien reemplazó durante la pasada no se sobrescribe;
  - una persona no se registra dos veces mientras su documento sigue con la clave anterior;
  - lo que se guardó sin cifrar antes de que la columna lo estuviera queda cifrado.
- `sealed-values.spec.ts`: las formas anteriores, lo alterado y lo recortado, y que la versión anterior del programa lee lo que escribe esta.
