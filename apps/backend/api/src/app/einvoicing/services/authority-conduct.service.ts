import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { FiscalEnvironment } from '@virtex/shared/types';
import { FISCAL_ENVIRONMENTS } from '../entities/fiscal-regime-settings.entity';
import { certificatePolicyFor } from '../contracts/certificate-policy';
import { fiscalAuthoritySuspensions } from './fiscal-metrics';
import { AuthorityMessageView, authorityMessagesOf } from '../../markets';

/** A suspension of the exchange with the authority, as `fiscal_regime_settings` holds it. */
export interface AuthoritySuspension {
  since: Date;
  environment: FiscalEnvironment;
  /** The certificate the authority refused; a different active certificate lifts the suspension. */
  certificateId: string | null;
  /** What the authority said, verbatim and joined, for the log. */
  reason: string | null;
  /** What the authority said, one message at a time and verbatim, for a screen to word. */
  messages: string[];
  /** The same, as a screen shows them: each in the reader's language where the catalogue knows it. */
  authorityMessages: AuthorityMessageView[];
}

/**
 * How this product behaves towards a fiscal authority, apart from any one document (audit
 * 2026-12-13, F-01 and F-02; DGII, «Estándares de Comportamiento Esperado en la Integración»).
 *
 *  - **The environment a company works in** (`environmentOf`): pre-certification, certification or
 *    production, from its regime settings. A document is pinned to the environment it was first
 *    sent to, so changing environments never sends a test document to production or the other way.
 *  - **Stopping on refused credentials** (`suspend`, `activeSuspension`): when the authority refuses
 *    the company's credentials (a certificate not delegated for the RNC, an RNC not authorised as an
 *    issuer), every further authentication would be refused the same way. The standards ask the
 *    integrator to stop and escalate configuration errors instead of repeating them. The exchange is
 *    suspended for that company and environment until the cause plausibly changed — another
 *    certificate is active, the environment changed — or a person resumes it.
 *
 * The suspension is stored on the settings row rather than in memory, so every replica honours it
 * and a restart does not resume the requests the authority is refusing.
 *
 *  - **Recovering from an outage** (`markUnreachable`, `markAnswered`, `outage`): an exchange that
 *    finds the authority unreachable starts or extends an outage; a verdict on a document sent after
 *    it ends it (R-09, the standards' §5.2). Stored in `fiscal_authority_reachability` for the same
 *    reason, and apart from the settings: recording an outage must not pin an environment.
 */
@Injectable()
export class AuthorityConductService {
  private readonly logger = new Logger(AuthorityConductService.name);

  constructor(private readonly dataSource: DataSource) {}

  /** The environment the company sends to; certification until it chooses otherwise. */
  async environmentOf(organizationId: string, countryCode: string, manager: EntityManager = this.dataSource.manager): Promise<FiscalEnvironment> {
    const rows: Array<{ environment: string | null }> = await manager.query(
      `SELECT "environment" FROM "fiscal_regime_settings" WHERE "organization_id" = $1 AND "country_code" = $2`,
      [organizationId, countryCode.toUpperCase()],
    );
    const value = rows[0]?.environment as FiscalEnvironment | undefined;
    return value && FISCAL_ENVIRONMENTS.includes(value) ? value : FiscalEnvironment.CERTIFICATION;
  }

  /**
   * The suspension in force for the company's current environment, or null.
   *
   * A suspension whose cause no longer holds is lifted on read: the environment it was given in is
   * not the current one, or the company activated a certificate other than the one refused.
   */
  async activeSuspension(organizationId: string, countryCode: string): Promise<AuthoritySuspension | null> {
    const country = countryCode.toUpperCase();
    const rows: Array<{
      environment: string;
      since: Date | null;
      suspended_environment: string | null;
      certificate_id: string | null;
      reason: string | null;
      messages: unknown;
    }> = await this.dataSource.query(
      `SELECT "environment", "authority_suspended_at" AS since, "authority_suspended_environment" AS suspended_environment,
              "authority_suspended_certificate_id" AS certificate_id, "authority_suspension_reason" AS reason,
              "authority_suspension_messages" AS messages
         FROM "fiscal_regime_settings" WHERE "organization_id" = $1 AND "country_code" = $2`,
      [organizationId, country],
    );
    const row = rows[0];
    if (!row?.since || !row.suspended_environment) return null;
    const words = Array.isArray(row.messages) ? row.messages.filter((m): m is string => typeof m === 'string') : [];
    const current = await this.activeCertificateId(organizationId, country);
    if (row.suspended_environment !== row.environment || (row.certificate_id && current !== row.certificate_id)) {
      await this.lift(organizationId, country, 'cause changed');
      return null;
    }
    return {
      since: new Date(row.since),
      environment: row.suspended_environment as FiscalEnvironment,
      certificateId: row.certificate_id,
      reason: row.reason,
      messages: words,
      authorityMessages: authorityMessagesOf(country, words),
    };
  }

