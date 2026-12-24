# Despliegue y monitoreo

## Imágenes

| Imagen | Dockerfile | Destino | Uso |
|---|---|---|---|
| `virtex-api` | `apps/backend/api/Dockerfile` | `runtime` | API NestJS (Chromium incluido para PDF), usuario `node`, `HEALTHCHECK` en `/api/v1/health/live` |
| `virtex-api-migrate` | `apps/backend/api/Dockerfile` | `migrate` | Job previo al despliegue: `npm run migration:run` |
| `virtex-web` | `apps/core/client-web/Dockerfile` | — | nginx sin privilegios (puerto 8080): ERP en `/`, POS en `/pos/`, `/healthz` |
| `virtex-ai-engine` | `apps/ai-engine/Dockerfile` | `runtime` | Motor de previsiones y anomalías (Python). No abre ningún puerto: toma su trabajo de Redis |
| `virtex-antivirus` | `deploy/antivirus/Dockerfile` | — | ClamAV con la configuración de [DEPLOYMENT §4d](../DEPLOYMENT.md): juzga cada archivo que se sube. Puerto 3310, solo para la API. Termina cuando termina `clamd` |

- CI (`ci.yml`) construye las cinco en cada cambio, sin publicarlas.
- `release.yml` las publica en GHCR al empujar una etiqueta `v*`. Cada imagen lleva:
  - etiquetas de versión y de commit;
  - procedencia SLSA y un SBOM;
  - firma *keyless* de cosign.

  Verificación de la firma:
  `cosign verify ghcr.io/jsl-technology/virtex-api:<v> --certificate-identity-regexp 'https://github.com/JSL-Technology/virtex/.github/workflows/release.yml@.*' --certificate-oidc-issuer https://token.actions.githubusercontent.com`.
- Variables del repositorio para el *build* web: `WEB_API_URL` y `RECAPTCHA_V3_SITE_KEY`. Quedan en el bundle del navegador, así que son públicas por naturaleza y nunca deben ser secretos.
- Entorno de GitHub `production-release`: se recomiendan revisores obligatorios.

Orden de despliegue:
1. Respaldo (`tools/db/backup.sh`).
2. `virtex-api-migrate`.
3. `virtex-api`, con `virtex-antivirus` a su lado.
4. `virtex-web` y `virtex-ai-engine`.

Las imágenes que sirven escriben solo en `/tmp` (`virtex-antivirus`, además en `/var/lib/clamav`, donde guarda las firmas): se ejecutan con el resto del sistema de archivos en solo lectura y sin privilegios (`docker run --read-only --cap-drop ALL --security-opt no-new-privileges`). CI las prueba así, con un PDF impreso por la API y un archivo de prueba EICAR rechazado por el antivirus. La excepción es una API con `STORAGE_DRIVER=local`: necesita un volumen en `STORAGE_LOCAL_DIR`.

nginx guarda un año solo los archivos cuyo nombre cambia con su contenido. Los demás (`index.html`, `boot.js`, logos) se vuelven a comprobar cada vez. Quien tenga la página abierta durante un despliegue no tiene que hacer nada: si pide una pantalla que la versión nueva ya no tiene, se abre en la nueva, y el navegador avisa antes si hay algo sin guardar.

Los secretos de la API (BD, Redis, `SIGNING_*`, `METRICS_TOKEN`…) se inyectan en tiempo de ejecución, nunca en la imagen.

## Métricas

`GET /api/v1/metrics` (formato Prometheus) exige `Authorization: Bearer $METRICS_TOKEN` (mínimo 24 caracteres). Sin el token, o con uno incorrecto, responde 404. Si `METRICS_TOKEN` no está definido, el endpoint queda deshabilitado.

Con varias réplicas, el recolector consulta cada una. Las métricas de la cola fiscal y de las entregas describen el despliegue entero: las mide la réplica que hace la pasada, quedan en Redis y todas responden lo mismo. Por eso una regla toma su `max` antes de sumar. Si nadie las mide en 30 minutos, desaparecen.

Métricas fiscales, publicadas por el reconciliador:

- `fiscal_submissions_backlog{country,status}`: envíos no liquidados con la autoridad (PENDING, NOT_CONFIGURED, SENT, CONTINGENCY, ERROR).
- `fiscal_submissions_oldest_pending_seconds{country}`: antigüedad del envío más viejo sin enviar. Se vigila frente al plazo de 72 h de la DGII.
- `fiscal_authority_suspended_companies{country,environment}`: empresas cuyo intercambio con la autoridad está suspendido porque esta rechazó sus credenciales (certificado no delegado, RNC no autorizado). Nada de esa empresa se transmite hasta que se corrige y se reanuda desde Configuración fiscal o se activa otro certificado.
- `fiscal_authority_suspensions_total{country,environment}`: suspensiones ocurridas (contador).
- `fiscal_reconciliation_last_finished_timestamp_seconds`: cuándo terminó la última pasada. Si deja de avanzar, no se transmite nada y las demás métricas se callan en vez de subir.
- `fiscal_submissions_review_required{country}`: comprobantes que ya no se reintentan ni se consultan solos: sin veredicto tras el presupuesto de consultas (20 consultas o 72 h), con el ambiente cambiado después de enviarse o con los reintentos agotados.

