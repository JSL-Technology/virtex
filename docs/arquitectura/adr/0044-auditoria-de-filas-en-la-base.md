# ADR-0044 · La base de datos registra cada cambio de las tablas auditadas, lo escriba quien lo escriba

**Estado:** Aceptada · 2026-12-19
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md))
**Relacionados:** hallazgo AUDIT-010 de la auditoría de parches; [ADR-0043](0043-politicas-propias-para-filas-sin-una-empresa.md) (los cuatro claims de la conexión); [ADR-0010](0010-inmutabilidad-financiera.md); migración `1790200300000-RowChangeAudit`

## Contexto

El rastro de cambios de los documentos lo escribía `FinancialAuditSubscriber` a partir de los
eventos de entidad de TypeORM. Esos eventos ven `save`, `insert` y `remove` sobre una entidad. No
ven:

- `Repository.update()` ni `QueryBuilder.update()`;
- un borrado por criterio;
- SQL escrito a mano, desde el código o desde `psql`;
- una migración o un script que corrige datos.

Un cambio masivo de estado de cotizaciones, un envío fiscal que marca facturas como enviadas o una
corrección hecha en `psql` no dejaban ninguna fila. La cabecera del subscriber prometía «cada
cambio de un documento financiero deja una fila». Cualquier optimización futura que pasara una
escritura a `update()` habría perdido su rastro sin que nada fallara.

La auditoría recomendó triggers AFTER en PostgreSQL que leyeran el autor de los claims que la
conexión lleva junto a la empresa.

## Decisión

1. **Una tabla, `audit.row_changes`, en el esquema `audit` con el código de la captura.**
   Una fila por cada fila cambiada, con:
   - cuándo (`statement_timestamp()`) y en qué transacción (`pg_current_xact_id()`);
   - la empresa, la persona, quien la suplanta y el origen (`request POST /invoices/:id/issue`,
     `job`, o `sql:<rol>@<programa>` cuando ninguna unidad de trabajo estampó uno);
   - el rol con el que actuaba la sesión y el rol que inició sesión;
   - la tabla, la clave del registro y la operación;
   - los valores: la fila entera en INSERT y DELETE; solo las columnas que cambiaron, antes y
     después, en UPDATE. Un TRUNCATE es una fila con clave `*`.

   La tabla nació en `public`, como `audit.row_changes`, con su lectura llamada `tenant_isolation`:
   la versión anterior no arrancaba en producción con una tabla en un esquema que no declaraba, y
   reconocía una tabla de empresa por esa política. Esa versión nunca se publicó.
   `1790203000000-RowChangesInTheAuditSchema` la mueve a `audit.row_changes`, junto a su captura, y
   su lectura pasa a llamarse `row_changes_company_read`. Mover una tabla de esquema es un cambio
   del catálogo: no reescribe ninguna fila.

   En `public`, una tabla nueva recibe por defecto los privilegios de escritura de la aplicación
   (`TenantRowLevelSecurity1789002100000`). La migración revoca todo lo que alguien recibió sobre
   la tabla y su secuencia, y concede solo lo del punto 6. El esquema `audit` guarda las funciones,
   donde nadie salvo su dueño crea ni reemplaza nada. Ya está declarado en `APPLICATION_SCHEMAS`,
   para que una versión posterior pueda mudar la tabla a él: un esquema se declara una versión
   antes de que una tabla viva en él.
2. **Un trigger por tabla auditada, en la misma sentencia que el cambio.** `audit_row_change`
   (AFTER INSERT, UPDATE o DELETE, por fila) y `audit_row_truncate` (AFTER TRUNCATE, por
   sentencia) llaman a `audit.capture_row_change()`. Si la fila del rastro no se puede escribir, el
   cambio falla con ella: no se confirma un cambio sin su rastro. Un UPDATE que no cambia nada no
   deja fila.
3. **El autor viene de los claims; los roles, de PostgreSQL.** La persona, quien suplanta, la
   empresa y el origen son los cuatro claims que estampa cada unidad de trabajo (ADR-0043). La base
   no puede saber quién está detrás de una petición: registra lo que la aplicación estampa. Los
   roles no se pueden falsificar. El de inicio de sesión es el que se autenticó, y el de la sesión
   solo puede ser uno al que pertenece. Un claim que no es un uuid no cuenta como claim.
