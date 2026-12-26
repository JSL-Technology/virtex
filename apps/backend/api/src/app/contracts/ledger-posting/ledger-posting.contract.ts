import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { SystemJournalCode } from './system-journals';
import type { LedgerText, NarrativeInput, NarrativeRef } from './ledger-text';

/**
 * Posting to the general ledger, for modules that must not depend on accounting's insides.
 *
 * A subledger — a till sale, say — has to post its entry in its own transaction, so the posting is
 * a call, not an event. It used to import the journal-entries posting port, its DTOs, its
 * narrative and its journal lookup directly: four private imports and a module dependency from
 * sales into accounting for one feature. Accounting now registers this gateway when it starts (the
 * dependency points from accounting to here), and a caller speaks only this vocabulary: accounts,
 * amounts, a journal by code, catalogue keys for the words.
 */

/** Which subledger is posting: its own period window must be open, as well as the ledger's. */
export type LedgerPostingModule = 'general-ledger' | 'accounts-payable' | 'accounts-receivable' | 'inventory';

export interface LedgerPostingLine {
  accountId: string;
  debit: number;
  credit: number;
  description?: string;
  /** The message `description` was written from, when the system wrote it (see `LedgerText`). */
  narrative?: NarrativeRef;
  /** Analytical tags, by dimension name. Validated like any entry's unless `tagsFromLedger`. */
  dimensions?: Record<string, string>;
  /**
   * When the amount originated, if not on the entry's date (`YYYY-MM-DD`): what the restatement for
   * inflation restates it from. A subledger that knows — the asset an amount belongs to — says so.
   */
  originDate?: string;
  /**
   * The line's own currency, when it is not the entry's: a bank line in dollars on an entry in
   * pesos. With it, `foreignCurrencyDebit`/`foreignCurrencyCredit` carry the amount in that currency
   * and `exchangeRate` the rate it was converted at; `debit`/`credit` stay in the entry's currency.
   */
  currencyCode?: string;
  foreignCurrencyDebit?: number;
  foreignCurrencyCredit?: number;
  exchangeRate?: number;
  /**
   * The amount in a ledger other than the primary one, in that ledger's own currency. Never the
   * primary ledger's: accounting derives that one from `debit`/`credit`, and a second copy of it is
   * how an entry once reached the books at `amount × rate²`.
   */
  valuations?: LedgerPostingValuation[];
}

export interface LedgerPostingValuation {
  ledgerId: string;
  debit: number;
  credit: number;
}

/**
 * What kind of entry the system is writing. Almost every posting is `SYSTEM_GENERATED`; a stock
 * count's opening position is an `OPENING_BALANCE`, and the books read it as one.
 */
export type LedgerEntryKind = 'SYSTEM_GENERATED' | 'OPENING_BALANCE';

export interface LedgerPostingRequest {
  /** One of the journals every company has (`SYSTEM_JOURNALS`); the gateway resolves it for the company. */
  journalCode: SystemJournalCode;
  /** The entry's date, `YYYY-MM-DD`, in the company's calendar. */
  date: string;
  description: string;
  /** The message `description` was written from, when the system wrote it (see `LedgerText`). */
  narrative?: NarrativeRef;
  currencyCode?: string;
  exchangeRate?: number;
  /** The ledger the entry is written in, when not the company's default one. */
  ledgerId?: string;
  /** Defaults to `SYSTEM_GENERATED`. */
  kind?: LedgerEntryKind;
  lines: LedgerPostingLine[];
}

/** The entry the ledger wrote: its id to link back to, its number to tell a person about. */
export interface PostedLedgerEntry {
  id: string;
  /** `null` only while an entry waits for approval: the number is given when it posts. */
  entryNumber: string | null;
  /**
   * The lines as written, by account: what a subledger links back to a single line by — a bank
   * reconciliation matches the statement line to the bank-side line of the entry it generated.
   */
  lines: readonly PostedLedgerLine[];
}

export interface PostedLedgerLine {
  id: string;
  accountId: string;
}

/** The ledger a company keeps its books in by default: its id for valuations, its currency for amounts. */
export interface DefaultLedger {
  id: string;
  currency: string;
}

