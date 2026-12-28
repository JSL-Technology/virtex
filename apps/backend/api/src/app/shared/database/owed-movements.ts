import type { OwedMovementKind } from '@virtex/shared/types';

/** Where a statement keeps the parameters its movements are asked with: their placeholders. */
export interface MovementParameters {
  /** The company. */
  organization: string;
  /** Its time zone, which says what day a document was undone. */
  timeZone: string;
}

/** The movements that happen, without the ones that undo them. */
type Happening = Exclude<OwedMovementKind, `${string}_void`>;

/**
 * One way in which what is owed changes, in SQL: the rows that do it and what each of them says.
 *
 * Written by the module that owns the documents, once, and read by whoever states what was owed on a
 * day: the statement of account and the ageing. Each had its own list. The statement forgot annulled
 * invoices, and the ageing of a day that had gone was made of the balances of today (audit
 * 2026-12-28, SD-07).
 */
export interface OwedMovement {
  readonly kind: Happening;
  /** `table alias JOIN …`, and which of its rows count. */
  readonly from: string;
  readonly where: (at: MovementParameters) => string;
  /** The document it is owed on; null for money held for the party against no document. */
  readonly settles: string | null;
  readonly party: string;
  readonly branch: string;
  /** The day the ledger has it on. */
  readonly date: string;
  readonly document: string;
  readonly reference: string;
  /** Positive increases what is owed. */
  readonly amount: string;
  readonly currency: string;
  readonly undone: {
    /** Which of the rows were undone. */
    readonly when: string;
    /** The entry that undid it in the ledger, whose day is the day of the undoing. */
    readonly entry: string;
    /** The instant it was undone, for a document the ledger never had. */
    readonly at: string;
  };
}

/**
 * Every movement and every undoing, as rows of `settles`, `party_id`, `branch_id`, `date`, `kind`,
 * `document_id`, `reference`, `amount` and `currency_code`.
 *
 * A document that was undone is two rows, one on its day and one, reversed, on the day it was undone,
 * so that adding up to a date gives what was owed that date.
 */
export function movementsSql(movements: readonly OwedMovement[], at: MovementParameters): string {
  return movements.flatMap((movement) => [happening(movement, at), undoing(movement, at)]).join(' UNION ALL ');
}

const happening = (movement: OwedMovement, at: MovementParameters): string =>
  row(movement, movement.kind, movement.date, movement.amount, movement.where(at));

const undoing = (movement: OwedMovement, at: MovementParameters): string => {
  const { when, entry, at: instant } = movement.undone;
  const day = `COALESCE((SELECT e."date" FROM "journal_entries" e WHERE e."id" = ${entry}), (${instant} AT TIME ZONE ${at.timeZone})::date)`;
  return row(movement, `${movement.kind}_void`, day, `-(${movement.amount})`, `${movement.where(at)} AND ${when}`);
};

const row = (movement: OwedMovement, kind: OwedMovementKind, date: string, amount: string, where: string): string =>
  `SELECT ${movement.settles ?? 'NULL::uuid'} AS "settles", ${movement.party} AS "party_id", ${movement.branch} AS "branch_id",
          ${date} AS "date", '${kind}' AS "kind", ${movement.document} AS "document_id", ${movement.reference} AS "reference",
          ${amount} AS "amount", ${movement.currency} AS "currency_code"
     FROM ${movement.from} WHERE ${where}`;