4. **La empresa de una fila:**
   - **Tabla con `organization_id`:** la de la fila. No se captura una fila de una empresa que ya no
     existe: borrar una empresa elimina sus filas en cascada, y copiarlas al rastro conservaría ahí
     todo lo que el borrado elimina.
   - **Tabla sin esa columna, bajo RLS** (las líneas de un extracto, una operación entre dos
     empresas): la empresa con la que actúa la conexión, porque las políticas solo le dejan cambiar
     filas de esa empresa. La excepción son las cascadas de clave foránea, que PostgreSQL ejecuta
     sin aplicar RLS. La única que llega a otra empresa es el borrado de una empresa
     (`organizations` aún no tiene política: tanda E de la fase 5). Por eso el borrado de una
     empresa se registra una vez, con `audit.capture_tenant_erasure()` (AFTER DELETE en
     `organizations`). En una transacción que registró uno, los cambios a estas tablas no se
     capturan: ni el contenido de la empresa borrada ni una fila a nombre de otra empresa.
   - **Tabla sin RLS** (las tablas de nómina de la plataforma): ninguna empresa.
   - **TRUNCATE:** vacía la tabla para todas las empresas. Es un evento de plataforma y se registra
     sin empresa.
5. **Un secreto se registra como cambiado, nunca se copia.** Las columnas cuyo nombre indica un
   secreto (`password`, `secret`, `token`, `hash`, `totp`, `private_key`, `api_key`,
   `certificate`, `cvv`, un `pin`) se guardan como `"[redactado]"`.
6. **Nadie de la aplicación puede escribir, reescribir ni detener la captura.**
   - Las funciones son `SECURITY DEFINER` y pertenecen a `virtex_audit_capture`: un rol sin
     inicio de sesión y sin BYPASSRLS. Puede anexar a `audit.row_changes`, leer los borrados de
     empresa registrados ahí y leer los ids de `organizations`. Nada más.
   - `virtex_app` tiene SELECT en la tabla, bajo una política: las filas de la empresa actual, y
     USAGE en el esquema `audit` para nombrarla. No tiene INSERT, UPDATE, DELETE, TRUNCATE, CREATE en
     el esquema ni EXECUTE sobre ninguna de sus funciones.
   - No puede desactivar ni borrar un trigger (no es dueño de ninguna tabla), reemplazar una
     función (no tiene CREATE en el esquema) ni fijar `session_replication_role` (solo un
     superusuario puede).
7. **La declaración en la entidad y el trigger en la tabla son una sola decisión.** Una entidad
   que pasa a `@Audited()` necesita una migración que dé a su tabla los dos triggers, y una que deja
   de estarlo, otra que se los quite. `row-change-audit.integration.spec.ts` falla mientras
   difieran.
8. **El subscriber convive con los triggers hasta un ciclo de CI.** Es el plan de la auditoría.
   El subscriber sigue escribiendo `audit_logs`, que es lo que muestra el producto. La prueba de
   integración compara ambos: cada fila que escribe el subscriber tiene la suya en
   `audit.row_changes`, y lo que el subscriber no ve (actualizaciones y borrados por criterio, SQL
   a mano) tiene sus filas. Cuando esa comparación haya pasado un ciclo de CI, se elimina el
   subscriber y el lector del rastro pasa a `audit.row_changes`.

## Alternativas descartadas

- **Ampliar el subscriber.** En una actualización por criterio TypeORM no entrega las filas
  afectadas, y el SQL a mano, `psql` y las migraciones siguen fuera de su alcance.
- **pgaudit.** Registra sentencias en el log del servidor, no filas con sus valores. No lleva ni
  empresa ni autor, y mezcla en un archivo los datos de todas las empresas, con una retención que
  decide la infraestructura. Sirve como complemento para auditar sesiones de operadores, no como
  rastro de negocio.
- **Decodificación lógica del WAL** (wal2json, Debezium) hacia un almacén externo. Los claims de la
  sesión no viajan en el WAL, y es asíncrona: no falla con el cambio. Es candidata para exportar el
  rastro a un almacén inmutable, no para capturarlo.
- **Un trigger `SECURITY INVOKER` que llame a una función de escritura `SECURITY DEFINER`.** La
  aplicación tendría EXECUTE sobre esa función y podría forjar filas, incluso desde un trigger
  sobre una tabla temporal propia.
- **Tomar la empresa de una tabla sin `organization_id` desde su fila padre.** El rol de captura
  tendría que leer los padres pese a RLS, con una política nueva en cada tabla padre. Y en una
  cascada el padre ya no existe. Se usa el claim, como pedía la auditoría, y se acota la excepción
  de las cascadas.
- **`pg_trigger_depth()` para reconocer una cascada.** Probado en PostgreSQL 16: los triggers de las
  filas que borra una cascada corren con profundidad 1, porque las cascadas encolan sus eventos en
  la sentencia que las causó. No sirve.
