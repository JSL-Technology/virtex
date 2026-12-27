/**
 * When an open accounting period is owed a close.
 *
 * A company gets the twelve periods of the calendar year it signs up in, so documents can be dated
 * anywhere in its fiscal year and the year-end close has a whole year to close. But the months
 * before it started using the product are not ITS months to close: a company created on 11 October
 * was told on its first day that January to September were overdue (QA U24), and every alert,
 * inbox and «what falls due» list led with nine closes nobody owed.
 *
 * A period is owed a close when it ended on or after the day the books opened — the company's own
 * day (`organizations.books_opened_on`), read once by `organizationCalendar` — or when anything was
 * posted in it (history migrated into those months makes them the company's to close). One rule,
 * as SQL, for every screen that reports late closes: they used to disagree because each wrote its
 * own. The day is a parameter and not a read of the company's row (L-9c): that read was the day on
 * the server's clock, `created_at::date`, a day late for a company created in its evening.
 *
 * @param periodAlias the alias of `accounting_periods` in the caller's query.
 * @param organizationParam the bound parameter holding the organization id (`$1`, `:organizationId`).
 * @param booksOpenedOnParam the bound parameter holding `OrganizationCalendar.booksOpenedOn`.
 */
export function periodCloseDueSql(periodAlias: string, organizationParam: string, booksOpenedOnParam: string): string {
  const p = periodAlias;
  return `(
    ${p}."end_date" >= ${booksOpenedOnParam}::date
    OR EXISTS (
      SELECT 1 FROM "journal_entries" je
       WHERE je."organization_id" = ${organizationParam}
         AND je."date" BETWEEN ${p}."start_date" AND ${p}."end_date"
    )
  )`;
}
