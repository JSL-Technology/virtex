import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { CertificateVaultService } from './certificate-vault.service';

/** How many rows of one table are read per round; the next round starts after the last id. */
const BATCH = 100;

export interface RotationOutcome {
  /** Rows re-sealed under the active key. */
  resealed: number;
  /** Rows that could not be opened (their key is not in the ring): left as they are, and logged. */
  failed: number;
}

export interface RotationReport {
  certificates: RotationOutcome;
  ranges: RotationOutcome;
}

/** What one table holds sealed, and how to re-seal a row of it. */
interface SealedTable {
  readonly table: 'signing_certificates' | 'fiscal_document_ranges';
  /** The columns sealed with the same key, re-sealed together. */
  readonly columns: readonly string[];
}

const CERTIFICATES: SealedTable = { table: 'signing_certificates', columns: ['encrypted_pfx', 'encrypted_password'] };
const RANGES: SealedTable = { table: 'fiscal_document_ranges', columns: ['encrypted_secret'] };

/**
 * Re-seals what the vault holds under the active key of the signing keyring (audit 2026-12-13, A-06).
 *
 * Rotating a key is two steps for the operator: put the new key in the configuration (and the old
 * one among the retired keys), then wait until this job reports nothing left on the old key — the
 * moment the old key can leave the configuration. Nobody uploads a certificate again.
 *
 * Every night, tenant by tenant, each row whose `encryption_key_id` is not the active key's — a
 * retired key, or none at all for an envelope sealed before the keyring — is opened and sealed
 * again. The `UPDATE` only lands if the row still holds the ciphertext that was read: a certificate
 * replaced in between is left to its new value, never overwritten with the old certificate.
 *
 * A row whose key is no longer in the ring cannot be opened; it is counted, logged with its id and
 * left untouched, so a key removed too early shows up here rather than at the next signature.
 *
 * `npm run ops:rotate-signing-keys` runs the same pass at once, for a key that cannot wait until night.
 */
@Injectable()
export class SigningKeyRotationService {
  private readonly logger = new Logger(SigningKeyRotationService.name);

  constructor(
    private readonly vault: CertificateVaultService,
    private readonly dataSource: DataSource,
  ) {}

  @Cron('23 4 * * *')
  @ExclusiveJob()
  async rotateAll(): Promise<RotationOutcome | null> {
    // No key at all: a deployment that seals nothing has nothing to rotate.
    if (!this.vault.hasKeyring()) return null;
    const totals = { resealed: 0, failed: 0 };
    await forEachTenant(
      this.dataSource,
      async (organizationId) => {
        const report = await this.rotate(organizationId);
        for (const outcome of [report.certificates, report.ranges]) {
          totals.resealed += outcome.resealed;
          totals.failed += outcome.failed;
        }
      },
      undefined,
      (organizationId, error) =>
        this.logger.error(`Rotación de claves de firma falló para la empresa ${organizationId}: ${(error as Error).message}`),
    );
    if (totals.resealed || totals.failed) {
      this.logger.log(
        `Rotación de claves de firma: ${totals.resealed} registro(s) cifrado(s) de nuevo con «${this.vault.activeKeyId()}», ` +
          `${totals.failed} sin poder abrir.`,
      );
    }
    return totals;
  }

  /** Re-seals one tenant's certificates and range secrets; call it inside that tenant's context. */
  async rotate(organizationId: string): Promise<RotationReport> {
    const activeKeyId = this.vault.activeKeyId();
    return {
      certificates: await this.rotateTable(CERTIFICATES, organizationId, activeKeyId),
      ranges: await this.rotateTable(RANGES, organizationId, activeKeyId),
    };
  }

  /** Rows of one tenant still sealed with a key other than the active one, per table. */
  async pending(organizationId: string): Promise<{ certificates: number; ranges: number }> {
    const activeKeyId = this.vault.activeKeyId();
    const count = async ({ table, columns }: SealedTable) => {
      const [{ n }] = await this.dataSource.query(
        `SELECT count(*)::int AS n FROM "${table}"
          WHERE organization_id = $1 AND "${columns[0]}" IS NOT NULL AND encryption_key_id IS DISTINCT FROM $2`,
        [organizationId, activeKeyId],
      );
      return n as number;
    };
    return { certificates: await count(CERTIFICATES), ranges: await count(RANGES) };
  }

  private async rotateTable({ table, columns }: SealedTable, organizationId: string, activeKeyId: string): Promise<RotationOutcome> {
    const outcome: RotationOutcome = { resealed: 0, failed: 0 };
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows: Array<Record<string, string>> = await this.dataSource.query(
        `SELECT id, ${columns.map((column) => `"${column}"`).join(', ')} FROM "${table}"
          WHERE organization_id = $1 AND "${columns[0]}" IS NOT NULL
            AND encryption_key_id IS DISTINCT FROM $2 AND id > $3
          ORDER BY id LIMIT ${BATCH}`,
        [organizationId, activeKeyId, after],
      );
      for (const row of rows) {
        after = row.id;
        let sealed: string[];
        try {
          sealed = [];
          for (const column of columns) sealed.push(await this.vault.encrypt(await this.vault.decrypt(row[column])));
        } catch (error) {
          outcome.failed++;
          const missing = (error as { params?: { keyId?: unknown } }).params?.keyId;
          this.logger.error(
            `No se pudo abrir ${table} ${row.id} para cifrarlo de nuevo: ` +
              (missing ? `su clave «${String(missing)}» no está en el llavero.` : (error as Error).message),
          );
          continue;
        }
        const keyId = CertificateVaultService.keyIdOf(sealed[0]);
        const assignments = columns.map((column, index) => `"${column}" = $${index + 3}`).join(', ');
        const unchanged = columns.map((column, index) => `"${column}" = $${columns.length + index + 4}`).join(' AND ');
        const [, updated] = await this.dataSource.query(
          `UPDATE "${table}" SET ${assignments}, encryption_key_id = $${columns.length + 3}
            WHERE id = $1 AND organization_id = $2 AND ${unchanged}`,
          [row.id, organizationId, ...sealed, keyId, ...columns.map((column) => row[column])],
        );
        if (updated) outcome.resealed++;
      }
      if (rows.length < BATCH) return outcome;
    }
  }
}
