# Releases, versionado y reversión

## Estado verificado (2026-12-23)

| Elemento | Estado | Evidencia |
|---|---|---|
| Publicación de imágenes firmadas (API, migrador, web) con SBOM y procedencia SLSA | Existe, y no se ha ejecutado nunca | `.github/workflows/release.yml`; 0 ejecuciones |
| Comprobación previa: qué etiqueta puede publicar | Existe | `tools/ci/release-check.mjs`, primer job de `release.yml` |
| Etiquetas de versión y releases en GitHub | **Ninguna** | `GET …/tags` y `GET …/releases` devuelven `[]` |
| Etiquetas protegidas | Escrito, **sin aplicar** | `.github/rulesets/version-tags.json`, `.github/rulesets/version-tag-creation.json`; `GET …/rulesets` devuelve `[]` |
| Versión en `package.json` | `0.0.0` | Ninguna publicada |
| Versión a la vista en lo que corre | Existe | Pie de Configuración, ajustes de la caja y métrica `virtex_build_info` |
| Vuelta atrás probada contra la versión anterior | Existe; se mide contra la última versión publicada, y hasta la primera no hay a cuál volver | job `previous-version` de `ci.yml`; `tools/verify/previous-version.sh` |
| `down()` de migraciones | Todas lo tienen; algunas se niegan a revertir cuando revertir destruiría o falsearía datos | `apps/backend/api/src/app/database/migrations/` |

## Versionado (SemVer)

Formato `vMAYOR.MENOR.PARCHE`. La etiqueta es lo único que publica una versión.

- **MAYOR**: un cambio que obliga a una acción del operador antes o después de desplegar, por ejemplo:
  - una variable de entorno nueva obligatoria;
  - una migración que no admite volver a la imagen anterior (ver la tabla de compatibilidad);
  - un contrato de API que se rompe.
- **MENOR**: funcionalidad nueva o migraciones aditivas con las que la imagen anterior sigue funcionando.
- **PARCHE**: correcciones sin cambios de esquema.

Una versión de prueba lleva sufijo: `v1.0.0-rc.1`. Se publica igual y GitHub la marca como preliminar.

### Publicar

1. En un pull request:
   - pasa lo de «Sin publicar» de `CHANGELOG.md` a `## [X.Y.Z] - AAAA-MM-DD`;
   - pon `X.Y.Z` en `version` de `package.json`;
   - borra con una migración lo que `tools/db/awaiting-removal.json` anota para una versión ya publicada.
2. Fusiona, y espera a que «CI required» esté en verde en `main`.
3. En ese commit, comprueba y etiqueta. La etiqueta va firmada, con una clave que GitHub conozca:

   ```bash
   node tools/ci/release-check.mjs vX.Y.Z
   git tag -s vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z
   ```
4. Aprueba el entorno `production-release` cuando `release.yml` lo pida.
5. Al terminar, el release de GitHub trae las notas y el digest de cada imagen. Verifica la firma con `cosign verify` (`despliegue-y-monitoreo.md`) y despliega por digest.

`release.yml` repite la comprobación antes de construir nada, y añade lo que solo se sabe con la etiqueta puesta. No publica si:

| Condición | Motivo |
|---|---|
| La etiqueta no es SemVer, o no coincide con `package.json` | El número que ve el cliente sería otro. |
| `CHANGELOG.md` no tiene su sección con fecha y al menos un cambio | Nadie sabría qué trae. |
| Sigue en el esquema algo que una versión anterior ya dejó de usar | Ya no hace falta para volver atrás. |
| La etiqueta no es anotada, o GitHub no verifica su firma | No consta quién la publicó. |
| El commit no está en `main` | No pasó por revisión. |
| «CI required» no está en verde en ese commit, o lo reportó otra app | No está probado. |

Si se rechaza, no se mueve la etiqueta: se corrige y se publica el número siguiente.

### Qué versión está corriendo

- **ERP**: al pie de la lista de Configuración, por ejemplo «Versión 1.4.0 (784df47)».
- **Caja**: en sus ajustes.
- **Servidor**: `virtex_build_info{version,commit}` en `/metrics`. Durante un despliegue, `count by (version) (virtex_build_info)` dice cuántas réplicas hay de cada una.

Fuera de una imagen publicada no se muestra nada, y la métrica dice `unknown`.

## Reversión

### Regla

