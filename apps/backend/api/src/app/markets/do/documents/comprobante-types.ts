/**
 * What each comprobante is, by its type: the paper one (B) and its electronic twin (E).
 *
 * The purchase rules and each return the company files ask the same questions of a type; the answers are
 * the DGII's, and they are written here once.
 */
export const CONSUMER_INVOICES: ReadonlySet<string> = new Set(['B02', 'E32']);
export const CREDIT_NOTES: ReadonlySet<string> = new Set(['B04', 'E34']);
/** Debit and credit notes: they modify another comprobante. */
export const NOTES: ReadonlySet<string> = new Set(['B03', 'E33', 'B04', 'E34']);
/** Comprobantes de compras: the buyer issues them to an informal supplier (Norma General 05-19). */
export const PURCHASE_RECORDS: ReadonlySet<string> = new Set(['B11', 'E41']);
/** Minor expenses and payments abroad: the buyer issues them, and no Dominican supplier is there to name. */
export const NO_SUPPLIER_NAMED: ReadonlySet<string> = new Set(['B13', 'E43', 'B17', 'E47']);
export const SPECIAL_REGIMES: ReadonlySet<string> = new Set(['B14', 'E44']);
export const GOVERNMENT: ReadonlySet<string> = new Set(['B15', 'E45']);
export const EXPORTS: ReadonlySet<string> = new Set(['B16', 'E46']);