El reconciliador procesa varias empresas a la vez (`FISCAL_RECONCILE_CONCURRENCY`, 4 por defecto, máximo 16). Cada empresa usa su propia conexión, así que el valor debe quedar muy por debajo del tamaño del pool de PostgreSQL. Dentro de una empresa los documentos siguen en orden, y una pasada trabaja hasta 4,5 minutos.

Métricas del escaneo antimalware de los archivos que se suben ([DEPLOYMENT §4d](../DEPLOYMENT.md)):

- `upload_scans_total{purpose,outcome}`: cada archivo juzgado, por propósito de la subida y resultado (`clean`, `infected`, `unscannable`, `unavailable`, `not_scanned`). `unavailable` es alguien que no pudo enviar un archivo porque clamd no dio veredicto (503); `unscannable`, un archivo rechazado porque alcanzó un límite de clamd antes de revisarse completo (422), que puede ser legítimo.
- `malware_scanner_info{scanner}`: 1 para el motor con el que escanea la instancia (`clamav`; `none` solo en desarrollo).

### Recuperación tras una indisponibilidad de la autoridad (R-09)

Los «Estándares de Comportamiento Esperado en la Integración» de la DGII (§5.2) piden cuatro cosas al recuperarse de una indisponibilidad: verificar que el servicio esté disponible antes de enviar la cola, transmitir en orden cronológico, hacerlo de forma sostenida y no en ráfaga, y verificar el estado de los primeros comprobantes enviados antes de continuar. El plazo para transmitir lo emitido sin conexión es de 72 horas (Decreto 587-24, art. 40.1). El producto lo aplica por empresa y mercado (`services/contingency-recovery.ts`):

- **Orden.** La cola se lee por fecha de emisión: primero las consultas de estado y después los envíos. Un comprobante emitido mientras hay otros pendientes por la indisponibilidad se sella, así que el ticket y el QR existen, pero no se envía antes que ellos. Lleva el aviso `einvoicing.submission_waits_for_earlier` y sale después, en su turno.
- **Sondeo.** Mientras la autoridad no haya dado veredicto (aceptado o rechazado) sobre un comprobante enviado después de la última vez que no respondió, solo salen los 3 más antiguos por pasada. El estado se guarda en `fiscal_authority_reachability`. Esos 3 salen en cuanto el portal de estado de la DGII dice que el servicio está arriba; sin portal, salen a su hora de reintento. El resto espera el veredicto. Si una de esas consultas pasa 30 minutos sin veredicto, deja de retener el resto.
- **Vaciado.** Con el primer veredicto, lo pendiente se reprograma para ya y sale del más antiguo al más reciente. Cada pasada envía como máximo `FISCAL_RECOVERY_PER_PASS` comprobantes (200 por defecto, máximo 2000). Si la autoridad vuelve a no responder, la empresa vuelve a sondeo.

Las reglas de alerta están en `deploy/monitoring/fiscal-alerts.yml`, con sus pruebas en `fiscal-alerts.test.yml` (`promtool test rules`), y en `deploy/monitoring/upload-scanning-alerts.yml`. Las del escaneo las verifica `scan-metrics.spec.ts`: solo nombran métricas y valores de etiqueta que la API publica.

## Apagado de una réplica

Al recibir SIGTERM, la API responde 503 en `/api/v1/health/ready`, contesta las peticiones que ya tenía, termina la tarea programada en curso y cierra. Las pasadas fiscales y los webhooks dejan el resto de su lista a otra réplica. Espera hasta `SHUTDOWN_WAIT_MS` (100 s). La plataforma debe dar más tiempo que ese antes de matarla: `docker stop -t 120`, `stopTimeout: 120` en ECS, `terminationGracePeriodSeconds: 120` en Kubernetes.

## Roles de PostgreSQL

| Rol | Quién lo crea | Qué necesita |
|---|---|---|
| Propietario del esquema (`DB_MIGRATION_USERNAME`) | Quien instala | Ser dueño de la base y tener `CREATEROLE`. No hace falta que sea superusuario ni que tenga `BYPASSRLS`, que un PostgreSQL gestionado no siempre concede |
| `virtex_app` (`DB_USERNAME`) | Las migraciones | Contraseña (`APP_DB_PASSWORD` al migrar; para cambiarla después, `npm run db:role-passwords` en la imagen de migraciones, con las contraseñas nuevas en sus variables, y reinicia la API y el motor). La API no arranca con otro rol que esté exento del aislamiento |
| `virtex_ai_engine` | Las migraciones | Contraseña (`AI_ENGINE_DB_PASSWORD` al migrar) |

