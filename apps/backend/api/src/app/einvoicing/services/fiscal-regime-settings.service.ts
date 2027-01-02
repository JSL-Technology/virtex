import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FiscalEnvironment, FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';
import { FiscalDocumentRange } from '../entities/fiscal-document-range.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { FiscalRangeService } from './fiscal-range.service';
import {
  RegisterFiscalRangeDto,
  UpsertFiscalRegimeSettingsDto,
} from '../dto/fiscal-regime-settings.dto';
import { BadRequestError, ConflictError } from '../../i18n/localized.exception';
import {
  FISCAL_SETTINGS_FIELDS,
  knownMarket,
  marketEnvironmentLimitations,
  marketEnvironments,
} from '../../markets';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** A range as it is safe to show: everything except the secret. */
export interface FiscalRangeView {
  id: string;
  documentType: string;
  series: string;
  startsAt: number;
  endsAt: number;
  currentSequence: number;
  remaining: number;
  isActive: boolean;
  validUntil: string | null;
  authorizationCode: string | null;
  /** Whether the range carries the material the authority issued with it, never the material. */
  hasSecret: boolean;
  secretKind: string | null;
  /** In force with fewer than 50 numbers, or a tenth of the range, left. */
  runningLow: boolean;
  /** The authorisation lapsed, in the tenant's own calendar. */
  expired: boolean;
}

/**
 * The tenant's own e-invoicing configuration: the regime settings, and the ranges they were
 * authorised to issue from.
 *
 * ## The country is not a parameter
 *
 * Both are keyed by the tenant's own country, read from the organization rather than taken from
 * the request. A tenant configuring a Chilean CAF against a Colombian resolution is not a scenario
 * worth supporting, and accepting a country from the caller would let one tenant's misconfiguration
 * look exactly like another tenant's legitimate setup.
 */
@Injectable()
export class FiscalRegimeSettingsService {
  constructor(
    @InjectTenantRepository(FiscalRegimeSettings)
    private readonly settings: Repository<FiscalRegimeSettings>,
    @InjectTenantRepository(FiscalDocumentRange)
    private readonly ranges: Repository<FiscalDocumentRange>,
    @InjectTenantRepository(Organization)
    private readonly organizations: Repository<Organization>,
    private readonly rangeService: FiscalRangeService,
    private readonly db: TenantUnitOfWork,
  ) {}

  /** The tenant's market, uppercased: the key of its regime and of its settings row. */
  async countryOf(organizationId: string): Promise<string> {
    const organization = await this.organizations.findOne({
      where: { id: organizationId },
      select: ['id', 'country'],
    });
    const country = (organization?.country ?? '').toUpperCase();
    if (!country) throw new BadRequestError('einvoicing.organization_has_no_country_set_without');
    return country;
  }

  async find(organizationId: string): Promise<FiscalRegimeSettings | null> {
    const countryCode = await this.countryOf(organizationId);
    return this.settings.findOne({ where: { organizationId, countryCode } });
  }

  async upsert(
    organizationId: string,
    dto: UpsertFiscalRegimeSettingsDto,
  ): Promise<FiscalRegimeSettings> {
    const countryCode = await this.countryOf(organizationId);
    const existing = await this.settings.findOne({ where: { organizationId, countryCode } });

    const { environment, ...rest } = dto;
    // The environment decides whether documents have legal effect: it changes through its own,
    // re-authenticated door (`setEnvironment`), never as one field among the establishment codes.
    const current = existing?.environment ?? FiscalEnvironment.CERTIFICATION;
    if (environment !== undefined && environment !== current) {
      throw new ConflictError('einvoicing.environment_changes_through_its_own_control');
    }
    const row = existing ?? this.settings.create({ organizationId, countryCode });
    Object.assign(row, rest);
    this.assertDeclaredByMarket(countryCode, row);
    await this.assertIssuerResolution(organizationId, row);
    return this.settings.save(row);
  }

  /**
   * A setting holds a value only where the company's market declares it (F-62): among its settings
   * fields (`markets/<cc>/einvoicing.ts`, `settingsFields`), or, for the receptor's authentication,
   * as a service its authority defines (`inboundAuthentication`). This service knows no country
   * (F-52). The row as it would be stored is what is judged, so a value left from before is named as
   * well as one sent now. The database holds the same (`CHK_fiscal_regime_settings_market_fields`);
   * it is refused here first, by name.
   */
  private assertDeclaredByMarket(countryCode: string, row: FiscalRegimeSettings): void {
    const einvoicing = knownMarket(countryCode)?.einvoicing;
    const declared: readonly string[] = einvoicing?.settingsFields ?? [];
    const undeclared = FISCAL_SETTINGS_FIELDS.find(
      (field) => row[field] !== null && row[field] !== undefined && !declared.includes(field),
    );
    if (undeclared) {
      throw new BadRequestError('einvoicing.setting_not_in_market', { field: undeclared, country: countryCode });
    }
    if (row.inboundAuthentication && einvoicing?.inboundAuthentication !== true) {
      throw new BadRequestError('einvoicing.setting_not_in_market', { field: 'inboundAuthentication', country: countryCode });
    }
  }

  /**
   * The resolution by which the authority authorised the company to issue (F-48) is one fact: its
   * number and its date, or neither, given on a day that has come in the company's own calendar.
   * The database holds the pairing (`CHK_fiscal_regime_settings_issuer_resolution`); it is refused
   * here first, by name. Which market takes one is `assertDeclaredByMarket`'s.
   */
  private async assertIssuerResolution(organizationId: string, row: FiscalRegimeSettings): Promise<void> {
    const number = row.issuerResolutionNumber ?? null;
    const date = row.issuerResolutionDate ?? null;
    if (number === null && date === null) return;
    if (number === null || date === null) throw new BadRequestError('einvoicing.issuer_resolution_incomplete');
    const today = await organizationToday(this.db.manager, organizationId);
    if (date > today) throw new BadRequestError('einvoicing.issuer_resolution_in_future', { date, today });
  }

