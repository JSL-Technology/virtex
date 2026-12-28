# Infraestructura en AWS

Lo que hace falta para dar servicio en AWS, en dos regiones, con el diseño de [ADR-0011](../../docs/arquitectura/adr/0011-infraestructura-celdas.md) y [ADR-0020](../../docs/arquitectura/adr/0020-aws-proveedor-cloud.md).

> **Nunca se ha aplicado en una cuenta de AWS.** Sus pruebas simulan AWS (§9). La primera vez que se aplique, hazlo en una cuenta que no sea la de producción.

## 1. Qué hay

| Pila | Qué crea | Cuándo se aplica |
|---|---|---|
| `bootstrap` | El bucket que guarda el estado de las demás | Una vez |
| `foundation` | Lo que tiene datos o cambia poco, en las dos regiones: red, claves, secretos, PostgreSQL y su réplica, archivos, copias, imágenes, permisos, avisos | Al empezar, y cuando cambie |
| `services` | Lo que atiende en **una** región: balanceador, API, web, motor de previsiones, Redis, alarmas | Una vez por región, y en cada versión |
| `edge` | Un solo nombre para las dos regiones: CloudFront, cortafuegos, y a qué región lleva | Al empezar, y cuando cambie |

```
navegador, caja, DGII ─▶ CloudFront + WAF ─▶ origin.<dominio> ─┬─▶ región principal:    balanceador ─▶ API, web ─▶ PostgreSQL, Redis, S3
                                                               └─▶ región de recuperación: lo mismo, parado, con una réplica de los datos
```

- El estado y las copias se guardan en la región de recuperación: hacen falta el día que se pierde la principal.
- Los secretos generados no quedan en el estado. La excepción es la palabra con la que CloudFront se identifica ante el balanceador (`foundation/secrets.tf`).
- A la base y a Redis solo llegan la API y el motor. No hay forma de conectarse a ellos desde fuera: se trabaja con tareas de la imagen de migraciones (§4).

## 2. Qué necesitas antes

- Una cuenta de AWS para producción y, mejor, otra para una copia aislada de los respaldos.
- La zona del dominio en Route 53.
- Terraform 1.11 o posterior, la CLI de AWS y `cosign`.
- Una versión publicada (`docs/operacion/releases-y-reversion.md`), con su `WEB_API_URL` igual a `https://<dominio>/api/v1`.
- El archivo de autoridades de certificación que acepta la DGII (`docs/operacion/almacen-ca-firma-RD.md`).

Guarda los valores en archivos `*.tfvars`, que Git ignora. Ninguno contiene un secreto.

## 3. La primera vez

1. **El estado.** Aplica `bootstrap` con su estado en tu máquina, y después llévalo al bucket que creó:

   ```bash
   terraform -chdir=bootstrap init
   terraform -chdir=bootstrap apply -var bucket=<nombre único>
   terraform -chdir=bootstrap output -json backend
   ```

   Crea `backend.hcl` con esos tres valores (`bucket`, `region`, `kms_key_id`). Crea también `bootstrap/backend.tf`, con `terraform { backend "s3" { key = "bootstrap.tfstate" } }`, y ejecuta `terraform -chdir=bootstrap init -migrate-state -backend-config=../backend.hcl`.

2. **La base.** Escribe `foundation/terraform.tfvars` con `domain`, `zone_id` y `alert_emails` como mínimo (`foundation/variables.tf` explica el resto):

   ```bash
   terraform -chdir=foundation init -backend-config=../backend.hcl
   terraform -chdir=foundation apply
   ```

   Cada dirección de `alert_emails` recibe un correo por región y debe confirmarlo.

3. **Los secretos de terceros.** Terraform crea `<nombre>/provided` vacío. Escribe en él un JSON con estas claves, desde la consola o con `aws secretsmanager put-secret-value --secret-string file://…`, y borra después el archivo:

   | Clave | De dónde sale |
   |---|---|
   | `MAIL_USER`, `MAIL_PASSWORD` | Proveedor de correo (SMTP) |
   | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Proveedor de pagos |
   | `RECAPTCHA_V3_SECRET_KEY` | reCAPTCHA, la pareja de la clave pública de la web |

   Si usas `extra_secrets`, sus claves van también aquí.

