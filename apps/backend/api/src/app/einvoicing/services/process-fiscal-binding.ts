import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Which ONE company a deployment's process-wide fiscal channel belongs to (AUDIT-012).
 *
 * `EINVOICE_<CC>_*` variables configure a fiscal channel for the whole process: an endpoint, a
 * token or a user and password, and for the DGII an environment. They exist for a deployment that
 * serves one company. They used to be switched on by a flag, `EINVOICE_PROCESS_CREDENTIALS=allow`,
 * and from then on served EVERY company that had not saved a channel of its own — so in a database
 * with two companies, company B's documents were transmitted with company A's fiscal identity.
 * Nothing checked that there was one company, nor that the credential's taxpayer was the
 * company's.
 *
 * Now the channel is bound by name and by identity:
 *
 *   - `EINVOICE_PROCESS_TENANT=<organizationId>` names the company. The process channel serves
 *     that company and no other; for any other one it does not exist.
 *   - `EINVOICE_<CC>_TAXPAYER_ID` names the taxpayer the credential was issued to. It is required:
 *     the process channel of a market is used only when it equals the company's own `tax_id`
 *     (compared without separators or case). A token carries no identity a server could read, so
 *     the operator declares it, and the declaration is checked against the company, not trusted.
 *   - `EINVOICE_PROCESS_CREDENTIALS=allow` still works for one release, with a warning, and only
 *     where the database holds exactly ONE company: the boot fails if it holds more, and each use
 *     checks again, so a second company created later gets no channel rather than the first one's.
 *   - `EINVOICE_PROCESS_TENANT` naming a company that does not exist fails the boot.
 */
@Injectable()
export class ProcessFiscalBinding implements OnModuleInit {
  private readonly logger = new Logger(ProcessFiscalBinding.name);
  private warnedDeprecated = false;
  private readonly warnedTaxpayer = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** Whether this deployment configures a fiscal channel process-wide at all. */
  enabled(): boolean {
    return Boolean(this.boundTenant()) || this.legacyFlag();
  }

  /** Whether the process channel may serve this company. */
  async serves(organizationId: string): Promise<boolean> {
    const bound = this.boundTenant();
    if (bound) return bound === organizationId;
    if (!this.legacyFlag()) return false;
    this.warnDeprecated();
    const companies = await this.companyCount();
    if (companies !== 1) {
      this.logger.error(
        `EINVOICE_PROCESS_CREDENTIALS=allow ignored: the database holds ${companies} companies, and a ` +
          'process-wide fiscal channel may serve only one. Set EINVOICE_PROCESS_TENANT=<organizationId>.',
      );
      return false;
    }
    return true;
  }

  /**
   * Whether the process credential of a market may be used for this company: the company is the
   * bound one AND the declared taxpayer is the company's own.
   */
  async credentialServes(organizationId: string, countryCode: string): Promise<boolean> {
    if (!(await this.serves(organizationId))) return false;
    const variable = `EINVOICE_${countryCode.toUpperCase()}_TAXPAYER_ID`;
    const declared = compact(this.config.get<string>(variable));
    if (!declared) {
      this.warnTaxpayer(variable, `${variable} is not set: the process credential for ${countryCode.toUpperCase()} is not used until it names the taxpayer it was issued to.`);
      return false;
    }
    const [row] = await this.dataSource.query(`SELECT "tax_id" FROM "organizations" WHERE "id" = $1`, [organizationId]);
    if (compact(row?.tax_id) !== declared) {
      this.warnTaxpayer(
        variable,
        `${variable} does not match the tax id of the company the process channel is bound to: the credential is not used.`,
      );
      return false;
    }
    return true;
  }

  async onModuleInit(): Promise<void> {
    const bound = this.boundTenant();
    if (bound) {
      const [row] = await this.dataSource.query(`SELECT 1 AS found FROM "organizations" WHERE "id" = $1`, [bound]);
      if (!row) {
        throw new Error(`EINVOICE_PROCESS_TENANT=${bound} names no company in this database.`);
      }
      return;
    }
    if (!this.legacyFlag()) return;
    this.warnDeprecated();
    const companies = await this.companyCount();
    if (companies > 1) {
      throw new Error(
        `EINVOICE_PROCESS_CREDENTIALS=allow with ${companies} companies in the database: a process-wide ` +
          "fiscal channel would transmit every company's documents under one taxpayer's identity. " +
          'Set EINVOICE_PROCESS_TENANT=<organizationId> to bind it to its company.',
      );
    }
  }

  private boundTenant(): string | undefined {
    return (this.config.get<string>('EINVOICE_PROCESS_TENANT') ?? '').trim() || undefined;
  }

  private legacyFlag(): boolean {
    return this.config.get<string>('EINVOICE_PROCESS_CREDENTIALS') === 'allow';
  }

  /** `organizations` is the directory of tenants and has no policy: it can be counted without a context. */
  private async companyCount(): Promise<number> {
    const [row] = await this.dataSource.query(`SELECT count(*)::int AS n FROM "organizations"`);
    return Number(row?.n ?? 0);
  }

  private warnDeprecated(): void {
    if (this.warnedDeprecated) return;
    this.warnedDeprecated = true;
    this.logger.warn(
      'EINVOICE_PROCESS_CREDENTIALS=allow is deprecated and will be removed: bind the process fiscal ' +
        'channel to its company with EINVOICE_PROCESS_TENANT=<organizationId>.',
    );
  }

  private warnTaxpayer(variable: string, message: string): void {
    if (this.warnedTaxpayer.has(variable)) return;
    this.warnedTaxpayer.add(variable);
    this.logger.warn(message);
  }
}

/** A tax id as compared: upper case, letters and digits only (`130-45678-1` = `130456781`). */
function compact(value: string | null | undefined): string {
  return (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
