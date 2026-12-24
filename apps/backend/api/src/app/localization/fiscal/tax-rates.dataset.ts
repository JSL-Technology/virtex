import type { EntityManager } from 'typeorm';
import type { PublishedDataOwner } from '../../contracts/published-data/published-data.contract';
import { allMarkets, type PublishedContent, type PublishedIssue, publishedDataset, type PublishedTable } from '../../markets';

const RATES: PublishedTable = {
  name: 'rates',
  key: ['taxCode', 'from'],
  minRows: 1,
  validity: { from: 'from', to: 'to', per: ['taxCode'] },
  columns: [
    // Stable for ever: it is how a rate that changes is told from another tax.
    { name: 'taxCode', type: 'text', required: true, maxLength: 40, pattern: '[A-Z][A-Z0-9]*(_[A-Z0-9]+)*' },
    { name: 'name', type: 'text', required: true, maxLength: 80 },
    { name: 'rate', type: 'decimal', required: true, min: 0, max: 100 },
    { name: 'from', type: 'date', required: true },
    { name: 'to', type: 'date', required: false },
    { name: 'legalBasis', type: 'text', required: true, maxLength: 1000 },
    { name: 'publishedOn', type: 'date', required: false },
  ],
};

/**
 * A period that ends and is not followed by another leaves documents without a rate: said, because
 * a tax that is really abolished is rare and a next period forgotten is not.
 */
function checkContinuity(content: PublishedContent): PublishedIssue[] {
  const rows = content['rates'] ?? [];
  return rows.flatMap((row, index) => {
    if (row['to'] === null || row['to'] === undefined) return [];
    const follows = rows.some((other) => other['taxCode'] === row['taxCode'] && String(other['from']) > String(row['to']));
    return follows ? [] : [{ key: 'published_data.issue.rate_without_successor', table: 'rates', row: index + 1, column: 'to' }];
  });
}

/**
 * The national consumption-tax rates of each market with a national table, as versions the
 * platform's team keeps (ADR-0035). They live in `statutory_tax_rates`, where every document is
 * validated against them: an approved version is written there in the transaction that approves it.
 */
export function taxRateDatasets(): PublishedDataOwner[] {
  return allMarkets()
    .filter((market) => !market.taxes.scheme.configurationRequired)
    .map((market) => ({
      dataset: publishedDataset({
        key: `${market.code}.TAX_RATES`,
        country: market.code,
        subject: 'tax_rates',
        authority: market.profile.fiscalAuthority,
        tables: [RATES],
        factory: null,
        read: (content) => content['rates'] ?? [],
        check: checkContinuity,
        coversUntil: () => null,
        confirmedUntil: '2027-01-31',
        warnDays: 45,
        watched: [],
      }),
      readCurrent: (manager) => currentRates(manager, market.code),
      project: async (manager, versionId) => {
        await manager.query(`SELECT published_data_project_tax_rates($1)`, [versionId]);
      },
    }));
}

async function currentRates(manager: EntityManager, country: string): Promise<PublishedContent> {
  return {
    rates: await manager.query(
      `SELECT "tax_code" AS "taxCode", "name", "rate"::float8 AS "rate", to_char("effective_from", 'YYYY-MM-DD') AS "from",
              to_char("effective_to", 'YYYY-MM-DD') AS "to", "legal_basis" AS "legalBasis", to_char("published_on", 'YYYY-MM-DD') AS "publishedOn"
         FROM "statutory_tax_rates" WHERE "country_code" = $1 ORDER BY "tax_code", "effective_from"`,
      [country],
    ),
  };
}
