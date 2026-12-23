# Conservación de registros fiscales, respaldos y recuperación

> Hallazgo H-07 de la re-auditoría del 12-12-2026. Este documento describe lo que el código
> garantiza y lo que la operación tiene que hacer. La segunda parte no se puede comprobar
> desde el repositorio: hay que verificarla en cada despliegue.

## 1. Obligación legal (República Dominicana)

| Norma | Qué exige |
|---|---|
| Código Tributario (Ley 11-92), art. 50, lit. h | Conservar libros, registros, comprobantes y documentos de las operaciones durante **10 años**. |
| Norma General 01-2020, considerando y art. 16 | Conservar los e-CF emitidos en formato electrónico, en los términos del art. 50 del CT, y exhibirlos cuando la DGII lo requiera. |
| Ley 126-02, art. 9 | El documento electrónico conservado tiene la misma eficacia probatoria que el de papel. |

Los PDF están en `docs/fiscal/do-republica-dominicana/07-marco-legal/` y se verifican con
`SHA256SUMS.txt`.

## 2. Lo que garantiza el código

### 2.1 No se pueden borrar registros fiscales dentro del plazo

Las migraciones `FiscalRecordRetention1790080000000` y `TenantFiscalRetentionByDefault1790133500000`
instalan un disparador `BEFORE DELETE` en:

| Tabla | Desde | Solo si |
|---|---|---|
| `invoices` | `issueDate` | tiene `fiscal_number` |
| `pos_sales` | `createdAt` | tiene `fiscal_number` |
| `pos_sale_returns` | `created_at` | tiene `fiscal_number` |
| `fiscal_submissions` | `created_at` | siempre |
| `received_fiscal_documents` | `received_at` | siempre |
| `fiscal_document_events` | `created_at` | siempre |
| `fiscal_contingencies` | `created_at` | siempre |
| `fiscal_submission_attempts`, `fiscal_submission_rejections`, `fiscal_submission_transitions`, `fiscal_counterparty_deliveries` | `created_at` | siempre (el historial de cada envío) |
| `fiscal_report_filings` | `created_at` | siempre (lo que se declaró y cuándo) |
| `vendor_bills`, `vendor_debit_note` | `date` | tiene `supplier_fiscal_number` (evidencia del 606) |

- El plazo se toma de `fiscal_retention_policies` según el país de la empresa: RD = 10 años.
  Un mercado que no aparece en esa tabla usa 10 años.
- El bloqueo actúa sea cual sea la vía del `DELETE`: la API, un script o una consola SQL.
- `TRUNCATE` se rechaza en todas ellas: no dispara los `BEFORE DELETE` y vaciaba la tabla entera.
- Un borrador sin número fiscal se puede descartar.
- Lo emitido se corrige como manda la norma: con una nota de crédito, una anulación o la
  comunicación de rangos no utilizados.

Además, los asientos contabilizados ya estaban protegidos (`LedgerInvariants1789000000000`).

### 2.2 Excepciones explícitas

**Corrección ordenada por la autoridad, restauración o limpieza de pruebas.** Se declara dentro
de la transacción:

```sql
BEGIN;
SET LOCAL virtex.fiscal_retention_override = 'on';
-- DELETE …
COMMIT;
```

La sentencia `SET LOCAL` queda en el registro de sentencias y deja claro quién la autorizó.

**Baja de una empresa.** La base de datos rechaza por defecto el borrado de una empresa que tenga
registros dentro del plazo. Mira todas las tablas de §2.1, no solo las facturas, y el mensaje dice
cuántos registros hay y hasta qué fecha se conservan. Para seguir adelante hacen falta las dos
declaraciones, dentro de la transacción:

```sql
BEGIN;
SET LOCAL virtex.fiscal_retention_override = 'on';
SET LOCAL virtex.fiscal_retention_reason = 'Ticket 1234: archivo fiscal entregado el 2026-12-22';
DELETE FROM organizations WHERE id = '…';
COMMIT;
```

La baja deja una fila en `fiscal_retention_closures`: qué empresa, su identificación fiscal, cuántos
registros había de cada tabla, hasta cuándo debían conservarse, el motivo y el usuario de la base de
datos. Esa tabla solo admite altas.

El rol de la aplicación (`virtex_app`) no puede borrar empresas, cambiar los plazos de
`fiscal_retention_policies` ni tocar `fiscal_retention_closures`. La baja es siempre un acto de quien
opera la base de datos.

> Hasta `TenantFiscalRetentionByDefault1790133500000` este bloqueo estaba apagado, había que
> encenderlo con `virtex.fiscal_retention_tenant` y solo miraba facturas y ventas de caja (hallazgo
> R-06). Ese ajuste ya no existe: si quedó en una base de datos, se quita con
> `ALTER DATABASE virtex RESET virtex.fiscal_retention_tenant`.