  /**
   * Stop talking to the authority for this company and environment: it refused the credentials.
   * Idempotent; the first refusal's time is kept, and the words are the latest the authority gave —
   * verbatim, one by one, and none where it gave none: this application's own placeholder is never
   * kept as if the authority had said it.
   */
  async suspend(organizationId: string, countryCode: string, authorityMessages: readonly string[]): Promise<void> {
    const country = countryCode.toUpperCase();
    const words = authorityMessages.filter((message) => typeof message === 'string' && message.trim() !== '');
    const reason = words.length ? words.join(' · ').slice(0, 2000) : null;
    const environment = await this.environmentOf(organizationId, country);
    const certificateId = await this.activeCertificateId(organizationId, country);
    await this.dataSource.query(
      `INSERT INTO "fiscal_regime_settings" ("organization_id", "country_code", "environment",
              "authority_suspended_at", "authority_suspended_environment", "authority_suspended_certificate_id", "authority_suspension_reason",
              "authority_suspension_messages")
       VALUES ($1, $2, $3, now(), $3, $4, $5, $6::jsonb)
       ON CONFLICT ("organization_id", "country_code") DO UPDATE SET
              "authority_suspended_at" = COALESCE("fiscal_regime_settings"."authority_suspended_at", now()),
              "authority_suspended_environment" = $3,
              "authority_suspended_certificate_id" = $4,
              "authority_suspension_reason" = $5,
              "authority_suspension_messages" = $6::jsonb`,
      [organizationId, country, environment, certificateId, reason, JSON.stringify(words)],
    );
    fiscalAuthoritySuspensions.inc({ country, environment });
    this.logger.warn(`${country}: exchange with the authority suspended for ${organizationId} (${environment}): ${reason ?? '(no words)'}`);
  }

  /** Resume the exchange. True when there was a suspension to lift. */
  async lift(organizationId: string, countryCode: string, why = 'resumed by a person'): Promise<boolean> {
    const result = await this.dataSource.query(
      `UPDATE "fiscal_regime_settings"
          SET "authority_suspended_at" = NULL, "authority_suspended_environment" = NULL,
              "authority_suspended_certificate_id" = NULL, "authority_suspension_reason" = NULL,
              "authority_suspension_messages" = NULL
        WHERE "organization_id" = $1 AND "country_code" = $2 AND "authority_suspended_at" IS NOT NULL
        RETURNING "id"`,
      [organizationId, countryCode.toUpperCase()],
    );
    const lifted = affectedRows(result) > 0;
    if (lifted) this.logger.log(`${countryCode.toUpperCase()}: exchange with the authority resumed for ${organizationId} (${why})`);
    return lifted;
  }

  // ── recovery after the authority could not be reached (R-09) ─────────────────────────────────

  /**
   * An exchange found the authority unreachable: an outage starts, or goes on. From now, what is
   * owed from it is sent a few documents at a time until the authority decides on one sent after
   * this moment (`services/contingency-recovery.ts`).
   */
  async markUnreachable(organizationId: string, countryCode: string): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "fiscal_authority_reachability" ("organization_id", "country_code", "unreachable_since", "unreachable_at", "updated_at")
       VALUES ($1, $2, now(), now(), now())
       ON CONFLICT ("organization_id", "country_code") DO UPDATE SET
              "unreachable_since" = COALESCE("fiscal_authority_reachability"."unreachable_since", now()),
              "unreachable_at" = GREATEST(COALESCE("fiscal_authority_reachability"."unreachable_at", now()), now()),
              "updated_at" = now()`,
      [organizationId, countryCode.toUpperCase()],
    );
  }

  /**
   * The authority decided on a document sent at `sentAt`. Sent after the latest finding that it was
   * unreachable, the verdict ends the outage: the authority received and processed it. True when it
   * did end one. A verdict on a document sent before says nothing of the reception now.
   */
  async markAnswered(organizationId: string, countryCode: string, sentAt: Date): Promise<boolean> {
    const result = await this.dataSource.query(
      `UPDATE "fiscal_authority_reachability"
          SET "unreachable_since" = NULL, "unreachable_at" = NULL, "recovered_at" = now(), "updated_at" = now()
        WHERE "organization_id" = $1 AND "country_code" = $2
          AND "unreachable_at" IS NOT NULL AND "unreachable_at" < $3
        RETURNING "organization_id"`,
      [organizationId, countryCode.toUpperCase(), sentAt],
    );
    const ended = affectedRows(result) > 0;
    if (ended) this.logger.log(`${countryCode.toUpperCase()}: the authority decided on a document sent after the outage; ${organizationId} drains what it owes`);
    return ended;
  }

  /** Since when, and until when last, the authority was found unreachable; null while it is not. */
  async outage(organizationId: string, countryCode: string): Promise<{ since: Date; latest: Date } | null> {
    const rows: Array<{ since: Date | null; latest: Date | null }> = await this.dataSource.query(
      `SELECT "unreachable_since" AS since, "unreachable_at" AS latest FROM "fiscal_authority_reachability"
        WHERE "organization_id" = $1 AND "country_code" = $2`,
      [organizationId, countryCode.toUpperCase()],
    );
    const row = rows[0];
    return row?.since && row.latest ? { since: new Date(row.since), latest: new Date(row.latest) } : null;
  }

  private async activeCertificateId(organizationId: string, countryCode: string): Promise<string | null> {
    const regime = certificatePolicyFor(countryCode)?.regime;
    if (!regime) return null;
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "signing_certificates"
        WHERE "organization_id" = $1 AND "regime" = $2 AND "is_active" = true
        ORDER BY "created_at" DESC LIMIT 1`,
      [organizationId, regime],
    );
    return rows[0]?.id ?? null;
  }
}

/** Rows touched by an `UPDATE … RETURNING`: the postgres driver answers `[rows, affectedCount]`. */
function affectedRows(result: unknown): number {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0].length;
  return Array.isArray(result) ? result.length : 0;
}
