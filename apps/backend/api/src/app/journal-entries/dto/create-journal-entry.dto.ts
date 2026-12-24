

import { Type } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsString,
  IsArray,
  ValidateNested,
  IsUUID,
  IsNumber,
  Min,
  IsOptional,
  Length,
  IsObject,
  IsDefined,
} from 'class-validator';
import type { NarrativeRef } from '../../contracts/ledger-posting/ledger-text';
import { StrictNumber } from '../../common/transformers/strict-number.transformer';

class LineValuationDto {
  @IsUUID('4', { message: 'validation.create_journal_entry.ledger_id_ledger_id_must_valid' })
  @IsNotEmpty({ message: 'validation.create_journal_entry.ledger_id_ledger_id_required_every' })
  ledgerId: string;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.debit_must_valid_number' })
  @IsDefined({ message: 'validation.create_journal_entry.debit_field_required' })
  @Min(0, { message: 'validation.create_journal_entry.debit_cannot_negative' })
  debit: number;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.credit_must_valid_number' })
  @IsDefined({ message: 'validation.create_journal_entry.credit_field_required' })
  @Min(0, { message: 'validation.create_journal_entry.credit_cannot_negative' })
  credit: number;
}


export class CreateJournalEntryLineDto {
  @IsUUID('4', { message: 'validation.create_journal_entry.account_id_account_id_must_valid' })
  @IsNotEmpty({ message: 'validation.create_journal_entry.account_id_account_id_required' })
  accountId: string;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.debit_transaction_currency_must_number' })
  @IsDefined({ message: 'validation.create_journal_entry.debit_field_required' })
  @Min(0, { message: 'validation.create_journal_entry.debit_cannot_negative' })
  debit: number;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.credit_transaction_currency_must_number' })
  @IsDefined({ message: 'validation.create_journal_entry.credit_field_required' })
  @Min(0, { message: 'validation.create_journal_entry.credit_cannot_negative' })
  credit: number;

  @IsString({ message: 'validation.create_journal_entry.line_description_must_text' })
  @IsOptional()
  description?: string;

  /**
   * Set by the system when it writes the line's description: the message and its values. It carries
   * no validation on purpose — the API refuses it (`forbidNonWhitelisted`); only code posting a
   * document it narrated sets it. See `LedgerNarrativeService`.
   *
   * `declare`, so it is a type and never a property: a class field compiled for ES2022 exists on
   * every instance, as `undefined`, and the pipe then refused every entry a person wrote for
   * carrying a property it does not allow — whatever the body said.
   */
  declare narrative?: NarrativeRef;
  
  @IsObject({ message: 'validation.create_journal_entry.dimensions_must_object' })
  @IsOptional()
  dimensions?: Record<string, string>;

  /**
   * The customer or the supplier the line is with: at most one. Required on a receivable, a payable
   * or a customer advance, whose balance is the sum of what each of them owes or is owed (C-08).
   */
  @IsUUID('4', { message: 'validation.create_journal_entry.customer_id_must_valid' })
  @IsOptional()
  customerId?: string;

  @IsUUID('4', { message: 'validation.create_journal_entry.supplier_id_must_valid' })
  @IsOptional()
  supplierId?: string;

