import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { StatedNumber, TaxpayerAnswer, TaxpayerCheckRequest, TaxpayerChecks, TaxpayerRegistry, TaxpayerRemark, TaxpayerSubjectType } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { addNotice } from '../i18n/request-notices';
import { type TaxpayerStatus, taxpayerRegistryOf } from '../markets';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { currentActor, currentOrganizationId } from '../shared/tenancy/tenant-context';
import { runAsTenantJob, withTenant } from '../shared/tenancy/tenant-job';
import { TaxpayerCheck } from './entities/taxpayer-check.entity';

/** Checks of one record shown: the latest, not its whole life. */
const CHECKS_SHOWN = 50;

/** What is said of a number that is not an active taxpayer's. */
const STATE_NOTICES: Record<Exclude<TaxpayerStatus, 'ACTIVE'> | 'NOT_LISTED', string> = {
  NOT_LISTED: 'taxpayer_registry.notice.not_listed',
  SUSPENDED: 'taxpayer_registry.notice.suspended',
  TEMPORARY_CLOSURE: 'taxpayer_registry.notice.temporary_closure',
  DEREGISTERED: 'taxpayer_registry.notice.deregistered',
  ANNULLED: 'taxpayer_registry.notice.annulled',
  REJECTED: 'taxpayer_registry.notice.rejected',
};
/** Whoever is bought from: their state is also the tax credit of what they sell. */
const BOUGHT_FROM: readonly TaxpayerSubjectType[] = ['SUPPLIER', 'PURCHASE_DOCUMENT'];

/** What the registry answered about a company's records: asked, told and kept (`taxpayer_checks`). */
@Injectable()
export class TaxpayerChecksService extends TaxpayerChecks {
  private readonly logger = new Logger(TaxpayerChecksService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly registry: TaxpayerRegistry,
  ) {
    super();
  }

  async record(request: TaxpayerCheckRequest): Promise<TaxpayerAnswer | null> {
    const [answer] = await this.ask(request.organizationId, request.subjectType, [request]);
    if (!answer) return null;
    remarksOf(request.subjectType, answer).forEach(addNotice);
    try {
      // A company that has just been created is not the one whoever created it is working in.
      const asCompany = currentOrganizationId() === request.organizationId ? withTenant : runAsTenantJob;
      const actorUserId = currentActor()?.userId ?? null;
      await asCompany(this.dataSource, request.organizationId, () =>
        this.dataSource.manager.insert(TaxpayerCheck, {
          organizationId: request.organizationId,
          subjectType: request.subjectType,
          subjectId: request.subjectId,
          occasion: request.occasion,
          countryCode: answer.countryCode,
          taxId: answer.taxId,
          outcome: answer.outcome,
          status: answer.taxpayer?.status ?? null,
          versionId: answer.source?.versionId ?? null,
          actorUserId,
        }),
      );
    } catch (error) {
      // The document or the record it accompanies is done and stands: what is lost is its evidence, and that is said.
      this.logger.error({ event: 'taxpayer_check_not_kept', organizationId: request.organizationId, subject: request.subjectType, subjectId: request.subjectId, error: (error as Error).message });
    }
    return answer;
  }

  async remarksOn(organizationId: string, subjectType: TaxpayerSubjectType, stated: readonly StatedNumber[]): Promise<TaxpayerRemark[][]> {
    return (await this.ask(organizationId, subjectType, stated)).map((answer) => (answer ? remarksOf(subjectType, answer) : []));
  }

  async tellIfAnother(stated: StatedNumber, name: string): Promise<void> {
    if (!isListedKind(stated)) return;
    try {
      const same = await this.registry.nameMatches(stated.countryCode, stated.taxId, name);
      if (same === false) addNotice({ code: 'document_of_another', messageKey: 'taxpayer_registry.notice.of_another', messageParams: {} });
    } catch (error) {
      this.logger.warn({ event: 'taxpayer_not_asked', error: (error as Error).message });
    }
  }

  /** The answer about each number, in order; null where there was nothing to ask, or nobody to ask it of. */
  private async ask(organizationId: string, subjectType: TaxpayerSubjectType, stated: readonly StatedNumber[]): Promise<Array<TaxpayerAnswer | null>> {
    let asked: Array<ListedNumber | null> = stated.map(() => null);
    const answers = new Map<string, Map<string, TaxpayerAnswer>>();
    try {
      const ofItsOwnCountry = stated.some(({ taxId, countryCode }) => taxId && !countryCode);
      const own = ofItsOwnCountry ? (await organizationFiscalIdentity(this.dataSource.manager, organizationId))?.country : null;
      asked = stated.map((number) => ({ ...number, countryCode: number.countryCode ?? own })).map((number) => (isListedKind(number) ? number : null));
      for (const country of new Set(asked.flatMap((number) => (number ? [number.countryCode] : [])))) {
        answers.set(country, await this.registry.lookupMany(country, asked.flatMap((number) => (number?.countryCode === country ? [number.taxId] : []))));
      }
    } catch (error) {
      this.logger.warn({ event: 'taxpayer_not_asked', subject: subjectType, error: (error as Error).message });
    }
    return asked.map((number) => {
      const answer = number && answers.get(number.countryCode)?.get(number.taxId);
      return answer?.source ? answer : null;
    });
  }

  /** What the registry said of a record, newest first. */
  history(organizationId: string, subjectType: TaxpayerSubjectType, subjectId: string): Promise<TaxpayerCheck[]> {
    return this.dataSource.getRepository(TaxpayerCheck).find({
      where: { organizationId, subjectType, subjectId },
      order: { checkedAt: 'DESC' },
      take: CHECKS_SHOWN,
    });
  }
}

type ListedNumber = StatedNumber & { countryCode: string; taxId: string };

/** A number of a document some market's registry lists. */
function isListedKind(stated: StatedNumber): stated is ListedNumber {
  const registry = taxpayerRegistryOf(stated.countryCode);
  return !!registry && !!stated.taxId && (!stated.documentType || registry.documentTypes.includes(stated.documentType));
}

function remarksOf(subjectType: TaxpayerSubjectType, { outcome, taxpayer, taxId, source }: TaxpayerAnswer): TaxpayerRemark[] {
  const state = outcome === 'NOT_LISTED' ? outcome : (taxpayer?.status ?? 'ACTIVE');
  if (state === 'ACTIVE') return [];
  const said: TaxpayerRemark = {
    code: state === 'NOT_LISTED' ? 'taxpayer_not_listed' : 'taxpayer_not_active',
    messageKey: STATE_NOTICES[state],
    messageParams: { taxId, authority: source?.authority, date: source?.publishedOn },
  };
  if (state === 'NOT_LISTED' || !BOUGHT_FROM.includes(subjectType)) return [said];
  return [said, { code: 'tax_credit_at_risk', messageKey: 'taxpayer_registry.notice.credit_at_risk', messageParams: {} }];
}
