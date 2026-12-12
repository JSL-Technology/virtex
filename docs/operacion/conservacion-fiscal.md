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

La migración `FiscalRecordRetention1790080000000` instala un disparador `BEFORE DELETE` en:

| Tabla | Desde | Solo si |
|---|---|---|
| `invoices` | `issueDate` | tiene `fiscal_number` |
| `pos_sales` | `createdAt` | tiene `fiscal_number` |
| `pos_sale_returns` | `created_at` | tiene `fiscal_number` |
| `fiscal_submissions` | `created_at` | siempre |
| `received_fiscal_documents` | `received_at` | siempre |
| `fiscal_document_events` | `created_at` | siempre |
| `fiscal_contingencies` | `created_at` | siempre |
| `vendor_bills` | `date` | tiene `supplier_fiscal_number` (evidencia del 606) |

- El plazo se toma de `fiscal_retention_policies` según el país de la empresa: RD = 10 años.
  Un mercado que no aparece en esa tabla usa 10 años.
- El bloqueo actúa sea cual sea la vía del `DELETE`: la API, un script o una consola SQL.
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

**Baja del inquilino.** Al borrar la organización, la cascada elimina sus registros, porque es
una decisión de operador y no una vía de la aplicación. Para que la base de datos rechace
también la baja de un inquilino con comprobantes dentro del plazo, active esto en producción:

```sql
ALTER DATABASE virtex SET virtex.fiscal_retention_tenant = 'on';
```

Con ese ajuste, la baja exige la excepción de arriba.

### 2.3 Procedimiento de baja de un cliente

1. Entregar al cliente su exportación completa: los XML firmados de cada e-CF y sus acuses
   (`fiscal_submissions`, `received_fiscal_documents`), los PDF y los libros. Dejar constancia
   escrita de la entrega.
2. Conservar un respaldo cifrado del inquilino durante el plazo contractual acordado. La
   obligación legal de conservar es del contribuyente; el contrato debe decir si el proveedor
   también conserva.
3. Ejecutar la baja con `SET LOCAL virtex.fiscal_retention_override = 'on'` y registrar el
   ticket en la bitácora.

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
| RTO (tiempo de recuperación) | ≤ 4 h | Restauración de PITR más el despliegue de la imagen de la API (`apps/backend/api/Dockerfile`). |
| Copia lógica | diaria, cifrada, fuera de la región | `tools/db/backup.sh` con `BACKUP_GPG_RECIPIENT`, almacenamiento con bloqueo de objetos (WORM) y retención ≥ 10 años para los volcados mensuales. |
| Prueba de restauración | mensual | `tools/db/restore-test.sh` sobre el último volcado de producción; archivar la salida como evidencia. |

### 3.2 Lo que queda fuera del código

- Contratar y configurar el almacenamiento WORM y el PITR del proveedor.
- Custodiar las claves: la clave GPG de los respaldos, `SIGNING_CERT_ENCRYPTION_KEY` y
  `JWT_SECRET`, en un KMS o gestor de secretos, con copia fuera de línea. Sin la clave de la
  bóveda, los certificados restaurados no se pueden descifrar.
- Ejecutar y archivar la prueba mensual de restauración.
