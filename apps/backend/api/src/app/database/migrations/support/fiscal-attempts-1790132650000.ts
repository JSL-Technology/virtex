/**
 * The submissions already reissued when the count stopped going back (`FiscalAttemptsPerDocument`):
 * theirs was set to zero, below the numbers their ledger already holds.
 *
 * `last` is the highest number an exchange of the rejected document took.
 *
 * - Nothing was exchanged since the reissue: every claim of the corrected document was lost, or none
 *   was made yet. Its count moves past the ledger, keeping the claims it did make as its own.
 * - Something was: which exchanges are the new document's can no longer be told by number, so the
 *   whole count stays its own — it is reconciled with the authority before it is sent again, never
 *   sent blind — and only moves past the ledger, so no claim meets a number already taken.
 */
export const REISSUED_COUNTS: readonly string[] = [
  `UPDATE "fiscal_submissions" fs
      SET "attempts" = CASE WHEN fs."attempts" <= before."last" THEN before."last" + fs."attempts" ELSE fs."attempts" END,
          "attempts_before" = before."last"
     FROM (SELECT a."submission_id", max(a."attempt") AS "last", max(a."started_at") AS "ended", max(r."at") AS "reissued"
             FROM "fiscal_submission_attempts" a
             JOIN (SELECT "submission_id", max("resolved_at") AS "at"
                     FROM "fiscal_submission_rejections" WHERE "resolution" = 'REISSUED' GROUP BY "submission_id") r
               ON r."submission_id" = a."submission_id"
            GROUP BY a."submission_id") before
    WHERE before."submission_id" = fs."id" AND before."ended" <= before."reissued"`,
  `UPDATE "fiscal_submissions" fs
      SET "attempts" = ledger."last"
     FROM (SELECT "submission_id", max("attempt") AS "last" FROM "fiscal_submission_attempts" GROUP BY "submission_id") ledger
    WHERE ledger."submission_id" = fs."id" AND ledger."last" > fs."attempts"`,
];
