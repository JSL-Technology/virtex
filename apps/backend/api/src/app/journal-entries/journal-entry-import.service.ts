import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThan, Repository } from 'typeorm';
import { parse as parseDate, isValid } from 'date-fns';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { JournalEntriesService } from './journal-entries.service';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import {
  PreviewImportResponseDto,
  ConfirmImportDto,
  PreviewImportRequestDto,
  PreviewedJournalEntryDto,
  ImportRowErrorDto,
} from './dto/journal-entry-import.dto';
import { FileParserService } from './parsers/file-parser.service';
import { EventsGateway } from '../websockets/events.gateway';
import { Journal } from './entities/journal.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import {
  ImportBatchStatus,
  JournalEntryImportBatch,
} from './entities/journal-entry-import-batch.entity';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { BadRequestError, isLocalizedError, NotFoundError } from '../i18n/localized.exception';
import { organizationLedgerAccounts, type OrganizationControlAccounts } from '../organizations/contracts/ledger-accounts.contract';
import { JournalEntryStatus } from './entities/journal-entry.entity';
import { assertControlLine, assertPostable } from './posting/account-rules';
import { LocalizedResult } from '../i18n/localized-message';
import { parseDecimal } from '../common/parse-decimal';
import { toCents } from '../common/money';

/**
 * How long a previewed batch stays confirmable.
 *
 * Long enough for someone to read a hundred-entry preview; short enough that a batch nobody
 * confirmed is not still sitting there tomorrow.
 */
const BATCH_LIFETIME_MS = 30 * 60 * 1000;

/**
 * The most rows one import may carry.
 *
 * There was no limit. The preview parsed the whole file, built a `CreateJournalEntryDto` per
 * entry, kept a copy of every source row in the response *and* another in the cache, and the
 * confirm posted all of them inside one transaction. A 2 MB file — the upload limit — of narrow
 * rows is well over a hundred thousand lines.
 */
const MAX_ROWS = 20_000;

/**
 * Importing a journal from a file.
 *
 * ## What this used to do to the figures
 *
 * `parseFloat(row[column] || '0')` for the amounts. That reads one convention — a period for the
 * decimal point, no grouping — and fails silently on the other by returning a plausible number:
 * `1.234,56`, the ordinary way of writing money in most of Latin America, became **1.234**. The
 * entry still balanced, because both of its sides were divided by the same thousand, so nothing
 * downstream could notice. `parseFloat('12abc')` became 12.
 *
 * `new Date(row[dateColumn]).toISOString()` for the date. `new Date('03/04/2026')` is 4 March in
 * the United States and 3 April almost everywhere else, and the file says which it meant nowhere;
 * an unreadable date threw `RangeError` out of `toISOString`, which reached the caller as a 500.
 *
 * `Math.abs(totalDebit - totalCredit) < 0.01` for the balance check, over floats accumulated with
 * `+=`. An entry genuinely out by up to a cent was imported as balanced, into a double-entry
 * ledger whose whole guarantee is that it is not.
 *
 * And no check that the account it mapped to could take a movement at all, so an import could post
 * to a grouping account — which no other path in the product allows.
 */
/** What the rows of a file are read against. */
interface ImportReading {
  accountsByCode: ReadonlyMap<string, Account>;
  controlAccounts: OrganizationControlAccounts;
  /** The company's customers and suppliers the file names, by tax id with letters and digits only. */
  customers: ReadonlyMap<string, string>;
  suppliers: ReadonlyMap<string, string>;
}

const taxIdKey = (value: unknown): string => String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Ask a rule of the ledger and keep its refusal as this row's error. */
function refusalOf(rule: () => void): ImportRowErrorDto | null {
  try {
    rule();
    return null;
  } catch (error) {
    if (isLocalizedError(error)) return { messageKey: error.messageKey, params: error.params as ImportRowErrorDto['params'] };
    throw error;
  }
}

@Injectable()
export class JournalEntryImportService {
  private readonly logger = new Logger(JournalEntryImportService.name);