  /** The environments the company's market offers, from the safest (audit 2026-12-13, F-01). */
  async environmentsFor(organizationId: string): Promise<readonly FiscalEnvironment[]> {
    const countryCode = await this.countryOf(organizationId);
    return marketEnvironments(knownMarket(countryCode)?.einvoicing) as readonly FiscalEnvironment[];
  }

  /**
   * The environments the company's market offers, the one it is in, and what each does not
   * exercise (audit 2026-12-13, A-04): the screen says it rather than leave a company certifying
   * to find a step that silently never happens.
   */
  async environmentView(organizationId: string): Promise<{
    environment: FiscalEnvironment;
    offered: readonly FiscalEnvironment[];
    limitations: Partial<Record<FiscalEnvironment, readonly string[]>>;
  }> {
    const countryCode = await this.countryOf(organizationId);
    const einvoicing = knownMarket(countryCode)?.einvoicing;
    const settings = await this.find(organizationId);
    return {
      environment: settings?.environment ?? FiscalEnvironment.CERTIFICATION,
      offered: marketEnvironments(einvoicing) as readonly FiscalEnvironment[],
      limitations: marketEnvironmentLimitations(einvoicing) as Partial<Record<FiscalEnvironment, readonly string[]>>,
    };
  }

  /**
   * Move the company to another authority environment (audit 2026-12-13, F-01).
   *
   * Only one its market offers: pre-certification exists where the authority runs one (the DGII's
   * TesteCF), and a company of a market without it is refused rather than sent to certification
   * under another name. Documents already transmitted keep the environment they were sent to
   * (`fiscal_submissions.environment`), and a suspension for refused credentials belongs to the
   * environment it was given in, so it does not follow the company to the new one.
   */
  async setEnvironment(organizationId: string, environment: FiscalEnvironment): Promise<FiscalRegimeSettings> {
    const countryCode = await this.countryOf(organizationId);
    const offered = marketEnvironments(knownMarket(countryCode)?.einvoicing);
    if (!offered.includes(environment)) {
      throw new BadRequestError('einvoicing.environment_not_offered_in_market', { environment, country: countryCode });
    }
    const existing = await this.settings.findOne({ where: { organizationId, countryCode } });
    const row = existing ?? this.settings.create({ organizationId, countryCode });
    row.environment = environment;
    return this.settings.save(row);
  }

  /**
   * Every range the tenant holds, without the secrets.
   *
   * Superseded ranges are included: they are what past documents were drawn from, and an inspector
   * asking which authorisation covered a document from March needs to see the row.
   */
  async listRanges(organizationId: string): Promise<FiscalRangeView[]> {
    const countryCode = await this.countryOf(organizationId);
    const [rows, today] = await Promise.all([
      this.ranges.find({
        where: { organizationId, countryCode },
        order: { isActive: 'DESC', documentType: 'ASC', series: 'ASC', startsAt: 'ASC' },
      }),
      organizationToday(this.db.manager, organizationId),
    ]);
    return rows.map((range) => this.viewOf(range, today));
  }

  /** Register a range the authority granted, superseding any active one for the same series. */
  async registerRange(organizationId: string, dto: RegisterFiscalRangeDto): Promise<FiscalRangeView> {
    const countryCode = await this.countryOf(organizationId);
    return this.db.transaction(async (manager) => {
      const today = await organizationToday(manager, organizationId);
      const range = await this.rangeService.register(manager, {
        organizationId,
        countryCode,
        documentType: dto.documentType,
        series: dto.series ?? '',
        startsAt: dto.startsAt,
        endsAt: dto.endsAt,
        validUntil: dto.validUntil ?? null,
        authorizationCode: dto.authorizationCode ?? null,
        secret: dto.secret ?? null,
        today,
      });
      return this.viewOf(range, today);
    });
  }

  /**
   * Put a range back in force — retiring the one in force for its type and series — or retire it.
   *
   * Never a deletion: the row is the authorisation past documents were issued under, and deleting
   * it destroys the only record of which permission covered which document, which is precisely
   * what an inspection asks for.
   */
  async setRangeActive(organizationId: string, rangeId: string, isActive: boolean): Promise<FiscalRangeView> {
    const countryCode = await this.countryOf(organizationId);
    return this.db.transaction(async (manager) => {
      const today = await organizationToday(manager, organizationId);
      const range = await this.rangeService.setActive(manager, { organizationId, countryCode, rangeId, isActive, today });
      return this.viewOf(range, today);
    });
  }

  private viewOf(range: FiscalDocumentRange, today: string): FiscalRangeView {
    const health = this.rangeService.healthOf(range, today);
    return {
      id: range.id,
      documentType: range.documentType,
      series: range.series,
      startsAt: Number(range.startsAt),
      endsAt: Number(range.endsAt),
      currentSequence: Number(range.currentSequence),
      remaining: health.remaining,
      isActive: range.isActive,
      validUntil: range.validUntil ?? null,
      authorizationCode: range.authorizationCode ?? null,
      // Whether there is one, never what it is. A CAF read back out of an API is a CAF that can
      // be used to stamp documents in the taxpayer's name.
      hasSecret: Boolean(range.encryptedSecret),
      secretKind: range.secretKind ?? null,
      runningLow: health.runningLow,
      expired: health.expired,
    };
  }
}
