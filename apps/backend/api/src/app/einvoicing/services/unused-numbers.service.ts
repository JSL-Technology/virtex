import { Injectable } from '@nestjs/common';
import { BadRequestError } from '../../i18n/localized.exception';
import { fiscalDocumentTypesFor, fiscalNumberText } from '../../markets';
import { TenantCountryResolver } from '../../organizations/contracts/tenant-country.resolver';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import type { FiscalDocumentEvent } from '../entities/fiscal-document-event.entity';
import type { NumberRangeVoidsPort, SequenceVoidRequest } from '../regimes/fiscal-document-events.port';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { FiscalRangeService, type UnusedStretch } from './fiscal-range.service';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** A stretch the company may declare void, with its ends as the authority writes them. */
export interface VoidableStretch extends UnusedStretch {
  count: number;
  firstNumber: string;
  lastNumber: string;
}

export interface VoidableNumbers {
  /** Why nothing can be declared where the company works now, as a message; null where it can. */
  limitation: { messageKey: string; params: Record<string, unknown> } | null;
  stretches: VoidableStretch[];
}

/**
 * The authorised numbers no document carries, and declaring to the authority that none ever will
 * (QA-15).
 *
 * The declaration existed and nothing said which numbers it could name: the screen that offers it
 * reads them here instead of asking a person for the cursor of a range. Which types are declared —
 * the electronic ones — is the market's catalogue; how, and whether where the company works, is its
 * regime's (`NumberRangeVoidsPort`).
 */
@Injectable()
export class UnusedNumbersService {
  constructor(
    private readonly regimes: FiscalRegimeRegistry,
    private readonly countries: TenantCountryResolver,
    private readonly ranges: FiscalRangeService,
    private readonly db: TenantUnitOfWork,
  ) {}

  /** What may be declared void today; null in a market whose authority takes no such declaration. */
  async voidable(organizationId: string): Promise<VoidableNumbers | null> {
    const { countryCode, port } = await this.portOf(organizationId);
    if (!countryCode || !port) return null;
    const manager = this.db.manager;
    const [limitation, today] = await Promise.all([port.limitation(organizationId), organizationToday(manager, organizationId)]);
    const documentTypes = fiscalDocumentTypesFor(countryCode)
      .filter((type) => type.isElectronic)
      .map((type) => type.code);
    const stretches = await this.ranges.unusedStretches(manager, { organizationId, countryCode, documentTypes, today });
    return {
      limitation,
      stretches: stretches.map((stretch) => ({
        ...stretch,
        count: stretch.to - stretch.from + 1,
        firstNumber: fiscalNumberText(countryCode, { sequence: stretch.from, series: stretch.series, documentType: stretch.documentType }),
        lastNumber: fiscalNumberText(countryCode, { sequence: stretch.to, series: stretch.series, documentType: stretch.documentType }),
      })),
    };
  }

  /** Close a stretch here and declare it; or declare again one that the authority has yet to take. */
  async declareVoid(organizationId: string, request: SequenceVoidRequest): Promise<FiscalDocumentEvent> {
    const { port } = await this.portOf(organizationId);
    if (!port) throw new BadRequestError('einvoicing.market_takes_no_number_voids');
    return port.voidRange(organizationId, request);
  }

  /** Resolved through the registry: a market whose authority receives these adds it in its own regime. */
  private async portOf(organizationId: string): Promise<{ countryCode: string | null; port: NumberRangeVoidsPort | null }> {
    const countryCode = await this.countries.resolve(organizationId);
    return { countryCode, port: this.regimes.forCountry(countryCode)?.rangeVoids ?? null };
  }
}
