import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { DocumentRef } from '@virtex/shared/types';
import type { SystemJournalCode } from './system-journals';
import type { LedgerText, NarrativeInput, ReversalReason, NarrativeRef } from './ledger-text';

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
  /** Whom the line concerns: named on every receivable and payable line. At most one. */
  customerId?: string;
  supplierId?: string;
  /** Analytical tags, by dimension name. Validated like any entry's unless `copiesLedger`. */
  dimensions?: Record<string, string>;
  /**
   * When the amount originated, if not on the entry's date (`YYYY-MM-DD`): what the restatement for
   * inflation restates it from. A subledger that knows — the asset an amount belongs to — says so.
   */
  originDate?: string;
}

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
  lines: LedgerPostingLine[];
}

export interface LedgerPostingContext {
  actorUserId?: string | null;
  /** Why the system posted it — recorded on the entry. */
  systemReason: string;
  /** The document it accounts for: what the entry links back to, and what it is corrected from. */
  source: DocumentRef;
  /** The same key posts once, however many times the caller retries. */
  idempotencyKey?: string;
  module?: LedgerPostingModule;
  /**
   * The lines were copied from entries already in the ledger — an account merge reclassifying a
   * balance. Their dimension tags are carried as they are, and their accounts are not judged again.
   */
  copiesLedger?: boolean;
}

/** Reversing says why; the document and the kind are those of the entry it reverses. */
export type LedgerReversalContext = Omit<LedgerPostingContext, 'source' | 'copiesLedger'>;

/** Words in the books' language, from catalogue keys. */
export type LedgerWords<K extends string> = Record<K, { key: string; params?: Record<string, NarrativeInput> }>;

export interface LedgerPostingGateway {
  /** Post one balanced entry on the caller's transaction. */
  post(
    manager: EntityManager,
    organizationId: string,
    request: LedgerPostingRequest,
    context: LedgerPostingContext,
  ): Promise<{ id: string }>;
  /**
   * Refuse the lines of an entry to be posted later when the ledger would refuse them on `date`: an
   * account that takes no entries, a control account with no customer or supplier.
   */
  assertLines(
    manager: EntityManager,
    organizationId: string,
    lines: ReadonlyArray<Pick<LedgerPostingLine, 'accountId' | 'customerId' | 'supplierId'>>,
    date: string,
  ): Promise<void>;
  /** Reverse an entry on the caller's transaction, dated `date`. */
  reverse(
    manager: EntityManager,
    organizationId: string,
    entryId: string,
    reversal: { date: string; reason: ReversalReason },
    context: LedgerReversalContext,
  ): Promise<void>;
  /** Render catalogue keys in the company's books language, each with the message it came from. */
  describeAll<K extends string>(manager: EntityManager, organizationId: string, words: LedgerWords<K>): Promise<Record<K, LedgerText>>;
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

  assertLines(...args: Parameters<LedgerPostingGateway['assertLines']>): ReturnType<LedgerPostingGateway['assertLines']> {
    return this.require().assertLines(...args);
  }

  reverse(...args: Parameters<LedgerPostingGateway['reverse']>): ReturnType<LedgerPostingGateway['reverse']> {
    return this.require().reverse(...args);
  }

  describeAll<K extends string>(manager: EntityManager, organizationId: string, words: LedgerWords<K>): Promise<Record<K, LedgerText>> {
    return this.require().describeAll(manager, organizationId, words);
  }

  /** Accounting not loaded is a wiring error, not a sale to let through unposted. */
  private require(): LedgerPostingGateway {
    if (!this.gateway) throw new Error('No ledger posting gateway is registered: the accounting module is not loaded.');
    return this.gateway;
  }
}
