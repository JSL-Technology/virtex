# Releases, versionado y reversión

## Estado verificado (2026-12-14)

| Elemento | Estado | Evidencia |
|---|---|---|
| Publicación de imágenes firmadas (API, migrador, web) con SBOM y procedencia SLSA | Existe | `.github/workflows/release.yml`, se dispara con etiquetas `v*` |
| Etiquetas de versión en el repositorio | **Ninguna** (`git tag` vacío) | El flujo de release nunca se ha ejecutado |
| Versión en `package.json` | `0.0.0` | No refleja ninguna versión publicada |
| Changelog | Creado en esta misión (`CHANGELOG.md`), con la sección «Sin publicar» | — |
| Procedimiento de reversión | Este documento | — |
| `down()` de migraciones | Las 272 tienen `down()`; 18 se niegan a revertir cuando revertir destruiría o falsearía datos | `apps/backend/api/src/app/database/migrations/` |

## Versionado (SemVer)

Formato `vMAYOR.MENOR.PARCHE`. La etiqueta es lo único que publica una versión.

- **MAYOR**: un cambio que obliga a una acción del operador antes o después de desplegar, por ejemplo:
  - una variable de entorno nueva obligatoria;
  - una migración que no admite volver a la imagen anterior (ver la tabla de compatibilidad);
  - un contrato de API que se rompe.
- **MENOR**: funcionalidad nueva o migraciones aditivas con las que la imagen anterior sigue funcionando.
- **PARCHE**: correcciones sin cambios de esquema.

Antes de etiquetar:
1. Mover lo de «Sin publicar» en `CHANGELOG.md` a una sección con la versión y la fecha.
2. Actualizar `version` en `package.json`.
3. Comprobar que CI está en verde sobre ese commit de `main`.
4. Crear la etiqueta firmada: `git tag -s vX.Y.Z -m "vX.Y.Z"`, y empujarla.
5. Al terminar `release.yml`, verificar la firma con `cosign verify` (ver `despliegue-y-monitoreo.md`).

El entorno `production-release` debe tener revisores obligatorios. **No se ha verificado** si los tiene: requiere permisos de administración del repositorio.

## Reversión

### Regla

**Se revierte la imagen, no el esquema.** Las migraciones se escriben para que la imagen anterior funcione sobre el esquema nuevo. `migration:revert` en producción queda solo para el caso en que una migración dejó el esquema inutilizable, y siempre después de un respaldo.

Motivo: varias tablas guardan evidencia fiscal que la normativa obliga a conservar. Entre ellas, los intentos de envío a la DGII y las transiciones de estado. Revertir su migración las borraría. Por eso el `down()` de `1790131500000-FiscalSubmissionDeliveryLedger` se niega a ejecutarse si existe algún registro.

### Procedimiento

1. Declarar el incidente y congelar despliegues.
2. Respaldo inmediato: `tools/db/backup.sh`.
3. Desplegar las imágenes `virtex-api` y `virtex-web` de la versión anterior, por digest y no por etiqueta mutable. **No** ejecutar `virtex-api-migrate` de la versión anterior.
4. Comprobar:
   - `/api/v1/health/ready`;
   - que la cola fiscal avanza: `fiscal_submissions_backlog` baja;
   - los comprobantes en `UNKNOWN`, con SQL, porque la imagen anterior no publica sus métricas:
     `SELECT count(*) FROM fiscal_submissions WHERE status = 'UNKNOWN'`.
5. Volver a la versión nueva cuanto antes. Mientras la imagen anterior corre, sus envíos no se registran en `fiscal_submission_attempts`. Esos envíos se ven en `fiscal_submission_transitions` (las escribe un trigger de la BD), no en el registro de intentos.

### Compatibilidad de la imagen anterior con el esquema de esta rama

| Migración | ¿La imagen anterior funciona encima? | Qué pasa |
|---|---|---|
| `1790131400000-FiscalSubmissionUnknownStatus` | Sí | Un envío en `UNKNOWN` no lo toma el reconciliador anterior, que no conoce ese estado. Queda quieto: no se reenvía a ciegas. Las alertas `FiscalOutcomeUnknown*` dejan de recibir datos. |
| `1790131500000-FiscalSubmissionDeliveryLedger` | Sí, con un efecto visible | El trigger de sellado impide reescribir un payload ya sellado. Si la imagen anterior intenta reconstruir el XML de un envío ya transmitido, la BD lo rechaza y el envío queda en error. Ese es el comportamiento deseado: antes era un reenvío a ciegas. |
| `1790131600000-PosSaleIdempotencyKey` | Sí | Columna opcional; la imagen anterior no la usa. |
| `1790131700000-PendingRegistrationChargeUndone` | Sí | Columna opcional; la imagen anterior no la usa. Un alta que falle con ella queda sin fecha, porque esa imagen no pide la devolución: se revisa a mano. |

### Altas pagadas que fallaron antes de `1790131700000`

Su suscripción se canceló, pero la devolución no llegó a pedirse. Hay que revisarlas en Stripe una por una:

```sql
SELECT id, created_at, orphaned_subscription_id, failure_reason
  FROM pending_registrations
 WHERE status = 'failed' AND charge_undone_at IS NULL;
```

Al resolver una, se anota la fecha en `charge_undone_at`. La tarea horaria cuenta las que quedan en el aviso
`registrations_awaiting_resolution`.

## Pendiente (requiere administración del repositorio)

- Confirmar o configurar revisores obligatorios en el entorno `production-release`.
- Proteger las etiquetas `v*` (ruleset de etiquetas) para que solo los mantenedores puedan crearlas. **No aplicado**, igual que la protección de `main` (`docs/operacion/gobierno-de-main.md`).
