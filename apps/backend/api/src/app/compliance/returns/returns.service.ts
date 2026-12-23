import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';
import type { MarketReturnFiling, MarketReturnOption, ReturnDataset, ReturnDispensation, ReturnDispensationFacts, ReturnFiler, ReturnPeriod } from '../../markets/contracts';
import { organizationEmissionMode, organizationReturnDispensations } from '../../organizations/contracts/fiscal-emission-mode.contract';
import { parseReturnAmount, parseReturnPercent, returnFilingFor, returnFilingsOf } from '../../markets';
import { Organization } from '../../organizations/entities/organization.entity';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from '../../i18n/localized.exception';
import { ReturnDatasetFactory, returnFilerOf } from './return-dataset';
import { addNotice } from '../../i18n/request-notices';
import { TaxpayerRegistry } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';

/** Numbers a notice names; the count says how many there are. */
const NUMBERS_NAMED = 10;

/** One of a market's filings, as the client lists them. */
export interface ReturnFilingView {
  code: string;
  labelKey: string;
  periodicity: MarketReturnFiling['periodicity'];
  /** An annual filing: the months its fiscal year may close in. Empty for any other. */
  closingMonths: readonly number[];
  mediaType: string;
  extension: string;
  tracked: boolean;
  /** A permission the reader needs beyond the right to read returns, where the filing names one. */
  permission: string | null;
  /**
   * Why the authority does not ask this company for it, as the company is set up today; null when
   * it is owed. A period that is built is decided again from its own comprobantes.
   */
  dispensation: ReturnDispensation | null;
  options: readonly { name: string; labelKey: string; kind: string; values?: readonly string[]; required: boolean }[];
}

/** A built return: the file, what it is called, and how many records it declares. */
export interface GeneratedReturn {
  code: string;
  fileName: string;
  mediaType: string;
  body: string;
  records: number;
  tracked: boolean;
  /** Why this period's filing is not owed, decided from its own comprobantes; null when it is. */
  dispensation: ReturnDispensation | null;
}

/**
 * The engine that builds any market's periodic return.
 *
 * It resolves which filing was asked for from the company's own market, checks the options the
 * authority asks for, assembles the period's facts (`ReturnDatasetFactory`) and hands them to that
 * market's generator. It knows no authority and no format: the Dominican formats used to be four
 * methods of the compliance service reading `Repository<Invoice>`, each guarded by a country check
 * written by hand, and Mexico's three XML documents were three more
 * (docs/ARQUITECTURA_MERCADOS.md, fase 5).
 */
@Injectable()
export class ReturnsService {
  constructor(
    @InjectRepository(Organization) private readonly organizations: Repository<Organization>,
    private readonly datasets: ReturnDatasetFactory,
    private readonly taxpayers: TaxpayerRegistry,
  ) {}

  /** What this company's market files, for the screen that offers them. */
  async available(organizationId: string): Promise<ReturnFilingView[]> {
    const organization = await this.require(organizationId);
    const filer = returnFilerOf(organization);
    const facts: ReturnDispensationFacts = { emissionMode: await organizationEmissionMode(this.organizations.manager, organizationId), filer };
    const dispensations = await organizationReturnDispensations(this.organizations.manager, organizationId);
    const filings = returnFilingsOf(organization.country).filter((filing) => filing.concerns?.(filer) ?? true);
    return filings.map((filing) => ({
      code: filing.code,
      labelKey: filing.labelKey,
      periodicity: filing.periodicity,
      closingMonths: filing.periodicity === 'ANNUAL' ? (filing.closingMonths ?? [12]) : [],
      mediaType: filing.mediaType,
      extension: filing.extension,
      tracked: filing.tracked,
      permission: filing.permission ?? null,
      dispensation: dispensations === 'APPLY' ? (filing.dispensation?.(facts) ?? null) : null,
      options: optionsFor(filing, filer).map((option) => ({
        name: option.name,
        labelKey: option.labelKey,
        kind: option.kind,
        values: option.values,
        required: option.required ?? false,
      })),
    }));
  }

