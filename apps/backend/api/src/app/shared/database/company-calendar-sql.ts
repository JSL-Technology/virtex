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

/**
 * The first instant of a given day of the company's calendar, the inclusive bound of «from that
 * day» against a `timestamptz` column.
 *
 * A bare date compared with an instant is read as midnight in the database session's `TimeZone`,
 * UTC: «from 10 June» started at 20:00 on 9 June in Santo Domingo, and «until 10 June» ended at
 * 20:00 on the 10th (F-45).
 *
 * @param dateParam the bound parameter holding a `YYYY-MM-DD` day of the company's calendar.
 * @param zoneParam the bound parameter holding the company's IANA zone.
 */
export function startOfCompanyDateSql(
  dateParam: string,
  zoneParam: string,
): string {
  return `(CAST(${dateParam} AS date)::timestamp AT TIME ZONE ${zoneParam})`;
}

/**
 * The first instant after a given day of the company's calendar: the exclusive bound of «until
 * that day», which holds every instant of the day, however fine. @see startOfCompanyDateSql
 */
export function endOfCompanyDateSql(
  dateParam: string,
  zoneParam: string,
): string {
  return `((CAST(${dateParam} AS date) + 1)::timestamp AT TIME ZONE ${zoneParam})`;
}
