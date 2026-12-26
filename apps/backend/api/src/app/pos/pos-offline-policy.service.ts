import { Injectable } from '@nestjs/common';
import type { OfflineDocumentTypes } from '@virtex/shared/offline-signing';
import { EntityManager } from 'typeorm';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { OfflineSigningKitService } from '../einvoicing/services/offline-signing-kit.service';
import { BadRequestError } from '../i18n/localized.exception';
import { FiscalAdapterFactory } from '../invoices/adapters/fiscal-adapter.factory';
import { fiscalAuthorityOf } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import type { SaveOfflinePolicyDto } from './dto/offline-signing.dto';
import { OFFLINE_POLICY_LIMITS, PosOfflinePolicy } from './entities/pos-offline-policy.entity';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** What a company decided, or the defaults of one that decided nothing yet. */
export type OfflinePolicy = Pick<
  PosOfflinePolicy,
  'signingEnabled' | 'leaseHours' | 'consumerReserve' | 'taxpayerReserve' | 'paperReserve'
>;

const DEFAULTS: OfflinePolicy = { signingEnabled: false, leaseHours: 72, consumerReserve: 100, taxpayerReserve: 20, paperReserve: 20 };

export interface OfflinePolicyView extends OfflinePolicy {
  /** The market's authority takes documents a till signed without connectivity. */
  supported: boolean;
  /** What each reserve is a reserve of, by the market's own type codes; null where it has none. */
  documentTypes: OfflineDocumentTypes & { paper: string | null };
  limits: typeof OFFLINE_POLICY_LIMITS;
  updatedAt: string | null;
}

/** What the company decided about its tills selling without the server (R-05). */
@Injectable()
export class PosOfflinePolicyService {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly numbering: FiscalAdapterFactory,
    private readonly kits: OfflineSigningKitService,
    private readonly audit: ChangeAuditPort,
  ) {}

  async policyOf(manager: EntityManager, organizationId: string): Promise<OfflinePolicy> {
    const stored = await manager.findOne(PosOfflinePolicy, { where: { organizationId } });
    return stored ? pick(stored) : DEFAULTS;
  }

  async view(organizationId: string): Promise<OfflinePolicyView> {
    const { manager } = this.db;
    const stored = await manager.findOne(PosOfflinePolicy, { where: { organizationId } });
    const country = await this.countryOf(manager, organizationId);
    return {
      ...(stored ? pick(stored) : DEFAULTS),
      supported: this.kits.supports(country),
      documentTypes: { ...this.electronicTypes(country), paper: this.numbering.forCountry(country).tillReceiptType('CONSUMER', 'TRADITIONAL') },
      limits: OFFLINE_POLICY_LIMITS,
      updatedAt: stored?.updatedAt.toISOString() ?? null,
    };
  }

  /**
   * Turned on only when it will work: the company's own data and certificate are put through the
   * authority's rules now, with whoever can correct them looking, and not at a till that lost the
   * connection.
   */
  async save(organizationId: string, actorUserId: string, dto: SaveOfflinePolicyDto): Promise<OfflinePolicyView> {
    await this.db.transaction(async (manager) => {
      const before = await this.policyOf(manager, organizationId);
      const after: OfflinePolicy = { ...before, ...pick(dto) };
      if (after.signingEnabled) {
        const country = await this.countryOf(manager, organizationId);
        if (!country) throw new BadRequestError('pos.offline_signing.not_in_market', { authority: fiscalAuthorityOf(country) });
        await this.kits.describe(manager, organizationId, country);
      }
      await manager.upsert(PosOfflinePolicy, { organizationId, ...after, updatedBy: actorUserId, updatedAt: new Date() }, ['organizationId']);
      await this.audit.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId, entity: 'pos_offline_policies', entityId: organizationId, action: 'UPDATE', before, after },
      ]);
    });
    return this.view(organizationId);
  }

  /** The electronic types a till issues in this market. */
  electronicTypes(country: string | null): OfflineDocumentTypes {
    const adapter = this.numbering.forCountry(country);
    return { consumer: adapter.tillReceiptType('CONSUMER', 'ELECTRONIC'), taxpayer: adapter.tillReceiptType('TAXPAYER', 'ELECTRONIC') };
  }

  async countryOf(manager: EntityManager, organizationId: string): Promise<string | null> {
    return (await organizationFiscalIdentity(manager, organizationId))?.country ?? null;
  }
}

function pick(policy: OfflinePolicy): OfflinePolicy {
  const { signingEnabled, leaseHours, consumerReserve, taxpayerReserve, paperReserve } = policy;
  return { signingEnabled, leaseHours, consumerReserve, taxpayerReserve, paperReserve };
}