  /**
   * Build one filing for one period.
   *
   * A code this market does not file is a 404 and not an empty file: a Mexican tenant asking for a
   * 607 is asking for a document that does not exist for them, and producing a plausible-looking
   * file that means nothing to their authority is the worse answer.
   */
  async generate(
    organizationId: string,
    code: string,
    period: { year: number; month: number; ledgerId?: string },
    options: Readonly<Record<string, string | undefined>> = {},
    held: readonly string[] = [],
  ): Promise<GeneratedReturn> {
    const organization = await this.require(organizationId);
    const filing = returnFilingFor(organization.country, code);
    if (!filing) {
      throw new NotFoundError('compliance.return_not_filed_in_this_market', {
        code,
        country: organization.country ?? '—',
      });
    }
    // A filing may carry material the right to read returns does not cover: the Dominican
    // social-security files name every employee and their salary. Held through the one matcher the
    // guard and the browser use, so `'*'` and `'payroll:*'` count as they do everywhere else.
    if (filing.permission && !hasPermission([...held], [filing.permission])) {
      throw new ForbiddenError('compliance.return_needs_permission', { filing: nameOf(filing) });
    }

    // An annual filing is asked for by the month its fiscal year closed, and covers the twelve
    // months ending there. A month no fiscal year may close in is refused, not read as a year
    // that ends somewhere the authority does not accept.
    const annual = filing.periodicity === 'ANNUAL';
    if (annual && !(filing.closingMonths ?? [12]).includes(period.month)) {
      throw new BadRequestError('compliance.return_closing_month_invalid', {
        filing: nameOf(filing),
        months: (filing.closingMonths ?? [12]).join(', '),
      });
    }
    const dataset = this.datasets.of({
      organization,
      year: period.year,
      month: period.month,
      ledgerId: period.ledgerId,
      months: annual ? 12 : 1,
    });
    const checked = this.checkedOptions(filing, optionsFor(filing, dataset.filer), options);
    // Decided before the file is built (QA-13): a period the authority does not ask for is said to
    // be so even when its file cannot be produced. The 607 of a company that issued only e-CF was
    // refused for a document it could not correct, and the dispensation was never shown.
    const dispensation =
      filing.dispensation && (await organizationReturnDispensations(this.organizations.manager, organizationId)) === 'APPLY'
        ? filing.dispensation({
            emissionMode: await organizationEmissionMode(this.organizations.manager, organizationId),
            filer: dataset.filer,
            ...(filing.dispensationReadsSales ? { sales: await dataset.sales() } : {}),
          })
        : null;
    const result = await filing.build(dataset, checked);
    if (result.refusal) {
      if (dispensation) {
        // Not owed, and not buildable for review either: both are said, the dispensation first. The
        // refusal travels as a message of its own, which the reader's screen words in its language.
        throw new UnprocessableEntityError(
          'compliance.return_dispensed_not_buildable',
          {
            dispensation: { messageKey: dispensation.messageKey, params: { ...dispensation.params } },
            reason: { messageKey: result.refusal.messageKey, params: { ...result.refusal.params } },
          },
        );
      }
      throw new UnprocessableEntityError(result.refusal.messageKey, result.refusal.params);
    }
    // Whoever downloads it is told, beside the file: produced for review, not owed.
    if (dispensation) {
      addNotice({
        code: 'RETURN_DISPENSED',
        messageKey: dispensation.messageKey,
        messageParams: { ...dispensation.params },
      });
    }

    await this.tellUnlisted(filing, dataset);

    return {
      code: filing.code,
      fileName: filing.fileName(dataset.period, { filer: dataset.filer, options: checked }),
      mediaType: filing.mediaType,
      body: result.file,
      records: result.records,
      tracked: filing.tracked,
      dispensation,
    };
  }