**Se revierte la imagen, no el esquema.** Las migraciones se escriben para que la versión anterior funcione sobre el esquema nuevo. `migration:revert` en producción queda solo para el caso en que una migración dejó el esquema inutilizable, y siempre después de un respaldo.

La regla se comprueba, no se supone. `npm run verify:previous-version` (`tools/verify/previous-version.sh`, job `previous-version` de `ci.yml`, exigido por «CI required») migra una base con este código y ejecuta encima la versión anterior, con sus propias dependencias y sus propias pruebas: arranque, facturación, cobros, compras, asientos, libro mayor, ventas de caja concurrentes y aprobaciones. La versión anterior es la última etiqueta `v*` antes del commit, porque solo `release.yml` publica imágenes y solo desde una. Mientras no haya ninguna no hay imagen a la que volver, y el job lo dice sin comprobar nada. Hasta el 26 de diciembre de 2026 caía al commit de `main` del que partía la rama, que nunca se desplegó (véase la tabla de compatibilidad).

Un cambio que quita algo se hace en dos versiones:

1. La versión que deja de usarlo lo conserva en el esquema. Si la anterior lo lee y sigue cambiando, lo mantiene escrito. Se anota en `tools/db/awaiting-removal.json`.
2. La versión siguiente lo borra con una migración, y quita su línea de esa lista.

`npm run check:schema-drift` lee la lista: un sobrante que no esté anotado es un error, y una línea cuyo objeto ya no existe, también.

Motivo: varias tablas guardan evidencia fiscal que la normativa obliga a conservar. Entre ellas, los intentos de envío a la DGII y las transiciones de estado. Revertir su migración las borraría. Por eso el `down()` de `1790131500000-FiscalSubmissionDeliveryLedger` se niega a ejecutarse si existe algún registro.

### Procedimiento

1. Declarar el incidente y congelar despliegues.
2. Respaldo inmediato: `tools/db/backup.sh`.
3. Desplegar las imágenes `virtex-api` y `virtex-web` de la versión anterior, por el digest que da su release de GitHub y no por etiqueta. **No** ejecutar `virtex-api-migrate` de la versión anterior.
4. Comprobar:
   - `/api/v1/health/ready`;
   - que `virtex_build_info` solo publica la versión a la que se vuelve;
   - que la cola fiscal avanza: `fiscal_submissions_backlog` baja;
   - los comprobantes en `UNKNOWN`, con SQL, porque la imagen anterior no publica sus métricas:
     `SELECT count(*) FROM fiscal_submissions WHERE status = 'UNKNOWN'`.
5. Volver a la versión nueva cuanto antes. Mientras la imagen anterior corre, sus envíos no se registran en `fiscal_submission_attempts`. Esos envíos se ven en `fiscal_submission_transitions` (las escribe un trigger de la BD), no en el registro de intentos.

### Compatibilidad de la versión anterior con el esquema de esta rama

Ninguna versión se ha publicado todavía: no hay etiqueta `v*`, y `release.yml` solo publica imágenes desde una. La «versión anterior» de esta tabla es `de0f62de`, el commit de `main` del que partió la rama, que nunca se desplegó. Desde el 26 de diciembre de 2026 la rama retira lo que conservaba para ella, migración a migración (fase 5 de la remediación, «Contracción»):

- `1790202200000-RetirePreviousVersionSessions` retira:
  - las políticas `previous_version_sessions` de las dieciséis tablas de AUDIT-008;
  - `virtex_session_declares_person()`;
  - los permisos de `virtex_app` que ninguna política suya usa.

  Un `SET` de `app.declares_person` en una conexión de esta versión abría con ellas las dieciséis tablas (F-17).
- `1790202300000-RetireCostingMethodColumn` retira `products."costingMethod"`, su restricción y su tipo. Esta versión solo calcula el promedio ponderado; la columna solo la leía la anterior.
- `1790202400000-ApprovalsOnlyOnTheEngine` retira el cursor `approval_requests."currentStep"`, la tabla `approval_step_actions`, el trigger que desligaba una ejecución cuando la anterior decidía un paso y el índice de las solicitudes sin ejecución. Antes da su ejecución a toda solicitud que aún no la tenga. Si queda alguna que nadie puede decidir, se detiene y la nombra. `instance_id` pasa a NOT NULL. El paso que muestran las respuestas sale de la ejecución.
- `1790202500000-NumberingOnlyOnTheSeries` retira las vistas `document_sequences` y `journal_entry_sequences`, sus disparadores, la segunda clave de cada contador (`legacy_scope_id`) y `document_sequences_type_enum`. Ningún número cambia: cada contador conserva su serie, su período y su último número.
- `1790202600000-SettingsOnlyInTheirDomains` retira de `organization_settings` las 53 columnas que se llevaron los dominios (ARQ-03), con sus restricciones, la clave foránea de la cuenta de impuestos selectivos, `organization_settings_exchange_rate_type_enum` y los disparadores que las mantenían iguales a las tablas de los dominios. Ninguna configuración cambia: cada una sigue en la tabla de su dominio.

