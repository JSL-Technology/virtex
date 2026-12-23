import { Injectable } from '@nestjs/common';
import type { RegisteredTaxpayerKind, TaxpayerStatus } from '../../markets';

/**
 * What the registry of a market's authority says about a number (ADR-0034).
 *
 * Sales, purchasing, invoicing, registration and the till all need to know whether a number exists,
 * whose it is and in what state; none of them reads the registry's tables. They ask this contract,
 * which `TaxpayerRegistryModule` answers.
 *
 * ## Four answers, and none of them is a guess
 *
 *  - `REGISTERED`: the authority lists it. It counts whatever its check digit says.
 *  - `NOT_LISTED`: the check digit is right and the registry does not have it: newly registered, or
 *    mistyped into another number that happens to add up, which one in ten does. It is accepted and
 *    said to be unverified; the next version settles it on its own.
 *  - `INVALID`: neither listed nor right.
 *  - `UNAVAILABLE`: there is no registry to ask — the market publishes none the product reads, none
 *    is in force, or it could not be read. Never dressed up as «not found».
 *
 * An answer informs. What a document may do with it is the document's rule, and the only one that
 * stops anything is a company's own number (`IssuerStanding`).
 */
export const TAXPAYER_OUTCOMES = ['REGISTERED', 'NOT_LISTED', 'INVALID', 'UNAVAILABLE'] as const;
export type TaxpayerOutcome = (typeof TAXPAYER_OUTCOMES)[number];

/** How much a state should worry whoever is about to do business: nothing, a notice, or a warning in full. */
export type TaxpayerConcern = 'none' | 'notice' | 'warning';

export interface RegisteredTaxpayer {
  readonly taxId: string;
  readonly kind: RegisteredTaxpayerKind;
  /** Null for a person where the deployment does not show people's names (`show_individual_names`). */
  readonly legalName: string | null;
  readonly status: TaxpayerStatus;
  readonly regime: string;
  /** The regime's message in the catalogue. */
  readonly regimeKey: string | null;
  readonly activity: string | null;
  readonly startedOn: string | null;
}

/** Which version answered: what makes an answer something one can go back to. */
export interface RegistrySource {
  readonly authority: string;
  readonly publication: string;
  readonly versionId: number;
  /** The day the authority wrote it. */
  readonly publishedOn: string;
}

export interface TaxpayerAnswer {
  readonly outcome: TaxpayerOutcome;
  readonly countryCode: string;
  /** The number asked about, in its canonical form. */
  readonly taxId: string;
  readonly concern: TaxpayerConcern;
  readonly taxpayer: RegisteredTaxpayer | null;
  readonly source: RegistrySource | null;
}

/** What each state is worth to whoever deals with the taxpayer. */
export const CONCERN_OF_STATUS: Readonly<Record<TaxpayerStatus, TaxpayerConcern>> = {
  ACTIVE: 'none',
  SUSPENDED: 'notice',
  TEMPORARY_CLOSURE: 'notice',
  DEREGISTERED: 'warning',
  ANNULLED: 'warning',
  REJECTED: 'warning',
};

export abstract class TaxpayerRegistry {
  abstract lookup(countryCode: string, taxId: string): Promise<TaxpayerAnswer>;
  /** Answers by the number as it was asked. One query, however many numbers. */
  abstract lookupMany(countryCode: string, taxIds: readonly string[]): Promise<Map<string, TaxpayerAnswer>>;
  /** Whether a name is the registered one for a number, without saying what the registered one is; null when it cannot tell. */
  abstract nameMatches(countryCode: string, taxId: string, name: string): Promise<boolean | null>;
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

export abstract class IssuerStandingPort {
  /** Read under the company's own tenant context. */
  abstract standingOf(organizationId: string): Promise<IssuerStanding>;
}

// ── What was answered about a company's records ──────────────────────────────────────────────────

export const TAXPAYER_SUBJECT_TYPES = ['ORGANIZATION', 'CUSTOMER', 'SUPPLIER', 'EMPLOYEE', 'SALES_DOCUMENT', 'PURCHASE_DOCUMENT'] as const;
export type TaxpayerSubjectType = (typeof TAXPAYER_SUBJECT_TYPES)[number];
export type TaxpayerCheckOccasion = 'RECORDED' | 'ISSUED' | 'REGISTRY_CHANGED' | 'ISSUER_OVERRIDE';

export interface TaxpayerCheckRequest {
  readonly organizationId: string;
  readonly subjectType: TaxpayerSubjectType;
  readonly subjectId: string;
  readonly occasion: 'RECORDED' | 'ISSUED';
  readonly countryCode: string;
  readonly taxId: string;
  readonly actorUserId: string | null;
}

export abstract class TaxpayerChecks {
  /**
   * Ask about a record's number and keep the answer as evidence. It never fails the work it
   * accompanies: what could not be asked is recorded as `UNAVAILABLE`, or logged.
   */
  abstract record(request: TaxpayerCheckRequest): Promise<TaxpayerAnswer>;
}

// ── The records a company wants watched ──────────────────────────────────────────────────────────

/** A record of a company that carries a number of the registry. */
export interface WatchedTaxpayer {
  readonly subjectId: string;
  readonly name: string;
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
  /** The company's active records whose number, in canonical form, is one of these. */
  withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]>;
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