  constructor(
    @InjectRepository(JournalEntryImportBatch)
    private readonly batchRepository: Repository<JournalEntryImportBatch>,
    private readonly journalEntriesService: JournalEntriesService,
    private readonly dataSource: DataSource,
    private readonly fileParser: FileParserService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  async getFileHeaders(file: InspectedFile<'journalImport'>): Promise<string[]> {
    const { headers } = await this.fileParser.parse(file);
    return headers;
  }

  async preview(
    file: InspectedFile<'journalImport'>,
    mapping: PreviewImportRequestDto,
    organizationId: string,
    userId: string,
  ): Promise<PreviewImportResponseDto> {
    const { data } = await this.fileParser.parse(file);
    if (data.length === 0) throw new BadRequestError('journal_entries.file_contains_no_data');
    if (data.length > MAX_ROWS) {
      throw new BadRequestError('journal_entries.import.file_has_rows_rows_maximum_per', {
        rows: data.length,
        max: MAX_ROWS,
      });
    }

    const accounts = await this.dataSource.manager.find(Account, { where: { organizationId } });
    const settings = await organizationLedgerAccounts(this.dataSource.manager, organizationId);
    if (!settings) throw new BadRequestError('shared.organization_settings_not_found');
    const reading: ImportReading = {
      accountsByCode: new Map(accounts.map((account) => [account.code, account])),
      controlAccounts: settings.control,
      customers: await this.partiesByTaxId(organizationId, 'customers', data, mapping.columnMapping.customerTaxId),
      suppliers: await this.partiesByTaxId(organizationId, 'suppliers', data, mapping.columnMapping.supplierTaxId),
    };

    const generalJournal = await this.dataSource
      .getRepository(Journal)
      .findOneBy({ organizationId, code: 'GENERAL' });
    if (!generalJournal) {
      throw new BadRequestError(
        'journal_entries.general_journal_general_not_found_import',
      );
    }

    const defaultLedger = await this.dataSource
      .getRepository(Ledger)
      .findOneBy({ organizationId, isDefault: true });
    if (!defaultLedger) {
      throw new BadRequestError(
        'journal_entries.no_default_ledger_has_configured_organization',
      );
    }

    const previews: PreviewedJournalEntryDto[] = [];
    const postable: CreateJournalEntryDto[] = [];

    for (const [entryId, rows] of this.groupRows(data, mapping.columnMapping.entryId)) {
      const preview = this.previewEntry(entryId, rows, mapping, reading);
      previews.push(preview.dto);
      if (preview.entry) {
        postable.push({
          ...preview.entry,
          journalId: generalJournal.id,
          lines: preview.entry.lines.map((line) => ({
            ...line,
            valuations: [{ ledgerId: defaultLedger.id, debit: line.debit, credit: line.credit }],
          })),
        });
      }
    }

    const batch = await this.batchRepository.save(
      this.batchRepository.create({
        organizationId,
        createdByUserId: userId,
        status: ImportBatchStatus.PENDING,
        entries: postable,
        expiresAt: new Date(Date.now() + BATCH_LIFETIME_MS),
      }),
    );

    await this.sweepExpiredBatches();

    return {
      batchId: batch.id,
      totalEntries: previews.length,
      validEntriesCount: postable.length,
      invalidEntriesCount: previews.length - postable.length,
      previews,
    };
  }

  /**
   * One entry from its rows: everything readable, or the reasons it is not.
   *
   * Returns the postable entry only when *every* row of it is sound, because a journal entry is
   * atomic — half an entry is not a smaller entry, it is an unbalanced one.
   */
  private previewEntry(
    entryId: string,
    rows: Record<string, string>[],
    mapping: PreviewImportRequestDto,
    reading: ImportReading,
  ): { dto: PreviewedJournalEntryDto; entry: CreateJournalEntryDto | null } {
    const columns = mapping.columnMapping;
    const entryErrors: ImportRowErrorDto[] = [];

    // Integer cents throughout. `totalDebit += parseFloat(...)` accumulated binary floating-point
    // error and was then compared with a 0.01 tolerance, so an entry genuinely out by up to a cent
    // was imported as balanced.
    let debitCents = 0;
    let creditCents = 0;
    let allRowsValid = true;

    // The date and description come from the first row, so they are read once, here, rather than per
    // row. An unreadable date used to become `Invalid Date` and then throw out of `toISOString()` —
    // a 500 for a typo in a spreadsheet.
    const first = rows[0] ?? {};
    const rawDate = String(first[columns.date] ?? '').trim();
    const parsed = parseDate(rawDate, mapping.dateFormat, new Date());
    const date = rawDate && isValid(parsed) ? this.toIsoDate(parsed) : null;
    if (!date) {
      entryErrors.push({
        messageKey: 'journal_entries.import.date_value_does_not_match_format',
        params: { value: rawDate, format: mapping.dateFormat },
      });
    }

    const lines: CreateJournalEntryDto['lines'] = [];
    const validatedRows = rows.map((row, index) => {
      const party = {
        customerId: this.partyOf(row, columns.customerTaxId, reading.customers),
        supplierId: this.partyOf(row, columns.supplierTaxId, reading.suppliers),
      };
      const error = this.validateRow(row, index + 1, mapping, reading, party, date);
      if (error) {
        allRowsValid = false;
        return { lineNumber: index + 1, isValid: false, error, data: row };
      }

      const debit = parseDecimal(row[columns.debit], mapping.decimalSeparator) ?? 0;
      const credit = parseDecimal(row[columns.credit], mapping.decimalSeparator) ?? 0;
      debitCents += toCents(debit);
      creditCents += toCents(credit);

      lines.push({
        accountId: (reading.accountsByCode.get(String(row[columns.accountCode]).trim()) as Account).id,
        ...(party.customerId ? { customerId: party.customerId } : {}),
        ...(party.supplierId ? { supplierId: party.supplierId } : {}),
        debit,
        credit,
        description: columns.lineDescription ? (row[columns.lineDescription] ?? '') : '',
      });
      return { lineNumber: index + 1, isValid: true, data: row };
    });

    if (debitCents !== creditCents) {
      entryErrors.push({
        messageKey: 'journal_entries.import.entry_does_not_balance_debits_debit',
        params: { debit: debitCents / 100, credit: creditCents / 100 },
      });
    }

    const description = String(first[columns.description] ?? '').trim();
    if (!description) {
      entryErrors.push({ messageKey: 'journal_entries.import.entry_has_no_description' });
    }

    const isBalanced = debitCents === creditCents;
    const dto: PreviewedJournalEntryDto = {
      entryId,
      isBalanced,
      totalDebit: debitCents / 100,
      totalCredit: creditCents / 100,
      errors: entryErrors,
      rows: validatedRows,
    };

    if (!allRowsValid || entryErrors.length > 0 || !date) return { dto, entry: null };

    return {
      dto,
      entry: {
        date,
        description,
        journalId: '',
        lines,
      },
    };
  }

  /**
   * Everything that can be wrong with one row, in the order a reader would want to hear it. What an
   * account takes and whom its line must name are the ledger's own rules, asked here: a row the
   * preview calls good is a row the ledger accepts.
   */
  private validateRow(
    row: Record<string, string>,
    lineNumber: number,
    mapping: PreviewImportRequestDto,
    reading: ImportReading,
    party: { customerId?: string; supplierId?: string },
    date: string | null,
  ): ImportRowErrorDto | null {
    const columns = mapping.columnMapping;
    for (const column of [columns.debit, columns.credit]) {
      const raw = row[column];
      if (parseDecimal(raw, mapping.decimalSeparator) === null) {
        return {
          messageKey: 'journal_entries.import.amount_value_cannot_read_with_decimal',
          params: { value: String(raw ?? ''), separator: mapping.decimalSeparator },
        };
      }
    }

    const debit = parseDecimal(row[columns.debit], mapping.decimalSeparator) ?? 0;
    const credit = parseDecimal(row[columns.credit], mapping.decimalSeparator) ?? 0;

    // A negative debit is a credit written in the wrong column; accepting it would let one line
    // silently reverse the sense of the entry.
    if (debit < 0 || credit < 0) {
      return { messageKey: 'journal_entries.import.debit_credit_cannot_negative_use_opposite' };
    }
    if (toCents(debit) !== 0 && toCents(credit) !== 0) {
      return { messageKey: 'journal_entries.import.line_cannot_carry_both_debit_credit' };
    }
    if (toCents(debit) === 0 && toCents(credit) === 0) {
      return { messageKey: 'journal_entries.import.line_has_neither_debit_nor_credit' };
    }

    const code = String(row[columns.accountCode] ?? '').trim();
    const account = reading.accountsByCode.get(code);
    if (!account) {
      return { messageKey: 'journal_entries.import.no_account_with_code_code_exists', params: { code } };
    }
    for (const [column, id, messageKey] of [
      [columns.customerTaxId, party.customerId, 'journal_entries.import.customer_not_found'],
      [columns.supplierTaxId, party.supplierId, 'journal_entries.import.supplier_not_found'],
    ] as const) {
      const taxId = column ? String(row[column] ?? '').trim() : '';
      if (taxId && !id) return { messageKey, params: { taxId } };
    }
    return refusalOf(() => {
      if (date) assertPostable(account, date);
      assertControlLine(party, lineNumber, account, reading.controlAccounts);
    });
  }

  /** The customer or supplier a row names, by tax id written with or without dashes. */
  private partyOf(row: Record<string, string>, column: string | undefined, parties: ReadonlyMap<string, string>): string | undefined {
    return column ? parties.get(taxIdKey(row[column])) : undefined;
  }

  /** The company's customers or suppliers whose tax ids the file names, all read at once. */
  private async partiesByTaxId(
    organizationId: string,
    table: 'customers' | 'suppliers',
    data: Array<Record<string, string>>,
    column: string | undefined,
  ): Promise<ReadonlyMap<string, string>> {
    if (!column) return new Map();
    const keys = [...new Set(data.map((row) => taxIdKey(row[column])).filter(Boolean))];
    if (keys.length === 0) return new Map();
    const rows: Array<{ id: string; key: string }> = await this.dataSource.query(
      `SELECT "id", upper(regexp_replace("taxId", '[^0-9A-Za-z]', '', 'g')) AS "key" FROM "${table}"
        WHERE "organization_id" = $1 AND upper(regexp_replace("taxId", '[^0-9A-Za-z]', '', 'g')) = ANY($2::text[])`,
      [organizationId, keys],
    );
    return new Map(rows.map((row) => [row.key, row.id]));
  }

  async confirm(
    confirmDto: ConfirmImportDto,
    organizationId: string,
    userId: string,
  ): Promise<LocalizedResult<{ createdEntriesCount: number; pendingApprovalCount: number }>> {
    const batch = await this.batchRepository.findOneBy({
      id: confirmDto.batchId,
      organizationId,
    });
    if (!batch || batch.status !== ImportBatchStatus.PENDING || batch.expiresAt <= new Date()) {
      throw new NotFoundError('journal_entries.import_batch_not_found_has_expired');
    }
    // A batch is a draft of one person's work, not a shared resource.
    if (batch.createdByUserId !== userId) {
      throw new BadRequestError('journal_entries.import.import_batch_prepared_another_user');
    }

    const totalEntries = batch.entries.length;
    let processedCount = 0;
    let pendingApproval = 0;

    try {
      await this.dataSource.transaction(async (manager) => {
        // Marked spent inside the same transaction that posts the entries: two confirms racing on
        // the same batch cannot both succeed, and a rollback leaves it PENDING and retryable.
        const claimed = await manager
          .createQueryBuilder()
          .update(JournalEntryImportBatch)
          .set({ status: ImportBatchStatus.CONFIRMED })
          .where('id = :id AND status = :pending', {
            id: batch.id,
            pending: ImportBatchStatus.PENDING,
          })
          .execute();
        if (claimed.affected === 0) {
          throw new NotFoundError(
            'journal_entries.import_batch_not_found_has_expired',
          );
        }

        for (const entryDto of batch.entries) {
          // Entries a person wrote, in a file: the same quota, budget and approval as on the form.
          const entry = await this.journalEntriesService.record(manager, entryDto, organizationId, {
            actorUserId: userId,
            source: { type: 'JOURNAL_ENTRY_IMPORT', id: batch.id },
          });
          if (entry.status === JournalEntryStatus.PENDING_APPROVAL) pendingApproval += 1;
          processedCount += 1;
        }
      });
    } catch (error) {
      await this.batchRepository.update(
        { id: batch.id, status: ImportBatchStatus.PENDING },
        { status: ImportBatchStatus.FAILED },
      );
      this.eventsGateway.sendToUser(userId, 'import-complete', {
        batchId: batch.id,
        status: 'FAILED',
      });
      throw error;
    }

    // After the commit, not inside it: a client told an entry was posted and then seeing the
    // transaction roll back has been lied to.
    this.eventsGateway.sendToUser(userId, 'import-progress', {
      batchId: batch.id,
      progress: 100,
      processed: processedCount,
      total: totalEntries,
    });
    this.eventsGateway.sendToUser(userId, 'import-complete', {
      batchId: batch.id,
      status: 'SUCCESS',
      messageKey: 'journal_entries.import_confirmed_processed',
      createdEntriesCount: totalEntries,
      pendingApprovalCount: pendingApproval,
    });

    this.logger.log(`Lote de importación ${batch.id} confirmado: ${totalEntries} asientos.`);

    return {
      messageKey: 'journal_entries.import_confirmed_processed',
      createdEntriesCount: totalEntries,
      // The ones above the company's approval threshold: written, and not in the books yet.
      pendingApprovalCount: pendingApproval,
    };
  }

  /**
   * Rows grouped by the entry they belong to, in the order the file lists them.
   *
   * A `Map`, not an object literal: a file whose entry ids are `1`, `2`, `10` came back from
   * `Object.keys` in numeric order rather than file order, and an entry id of `__proto__` — which
   * a file may perfectly well contain — reached an object used as a dictionary.
   */
  private groupRows(
    rows: Record<string, string>[],
    entryIdColumn: string,
  ): Map<string, Record<string, string>[]> {
    const grouped = new Map<string, Record<string, string>[]>();
    for (const row of rows) {
      const entryId = String(row[entryIdColumn] ?? '').trim();
      const existing = grouped.get(entryId);
      if (existing) existing.push(row);
      else grouped.set(entryId, [row]);
    }
    return grouped;
  }

  /**
   * A parsed date as `YYYY-MM-DD`, read with the same local getters `date-fns` wrote it with.
   *
   * Deliberately not `common/dates`, whose `toIsoDate` is UTC: `date-fns` builds a *local* `Date`,
   * so reading it in UTC would move every imported entry by a day for any deployment east of
   * Greenwich. `csv-parser.spec.ts` pins the same invariant for bank statements.
   */
  /**
   * `date-fns` builds a local `Date` and these getters read it back locally, so the two halves agree
   * in every zone. `toIsoDate` of `common/dates` is UTC, and would move every imported entry by a day
   * east of Greenwich.
   */
  private toIsoDate(date: Date): string {
    const year = date.getFullYear().toString().padStart(4, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /** Batches nobody confirmed. Cheap, indexed, and no longer the only thing keeping memory down. */
  private async sweepExpiredBatches(): Promise<void> {
    await this.batchRepository.delete({ expiresAt: LessThan(new Date()) });
  }
}
