import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  DefaultLedger,
  LedgerPostingContext,
  LedgerPostingGateway,
  LedgerPostingModule,
  LedgerPostingRegistry,
  LedgerPostingRequest,
  LedgerWords,
  PostedLedgerEntry,
} from '../contracts/ledger-posting/ledger-posting.contract';
import type { SystemJournalCode } from '../contracts/ledger-posting/system-journals';
import type { NarrativeInput } from '../contracts/ledger-posting/ledger-text';
import { Ledger } from '../accounting/entities/ledger.entity';
import { JournalEntry, JournalEntryType } from './entities/journal-entry.entity';
import { AccountingPostingPort, ModuleSlug, PostingContext } from './accounting-posting.port';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { JournalLookupService } from './services/journal-lookup.service';
import { BadRequestError } from '../i18n/localized.exception';
import type { LedgerText } from '../contracts/ledger-posting/ledger-text';

const MODULES: Record<LedgerPostingModule, ModuleSlug> = {
  'general-ledger': ModuleSlug.GL,
  'accounts-payable': ModuleSlug.AP,
  'accounts-receivable': ModuleSlug.AR,
  inventory: ModuleSlug.INVENTORY,
};

const ENTRY_TYPES: Record<NonNullable<LedgerPostingRequest['kind']>, JournalEntryType> = {
  SYSTEM_GENERATED: JournalEntryType.SYSTEM_GENERATED,
  OPENING_BALANCE: JournalEntryType.OPENING_BALANCE,
};

/** What the contract tells a subledger about the entry it wrote. */
function posted(entry: JournalEntry): PostedLedgerEntry {
  return {
    id: entry.id,
    entryNumber: entry.entryNumber,
    lines: (entry.lines ?? []).map((line) => ({ id: line.id, accountId: line.accountId })),
  };
}

/**
 * The entry's date as the posting engine takes it. A calendar date (`YYYY-MM-DD`) is midnight UTC
 * of that day, as it always was here; a full timestamp — what a subledger that posted through the
 * internal port used to send — is passed as it is, so moving it onto the contract changes nothing
 * about the date its entries carry (ARQ-02).
 */
function entryDate(date: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Date(`${date}T00:00:00.000Z`).toISOString();
  if (Number.isNaN(Date.parse(date))) throw new Error(`Not a date: ${date}`);
  return date;
}

/** Accounting's side of the ledger-posting contract: the posting port, behind the contract's words. */
@Injectable()
export class LedgerPostingGatewayImpl implements LedgerPostingGateway, OnModuleInit {
  constructor(
    private readonly registry: LedgerPostingRegistry,
    private readonly posting: AccountingPostingPort,
    private readonly narrative: LedgerNarrativeService,
    private readonly journals: JournalLookupService,
  ) {}

  onModuleInit(): void {
    this.registry.provide(this);
  }

  async post(
    manager: EntityManager,
    organizationId: string,
    request: LedgerPostingRequest,
    context: LedgerPostingContext,
  ): Promise<PostedLedgerEntry> {
    const journal = await this.journals.findByCode(organizationId, request.journalCode, manager);
    if (!journal) {
      throw new BadRequestError('invoices.no_journal_code_organization_create_under', { code: request.journalCode });
    }
    const dto: CreateJournalEntryDto = {
      date: entryDate(request.date),
      description: request.description,
      narrative: request.narrative,
      journalId: journal.id,
      currencyCode: request.currencyCode,
      exchangeRate: request.exchangeRate ?? 1,
      ledgerId: request.ledgerId,
      entryType: request.kind === undefined ? undefined : ENTRY_TYPES[request.kind],
      lines: request.lines.map((line) => ({ ...line, valuations: line.valuations?.map((v) => ({ ...v })) })),
    } as CreateJournalEntryDto;
    const entry = await this.posting.createWithManager(manager, dto, organizationId, this.context(context));
    return posted(entry);
  }

  async reverse(
    manager: EntityManager,
    organizationId: string,
    entryId: string,
    reversal: { date: string; reason: string },
    context: LedgerPostingContext,
  ): Promise<PostedLedgerEntry> {
    const entry = await this.posting.createSystemReversal(
      entryId,
      organizationId,
      { reversalDate: reversal.date, reason: reversal.reason },
      manager,
      this.context(context),
    );
    return posted(entry);
  }

  describeAll<K extends string>(manager: EntityManager, organizationId: string, words: LedgerWords<K>): Promise<Record<K, LedgerText>> {
    return this.narrative.describeAll(manager, organizationId, words);
  }

  describe(manager: EntityManager, organizationId: string, key: string, params?: Record<string, NarrativeInput>): Promise<LedgerText> {
    return this.narrative.describe(manager, organizationId, key, params);
  }

  async defaultLedger(manager: EntityManager, organizationId: string): Promise<DefaultLedger | null> {
    const ledger = await manager.findOne(Ledger, {
      where: { organizationId, isDefault: true },
      select: { id: true, currency: true },
    });
    return ledger ? { id: ledger.id, currency: ledger.currency } : null;
  }

  async hasJournal(manager: EntityManager, organizationId: string, journalCode: SystemJournalCode): Promise<boolean> {
    return (await this.journals.findByCode(organizationId, journalCode, manager)) !== null;
  }

  async hasEntries(manager: EntityManager, organizationId: string): Promise<boolean> {
    return manager.exists(JournalEntry, { where: { organizationId } });
  }

  private context(context: LedgerPostingContext): PostingContext {
    return {
      actorUserId: context.actorUserId ?? null,
      systemReason: context.systemReason,
      idempotencyKey: context.idempotencyKey,
      module: context.module ? MODULES[context.module] : undefined,
      tagsFromLedger: context.tagsFromLedger,
      allowClosedPeriod: context.allowClosedPeriod,
      reconciledAccountIds: context.reconciledAccountIds,
    };
  }
}