En un PostgreSQL propio con `pgvector`, un superusuario ejecuta antes `CREATE EXTENSION vector` en la base. En uno gestionado la crean las migraciones, y sin la extensión se instala todo menos la búsqueda por similitud.

El propietario ve todas las filas de sus tablas por una política propia (`schema_owner`). Una migración que añade una tabla con aislamiento termina con `SELECT virtex_let_owner_maintain()`; `verify:rls` lo exige.

## Conexiones a PostgreSQL

Cada petición de una empresa ocupa una conexión mientras se atiende, así que el tamaño del grupo es la concurrencia de cada réplica.

| Variable | Por defecto | Qué decide |
|---|---|---|
| `DB_POOL_SIZE` | 20 | Conexiones de cada réplica. Las peticiones ocupan como mucho tres cuartas partes (15 de 20); el resto queda para la segunda conexión que algunas necesitan un momento y para las tareas en segundo plano |
| `DB_POOL_WAIT_MS` | 30000 | Cuánto espera una petición su turno. Pasado ese tiempo se responde 503 con `Retry-After`, y el registro lo anota como `database_busy` |

La suma de `DB_POOL_SIZE` de todas las réplicas debe quedar por debajo de `max_connections` del servidor, con margen para las migraciones y el mantenimiento. Un `database_busy` sostenido pide más réplicas o un grupo mayor; uno aislado es una ráfaga.

## Capacidad

Cuántas ventas de caja admite el servicio y qué lo limita. Medido el 23-12-2026 con `npm run measure:pos-capacity`: 6 cajas por réplica, una venta tras otra durante 10 segundos, cada una numerada, contabilizada, descontada del inventario, sellada y firmada.

| Entre la API y PostgreSQL | Empresas distintas: 1 réplica | Empresas distintas: 3 réplicas | Una sola empresa: 1 o 3 réplicas |
|---|---|---|---|
| Misma máquina (3 medidas) | 9 a 10 ventas/s | 18 a 24 ventas/s | 7 a 12 ventas/s |
| ≈ 0,9 ms por consulta (2 medidas) | 6 a 7 ventas/s | 17 a 19 ventas/s | 6 a 8 ventas/s |
| ≈ 1,5 ms por consulta (1 medida) | 5 ventas/s | 15 ventas/s | 5 ventas/s |

La máquina tenía 4 procesadores compartidos entre las réplicas, PostgreSQL y Redis, y la distancia de red era emulada. **No son cifras de producción.** Lo que sí se traslada a otro entorno:

- **Coste de una venta:** unos 100 ms de procesador en la API, unos 50 ms en PostgreSQL y unas 100 consultas, una detrás de otra. El servicio crece con las réplicas mientras haya procesador y conexiones (`DB_POOL_SIZE`).
- **Límite de una empresa:** sus ventas pasan de una en una por su secuencia fiscal, que no puede tener huecos ni repetirse. Más réplicas no lo mueven; lo mueve la distancia a la base. Como referencia, 100 cajas que cobran una vez por minuto son 1,7 ventas por segundo.
- **La API y PostgreSQL van en la misma zona.** Cada milisegundo entre ellos añade unos 100 ms a una venta.

CI ejecuta `npm run verify:load` en cada cambio: falla si una venta pasa de 250 ms de procesador o de 115 consultas, si se pierde un documento o si PostgreSQL detecta un interbloqueo. En el entorno definitivo, repite la medida con `CAPACITY_INSTANCES`, `CAPACITY_TILLS` y `CAPACITY_SECONDS` antes de fijar el número de réplicas. La herramienta crea empresas de prueba: apúntala a una base desechable, no a la de producción.

## La infraestructura

`deploy/terraform/` la describe en AWS, en dos regiones: PostgreSQL con recuperación puntual, réplica y copias inmutables durante 10 años (`conservacion-fiscal.md`), claves en KMS, secretos, TLS, cortafuegos y límites de tasa en el borde, réplicas y alarmas. Su `README.md` dice cómo aplicarla, desplegar una versión, cambiar un secreto y pasar a la otra región. **No se ha aplicado todavía en ninguna cuenta.**

En otro proveedor hace falta lo mismo:

- PostgreSQL gestionado con PITR, réplicas, y copias en almacenamiento WORM o con *object lock* durante 10 años.
- Claves de cifrado de certificados (`SIGNING_*`) en un KMS o gestor de secretos.
- TLS, WAF y límites de tasa en el borde, delante de `/fe/*` (receptor DGII).
- `virtex-antivirus` junto a cada réplica de la API o en su red privada, con 3 GiB de memoria. La API no lo necesita para arrancar, pero sin él rechaza con 503 todo archivo que se suba.