Las filas que siguen describen lo que aún se conserva para `de0f62de`, y se retiran con las migraciones siguientes de la misma contracción. Las que no aparecen solo añaden columnas opcionales, tablas o índices que ella no conoce.

| Migración | Qué pasa con la versión anterior encima |
|---|---|
| `1790131400000-FiscalSubmissionUnknownStatus` | Un envío en `UNKNOWN` no lo toma su reconciliador, que no conoce ese estado. Queda quieto: no se reenvía a ciegas. Las alertas `FiscalOutcomeUnknown*` dejan de recibir datos. |
| `1790131500000-FiscalSubmissionDeliveryLedger` | El trigger de sellado impide reescribir un XML ya transmitido. Si ella intenta reconstruirlo, la base lo rechaza y el envío queda en error, en lugar de reenviarse a ciegas. |
| `1790131900000-FiscalSubmissionWithdrawnStatus`, `1790132000000-NeverDeliveredDocuments` | Los documentos retirados conservan su estado y su número no se repite. Sus pantallas muestran el estado como código, sin traducir. |
| `1790133100000-ReleasedNumberVoid` | Un número ya anulado ante la autoridad no puede volver a usarse: la base lo impide aunque ella lo intente. |
| `1790133300000-PosOfflineSigning`, `1790133400000-PosOfflineDocuments` | No recibe los e-CF firmados sin conexión: se quedan en la caja. **Antes de revertir, conecta las cajas y espera a que su cola quede vacía**; el plazo de envío es de 72 horas. |
| `1790133500000-TenantFiscalRetentionByDefault` | Cerrar una empresa con registros fiscales da error: la base no deja borrarlos. |
| `1790134000000-ApiKeys`, `1790134200000-Webhooks` | No atiende la API pública ni entrega avisos. Los eventos se siguen guardando y salen al volver, si no han pasado 30 días. |
| `1790134300000-FiscalNumbersAfterRecovery` | No conoce los números que solo pueden anularse (los apartados tras una restauración o los de una caja perdida), y los volvería a emitir. Por eso se guardan como vencidos: no toma ninguno vencido. |
| `1790140300000-SplitProcurementManage` | Un rol con los seis permisos de compras guarda `procurement:manage`, la palabra que ella comprueba: el comprador completo sigue pudiendo todo. A un rol con solo algunos de los seis ella no le da nada de compras, porque no los conoce, y su pantalla de roles no deja guardarlo. Falla cerrado: nunca amplía. |
| `1790140400000-PaymentTerms` | Calcula el vencimiento con los días del cliente, del proveedor y de la empresa, como antes. La base de datos los mantiene iguales a los términos de pago, escriba quien escriba. Una frase que sus días no explican queda en el informe de revisión. Un término en cuotas llega como su última cuota. Una empresa que ella cree recibe los términos estándar. |
| `1790140800000-AnalyticalLedgerFacts` | Sus informes analíticos consultan `analytical_report_data`, que ahora es una vista sobre los hechos y respeta la seguridad por fila de quien consulta. No puede reconstruirla ni refrescarla. Ya no podía antes («must be owner»): ahora falla con «is not a materialized view». |
| `1790200300000-RowChangeAudit` | Arranca en producción: la tabla del rastro vive en `public`, con su lectura bajo `tenant_isolation`. En un esquema que ella no declara, su `TenantIsolationCheck` abortaba. Sus escrituras quedan en el rastro, sin persona, porque ella no la estampa. |

## Pendiente (requiere administración del repositorio)

- Aplicar los rulesets, los de etiquetas incluidos: `tools/ci/apply-rulesets.sh JSL-Technology/virtex` (`docs/operacion/gobierno-de-main.md`, §4).
- Confirmar o configurar revisores obligatorios en el entorno `production-release`. No se ha verificado si los tiene: consultarlo requiere permisos de administración.
- Publicar la primera versión.
