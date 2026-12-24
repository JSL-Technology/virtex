import { EntityManager } from 'typeorm';
import { LedgerMappingRule } from '../../accounting/entities/ledger-mapping-rule.entity';
import { BadRequestError } from '../../i18n/localized.exception';
import { roundAmount, toCents } from '../../common/money';
import type { CreateJournalEntryLineDto } from '../dto/create-journal-entry.dto';
import { JournalEntryLine } from '../entities/journal-entry-line.entity';
import { JournalEntryLineValuation } from '../entities/journal-entry-line-valuation.entity';
import { mappingRulesOf } from '../books-of-company';
import { readAmount } from './line-currency';

/** What each book records for a line: the figures every balance in the product is summed from. */

/** The company's mapping rules, by source ledger and account. */
export async function mappingRulesBySource(
  manager: EntityManager,
  organizationId: string,
): Promise<Map<string, LedgerMappingRule[]>> {
  const rules = await mappingRulesOf(manager, organizationId);
  const bySource = new Map<string, LedgerMappingRule[]>();
  for (const rule of rules) {
    const key = `${rule.sourceLedgerId}-${rule.sourceAccountId}`;
    const bucket = bySource.get(key);
    if (bucket) bucket.push(rule);
    else bySource.set(key, [rule]);
  }
  return bySource;
}

/**
 * The per-ledger amounts for one line.
 *
 * ## The contract, stated once
 *
 * **A valuation is always expressed in the currency of the ledger it belongs to.** It is what
 * that book records for this line; there is no other sensible reading of the field.
 *
 * From which follows the rule this method enforces: the **default ledger's valuation is derived,
 * never supplied**. `line.debit`/`line.credit` are already the amount in the default ledger's
 * currency — `prepare` converted them — so a caller has nothing to add and no way to be right
 * that the line is not already right about. Any valuation a caller sends for the default ledger
 * is discarded.
 *
 * That is what closes the defect this method used to have. The old code applied the entry's
 * exchange rate to whatever valuations the caller sent, which made the contract "valuations in
 * document currency" — and the two biggest callers disagreed about it. Accounts payable sent
 * document amounts (correct under that reading); `InvoicePostingService` sent amounts it had
 * already multiplied by the rate. The engine multiplied those a second time, so every
 * foreign-currency sales invoice contributed `amount × rate²` to the general ledger. Line and
 * valuation both balanced, so nothing caught it; only the currency of the ledger was wrong, by a
 * factor of the exchange rate. With the default ledger derived, both callers are now correct and
 * neither can express the mistake.
 *
 * Explicit valuations are for **other** ledgers — the multi-GAAP mechanism — where the amount
 * genuinely differs from the primary book (a different depreciation basis, a different
 * revaluation model) and only the caller knows it. Those are taken verbatim, in that ledger's own
 * currency, and never converted here.
 *
 * Mapping rules then derive further ledgers from the ones present; a target that already carries
 * an explicit valuation is left alone rather than overwritten.
 */
export function buildValuations(
  manager: EntityManager,
  lineDto: CreateJournalEntryLineDto,
  line: JournalEntryLine,
  defaultLedgerId: string,
  mappingRules: Map<string, LedgerMappingRule[]>,
): JournalEntryLineValuation[] {
  const source: { ledgerId: string; debit: number; credit: number }[] = [
    { ledgerId: defaultLedgerId, debit: line.debit, credit: line.credit },
  ];

  for (const valuation of lineDto.valuations ?? []) {
    // Silently, and deliberately: every subledger in the product sends one of these for the
    // default ledger, and all of them are redundant rather than wrong. Rejecting would break
    // every posting path to make a point the derivation already makes.
    if (valuation.ledgerId === defaultLedgerId) continue;
    source.push({
      ledgerId: valuation.ledgerId,
      debit: readAmount(valuation.debit, 'valuation.debit'),
      credit: readAmount(valuation.credit, 'valuation.credit'),
    });
  }

  const byLedger = new Map<string, JournalEntryLineValuation>();
  for (const valuation of source) {
    byLedger.set(
      valuation.ledgerId,
      manager.create(JournalEntryLineValuation, {
        ledgerId: valuation.ledgerId,
        debit: valuation.debit,
        credit: valuation.credit,
      }),
    );

    for (const rule of mappingRules.get(`${valuation.ledgerId}-${line.accountId}`) ?? []) {
      if (byLedger.has(rule.targetLedgerId)) continue;
      byLedger.set(
        rule.targetLedgerId,
        manager.create(JournalEntryLineValuation, {
          ledgerId: rule.targetLedgerId,
          debit: roundAmount(valuation.debit * Number(rule.multiplier)),
          credit: roundAmount(valuation.credit * Number(rule.multiplier)),
        }),
      );
    }
  }

  return [...byLedger.values()];
}

/**
 * Every ledger touched by the entry balances to the cent, or nothing is written.
 *
 * The default ledger is checked even when no line names it, because an entry that reaches the
 * journal without a primary valuation contributes to no balance at all — it is invisible to
 * every report while still being a posted row in the book.
 */
export function assertValuationsBalance(
  lines: readonly JournalEntryLine[],
  defaultLedgerId: string,
): void {
  const byLedger = new Map<string, { debit: number; credit: number }>();
  byLedger.set(defaultLedgerId, { debit: 0, credit: 0 });

  for (const line of lines) {
    for (const valuation of line.valuations ?? []) {
      const bucket = byLedger.get(valuation.ledgerId) ?? { debit: 0, credit: 0 };
      bucket.debit += toCents(valuation.debit);
      bucket.credit += toCents(valuation.credit);
      byLedger.set(valuation.ledgerId, bucket);
    }
  }

  for (const [ledgerId, totals] of byLedger) {
    if (totals.debit === totals.credit) continue;
    // A secondary ledger out of balance is almost always an incomplete set of mapping rules:
    // rules are keyed by (ledger, account), so a rule on some of the entry's accounts and not
    // the rest derives a partial entry into the target book. Naming the ledger and the gap is
    // what makes that diagnosable instead of mysterious.
    throw new BadRequestError('journal_entries.entry_does_not_balance_ledger_ledger', {
      ledgerId,
      difference: roundAmount((totals.debit - totals.credit) / 100),
    });
  }
}
