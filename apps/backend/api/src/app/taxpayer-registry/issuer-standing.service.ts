import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { daysBetween } from '../common/dates';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { ISSUER_IN_GOOD_STANDING, IssuerStanding, IssuerStandingPort, TaxpayerRegistry } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { ISSUER_MAY_SEND, IssuerMaySendEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { ConflictError } from '../i18n/localized.exception';
import { taxpayerRegistryOf } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { countryToday } from '../shared/fiscal-clock';
import { withTenant } from '../shared/tenancy/tenant-job';
import { TaxpayerCheck } from './entities/taxpayer-check.entity';
import { TaxpayerRegistrySettings } from './entities/taxpayer-registry-settings.entity';

/** How long someone's word that a company may send stands, while its state is still the one they saw. */
export const OVERRIDE_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Whether the authority lists the company itself as able to issue.
 *
 * A comprobante sent by a taxpayer that is suspended is refused or, worse, taken and later disowned,
 * so sending stops and the company is told, in time to put it right. It is the only thing the
 * registry stops, and it does not stop:
 *
 *  - what is already issued: documents wait in their queue and go out when this clears;
 *  - a company the registry does not list, which may be newly registered;
 *  - by a registry too old to trust, past the age at which its operators are alerted;
 *  - someone with the right to who answers for it, with a reason, for up to thirty days and only while
 *    the state is the one they answered for.
 */
@Injectable()
export class IssuerStandingService extends IssuerStandingPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly registry: TaxpayerRegistry,
    private readonly auditTrail: ChangeAuditPort,
    private readonly events: EventEmitter2,
  ) {
    super();
  }

  standingOf(organizationId: string): Promise<IssuerStanding> {
    return withTenant(this.dataSource, organizationId, () => this.read(organizationId));
  }

  private async read(organizationId: string): Promise<IssuerStanding> {
    const identity = await organizationFiscalIdentity(this.dataSource.manager, organizationId);
    if (!identity?.country || !identity.taxId || !taxpayerRegistryOf(identity.country)) return ISSUER_IN_GOOD_STANDING;
    const { taxpayer, source } = await this.registry.lookup(identity.country, identity.taxId);
    if (!taxpayer || !source) return { ...ISSUER_IN_GOOD_STANDING, source };
    if (taxpayer.status === 'ACTIVE') return { ...ISSUER_IN_GOOD_STANDING, source };

    // tenant-scope-guard-allow: how a country's registry behaves is the deployment's, not a company's.
    const settings = await this.dataSource.manager.findOneByOrFail(TaxpayerRegistrySettings, { countryCode: identity.country });
    const trusted = daysBetween(source.publishedOn, countryToday(identity.country)) <= settings.alertAfterDays;
    if (!settings.stopSuspendedIssuer || !trusted) return { stopped: false, status: taxpayer.status, source, overriddenUntil: null };

    const override = await this.dataSource.manager.findOne(TaxpayerCheck, {
      where: { organizationId, subjectType: 'ORGANIZATION', subjectId: organizationId, occasion: 'ISSUER_OVERRIDE' },
      order: { checkedAt: 'DESC' },
    });
    const until = override && override.status === taxpayer.status ? new Date(override.checkedAt.getTime() + OVERRIDE_DAYS * DAY_MS) : null;
    const overriddenUntil = until && until.getTime() > Date.now() ? until : null;
    return { stopped: !overriddenUntil, status: taxpayer.status, source, overriddenUntil };
  }

  /** Someone answers for sending anyway. Kept with who, why and against which version. */
  async override(organizationId: string, actorUserId: string, reason: string): Promise<IssuerStanding> {
    const standing = await this.standingOf(organizationId);
    if (!standing.stopped || !standing.status || !standing.source) throw new ConflictError('taxpayer_registry.issuer_not_stopped');
    const identity = await organizationFiscalIdentity(this.dataSource.manager, organizationId);
    const { status, source } = standing;
    await this.dataSource.transaction(async (manager) => {
      const { identifiers } = await manager.insert(TaxpayerCheck, {
        organizationId,
        subjectType: 'ORGANIZATION',
        subjectId: organizationId,
        occasion: 'ISSUER_OVERRIDE',
        countryCode: identity?.country as string,
        taxId: identity?.taxId as string,
        outcome: 'REGISTERED',
        status,
        versionId: source.versionId,
        actorUserId,
        reason,
      });
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId, entity: 'taxpayer_checks', entityId: identifiers[0]['id'], action: 'CREATE', before: null, after: { status, reason } },
      ]);
    });
    this.events.emit(ISSUER_MAY_SEND, { organizationId, countryCode: identity?.country as string } satisfies IssuerMaySendEvent);
    return this.standingOf(organizationId);
  }
}