  /**
   * Whoever files is told which of the parties the file names the authority does not list: a number
   * its tool takes as well formed and its review may question. Beside the file, never in its way: the
   * registry is a copy, and a taxpayer registered this week is not in it. How each of them stands is
   * not said: it is how they stood on the day of the document that counts, and that is not known here.
   */
  private async tellUnlisted(filing: MarketReturnFiling, dataset: ReturnDataset): Promise<void> {
    if (!filing.counterparts || !dataset.filer.country) return;
    const named = new Map((await filing.counterparts(dataset)).flatMap(({ taxId, name }) => (taxId ? [[taxId, name] as const] : [])));
    const answers = await this.taxpayers.lookupMany(dataset.filer.country, [...named.keys()]);
    const unlisted = [...answers].filter(([, { outcome }]) => outcome === 'NOT_LISTED');
    if (unlisted.length === 0) return;
    const { source } = unlisted[0][1];
    addNotice({
      code: 'RETURN_NUMBERS_NOT_LISTED',
      messageKey: 'compliance.return_numbers_not_listed',
      messageParams: {
        count: unlisted.length,
        numbers: unlisted.slice(0, NUMBERS_NAMED).map(([taxId]) => (named.get(taxId) ? `${taxId} (${named.get(taxId)})` : taxId)).join(', '),
        authority: source?.authority,
        date: source?.publishedOn,
      },
    });
  }

  /** Whether this company's market tracks a filing month by month in the calendar. */
  async isTracked(organizationId: string, code: string): Promise<boolean> {
    const organization = await this.require(organizationId);
    return returnFilingFor(organization.country, code)?.tracked ?? false;
  }

  /** The period, for a caller that needs its bounds before building anything. */
  period(year: number, month: number): ReturnPeriod {
    return this.datasets.of({ organization: new Organization(), year, month }).period;
  }

  /**
   * The options as the filing declares them: nothing else is passed through.
   *
   * An option the authority does not define is refused rather than ignored — a caller that sends
   * `tipoEnvio` to a filing that has no such thing believes it said something — and a choice
   * outside the published values, or a date that is not one, is refused for the same reason.
   */
  private checkedOptions(
    filing: MarketReturnFiling,
    offered: readonly MarketReturnOption[],
    sent: Readonly<Record<string, string | undefined>>,
  ): Record<string, string> {
    const declared = new Map(offered.map((option) => [option.name, option]));
    const checked: Record<string, string> = {};

    for (const [name, value] of Object.entries(sent)) {
      if (value === undefined || value === '') continue;
      const option = declared.get(name);
      if (!option) {
        throw new BadRequestError('compliance.return_option_not_declared', { option: name, filing: nameOf(filing) });
      }
      // Refused by the name it has on the screen, not by the parameter's.
      const label = { messageKey: option.labelKey };
      if (option.kind === 'CHOICE' && !(option.values ?? []).includes(value)) {
        throw new BadRequestError('compliance.return_option_value_not_allowed', {
          option: label,
          value,
          values: (option.values ?? []).join(', '),
        });
      }
      if (option.kind === 'DATE' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestError('compliance.return_option_date_expected', { option: label, value });
      }
      if (option.kind === 'AMOUNT') {
        // A figure the generator adds to the return: refused rather than read loosely, since
        // `1.500,00` read as 1.5 or `-200` taken as a credit would change what the taxpayer pays.
        // Handed on in one form (`1500.00`), whatever separators the person typed.
        const amount = parseReturnAmount(value);
        if (amount === null) throw new BadRequestError('compliance.return_option_amount_expected', { option: label, value });
        checked[name] = amount.toFixed(2);
        continue;
      }
      if (option.kind === 'PERCENT') {
        const percentage = parseReturnPercent(value);
        if (percentage === null) throw new BadRequestError('compliance.return_option_percent_expected', { option: label, value });
        checked[name] = String(percentage);
        continue;
      }
      checked[name] = value;
    }

    for (const option of offered) {
      if (option.required && !checked[option.name]) {
        throw new BadRequestError('compliance.return_option_required', { option: { messageKey: option.labelKey }, filing: nameOf(filing) });
      }
    }
    return checked;
  }

  private async require(organizationId: string): Promise<Organization> {
    const organization = await this.organizations.findOne({ where: { id: organizationId } });
    if (!organization) throw new NotFoundError('compliance.organization_not_found');
    return organization;
  }
}

/** A filing by the name its card has on the screen: the message said «suir» for «SUIR · Autodeterminación TSS» (QA-23). */
function nameOf(filing: MarketReturnFiling): { messageKey: string } {
  return { messageKey: filing.labelKey };
}

/** The options a filing asks this company for. */
function optionsFor(filing: MarketReturnFiling, filer: ReturnFiler): readonly MarketReturnOption[] {
  return (filing.options ?? []).filter((option) => option.concerns?.(filer) ?? true);
}
