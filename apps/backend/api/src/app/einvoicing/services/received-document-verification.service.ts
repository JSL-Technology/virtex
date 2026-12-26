import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ExternalEffectDisabledError } from '../../config/external-effects';
import { BadRequestError, NotFoundError } from '../../i18n/localized.exception';
import {
  ReceivedAuthorityStatus,
  type ReceivedDocumentVerifier,
  ReceivedDocumentVerifierRegistry,
  type ReceivedVerification,
} from '../../contracts/fiscal-records/received-document-verification.contract';
import {
  ReceivedFiscalDocument,
  ReceivedFiscalDocumentKind,
  ReceivedFiscalDocumentStatus,
} from '../entities/received-fiscal-document.entity';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { AuthorityServiceNotOfferedError } from '../regimes/fiscal-regime.types';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

export type { ReceivedVerification };

/**
 * Asks the tax authority whether a document a supplier issued to the company is valid, and keeps
 * the answer on the received document (audit 2026-12-12, H-04).
 *
 * A document the receptor acknowledged proves its schema, its signature and its addressee; only the
 * authority can say it was reported and accepted. The answer is asked again each time a bill is to
 * be proposed from a document not yet accepted, and reused once it is — an acceptance is not
 * withdrawn by the DGII, an annulment (rechazo) is final, and «no encontrado» can change while the
 * supplier's transmission is in progress.
 */
@Injectable()
export class ReceivedDocumentVerificationService implements ReceivedDocumentVerifier, OnModuleInit {
  private readonly logger = new Logger(ReceivedDocumentVerificationService.name);

  constructor(
    @InjectTenantRepository(ReceivedFiscalDocument)
    private readonly received: Repository<ReceivedFiscalDocument>,
    private readonly regimes: FiscalRegimeRegistry,
    private readonly registry: ReceivedDocumentVerifierRegistry,
    private readonly db: TenantUnitOfWork,
  ) {}

  /** Purchasing asks through the registry (ContractsModule), never by importing this module. */
  onModuleInit(): void {
    this.registry.register(this);
  }

  async verify(organizationId: string, receivedId: string): Promise<ReceivedVerification> {
    return this.db.within(organizationId, async () => {
      const manager = this.received.manager;
      const row = await this.received.findOne({ where: { organizationId, id: receivedId } });
      if (!row) throw new NotFoundError('accounts_payable.received_document_not_found');
      if (row.kind !== ReceivedFiscalDocumentKind.FISCAL_DOCUMENT || row.status !== ReceivedFiscalDocumentStatus.RECEIVED) {
        throw new BadRequestError('accounts_payable.received_document_not_a_purchase');
      }
      if (row.authorityStatus === ReceivedAuthorityStatus.ACCEPTED || row.authorityStatus === ReceivedAuthorityStatus.CONDITIONAL) {
        return { checked: true, status: row.authorityStatus, checkedAt: row.authorityCheckedAt ?? new Date() };
      }
      const adapter = this.regimes.forCountry(row.countryCode);
      if (!adapter?.verifyReceived) return { checked: false, reason: 'no_authority_query' };

      let verdict;
      try {
        verdict = await adapter.verifyReceived(organizationId, manager, {
          issuerTaxId: row.issuerTaxId,
          documentNumber: row.documentNumber,
          buyerTaxId: row.buyerTaxId ?? null,
          payload: row.payload,
        });
      } catch (error) {
        // A process that may not call out (development, tests) cannot ask; production always can,
        // and an unreachable authority surfaces as the 503 it is — try again later.
        if (error instanceof ExternalEffectDisabledError) return { checked: false, reason: 'external_effects_disabled' };
        // The environment the company works in has no such query (R-21: the DGII's certification):
        // nobody can be asked, and a document there carries no fiscal validity to verify.
        if (error instanceof AuthorityServiceNotOfferedError) return { checked: false, reason: 'not_offered_in_environment' };
        throw error;
      }

      let status = verdict.status as ReceivedAuthorityStatus;
      // Accepted with another total is not THIS document: what arrived was altered after it was
      // reported, or a different document carries its number.
      const stated = row.total === null || row.total === undefined ? null : Number(row.total);
      if (
        (status === ReceivedAuthorityStatus.ACCEPTED || status === ReceivedAuthorityStatus.CONDITIONAL) &&
        verdict.total !== null &&
        stated !== null &&
        Math.abs(verdict.total - stated) > 0.01
      ) {
        this.logger.warn(
          `Received document ${row.documentNumber} from ${row.issuerTaxId}: the authority records ${verdict.total}, the document says ${stated}.`,
        );
        status = ReceivedAuthorityStatus.REJECTED;
      }

      const checkedAt = new Date();
      await this.received.update(
        { id: row.id, organizationId },
        { authorityStatus: status, authorityCheckedAt: checkedAt, authorityResponse: verdict.raw as never },
      );
      return { checked: true, status, checkedAt };
    });
  }
}
