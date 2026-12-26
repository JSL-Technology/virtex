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
| Vuelta atrás probada contra la versión anterior | Existe | job `previous-version` de `ci.yml` |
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

La regla se comprueba, no se supone. `npm run verify:previous-version` (`tools/verify/previous-version.sh`, job `previous-version` de `ci.yml`, exigido por «CI required») migra una base con este código y ejecuta encima la versión anterior, con sus propias dependencias y sus propias pruebas: arranque, facturación, cobros, compras, asientos, libro mayor, ventas de caja concurrentes y aprobaciones. La versión anterior es la última etiqueta `v*` o, mientras no haya ninguna, el commit de `main` del que parte la rama.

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

Todas las migraciones de esta rama admiten la versión anterior encima. Las que no aparecen solo añaden columnas opcionales, tablas o índices que ella no conoce.

| Migración | Qué pasa con la versión anterior encima |
|---|---|
| `1790131400000-FiscalSubmissionUnknownStatus` | Un envío en `UNKNOWN` no lo toma su reconciliador, que no conoce ese estado. Queda quieto: no se reenvía a ciegas. Las alertas `FiscalOutcomeUnknown*` dejan de recibir datos. |
| `1790131500000-FiscalSubmissionDeliveryLedger` | El trigger de sellado impide reescribir un XML ya transmitido. Si ella intenta reconstruirlo, la base lo rechaza y el envío queda en error, en lugar de reenviarse a ciegas. |
| `1790131900000-FiscalSubmissionWithdrawnStatus`, `1790132000000-NeverDeliveredDocuments` | Los documentos retirados conservan su estado y su número no se repite. Sus pantallas muestran el estado como código, sin traducir. |
| `1790133100000-ReleasedNumberVoid` | Un número ya anulado ante la autoridad no puede volver a usarse: la base lo impide aunque ella lo intente. |
| `1790133300000-PosOfflineSigning`, `1790133400000-PosOfflineDocuments` | No recibe los e-CF firmados sin conexión: se quedan en la caja. **Antes de revertir, conecta las cajas y espera a que su cola quede vacía**; el plazo de envío es de 72 horas. |
| `1790133500000-TenantFiscalRetentionByDefault` | Cerrar una empresa con registros fiscales da error: la base no deja borrarlos. |
| `1790133800000-OneCostingMethod` | Lee y escribe el método de costo como antes. Solo admite el promedio ponderado, el único que ella calculaba. |
| `1790133900000-ApprovalsRunOnTheWorkflowEngine` | Sigue aprobando donde quedó cada documento: encuentra el paso y las decisiones al día. Lo que ella cree o decida lo retoma la versión nueva al volver, sin pedir de nuevo una aprobación. |
| `1790134000000-ApiKeys`, `1790134200000-Webhooks` | No atiende la API pública ni entrega avisos. Los eventos se siguen guardando y salen al volver, si no han pasado 30 días. |
| `1790134300000-FiscalNumbersAfterRecovery` | No conoce los números que solo pueden anularse (los apartados tras una restauración o los de una caja perdida), y los volvería a emitir. Por eso se guardan como vencidos: no toma ninguno vencido. |
| `1790140100000-NumberSeries` | Numera como antes, por `document_sequences` y `journal_entry_sequences`, que ahora son vistas sobre los mismos contadores que usa esta versión: ningún número sale dos veces, la emita quien la emita. Retroceder un contador lo rechaza la base de datos. |
| `1790140300000-SplitProcurementManage` | Un rol con los seis permisos de compras guarda `procurement:manage`, la palabra que ella comprueba: el comprador completo sigue pudiendo todo. A un rol con solo algunos de los seis ella no le da nada de compras, porque no los conoce, y su pantalla de roles no deja guardarlo. Falla cerrado: nunca amplía. |
| `1790140400000-PaymentTerms` | Calcula el vencimiento con los días del cliente, del proveedor y de la empresa, como antes. La base de datos los mantiene iguales a los términos de pago, escriba quien escriba. Una frase que sus días no explican queda en el informe de revisión. Un término en cuotas llega como su última cuota. Una empresa que ella cree recibe los términos estándar. |
| `1790140600000-DomainOwnedSettings` | Lee y escribe la configuración en `organization_settings`, como antes. La base de datos mantiene cada valor igual al de la tabla de su dominio, escriba quien escriba, con las mismas restricciones. |
| `1790140800000-AnalyticalLedgerFacts` | Sus informes analíticos consultan `analytical_report_data`, que ahora es una vista sobre los hechos y respeta la seguridad por fila de quien consulta. No puede reconstruirla ni refrescarla. Ya no podía antes («must be owner»): ahora falla con «is not a materialized view». |
| `1790200200000-AuditLogsRowSecurity`, `1790200400000-NotificationRowSecurity`, `1790200500000-PushSubscriptionRowSecurity`, `1790200600000-MembershipRowSecurity` | Sus conexiones no declaran a su persona, y en las cuatro tablas de persona (`previous_version_sessions`) reciben lo que su propio esquema les daba: registra sus inicios de sesión, lista y cambia las empresas de una persona, sirve su bandeja y registra navegadores. En el resto de tablas sigue el aislamiento por empresa. Las conexiones de esta versión siempre la declaran, y sin la declaración no arranca. Medido con su código, como `virtex_app`: sin la política fallaban las seis cosas. |
| `1790200300000-RowChangeAudit` | Arranca en producción: la tabla del rastro vive en `public`, con su lectura bajo `tenant_isolation`. En un esquema que ella no declara, su `TenantIsolationCheck` abortaba. Sus escrituras quedan en el rastro, sin persona, porque ella no la estampa. |
| `1790200900000-OrganizationInvitationRowSecurity` | Lista, lee y rechaza las invitaciones de su destinatario como antes (`previous_version_sessions`): no estampa a la persona y la nombra en un WHERE. Su aceptación escribe como la empresa que invita. Sin la política, la lista del destinatario salía vacía. |
| `1790201000000-LegalAcceptanceRowSecurity` | Registra el consentimiento del alta como antes: escribe como la empresa que acaba de crear, y nunca lo modifica ni lo borra. No lee la tabla. |
| `1790201100000-RoleRowSecurity`, `1790201200000-UserRoleRowSecurity` | Construye el principal como antes (`previous_version_sessions`): une todos los roles de la persona sin estampar empresa ni persona. Administra los roles de una empresa como esa empresa. Sin la política, sus usuarios iniciaban sesión sin ningún rol. |
| `1790201300000-PasskeyRowSecurity` | Inicia sesión con passkey como antes (`previous_version_sessions`): busca la credencial sin nadie estampado y anota el inicio de sesión. Lista, renombra y retira las de la persona como la empresa de la petición, con la persona en un WHERE. Sin la política, ninguna passkey iniciaba sesión y la pantalla de seguridad no listaba ninguna. |
| `1790201400000-VerificationCodeRowSecurity` | Emite y comprueba sus códigos de un solo uso como antes (`previous_version_sessions`), con el repositorio y sin nadie estampado. Sin la política no podía enviar ni comprobar ninguno: ni alta, ni confirmación de correo o teléfono, ni segundo factor por SMS. Conserva su propia carrera en la cuenta de intentos. |
| `1790201500000-RefreshTokenRowSecurity` | Inicia sesión, renueva, cierra y barre sus sesiones como antes (`previous_version_sessions`), con el repositorio y sin nadie estampado. Sin la política nadie podía iniciar sesión ni renovar una sesión. |
| `1790201600000-McpOAuthCodeRowSecurity` | Escribe el código de un agente en el consentimiento y lo canjea en el endpoint de tokens como antes (`previous_version_sessions`), con el repositorio y sin persona estampada. Sin la política ningún agente podía conectarse. |
| `1790201700000-McpOAuthTokenRowSecurity` | Escribe, renueva, resuelve y revoca los tokens de sus agentes como antes (`previous_version_sessions`), con el repositorio y sin nadie estampado. Sin la política ningún agente podía obtener, renovar ni usar un token. Conserva su propia carrera en la rotación. |
| `1790201800000-UserSecurityRowSecurity` | Inicia sesión, cuenta y limpia intentos, y escribe y busca enlaces de restablecimiento como antes (`previous_version_sessions`), con el repositorio y sin nadie estampado. Su cascada escribe la fila de una persona nueva dentro de la transacción que la crea, así que el disparador diferido no hace nada. La caducidad del enlace pasa a `timestamptz`: la versión anterior la escribe y compara como `Date`, que la columna guarda como el instante que es. Conserva sus propias carreras (F-08, F-09, F-11). |
| `1790201900000-UserRowSecurity` | Lee, crea, cambia y borra personas como antes (`previous_version_sessions`), con el repositorio y sin nadie estampado, y la regla del cambio de casa no le aplica. Da de alta por SSO sin pertenencia: `users_join_home` la escribe por ella. Al quitar a un miembro cambia ella la casa y borra la fila, como antes; el disparador encuentra la pertenencia ya escrita. El libro `organization_people` lo escribe la base de datos, sea cual sea la versión. Sin la política nadie podía iniciar sesión: busca a la persona por su correo sin nadie estampado. |
| `1790202000000-MarketWaitlistRowSecurity` | Apunta visitantes a la lista de espera con su propio upsert, como `virtex_app` y sin nadie estampado (`previous_version_sessions`), y conserva el `INSERT`, el `UPDATE` y el `SELECT` que ese upsert y su `RETURNING` necesitan. Solo pierde el `DELETE`, que no usa. Sin la política fallaría el formulario público de un mercado sin producto. |
| `1790202100000-PendingRegistrationRowSecurity` | Abre, paga y barre altas con su repositorio, como `virtex_app` y sin nadie estampado (`previous_version_sessions`), y conserva sus cuatro permisos sobre la tabla. Conserva también su carrera entre el webhook y la confirmación (F-16), que esta versión corrige: lee el alta sin bloquearla, así que, mientras convivan, dos finalizaciones de la misma alta pueden competir si una es suya. Sin la política no podría abrir, pagar ni barrer ninguna alta. |

## Pendiente (requiere administración del repositorio)

- Aplicar los rulesets, los de etiquetas incluidos: `tools/ci/apply-rulesets.sh JSL-Technology/virtex` (`docs/operacion/gobierno-de-main.md`, §4).
- Confirmar o configurar revisores obligatorios en el entorno `production-release`. No se ha verificado si los tiene: consultarlo requiere permisos de administración.
- Publicar la primera versión.