### 2.3 El archivo fiscal electrónico

En **Configuración › Comprobantes fiscales › Archivo fiscal electrónico**, la empresa descarga un ZIP
por año o por mes (`GET /einvoicing/archive/download?period=2026` o `2026-12`). Hace falta poder ver
facturas y cuentas por pagar, y cada descarga queda en la pista de auditoría.

| Contenido | Qué es |
|---|---|
| `emitidos/`, `recibidos/`, `declaraciones/` por mes | Cada XML firmado, tal como se envió o llegó; su acuse (`.acuse.xml`) y las versiones que la autoridad rechazó (`.rechazado.xml`) |
| `.registro.json` junto a cada uno | Estado, código de seguimiento, fechas y respuesta de la autoridad |
| `indice.csv` | Una línea por documento, con su huella SHA-256 |
| `SHA256SUMS.txt` | La huella de cada archivo. Se comprueba con `sha256sum -c SHA256SUMS.txt` |
| `LEEME.txt` | Qué contiene, cuánto hay que conservarlo y cómo se comprueba |

Solo lleva documentos **electrónicos**. Los comprobantes en papel, los PDF, los libros contables y los
archivos de las declaraciones (606, 607, 608…) se exportan desde sus propias pantallas.

### 2.4 Procedimiento de baja de un cliente

1. El cliente descarga, o recibe, el archivo fiscal de cada año de §2.3, y comprueba las huellas.
2. Exporta lo que ese archivo no lleva: libros, comprobantes en papel y declaraciones presentadas.
3. Se deja constancia escrita de la entrega.
4. Se conserva un respaldo cifrado de la empresa durante el plazo contractual acordado. La obligación
   legal de conservar es del contribuyente; el contrato debe decir si el proveedor también conserva.
5. Se ejecuta la baja de §2.2, con el número del ticket y la fecha de entrega en el motivo.

## 3. Respaldos

| Herramienta | Qué hace |
|---|---|
| `tools/db/backup.sh <dir>` | Hace `pg_dump` en formato personalizado y comprimido, con `.sha256`. Con `BACKUP_GPG_RECIPIENT` el volcado se cifra y nunca queda en claro. `BACKUP_KEEP_DAYS` poda los volcados locales antiguos, nunca registros de la base. |
| `tools/db/restore-test.sh <dump>` | Comprueba el hash y restaura en una base temporal. Compara con el origen: migraciones, facturas con número fiscal, envíos fiscales, asientos, tablas con RLS y guardas de conservación. Después borra la base temporal. |

CI ejecuta ambos en cada cambio, en el paso «Backup and restore test», sobre el esquema migrado.
Con eso se demuestra que el formato se puede restaurar. No demuestra que los respaldos de
producción existan: eso se verifica en la operación.

### 3.1 Objetivos recomendados para producción

| Objetivo | Valor | Cómo se consigue |
|---|---|---|
| RPO (pérdida máxima) | ≤ 5 min | Archivado continuo de WAL o PITR del proveedor gestionado (RDS, Cloud SQL, Azure Flexible Server). |
| RTO (tiempo de recuperación) | ≤ 60 min | Restauración de PITR más el despliegue de la imagen de la API (`apps/backend/api/Dockerfile`). |
| Copia lógica | diaria, cifrada, fuera de la región | `tools/db/backup.sh` con `BACKUP_GPG_RECIPIENT`, almacenamiento con bloqueo de objetos (WORM) y retención ≥ 10 años para los volcados mensuales. |
| Prueba de restauración | mensual | `tools/db/restore-test.sh` sobre el último volcado de producción; archivar la salida como evidencia. |

El procedimiento de recuperación, y el simulacro que lo mide, están en `recuperacion-ante-desastres.md`.

### 3.2 Lo que queda fuera del código

- Contratar y configurar el almacenamiento WORM y el PITR del proveedor. Para AWS está escrito en
  `deploy/terraform/`: PITR de 35 días y copias diarias y mensuales (10 años) en una bóveda de otra
  región. Falta aplicarlo, y activar el bloqueo definitivo de la bóveda (`lock_after_days`).
- Custodiar las claves: la clave GPG de los respaldos, `SIGNING_CERT_ENCRYPTION_KEY` y
  `JWT_SECRET`, en un KMS o gestor de secretos, con copia fuera de línea. Sin la clave de la
  bóveda, los certificados restaurados no se pueden descifrar.
- Ejecutar y archivar la prueba mensual de restauración.
