import { Logger } from '@nestjs/common';

import type { Queryable } from '../../common/database/queryable';
import { roundAmount } from '../../common/money';
import type { ExchangeRates } from '../../contracts/exchange-rates/exchange-rates.contract';
import { BadRequestError } from '../../i18n/localized.exception';
import { balanceInBooks, type OwedDocuments, type StandingQuestion } from '../database/owed-documents';
import { addToAgingRow, agingRowsAndTotals, daysPastDue, emptyAgingRow, type AgingReport, type AgingRow } from './aging-report';

const logger = new Logger('AgingReport');

/** What the company's books say, for the report to be stated in their currency and tied to them. */
export interface AgingBooks {
  currency: string;
  rates: Pick<ExchangeRates, 'rateFor'>;
  /** What the control account of the ledger says was owed on a day. */
  controlBalance: (date: string) => Promise<number>;
}

/**
 * What was owed on a day, by party and by how overdue it was that day, beside what the ledger says.
 *
 * One report for both sides: receivables and payables each had this, over the balances of today
 * whatever day was asked for (audit 2026-12-28, SD-07; 2026-12-27, FU-43).
 *
 * At the rate **of that day**, not the one each document was booked at: the period-end revaluation
 * restates the control account to the closing rate, so at the booked rates the two drifted apart a
 * little further after every close, with nothing to report the gap.
 */
export async function agingOn(db: Queryable, documents: OwedDocuments, question: StandingQuestion, books: AgingBooks): Promise<AgingReport> {
  const standing = await documents.standingOn(db, question);
  const rates = await closingRates(new Set(standing.map((document) => document.currencyCode)), question.date, books);

  const parties = new Map<string, AgingRow>();
  let unconvertedDocuments = 0;
  for (const document of standing) {
    const rate = rates.get(document.currencyCode);
    if (rate === undefined) unconvertedDocuments += 1;
    const row = parties.get(document.partyId) ?? emptyAgingRow(document.partyId, document.partyName ?? document.partyId);
    const amount = balanceInBooks({ balance: document.balance, exchangeRate: rate ?? document.exchangeRate }, books.currency);
    addToAgingRow(row, daysPastDue(document.dueDate, question.date), amount);
    parties.set(document.partyId, row);
  }

  const { rows, totals } = agingRowsAndTotals(parties.values());
  const controlAccountBalance = await books.controlBalance(question.date);
  return {
    asOfDate: question.date,
    currencyCode: books.currency,
    controlAccountBalance,
    // Signed: positive means the documents claim more is owed than the ledger records.
    controlAccountDifference: roundAmount(totals.total - totals.inFavour - controlAccountBalance),
    coversWholeCompany: question.branches === null,
    unconvertedDocuments,
    rows,
    totals,
  };
}

/** Units of the books' currency for one of each, that day. One with no quote on file is left out. */
async function closingRates(currencies: ReadonlySet<string>, date: string, books: AgingBooks): Promise<Map<string, number>> {
  const rates = new Map<string, number>();
  for (const currency of currencies) {
    if (currency === books.currency) {
      rates.set(currency, 1);
      continue;
    }
    try {
      rates.set(currency, await books.rates.rateFor(currency, books.currency, date));
    } catch (error) {
      if (!(error instanceof BadRequestError)) throw error;
      logger.warn(`Sin tasa ${currency}→${books.currency} al ${date}: esos documentos se valoran a la tasa a la que se registraron.`);
    }
  }
  return rates;
}
