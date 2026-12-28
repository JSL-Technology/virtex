import { FindOperator, In, LessThan, MoreThan } from 'typeorm';

import type { Queryable } from '../../common/database/queryable';
import { convertToCurrency, currencyDecimals, roundAmount } from '../../common/money';
import { AGING_BUCKETS } from '../statements/aging-report';
import { movementsSql, type OwedMovement } from './owed-movements';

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

/** What was owed on a day, and to which reader. */
export interface StandingQuestion {
  organizationId: string;
  /** The day, `YYYY-MM-DD`. */
  date: string;
  /** The company's time zone, which says what day a document was undone. */
  timeZone: string;
  /** The branches the documents were issued from; null means the whole company. */
  branches: readonly string[] | null;
}

/** A document as it stood on a day. */
export interface StandingDocument {
  id: string;
  partyId: string;
  partyName: string | null;
  dueDate: string;
  currencyCode: string;
  /** The rate it was booked at. */
  exchangeRate: number;
  /** What was left of it that day, in its own currency. Below zero, more had been taken off than it asked for. */
  balance: number;
}

/** One kind of document that is owed, as the module that owns it describes it. */
export interface OwedSource {
  table: string;
  /** The statuses in which one is owed today. */
  statuses: readonly string[];
  /** Its column of who owes it, or to whom it is owed. */
  party: string;
  /** Where they are, and the column of their name. */
  parties: { table: string; name: string };
  movements: readonly OwedMovement[];
  /** Which of the movements is money; the others that take off are notes. */
  money: OwedMovement['kind'];
}

export interface OwedTotal {
  count: number;
  amount: number;
}

/**
 * What is owed on one kind of document: which ones are owed, which are overdue, what they are worth
 * in the books' currency, and what was owed on any day that has gone.
 *
 * One definition, applied by the module that owns the document: `RECEIVABLES` in `invoices` and
 * `PAYABLES` in `accounts-payable`. Twelve queries used to say it, and disagreed on debit notes, on
 * the exchange rate and on what day it is (audit 2026-12-27, FU-07). What is owed is worth what it
 * was booked at; the ageing reports, which tie to the ledger, restate it at the closing rate.
 */
export class OwedDocuments {
  constructor(private readonly source: OwedSource) {}

  /** Inside a statement: the document of this alias is owed. */
  owed(alias: string): string {
    return `(${alias}."status" IN (${this.source.statuses.map((status) => `'${status}'`).join(', ')}) AND ${alias}."balance" > 0)`;
  }

  /** The same for a `find`. */
  whereOwed(): { status: FindOperator<never>; balance: FindOperator<number> } {
    return { status: In([...this.source.statuses]) as FindOperator<never>, balance: MoreThan(0) };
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

  /**
   * The documents as they stood on a day: what each asked for, less what had been taken off it by
   * then. The ones that came to nothing are left out.
   *
   * Every movement up to that day is added up, rather than the ones of the documents that look as if
   * they might still be owed. Choosing them first left a way to forget one, and looked each up on its
   * own: over 300,000 invoices, from one second to twelve, by how far back the day was. All at once
   * it is under two whatever the day.
   */
  async standingOn(db: Queryable, { organizationId, date, timeZone, branches }: StandingQuestion): Promise<StandingDocument[]> {
    const { table, party, parties } = this.source;
    const rows = (await db.query(
      `SELECT d."id", d."${party}" AS "partyId", p."${parties.name}" AS "partyName", d."dueDate"::text AS "dueDate",
              d."currency_code" AS "currencyCode", d."exchange_rate" AS "exchangeRate", s."balance"
         FROM (SELECT m."settles", SUM(m."amount") AS "balance" FROM (${this.movements('$1', '$3')}) m
                WHERE m."date" <= $2::date
                GROUP BY m."settles" HAVING SUM(m."amount") <> 0) s
         JOIN "${table}" d ON d."id" = s."settles" AND d."organization_id" = $1
         JOIN "${parties.table}" p ON p."id" = d."${party}"
        WHERE $4::uuid[] IS NULL OR d."branch_id" = ANY($4::uuid[])`,
      [organizationId, date, timeZone, branches],
    )) as (Omit<StandingDocument, 'exchangeRate' | 'balance'> & { exchangeRate: string; balance: string })[];
    return rows.map((row) => ({ ...row, exchangeRate: Number(row.exchangeRate), balance: Number(row.balance) }));
  }

  /**
   * What has been taken off one document, by money and by notes, in its own currency. One undone
   * takes off nothing.
   */
  async takenOff(db: Queryable, organizationId: string, id: string): Promise<{ money: number; notes: number }> {
    const { money } = this.source;
    const [taken] = (await db.query(
      `SELECT -COALESCE(SUM(m."amount") FILTER (WHERE m."kind" IN ('${money}', '${money}_void')), 0) AS "money",
              -COALESCE(SUM(m."amount") FILTER (WHERE m."kind" NOT IN ('${money}', '${money}_void')), 0) AS "notes"
         FROM (${this.movements('$1', `'UTC'`)}) m
        WHERE m."settles" = $2 AND m."document_id" <> $2`,
      [organizationId, id],
    )) as { money: string; notes: string }[];
    return { money: Number(taken.money), notes: Number(taken.notes) };
  }

  /**
   * The lines of one party's statement of account, for a statement whose parameters are the company,
   * the party, the company's time zone and the reader's branches, in that order.
   */
  statementLinesSql(): string {
    // A receipt that settles three invoices and leaves some on account is one line.
    return `SELECT m."date", m."kind", m."document_id", m."reference", SUM(m."amount") AS "amount", m."currency_code"
              FROM (${this.movements('$1', '$3')}) m
             WHERE m."party_id" = $2 AND ($4::uuid[] IS NULL OR m."branch_id" = ANY($4::uuid[]))
             GROUP BY m."date", m."kind", m."document_id", m."reference", m."currency_code"`;
  }

  private movements(organization: string, timeZone: string): string {
    return movementsSql(this.source.movements, { organization, timeZone });
  }

  private from(): string {
    return `FROM "${this.source.table}" d
             WHERE d."organization_id" = $1
               AND ${this.owed('d')}
               AND ($3::uuid[] IS NULL OR d."branch_id" = ANY($3::uuid[]))
               AND ($4::uuid IS NULL OR d."${this.source.party}" = $4::uuid)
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
    currencyDecimals(question.currency),
    question.branches ?? null,
    question.partyId ?? null,
    question.overdueOn ?? null,
    question.dueFrom ?? null,
    question.dueThrough ?? null,
  ];
}
