import { Injectable } from '@nestjs/common';
import type { OfflineTaxpayers, RegisteredTaxpayer, RegistrySource, TaxpayerAnswer, TaxpayerConcern, TaxpayerOutcome, TaxpayerStatus } from '@virtex/shared/types';

/**
 * What the registry of a market's authority says about a number (ADR-0034).
 *
 * Sales, purchasing, invoicing, registration and the till all need to know whether a number exists,
 * whose it is and in what state; none of them reads the registry's tables. They ask this contract,
 * which `TaxpayerRegistryModule` answers.
 *
 * An answer informs. What a document may do with it is the document's rule, and the only one that
 * stops anything is a company's own number (`IssuerStanding`). Its shape is shared with the screens.
 */
export { CONCERN_OF_STATUS, TAXPAYER_OUTCOMES } from '@virtex/shared/types';
export type { OfflineTaxpayers, RegisteredTaxpayer, RegistrySource, TaxpayerAnswer, TaxpayerConcern, TaxpayerOutcome };

export abstract class TaxpayerRegistry {
  abstract lookup(countryCode: string, taxId: string): Promise<TaxpayerAnswer>;
  /** Answers by the number as it was asked. One query, however many numbers. */
  abstract lookupMany(countryCode: string, taxIds: readonly string[]): Promise<Map<string, TaxpayerAnswer>>;
  /**
   * Whether a name is the registered one for a number, without saying what the registered one is; null
   * when it cannot tell. The registry writes every name a person has and people do not, so theirs
   * agrees when each word given is in it, two at least.
   */
  abstract nameMatches(countryCode: string, taxId: string, name: string): Promise<boolean | null>;
}

/** What a till takes with it for when it loses the server. */
export abstract class OfflineTaxpayersPort {
  /** Of the version in force; null where no registry answers the companies. */
  abstract current(countryCode: string): Promise<OfflineTaxpayers | null>;
  /** Which version that is, without making it. */
  abstract version(countryCode: string): Promise<number | null>;
}

// ── A company's own number ───────────────────────────────────────────────────────────────────────

/** Whether a company may send electronic documents, by what the authority says of its own number. */
export interface IssuerStanding {
  readonly stopped: boolean;
  /** Its state in the registry, when it is not an active taxpayer. */
  readonly status: TaxpayerStatus | null;
  readonly source: RegistrySource | null;
  /** Someone with the right to answered for sending anyway, until this moment. */
  readonly overriddenUntil: Date | null;
}

/** A company nothing stands in the way of: listed as active, or not something the registry can say. */
export const ISSUER_IN_GOOD_STANDING: IssuerStanding = { stopped: false, status: null, source: null, overriddenUntil: null };

export abstract class IssuerStandingPort {
  /** Read under the company's own tenant context. */
  abstract standingOf(organizationId: string): Promise<IssuerStanding>;
}

// ── What was answered about a company's records ──────────────────────────────────────────────────

/**
 * The records and documents whose number is checked. Employees are not among them: how a person stands
 * with the tax authority is not their employer's business, and payroll only needs to know that the
 * document is theirs (`TaxpayerRegistry.nameMatches`).
 */
export const TAXPAYER_SUBJECT_TYPES = ['ORGANIZATION', 'CUSTOMER', 'SUPPLIER', 'SALES_DOCUMENT', 'PURCHASE_DOCUMENT'] as const;
export type TaxpayerSubjectType = (typeof TAXPAYER_SUBJECT_TYPES)[number];
export type TaxpayerCheckOccasion = 'RECORDED' | 'ISSUED' | 'REGISTRY_CHANGED' | 'ISSUER_OVERRIDE';

/** The number of a record, as its document says it. */
export interface StatedNumber {
  /** The country whose number it is; none for one recorded without its document, which is of the company's own. */
  readonly countryCode: string | null | undefined;
  /** The document's code in its country's catalogue; one the registry does not list — a passport — is not asked about. */
  readonly documentType: string | null | undefined;
  readonly taxId: string | null | undefined;
}

export interface TaxpayerCheckRequest extends StatedNumber {
  readonly organizationId: string;
  readonly subjectType: TaxpayerSubjectType;
  readonly subjectId: string;
  readonly occasion: 'RECORDED' | 'ISSUED';
}

/** Something worth knowing about a number: its message and parameters, as everything the server says. */
export interface TaxpayerRemark {
  readonly code: string;
  readonly messageKey: string;
  readonly messageParams: Record<string, unknown>;
}

/**
 * Asks about the numbers a company works with, and says what is worth knowing.
 *
 * It never fails the work it accompanies — what could not be asked is logged — and it has nothing to
 * say where there is no number, the document is not one the registry lists, or none is in force.
 */
export abstract class TaxpayerChecks {
  /**
   * Once a record or a document is written: the answer is kept as evidence of what was known then, and
   * whoever is waiting for the reply is told what is worth knowing (`addNotice`).
   */
  abstract record(request: TaxpayerCheckRequest): Promise<TaxpayerAnswer | null>;
  /** What there is to say of each number, in order, before anything is written: one question, however many. Keeps nothing. */
  abstract remarksOn(organizationId: string, subjectType: TaxpayerSubjectType, stated: readonly StatedNumber[]): Promise<TaxpayerRemark[][]>;
  /** Tells whoever is waiting when a document is registered to somebody else, and nothing more about them. */
  abstract tellIfAnother(stated: StatedNumber, name: string): Promise<void>;
}

// ── The records a company wants watched ──────────────────────────────────────────────────────────

/** A record of a company that carries a number of the registry. */
export interface WatchedTaxpayer {
  readonly subjectId: string;
  readonly name: string;
  /** In its canonical form, whatever was typed. */
  readonly taxId: string;
}

/** The records of one kind, offered by the module that owns them, so the registry imports none. */
export interface TaxpayerSubjectSource {
  readonly type: TaxpayerSubjectType;
  /** Who is told when one of these changes state. */
  readonly permission: string;
  /** The client route of the list, for a notice about several. */
  readonly listLink: string;
  link(id: string): string;
  /** The company's active records whose number is one of these. */
  withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]>;
  /** Every active record with a number of that country's registry, a page at a time, in a stable order. */
  records(organizationId: string, countryCode: string, offset: number, limit: number): Promise<WatchedTaxpayer[]>;
}

@Injectable()
export class TaxpayerSubjectRegistry {
  private readonly sources = new Map<TaxpayerSubjectType, TaxpayerSubjectSource>();

  register(source: TaxpayerSubjectSource): void {
    this.sources.set(source.type, source);
  }

  get(type: TaxpayerSubjectType): TaxpayerSubjectSource | undefined {
    return this.sources.get(type);
  }

  all(): TaxpayerSubjectSource[] {
    return [...this.sources.values()].sort((a, b) => a.type.localeCompare(b.type));
  }
}
