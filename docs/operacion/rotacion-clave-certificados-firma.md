# Rotación de la clave que cifra los certificados de firma

Esta guía resuelve el hallazgo **A-06** de la auditoría del 13-dic-2026 (`docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD/INFORME.md`). Es para quien opera el despliegue.

## 1. Qué se cifra y con qué

El vault (`einvoicing/services/certificate-vault.service.ts`) cifra en reposo, con AES-256-GCM:

- `signing_certificates.encrypted_pfx` y `encrypted_password`: el PKCS#12 de cada empresa y su contraseña.
- `fiscal_document_ranges.encrypted_secret`: el CAF chileno, la clave técnica colombiana y secretos similares de cada rango.

Lo hace con el **llavero de claves de firma** (`einvoicing/services/signing-keyring.ts`):

| Variable | Papel |
|---|---|
| `SIGNING_CERT_ENCRYPTION_KEY` (+ `SIGNING_CERT_ENCRYPTION_KEY_ID`, por omisión `local-1`) | Secreto local de al menos 16 caracteres. Es la clave activa si no hay KMS. |
| `SIGNING_CERT_KMS_KEY` (+ `SIGNING_CERT_KMS_KEY_ID`, por omisión `kms-1`, y `SIGNING_CERT_KMS_REGION`) | Clave de AWS KMS (ARN o alias). Si está configurada, es la activa. Cada registro recibe su propia clave de datos (`GenerateDataKey`); el certificado nunca viaja a KMS. |
| `SIGNING_CERT_RETIRED_KEYS` | JSON `{"<id>": "<secreto>"}` o `{"<id>": {"kms": "<arn>"}}`. Estas claves solo descifran. |

**Formato de cada registro:**

- Cada registro cifrado lleva el id de su clave: `v3:<id>:…`. La columna `encryption_key_id` repite ese id.
- El id va ligado al cifrado como dato autenticado: un registro no se puede «reetiquetar» con otra clave.
- Los registros anteriores al llavero (`v2:…`, con `encryption_key_id` nulo) se siguen abriendo con los secretos locales del llavero.

**Errores de configuración:**

- Si el llavero está mal configurado (ids repetidos, un secreto corto o claves retiradas sin una activa), la API no arranca y el log dice qué variable falla.
- Un registro cuya clave ya no está en el llavero se rechaza con `einvoicing.certificate.sealed_with_unknown_key`, que indica el id de la clave que falta.

> **Regla:** un id ya usado no se reutiliza para otro secreto. Una clave sale de la configuración solo cuando ningún registro la usa (apartado 3).

## 2. La rotación

`SigningKeyRotationService` se ejecuta cada noche a las 04:23. Corre en una sola réplica (`@ExclusiveJob`) y recorre las empresas una por una.

1. Busca las filas cuyo `encryption_key_id` no es el de la clave activa, incluidas las nulas (`v2`).
2. Las abre y las vuelve a cifrar con la clave activa.
3. Escribe la fila solo si sigue teniendo el texto cifrado que leyó. Si alguien subió un certificado nuevo mientras tanto, la fila no se toca.

Si una fila no se puede abrir porque su clave ya no está en el llavero, se cuenta, queda en el log con su id y se deja como está.

### Rotar un secreto local

1. Genera el secreto nuevo. Por ejemplo: `openssl rand -base64 48`.
2. Configura las variables:
   ```
   SIGNING_CERT_ENCRYPTION_KEY=<secreto nuevo>
   SIGNING_CERT_ENCRYPTION_KEY_ID=local-2027
   SIGNING_CERT_RETIRED_KEYS={"local-1":"<secreto anterior>"}
   ```
3. Despliega. Lo nuevo se cifra con `local-2027` y lo anterior se sigue abriendo.
4. Tras la siguiente pasada nocturna, comprueba que no queda nada con la clave anterior (apartado 3).
5. Quita la clave anterior de `SIGNING_CERT_RETIRED_KEYS` y destrúyela.

### Pasar a KMS

1. Crea una clave simétrica en KMS. Su política debe permitir `kms:GenerateDataKey` y `kms:Decrypt` al rol de la API, con el contexto de cifrado `purpose=signing-material-at-rest`.
2. Configura `SIGNING_CERT_KMS_KEY=<arn o alias>` y, si quieres, `SIGNING_CERT_KMS_KEY_ID=kms-2027`. Deja `SIGNING_CERT_ENCRYPTION_KEY` como está: abre lo que cifró antes.
3. Después de la pasada nocturna y de comprobar el apartado 3, puedes mover el secreto local a `SIGNING_CERT_RETIRED_KEYS` y, más adelante, quitarlo.

La compromisión de una clave se resuelve igual: se rota de inmediato. Lo cifrado con la clave comprometida pasa a la nueva en la siguiente pasada. Si no se puede esperar hasta la noche, ejecuta la pasada a mano con `npm run ops:rotate-signing-keys`, usando la configuración del despliegue. Termina con código 1 si alguna fila no se pudo abrir.

## 3. ¿Puedo retirar una clave?

Puedes retirarla cuando esta consulta devuelve 0:

```sql
SELECT 'certificados' AS tabla, count(*) FROM signing_certificates
 WHERE encryption_key_id IS DISTINCT FROM '<id activo>'
UNION ALL
SELECT 'rangos', count(*) FROM fiscal_document_ranges
 WHERE encrypted_secret IS NOT NULL AND encryption_key_id IS DISTINCT FROM '<id activo>';
```

Ejecútala con un rol que vea todas las empresas. Desde el código, la misma comprobación por empresa es `SigningKeyRotationService.pending(organizationId)`.

## 4. Cómo se verificó

- `certificate-vault.spec.ts`:
  - el formato `v3` con su id;
  - las claves retiradas;
  - el «reetiquetado» rechazado;
  - la lectura de `v2`;
  - KMS con una clave de datos por registro y un solo `Decrypt` por registro;
  - las configuraciones inválidas.
- `signing-key-rotation.integration.spec.ts`, contra PostgreSQL:
  - lo cifrado con la clave retirada y lo `v2` pasa a la activa, y se abre sin la clave retirada;
  - lo que ya estaba en la activa no se reescribe;
  - una fila sin clave se deja intacta;
  - un certificado reemplazado durante la rotación no se sobrescribe.