- **Un ajuste de sesión como marca de borrado de empresa.** Cualquier rol puede fijar un ajuste
  personalizado: la aplicación podría silenciar la captura. La marca es una fila del propio rastro,
  que solo escribe la captura.

## Consecuencias

- **Coste de escritura:** un INSERT más por fila cambiada, en la misma sentencia, más `to_jsonb` y la
  diferencia de columnas. Una importación grande duplica sus escrituras. Hay tres índices: el
  historial de un registro (`organization_id, table_name, entity_id, occurred_at`), BRIN por fecha,
  y uno parcial con los borrados de empresa, que son unas pocas filas.
- **Volumen y retención:** la tabla crece sin límite. El particionado por mes y la política de
  retención están pendientes; no hay purga automática.
- **El borrado de una empresa** deja un evento sin empresa y no copia las filas de la empresa. Su
  rastro anterior se queda hasta que un operador decida. Es la misma decisión que ya tenía
  `audit_logs` (`TenantErasureCompleteness1789008100000`): `DELETE FROM audit.row_changes WHERE
  organization_id = $1`, como rol de migraciones.
- **En una transacción que borró una empresa** no se registran los cambios de tablas sin
  `organization_id`, aunque sean de otra empresa (por ejemplo, el enlace de subsidiaria de la
  matriz). Es un límite aceptado.
- **Un cambio hecho fuera de la aplicación** (`psql`, una migración de datos) queda con origen
  `sql:<rol>@<programa>` y sin autor. En una tabla con `organization_id` lo ve la empresa. En una
  sin ella queda sin empresa, y solo lo ve la plataforma.
- **Un superusuario puede detener la captura** (`session_replication_role`, `ALTER TABLE … DISABLE
  TRIGGER`) o escribir en el rastro. El rol de migraciones es de confianza; su uso es un proceso de
  operación. Pendiente de infraestructura: alertar cuando se desactive un trigger `audit_*`.
- **`organizations` no está auditada** porque no es `@Audited()`. Sus cambios (razón social,
  identificación fiscal) no dejan fila; su borrado sí. Se decide en la tanda E.
- **El alcance es el de `@Audited()`:** documentos y configuración, no sus líneas. Es el mismo que
  tenía el subscriber.

## Estado en el código

- Migración: `database/migrations/1790200300000-RowChangeAudit.ts`.
- Clasificación: `audit.row_changes` en `SCOPED_TABLES` con sus tres políticas (ninguna otra), y el
  esquema `audit` en `APPLICATION_SCHEMAS` (`shared/tenancy/tenant-table-classification.ts`).
- Subscriber, que convive hasta su retirada: `audit/financial-audit.subscriber.ts`.

## Cómo se verifica

Todas las pruebas corren en PostgreSQL 16.

- `row-change-audit.integration.spec.ts`, como `virtex_app` cuando la aplicación es el sujeto:
  - las tablas con triggers son exactamente las de las entidades `@Audited()`;
  - un UPDATE con SQL directo sobre `invoices` deja su fila con autor, suplantador, origen y solo
    la columna cambiada (el criterio de aceptación de AUDIT-010);
  - una actualización y un borrado por criterio dejan una fila por registro, y el subscriber no ve
    la actualización;
  - cada fila que escribe el subscriber (alta, cambio, baja) tiene la suya;
  - un UPDATE que no cambia nada no deja fila;
  - un cambio desde fuera de la aplicación lleva los roles y el programa, y la empresa lo ve;
  - cada empresa ve sus cambios y ninguna los de otra; sin empresa no se ve nada;
  - la aplicación no puede escribir, reescribir, vaciar ni detener la captura;
  - un secreto se registra sin copiarse;
  - un cambio cuya fila no se puede escribir no se confirma;
  - un TRUNCATE es una fila sin empresa;
  - el borrado de una empresa deja un evento y no copia sus filas a nadie, aunque la conexión
    actuara con otra empresa.
- `verify:rls`: `audit.row_changes` tiene RLS forzado, sus tres políticas y ninguna más; ninguna
  tabla con políticas propias lleva `tenant_isolation`.
- `verify:previous-version`: la comprobación de arranque de la versión anterior, en modo producción
  y como `virtex_app`, no encuentra tablas sin clasificar ni esquemas sin declarar.
- `verify:rls-runtime`: un UPDATE con SQL a mano deja su fila en el rastro de la empresa, otra
  empresa no la ve y la aplicación no escribe en el rastro.
