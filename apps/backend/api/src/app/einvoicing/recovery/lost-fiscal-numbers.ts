import type { EntityManager } from 'typeorm';
import { fiscalNumberText } from '../../markets';

/** What the table asks of a number that may only be declared void, so that no version issues it (`NEVER_VALID`). */
const LAPSED = '1900-01-01';

/**
 * What a restored database must not do: issue again a fiscal number that is already out (audit
 * 2026-12-18, R-14).
 *
 * A restore brings the company back to an instant before the disaster, and the counters of its
 * authorised ranges with it. What it issued in between is gone from here and nowhere else: the
 * customer has it, and so does the authority. The next document would carry the same number, and the
 * authority would refuse it, or a till would hand a customer a receipt with somebody else's.
 *
 * How many were lost cannot be known, only bounded. So every range in force moves past as many
 * numbers as the company could have used in that time, and those numbers are kept as ones that may
 * only be declared void (`fiscal_reusable_numbers.recovered_to`): Settings lists them, and a sale a
 * till signed meanwhile is taken with its own number when it arrives (`PosOfflineNumbersService.claim`).
 *
 * Plain SQL over a connection, with no application around it: it runs before the API starts
 * (`tools/db/after-recovery.ts`).
 */
export interface LostPeriod {
  /** The instant the database was restored to. */
  recoveredTo: Date;
  /** When the company stopped issuing: the disaster. */
  lostUntil: Date;
}

/** What was set aside of a range. */
export interface SetAsideNumbers {
  documentType: string;
  series: string;
  count: number;
  firstNumber: string | null;
  lastNumber: string | null;
  /** What the range has left to issue. */
  left: number;
}

/** Set aside even where the company issues little: its first document of a type may be the lost one. */
const FLOOR = 5;
/** How far back its busiest moment is looked for. */
const HISTORY_DAYS = 90;

/**
 * Set aside one company's possibly used numbers, inside the caller's transaction, with the tenant
 * bound. Asked again about the same restore it does nothing: a run that broke off is run again.
 */
export async function setAsideLostNumbers(manager: EntityManager, organizationId: string, period: LostPeriod): Promise<SetAsideNumbers[]> {
  const seconds = Math.ceil((period.lostUntil.getTime() - period.recoveredTo.getTime()) / 1000);
  if (!(seconds > 0)) throw new RangeError('The disaster must be later than the instant the database was restored to');

  const [{ done }]: Array<{ done: boolean }> = await manager.query(
    `SELECT EXISTS (SELECT 1 FROM "fiscal_reusable_numbers" WHERE "organization_id" = $1 AND "recovered_to" = $2) AS "done"`,
    [organizationId, period.recoveredTo],
  );
  if (done) return [];

  const ranges: Array<{
    id: string;
    country_code: string;
    document_type: string;
    series: string;
    current: string;
    end: string;
    busiest: number;
  }> = await manager.query(
    // Documents and till reserves draw from the same ranges. Counted over stretches as long as the
    // lost one: the busiest moment of any alignment is at most twice the busiest stretch.
    `WITH "drawn" AS (
       SELECT "fiscal_document_type" AS "type", "fiscal_series" AS "series", coalesce("issued_at", "created_at") AS "at"
         FROM "invoices" WHERE "organization_id" = $1 AND "fiscal_sequence" IS NOT NULL
       UNION ALL
       SELECT "fiscal_document_type", "fiscal_series", "createdAt" FROM "pos_sales"
        WHERE "organization_id" = $1 AND "fiscal_sequence" IS NOT NULL
       UNION ALL
       SELECT "self_issued_document_type", "fiscal_series", "created_at" FROM "vendor_bills"
        WHERE "organization_id" = $1 AND "fiscal_sequence" IS NOT NULL
       UNION ALL
       SELECT "fiscal_document_type", "fiscal_series", "reserved_at" FROM "pos_offline_numbers"
        WHERE "organization_id" = $1 AND "fiscal_sequence" IS NOT NULL
     ), "busy" AS (
       SELECT "type", "series", max("n") AS "n"
         FROM (SELECT "type", coalesce("series", '') AS "series", count(*)::int AS "n"
                 FROM "drawn" WHERE "at" > $2::timestamptz - make_interval(days => $3)
                GROUP BY 1, 2, floor(extract(epoch FROM "at") / $4)) "stretch"
        GROUP BY 1, 2
     )
     SELECT r."id", r."country_code", r."document_type", r."series", r."current_sequence" AS "current", r."ends_at" AS "end",
            coalesce(b."n", 0) AS "busiest"
       FROM "fiscal_document_ranges" r
       LEFT JOIN "busy" b ON b."type" = r."document_type" AND b."series" = r."series"
      WHERE r."organization_id" = $1 AND r."is_active"
      ORDER BY r."document_type", r."series"
        FOR UPDATE OF r`,
    [organizationId, period.recoveredTo, HISTORY_DAYS, seconds],
  );

  const result: SetAsideNumbers[] = [];
  for (const range of ranges) {
    const current = Number(range.current);
    const end = Number(range.end);
    const last = Math.min(end, current + FLOOR + 2 * range.busiest);
    const numbers = Array.from({ length: last - current }, (_, i) => current + 1 + i);
    const written = (sequence: number) =>
      fiscalNumberText(range.country_code, { sequence, series: range.series, documentType: range.document_type });
    if (numbers.length > 0) {
      await manager.query(
        `INSERT INTO "fiscal_reusable_numbers"
           ("organization_id", "country_code", "document_type", "series", "sequence", "fiscal_number", "valid_until", "void_only", "recovered_to")
         SELECT $1, $2, $3, $4, "sequence", "fiscal_number", $8, true, $5
           FROM unnest($6::bigint[], $7::text[]) AS "lost"("sequence", "fiscal_number")`,
        [
          organizationId,
          range.country_code,
          range.document_type,
          range.series,
          period.recoveredTo,
          numbers,
          numbers.map(written),
          LAPSED,
        ],
      );
      await manager.query(`UPDATE "fiscal_document_ranges" SET "current_sequence" = $2 WHERE "id" = $1`, [range.id, last]);
    }
    result.push({
      documentType: range.document_type,
      series: range.series,
      count: numbers.length,
      firstNumber: numbers.length ? written(current + 1) : null,
      lastNumber: numbers.length ? written(last) : null,
      left: end - last,
    });
  }

  // A number that was free may have been taken since, just as one never drawn.
  await manager.query(
    `UPDATE "fiscal_reusable_numbers" SET "void_only" = true, "valid_until" = $3, "recovered_to" = $2
      WHERE "organization_id" = $1 AND "reused_at" IS NULL AND "voided_at" IS NULL AND NOT "void_only"`,
    [organizationId, period.recoveredTo, LAPSED],
  );
  return result;
}
