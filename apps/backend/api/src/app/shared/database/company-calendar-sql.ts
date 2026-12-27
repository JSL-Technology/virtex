/**
 * The bounds of a company's day and month in SQL, on its own clock.
 *
 * `date_trunc('month', now())` is the month of the database session's `TimeZone`: the server's
 * month, not the company's. In Santo Domingo (UTC−4) the server's December starts at 20:00 on
 * 30 November. A month a company sees, a monthly budget it set or a «this month» on its screens is
 * a month on its calendar (L-9c), so a window that starts «this month» or «today» starts here.
 *
 * Each expression is an instant (`timestamptz`) and compares directly with a `timestamptz` column.
 * `now()` is the transaction's instant, so every bound a query takes from here belongs to one moment.
 *
 * @param zoneParam the bound parameter holding the company's IANA zone (`$2`, `:timeZone`), as
 *   `organizationTimeZoneOf` gives it.
 */
export function startOfCompanyMonthSql(zoneParam: string): string {
  return `(date_trunc('month', now() AT TIME ZONE ${zoneParam}) AT TIME ZONE ${zoneParam})`;
}

/** The first instant of the company's today. @see startOfCompanyMonthSql */
export function startOfCompanyDaySql(zoneParam: string): string {
  return `(date_trunc('day', now() AT TIME ZONE ${zoneParam}) AT TIME ZONE ${zoneParam})`;
}

/** `YYYY-MM`: the company's current month, read at the same instant as the bounds above. */
export function companyMonthSql(zoneParam: string): string {
  return `to_char(now() AT TIME ZONE ${zoneParam}, 'YYYY-MM')`;
}
