import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';
import { FiscalDocumentRange } from '../entities/fiscal-document-range.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { FiscalRangeService } from './fiscal-range.service';
import {
  RegisterFiscalRangeDto,
  UpsertFiscalRegimeSettingsDto,
} from '../dto/fiscal-regime-settings.dto';
import { BadRequestError } from '../../i18n/localized.exception';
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

    const row = existing ?? this.settings.create({ organizationId, countryCode });
    Object.assign(row, dto);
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
        secretKind: dto.secretKind ?? null,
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