  /**
   * When the amount originated, if not on the entry's date (`YYYY-MM-DD`): the date the restatement
   * for inflation restates it from (IAS 29.15) — an asset's acquisition for its depreciation, the
   * date an opening balance was incurred. Never after the entry's date. Omitted: the entry's date.
   */
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'validation.create_journal_entry.origin_date_must_date' })
  originDate?: string;

  /**
   * The currency this line was actually transacted in, when it is not the entry's.
   *
   * ## Why the line needs its own currency
   *
   * `journal_entry_lines` has carried `currency_code`, `foreign_currency_debit`,
   * `foreign_currency_credit` and `exchange_rate` since the baseline schema, and
   * `AccountBalancesService.foreignCurrencyBalancesAsOf` reads them: they are what the period-end
   * revaluation restates at the closing rate. No DTO could express them, and the global pipe runs
   * with `forbidNonWhitelisted`, so a caller that sent them got a 400. The only writer was the
   * entry-level `currencyCode`/`exchangeRate` pair, which converts **every** line at one rate.
   *
   * One rate for the whole entry cannot describe a transfer from a dollar account into a peso one:
   * the two sides are in different currencies by construction. So those entries stored no
   * document-currency amount at all, the dollar account's foreign-currency balance excluded every
   * transfer ever made, and the revaluation restated the wrong exposure at each close.
   *
   * When set, `debit` and `credit` remain the LEDGER-currency amounts — the ones that have to
   * balance — and these three fields record what the document said.
   */
  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.create_journal_entry.currency_code_must_exactly_characters' })
  currencyCode?: string;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.debit_transaction_currency_must_number' })
  @IsOptional()
  @Min(0, { message: 'validation.create_journal_entry.debit_cannot_negative' })
  foreignCurrencyDebit?: number;

  @StrictNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.create_journal_entry.credit_transaction_currency_must_number' })
  @IsOptional()
  @Min(0, { message: 'validation.create_journal_entry.credit_cannot_negative' })
  foreignCurrencyCredit?: number;

  @StrictNumber()
  @IsNumber({}, { message: 'validation.create_journal_entry.exchange_rate_must_number' })
  @IsOptional()
  @Min(0, { message: 'validation.create_journal_entry.exchange_rate_cannot_negative' })
  exchangeRate?: number;

  @IsArray({ message: 'validation.create_journal_entry.valuations_must_array' })
  @ValidateNested({ each: true })
  @Type(() => LineValuationDto)
  @IsOptional()
  valuations?: LineValuationDto[];
}

export class CreateJournalEntryDto {
  @IsDateString({ strict: true }, { message: 'validation.create_journal_entry.date_must_valid_iso_8601_format' })
  @IsNotEmpty({ message: 'validation.create_journal_entry.entry_date_required' })
  date: string;

  @IsString({ message: 'validation.create_journal_entry.description_must_text' })
  @IsNotEmpty({ message: 'validation.create_journal_entry.entry_description_required' })
  description: string;

  /** Set by the system when it narrates the entry: see the line's `narrative`. Not accepted from the API. */
  declare narrative?: NarrativeRef;
  
  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.create_journal_entry.currency_code_must_exactly_characters' })
  currencyCode?: string;

  @IsNumber({}, { message: 'validation.create_journal_entry.exchange_rate_must_number'})
  @IsOptional()
  @Min(0, { message: 'validation.create_journal_entry.exchange_rate_cannot_negative'})
  exchangeRate?: number;

  @IsArray({ message: 'validation.create_journal_entry.entry_lines_must_array' })
  @ValidateNested({ each: true })
  @Type(() => CreateJournalEntryLineDto)
  lines: CreateJournalEntryLineDto[];

  @IsUUID('4', { message: 'validation.create_journal_entry.journal_id_journal_id_must_valid' })
  @IsNotEmpty({ message: 'validation.create_journal_entry.journal_id_journal_id_required' })
  journalId: string;

  /**
   * The book the entry is posted to. Optional: omitted, it is the tenant's default ledger.
   *
   * The form has always asked for it ("Libro Principal") and sent it, and the DTO did not declare
   * it, so `forbidNonWhitelisted` refused every manual entry the UI could produce (QA C-05). It
   * is now part of the contract: naming the default ledger posts to every book the mapping rules
   * reach; naming a secondary ledger in the same currency records a ledger-only adjustment (an
   * IFRS-only reclassification, say) that the statutory book never sees.
   */
  @IsUUID('4', { message: 'validation.create_journal_entry.ledger_id_ledger_id_must_valid' })
  @IsOptional()
  ledgerId?: string;
}