4. **La primera versión**, con los pasos de §4 en la región principal.
5. **La región de recuperación.** Aplica `services` en ella con `serving = false`.
6. **El borde.** Necesita las dos regiones aplicadas:

   ```bash
   terraform -chdir=edge init -backend-config=../backend.hcl
   terraform -chdir=edge apply
   ```

7. **Compruébalo:** entra en `https://<dominio>`, emite un documento en el ambiente de pruebas de la DGII, y lee en `/api/v1/health/ready` que la API está lista.
8. **La inmutabilidad de las copias.** Cuando estés conforme con los plazos de `backup`, pon `lock_after_days`. A los días que indiques, nadie podrá acortarlos ni borrar una copia antes de tiempo, tampoco AWS.

## 4. Desplegar una versión

`services` es la misma pila para las dos regiones, con un estado para cada una. Usa un directorio de trabajo por región: `export TF_DATA_DIR=.terraform-us-east-1`.

1. **Copia las imágenes** de GHCR al registro de la cuenta (salida `registry` de `foundation`). `cosign copy` conserva el digest y la firma. Comprueba antes la firma, como dice `docs/operacion/despliegue-y-monitoreo.md`:

   ```bash
   cosign copy ghcr.io/jsl-technology/virtex-api@sha256:… <registry>/api:<versión>
   ```

   Son cinco: `api`, `api-migrate`, `web`, `ai-engine` y `antivirus`. Las de la otra región se copian solas.

2. **Escribe sus digests** en `services/<región>.tfvars`, junto con `region`, `serving`, `state`, `mail`, `stripe_prices` y `signing_trust_bundle`. Cada región usa las imágenes de su propio registro, para no depender de la otra.

3. **Migra la base**, solo en la región que sirve:

   ```bash
   terraform -chdir=services init -backend-config=../backend.hcl -backend-config=key=services-<región>.tfstate
   terraform -chdir=services apply -var-file=<región>.tfvars -target='aws_ecs_task_definition.this["migrate"]'
   ```

   Ejecuta el comando de la salida `migrate` y espera a que la tarea termine con código 0 (`aws ecs wait tasks-stopped`, y su registro en `/<nombre>/migrate`). En la primera instalación, aplica antes la pila entera con `serving = false`.

4. **Despliega:** `terraform -chdir=services apply -var-file=<región>.tfvars`. Cada réplica nueva entra antes de que salga la anterior. Si la versión no arranca, ECS vuelve solo a la anterior: comprueba cuál corre en Configuración o en la métrica `virtex_build_info`.

5. **Aplica la misma versión en la región de recuperación**, con `serving = false`. Si se olvida, el día del desastre arrancaría una versión vieja.

**Volver atrás** es desplegar los digests anteriores. No se revierte el esquema (`docs/operacion/releases-y-reversion.md`).

**Otro comando de la imagen de migraciones** (`db:after-recovery`, `db:role-passwords`): el de la salida `migrate`, con

```bash
--overrides '{"containerOverrides":[{"name":"migrate","command":["npm","run","db:role-passwords"]}]}'
```

## 5. Cambiar un secreto

| Grupo | Cómo | Qué pasa |
|---|---|---|
| `sessions` | Sube su número en `secret_versions` de `foundation`, aplica `foundation` y luego `services` en las dos regiones | Todos vuelven a iniciar sesión |
| `platform` (Redis y métricas) | Igual | Redis acepta la contraseña anterior y la nueva hasta que terminan las réplicas viejas |
| `database` | Igual, y **entre `foundation` y `services`** ejecuta `db:role-passwords` (§4) | Desde ese momento, y hasta que entran las réplicas nuevas, las viejas conservan sus conexiones pero no abren otras. Hazlo en una hora tranquila |
| `provided` | Escríbelo en Secrets Manager. Después: `aws ecs update-service --cluster <nombre> --service api --force-new-deployment` | Nada más |
| `encryption` | A mano, como dice `docs/operacion/rotacion-del-secreto-de-cifrado.md`: el valor anterior tiene que quedar puesto hasta que nada dependa de él. Nunca subiendo un número, que lo perdería | Los enlaces a archivos que estén abiertos caducan |
| Claves de KMS | AWS las rota cada año sin cambiar su nombre | Nada |
| La palabra de CloudFront | `terraform -chdir=foundation apply -replace=random_password.origin`, y enseguida `services` y `edge` | Mientras tanto, la web responde 404 |

## 6. Se perdió la región principal

