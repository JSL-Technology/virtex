import { FindOperator, In, LessThan, MoreThan } from 'typeorm';

import type { Queryable } from '../../common/database/queryable';
import { convertToCurrency, roundAmount } from '../../common/money';
import { minorUnitsFor } from '../../currencies/currency-catalogue';
import { AGING_BUCKETS } from '../statements/aging-report';

/** Which of the owed documents a figure is about. Nothing given means all of them. */
export interface OwedQuestion {
  organizationId: string;
  /** The currency the books are kept in, which the answer is stated in; null while none is chosen. */
  currency: string | null;
  /** The branches they were issued from; null or nothing means the whole company. */
  branches?: readonly string[] | null;
  /** The customer or the supplier. */
  partyId?: string | null;
  /** Only what is overdue on this day. */
  overdueOn?: string | null;
  /** Only what falls due from this day on. */
  dueFrom?: string | null;
  /** Only what falls due up to this day, that day included. */
  dueThrough?: string | null;
}

export interface OwedTotal {
  count: number;
  amount: number;
}

/**
 * What is owed on one kind of document: which ones are owed, which are overdue, and what they are
 * worth in the books' currency.
 *
 * One definition, applied by the module that owns the document: `RECEIVABLES` in `invoices` and
 * `PAYABLES` in `accounts-payable`. Twelve queries used to say it, and disagreed on debit notes, on
 * the exchange rate and on what day it is (audit 2026-12-27, FU-07). What is owed is worth what it
 * was booked at; the ageing reports, which tie to the ledger, restate it at the closing rate.
 */
export class OwedDocuments {
  constructor(
    private readonly table: string,
    private readonly statuses: readonly string[],
    private readonly party: string,
  ) {}

  /** Inside a statement: the document of this alias is owed. */
  owed(alias: string): string {
    return `(${alias}."status" IN (${this.statuses.map((status) => `'${status}'`).join(', ')}) AND ${alias}."balance" > 0)`;
  }

  /** The same for a `find`. */
  whereOwed(): { status: FindOperator<never>; balance: FindOperator<number> } {
    return { status: In([...this.statuses]) as FindOperator<never>, balance: MoreThan(0) };
  }

  /** For a `find`: the ones overdue on this day. */
  whereOverdue(today: string): ReturnType<OwedDocuments['whereOwed']> & { dueDate: FindOperator<string> } {
    return { ...this.whereOwed(), dueDate: LessThan(today) };
  }

  /** How many there are, and how much they add up to in the books' currency. */
  async total(db: Queryable, question: OwedQuestion): Promise<OwedTotal> {
    const [row] = (await db.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(${IN_BOOKS}), 0) AS amount ${this.from()}`,
      parameters(question),
    )) as { count: string; amount: string }[];
    return { count: Number(row.count), amount: roundAmount(Number(row.amount)) };
  }

  /** The same amount by age on a day: not due yet first, and then each rung of the ageing ladder. */
  async byAge(db: Queryable, question: OwedQuestion, today: string): Promise<number[]> {
    // From the oldest rung down, so the first that applies is the one it falls in.
    const rungs = AGING_BUCKETS.map(({ from }, index) => `WHEN $8::date - d."dueDate" >= ${from} THEN ${index + 1}`).reverse();
    const rows = (await db.query(
      `SELECT CASE ${rungs.join(' ')} ELSE 0 END AS rung, SUM(${IN_BOOKS}) AS amount ${this.from()} GROUP BY 1`,
      [...parameters(question), today],
    )) as { rung: number; amount: string }[];
    const amounts = new Map(rows.map((row) => [Number(row.rung), roundAmount(Number(row.amount))]));
    return [0, ...AGING_BUCKETS.map((_, index) => index + 1)].map((rung) => amounts.get(rung) ?? 0);
  }

  private from(): string {
    return `FROM "${this.table}" d
             WHERE d."organization_id" = $1
               AND ${this.owed('d')}
               AND ($3::uuid[] IS NULL OR d."branch_id" = ANY($3::uuid[]))
               AND ($4::uuid IS NULL OR d."${this.party}" = $4::uuid)
               AND ($5::date IS NULL OR d."dueDate" < $5::date)
               AND ($6::date IS NULL OR d."dueDate" >= $6::date)
               AND ($7::date IS NULL OR d."dueDate" <= $7::date)`;
  }
}

/** A balance at the rate its document was booked at, rounded as the ledger rounds each document. */
const IN_BOOKS = `ROUND(d."balance" * d."exchange_rate", $2::int)`;

/** The same for a document already read. */
export function balanceInBooks(document: { balance: number; exchangeRate: number }, booksCurrency: string): number {
  return convertToCurrency(Number(document.balance), Number(document.exchangeRate) || 1, booksCurrency);
}

function parameters(question: OwedQuestion): unknown[] {
  return [
    question.organizationId,
    question.currency ? minorUnitsFor(question.currency) : 2,
    question.branches ?? null,
    question.partyId ?? null,
    question.overdueOn ?? null,
    question.dueFrom ?? null,
    question.dueThrough ?? null,
  ];
}
