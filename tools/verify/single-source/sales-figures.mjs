/**
 * What the company sold.
 *
 * The home page, the charts, the margin reports and the spreadsheets each added up `invoices`, each
 * with its own idea of what a sale is. 41 of 799 company-months disagreed, by up to 6,955.80, and
 * none of them knew the till: a shop that only sells over the counter opened its home page to 0.00
 * (FU-32 and FU-33). `SalesFigures` answers now, over the documents each module says are its sales.
 *
 * Caught: adding up the amounts of invoices, tickets, returns or their lines, and giving a credit
 * note its sign, which is deciding that it corrects a sale. What is owed is another question.
 */
import { insideParentheses, literals } from '../support/source-text.mjs';

const API = 'apps/backend/api/src/app';
const SALES_TABLE = /\b(FROM|JOIN)\s+"?(invoices|invoice_line_item|pos_sales|pos_sale_returns)"?/i;
const SALES_ENTITY = /import\s*\{[^}]*\b(Invoice|InvoiceLineItem|PosSale|PosSaleReturn)\b[^}]*\}/;
const AMOUNT = /\b(total_in_base_currency|totalInBaseCurrency|taxable_base|taxableBase|line_subtotal|lineSubtotal|subtotal|total)\b/;

/**
 * Whether what a piece of SQL adds up are sales: the statement names a table of them or, when it is
 * a piece of a query builder and names none, the file uses one of the entities.
 */
const readsSales = (sql, code) => (/\bFROM\s/i.test(sql) ? SALES_TABLE.test(sql) : SALES_ENTITY.test(code));

export const rule = {
  id: 'sales-figures',
  owner: 'SalesFigures (sales-figures/contracts)',
  roots: [API],
  outside: [/\/app\/sales-figures\//, /\/app\/contracts\/sales\//, /-sales\.source\.ts$/, /\/database\/migrations\//],
  // What a group sold itself is eliminated by a rule that leaves out an invoice credited in full
  // and still subtracts its note.
  pending: { [`${API}/consolidation/consolidation.service.ts`]: 'in the Accounting work' },
  *find({ code }) {
    for (const { start, text: sql } of literals(code)) {
      for (const match of sql.matchAll(/\bSUM\s*\(/gi)) {
        const summed = insideParentheses(sql, match.index + match[0].length - 1);
        if (AMOUNT.test(summed) && readsSales(sql, code)) yield { at: start + match.index, what: 'adds up sales on its own' };
      }
    }
    for (const match of code.matchAll(/CREDIT_NOTE\W{0,4}\s+THEN\s+-/gi)) {
      yield { at: match.index, what: 'decides on its own that a credit note takes from the sales' };
    }
  },
};