El procedimiento es el de `docs/operacion/recuperacion-ante-desastres.md`. Estos son sus pasos en AWS, con `R` como región de recuperación:

1. **Para lo que quede en la principal**, si responde: `terraform -chdir=services apply -var-file=<principal>.tfvars -var serving=false`. Si no responde, sigue: la réplica promovida ya no recibe nada de ella.
2. **Anota hasta dónde llegó la réplica**, que es `--restored-to`: la hora actual menos la métrica `ReplicaLag` de `<nombre>-recovery`.
3. **Promueve la réplica.** Con la CLI, y no con Terraform, que necesitaría a la región caída:

   ```bash
   aws rds promote-read-replica --region R --db-instance-identifier <nombre>-recovery --backup-retention-period 35
   aws rds wait db-instance-available --region R --db-instance-identifier <nombre>-recovery
   aws rds modify-db-instance --region R --db-instance-identifier <nombre>-recovery --multi-az --apply-immediately
   ```

   Anota `database.recovery_multi_az = true` en `foundation/terraform.tfvars`, o la siguiente aplicación lo desharía.

4. **Aparta los números fiscales** que pudieron salir en los minutos perdidos. Es obligatorio: ejecuta `db:after-recovery` (§4), con `--restored-to` y `--lost-until`.
5. **Arranca:** `terraform -chdir=services apply -var-file=R.tfvars -var serving=true`. En cuanto la API está lista, el nombre lleva a ella: Route 53 lo pregunta cada 30 segundos y necesita 3 respuestas iguales. No hay que tocar `edge`.
6. **Avisa** a las empresas y levanta el acta.

La principal no vuelve a atender aunque se recupere: mientras la de recuperación esté lista, el nombre lleva a ella. No la arranques con `serving = true`: escribiría en otra base.

**Volver a la región principal** es una migración planificada, no un paso de este procedimiento. La base de la principal quedó atrás: hay que crear una réplica nueva desde la de recuperación, importarla en el estado de `foundation`, y repetir los pasos 1 a 5 en sentido contrario, sin pérdida porque se para antes de promover.

## 7. Se borraron o se cambiaron datos por error

1. Para la API: `serving = false`.
2. Restaura en una instancia nueva hasta un instante antes, con la red, el grupo de seguridad y el grupo de parámetros de la actual:

   ```bash
   aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier <nombre> --target-db-instance-identifier <nombre>-restored --restore-time 2026-12-23T14:00:00Z --db-subnet-group-name … --vpc-security-group-ids … --db-parameter-group-name … --multi-az --deletion-protection
   ```

3. Ejecuta `db:after-recovery` y arranca, las dos cosas con `-var database_host=<dirección de la nueva>`.
4. Con el servicio en marcha, importa la instancia nueva en `foundation` en lugar de la anterior y crea de nuevo la réplica.

## 8. Qué cuesta tener la región de recuperación

Lo que está siempre encendido en ella: la réplica de PostgreSQL, Redis, el balanceador, las salidas a internet y las copias. No corre ningún contenedor.

- `database.recovery_instance_class` puede ser menor que la principal. El día que se use, hay que ampliarla.
- `database.recovery_multi_az = true` la hace esperar con su propia instancia de respaldo, por el doble de precio. Sin ella, el paso 3 de §6 la añade.
- Calcula el coste con la calculadora de AWS para tus tamaños: aquí no se da una cifra porque no se ha comprobado con una factura.

## 9. Cómo se comprueba

CI (`ci.yml`, trabajo `infrastructure`) ejecuta en cada cambio:

| Qué | Con qué |
|---|---|
| Formato y tipos | `terraform fmt -check`, `terraform validate` |
| Lo que debe seguir siendo cierto: cifrado, copias, aislamiento, nadie entra sino por CloudFront, nada corre donde la base es una réplica | `terraform test` en `foundation`, `services` y `edge`, con AWS simulado |
| Que la API arrancaría con lo que recibe | `npm run verify:infrastructure-environment` |
| Errores de configuración conocidos | `checkov`. Cada excepción lleva su motivo junto al recurso |
| Reglas de alerta | `promtool test rules` |

**Sin comprobar hasta aplicarlo en AWS:** los permisos de IAM y de las claves en uso real, los límites de la cuenta, los certificados, el cambio de región por nombre, los tiempos y el coste.