export interface LedgerPostingContext {
  actorUserId?: string | null;
  /** Why the system posted it — recorded on the entry. */
  systemReason: string;
  /** The same key posts once, however many times the caller retries. */
  idempotencyKey?: string;
  module?: LedgerPostingModule;
  /**
   * The lines' dimension tags were copied from entries already in the ledger — an account merge
   * reclassifying a balance carries the tags that balance was posted under. They are then carried
   * as they are: not re-validated against today's catalogue, and not checked against mandatory
   * rules, which a tag that came out of the ledger satisfies by construction.
   */
  tagsFromLedger?: boolean;
  /**
   * Post into a period that is already closed. Only for what the close itself writes — a
   * revaluation, an inflation restatement — never for a document a person issued.
   */
  allowClosedPeriod?: boolean;
  /**
   * The lines on these accounts are reconciled as they are posted: the entry IS the bank's figure
   * (an opening balance typed from the statement, a bank charge read off it), so leaving it open
   * would put it in every reconciliation as an item the bank has never heard of.
   */
  reconciledAccountIds?: readonly string[];
}

/** Words in the books' language, from catalogue keys. */
export type LedgerWords<K extends string> = Record<K, { key: string; params?: Record<string, NarrativeInput> }>;

export interface LedgerPostingGateway {
  /** Post one balanced entry on the caller's transaction. */
  post(
    manager: EntityManager,
    organizationId: string,
    request: LedgerPostingRequest,
    context: LedgerPostingContext,
  ): Promise<PostedLedgerEntry>;
  /** Reverse an entry on the caller's transaction, dated `date`. */
  reverse(
    manager: EntityManager,
    organizationId: string,
    entryId: string,
    reversal: { date: string; reason: string },
    context: LedgerPostingContext,
  ): Promise<PostedLedgerEntry>;
  /** Render catalogue keys in the company's books language, each with the message it came from. */
  describeAll<K extends string>(manager: EntityManager, organizationId: string, words: LedgerWords<K>): Promise<Record<K, LedgerText>>;
  /** One catalogue key in the company's books language. */
  describe(manager: EntityManager, organizationId: string, key: string, params?: Record<string, NarrativeInput>): Promise<LedgerText>;
  /**
   * The company's default ledger, or `null` when it has none yet. A subledger that values its lines
   * in more than one ledger, or rounds to the ledger's currency, asks here instead of reading
   * accounting's tables.
   */
  defaultLedger(manager: EntityManager, organizationId: string): Promise<DefaultLedger | null>;
  /**
   * Whether the company has the system journal. `post` refuses without it anyway; a subledger asks
   * first when it would rather fail before doing its own work, with a message that names its document.
   */
  hasJournal(manager: EntityManager, organizationId: string, journalCode: SystemJournalCode): Promise<boolean>;
  /**
   * Whether the company has any entry in its books. Settings that every posted amount depends on —
   * the books' currency — may change only while this is false.
   */
  hasEntries(manager: EntityManager, organizationId: string): Promise<boolean>;
}

@Injectable()
export class LedgerPostingRegistry implements LedgerPostingGateway {
  private gateway: LedgerPostingGateway | null = null;

  provide(gateway: LedgerPostingGateway): void {
    this.gateway = gateway;
  }

  available(): boolean {
    return this.gateway !== null;
  }

  post(...args: Parameters<LedgerPostingGateway['post']>): ReturnType<LedgerPostingGateway['post']> {
    return this.require().post(...args);
  }

  reverse(...args: Parameters<LedgerPostingGateway['reverse']>): ReturnType<LedgerPostingGateway['reverse']> {
    return this.require().reverse(...args);
  }

  describeAll<K extends string>(manager: EntityManager, organizationId: string, words: LedgerWords<K>): Promise<Record<K, LedgerText>> {
    return this.require().describeAll(manager, organizationId, words);
  }

  describe(...args: Parameters<LedgerPostingGateway['describe']>): ReturnType<LedgerPostingGateway['describe']> {
    return this.require().describe(...args);
  }

  defaultLedger(...args: Parameters<LedgerPostingGateway['defaultLedger']>): ReturnType<LedgerPostingGateway['defaultLedger']> {
    return this.require().defaultLedger(...args);
  }

  hasJournal(...args: Parameters<LedgerPostingGateway['hasJournal']>): ReturnType<LedgerPostingGateway['hasJournal']> {
    return this.require().hasJournal(...args);
  }

  hasEntries(...args: Parameters<LedgerPostingGateway['hasEntries']>): ReturnType<LedgerPostingGateway['hasEntries']> {
    return this.require().hasEntries(...args);
  }

  /** Accounting not loaded is a wiring error, not a sale to let through unposted. */
  private require(): LedgerPostingGateway {
    if (!this.gateway) throw new Error('No ledger posting gateway is registered: the accounting module is not loaded.');
    return this.gateway;
  }
}
