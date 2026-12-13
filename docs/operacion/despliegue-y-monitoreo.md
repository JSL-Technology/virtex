# Despliegue y monitoreo

## Imágenes

| Imagen | Dockerfile | Destino | Uso |
|---|---|---|---|
| `virtex-api` | `apps/backend/api/Dockerfile` | `runtime` | API NestJS (Chromium incluido para PDF), usuario `node`, `HEALTHCHECK` en `/api/v1/health/live` |
| `virtex-api-migrate` | `apps/backend/api/Dockerfile` | `migrate` | Job previo al despliegue: `npm run migration:run` |
| `virtex-web` | `apps/core/client-web/Dockerfile` | — | nginx sin privilegios (puerto 8080): ERP en `/`, POS en `/pos/`, `/healthz` |

- CI (`ci.yml`, job `images`) construye las tres en cada cambio, sin publicarlas.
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
3. `virtex-api`.
4. `virtex-web`.

Los secretos de la API (BD, Redis, `SIGNING_*`, `METRICS_TOKEN`…) se inyectan en tiempo de ejecución, nunca en la imagen.

## Métricas

`GET /api/v1/metrics` (formato Prometheus) exige `Authorization: Bearer $METRICS_TOKEN` (mínimo 24 caracteres). Sin el token, o con uno incorrecto, responde 404. Si `METRICS_TOKEN` no está definido, el endpoint queda deshabilitado.

Métricas fiscales, publicadas por el reconciliador:

- `fiscal_submissions_backlog{country,status}`: envíos no liquidados con la autoridad (PENDING, NOT_CONFIGURED, SENT, CONTINGENCY, ERROR).
- `fiscal_submissions_oldest_pending_seconds{country}`: antigüedad del envío más viejo sin enviar. Se vigila frente al plazo de 72 h de la DGII.
- `fiscal_authority_suspended_companies{country,environment}`: empresas cuyo intercambio con la autoridad está suspendido porque esta rechazó sus credenciales (certificado no delegado, RNC no autorizado). Nada de esa empresa se transmite hasta que se corrige y se reanuda desde Configuración fiscal o se activa otro certificado.
- `fiscal_authority_suspensions_total{country,environment}`: suspensiones ocurridas (contador).
- `fiscal_submissions_review_required{country}`: comprobantes que ya no se reintentan ni se consultan solos: sin veredicto tras el presupuesto de consultas (20 consultas o 72 h), con el ambiente cambiado después de enviarse o con los reintentos agotados.

El reconciliador procesa varias empresas a la vez (`FISCAL_RECONCILE_CONCURRENCY`, 4 por defecto, máximo 16). Cada empresa usa su propia conexión, así que el valor debe quedar muy por debajo del tamaño del pool de PostgreSQL. Dentro de una empresa los documentos siguen en orden, y una pasada trabaja hasta 4,5 minutos.

Métricas del escaneo antimalware de los archivos que se suben ([DEPLOYMENT §4d](../DEPLOYMENT.md)):

- `upload_scans_total{purpose,outcome}`: cada archivo juzgado, por propósito de la subida y resultado (`clean`, `infected`, `unscannable`, `unavailable`, `not_scanned`). `unavailable` es alguien que no pudo enviar un archivo porque clamd no dio veredicto (503); `unscannable`, un archivo rechazado porque alcanzó un límite de clamd antes de revisarse completo (422), que puede ser legítimo.
- `malware_scanner_info{scanner}`: 1 para el motor con el que escanea la instancia (`clamav`; `none` solo en desarrollo).

Las reglas de alerta están en `deploy/monitoring/fiscal-alerts.yml` y `deploy/monitoring/upload-scanning-alerts.yml`. Las del escaneo las verifica `scan-metrics.spec.ts`: solo nombran métricas y valores de etiqueta que la API publica.

## Fuera del código (responsabilidad de infraestructura)

- PostgreSQL gestionado con PITR, réplicas, y copias en almacenamiento WORM o con *object lock* durante 10 años (ver `conservacion-fiscal.md`).
- Claves de cifrado de certificados (`SIGNING_*`) en un KMS o gestor de secretos.
- TLS, WAF y límites de tasa en el borde, delante de `/fe/*` (receptor DGII).
- ClamAV (`clamav/clamav:1.4`, clamd y freshclam) en la red privada de la API, con 3 GiB de memoria y la configuración de [DEPLOYMENT §4d](../DEPLOYMENT.md). La API no lo necesita para arrancar, pero sin él rechaza con 503 todo archivo que se suba.
