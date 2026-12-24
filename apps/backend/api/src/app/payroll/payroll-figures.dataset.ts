import type { EntityManager } from 'typeorm';
import type { PublishedDataOwner } from '../contracts/published-data/published-data.contract';
import { allMarkets, computesPayroll, payrollEngineFor, type PublishedContent, type PublishedIssue, type PublishedRow, publishedDataset, type PublishedTable } from '../markets';
import { ContributionBase } from './entities/statutory-contribution.entity';
import { StatutoryReferenceKey } from './entities/statutory-reference.entity';

const PERIOD = [
  { name: 'from', type: 'date', required: true },
  { name: 'to', type: 'date', required: false },
] as const;
const SOURCE = [
  { name: 'legalBasis', type: 'text', required: true, maxLength: 1000 },
  { name: 'publishedOn', type: 'date', required: false },
] as const;

const TABLES: readonly PublishedTable[] = [
  {
    name: 'contributions',
    key: ['code', 'from'],
    minRows: 1,
    validity: { from: 'from', to: 'to', per: ['code'] },
    columns: [
      { name: 'code', type: 'text', required: true, maxLength: 32, pattern: '[A-Z][A-Z0-9_]*' },
      ...PERIOD,
      // Fractions: 0.0287 is 2.87 %.
      { name: 'employeeRate', type: 'decimal', required: true, min: 0, max: 1 },
      { name: 'employerRate', type: 'decimal', required: true, min: 0, max: 1 },
      { name: 'base', type: 'choice', required: true, choices: Object.values(ContributionBase) },
      { name: 'capMinWageMultiplier', type: 'decimal', required: false, min: 0, max: 1000 },
      { name: 'floorMinWageMultiplier', type: 'decimal', required: false, min: 0, max: 1000 },
      ...SOURCE,
    ],
  },
  {
    name: 'references',
    key: ['key', 'from'],
    minRows: 1,
    validity: { from: 'from', to: 'to', per: ['key'] },
    columns: [
      { name: 'key', type: 'choice', required: true, choices: Object.values(StatutoryReferenceKey) },
      ...PERIOD,
      { name: 'value', type: 'decimal', required: true, min: 0 },
      { name: 'currency', type: 'text', required: true, pattern: '[A-Z]{3}' },
      ...SOURCE,
    ],
  },
  {
    // A scale is one set: its rows share the period.
    name: 'brackets',
    key: ['from', 'lowerAnnual'],
    minRows: 1,
    columns: [
      ...PERIOD,
      { name: 'lowerAnnual', type: 'decimal', required: true, min: 0 },
      { name: 'upperAnnual', type: 'decimal', required: false, min: 0 },
      { name: 'rate', type: 'decimal', required: true, min: 0, max: 1 },
      { name: 'accumulatedTax', type: 'decimal', required: true, min: 0 },
      ...SOURCE,
    ],
  },
];

/**
 * What the accumulated tax of a bracket may differ from the sum of the ones below it. Authorities
 * round it: the DGII's own scale of 2017 is 1.20 pesos away from its arithmetic.
 */
const ROUNDING = 2;
const CENT = 0.0101;

function checkFigures(country: string, content: PublishedContent): PublishedIssue[] {
  const issues: PublishedIssue[] = [];
  const known = (payrollEngineFor(country)?.contributionConcepts ?? []).map((concept) => concept.code);
  (content['contributions'] ?? []).forEach((row, index) => {
    if (known.includes(String(row['code']))) return;
    issues.push({ key: 'published_data.issue.unknown_contribution', table: 'contributions', row: index + 1, column: 'code', args: { known: known.join(', ') } });
  });
  if (!(content['references'] ?? []).some((row) => row['key'] === StatutoryReferenceKey.MIN_WAGE_COTIZABLE && row['to'] === null)) {
    issues.push({ key: 'published_data.issue.minimum_wage_missing', table: 'references', row: null, column: 'key' });
  }
  return [...issues, ...checkScales(content['brackets'] ?? [])];
}

/** Each scale begins at zero, leaves no gap, ends open, and its accumulated tax is the sum of what is below. */
function checkScales(rows: readonly PublishedRow[]): PublishedIssue[] {
  const issues: PublishedIssue[] = [];
  const issue = (key: string, row: number, column: string, args?: PublishedIssue['args']): void => {
    issues.push({ key: `published_data.issue.${key}`, table: 'brackets', row, column, ...(args ? { args } : {}) });
  };
  const scales = new Map<string, Array<{ row: PublishedRow; number: number }>>();
  rows.forEach((row, index) => scales.set(String(row['from']), [...(scales.get(String(row['from'])) ?? []), { row, number: index + 1 }]));
  let endOfLast: string | null = null;
  for (const [from, scale] of [...scales].sort(([a], [b]) => (a < b ? -1 : 1))) {
    scale.sort((a, b) => Number(a.row['lowerAnnual']) - Number(b.row['lowerAnnual']));
    const first = scale[0];
    if (endOfLast !== null && from <= endOfLast) issue('overlapping_period', first.number, 'from', { first: endOfLast });
    if (Number(first.row['lowerAnnual']) !== 0) issue('scale_starts_above_zero', first.number, 'lowerAnnual');
    let owed = 0;
    scale.forEach(({ row, number }, index) => {
      const next = scale[index + 1];
      const upper = row['upperAnnual'];
      if (row['to'] !== first.row['to']) issue('scale_with_two_ends', number, 'to');
      if (Math.abs(Number(row['accumulatedTax']) - owed) > ROUNDING) issue('scale_accumulated_tax', number, 'accumulatedTax', { expected: Math.round(owed * 100) / 100 });
      if (!next && upper !== null) issue('scale_without_top', number, 'upperAnnual');
      // The next one begins where this ends, or a cent after, as authorities print it.
      if (next && (upper === null || Math.abs(Number(next.row['lowerAnnual']) - Number(upper)) > CENT)) issue('scale_with_gap', number, 'upperAnnual', { expected: Number(next.row['lowerAnnual']) });
      owed = Number(row['accumulatedTax']) + (Number(upper ?? 0) - Number(row['lowerAnnual'])) * Number(row['rate']);
    });
    endOfLast = first.row['to'] === null ? '9999-12-31' : String(first.row['to']);
  }
  return issues;
}

/**
 * The figures the law sets for the payroll of each market the product computes one for, as versions
 * the platform's team keeps (ADR-0035). A run reads them by the date of its period and keeps its own
 * copy, so a new version never changes a payroll already calculated.
 */
export function payrollFigureDatasets(): PublishedDataOwner[] {
  return allMarkets()
    .filter((market) => computesPayroll(market.code))
    .map((market) => ({
      dataset: publishedDataset({
        key: `${market.code}.PAYROLL`,
        country: market.code,
        subject: 'payroll',
        authority: market.payroll.engine?.authorities ?? market.profile.fiscalAuthority,
        tables: TABLES,
        factory: null,
        read: (content) => content,
        check: (content) => checkFigures(market.code, content),
        coversUntil: () => null,
        confirmedUntil: '2027-01-31',
        warnDays: 45,
        watched: [],
      }),
      readCurrent: (manager) => currentFigures(manager, market.code),
      project: async (manager, versionId) => {
        await manager.query(`SELECT published_data_project_payroll($1)`, [versionId]);
      },
    }));
}

async function currentFigures(manager: EntityManager, country: string): Promise<PublishedContent> {
  const period = `to_char("effective_from", 'YYYY-MM-DD') AS "from", to_char("effective_to", 'YYYY-MM-DD') AS "to"`;
  const source = `"legal_basis" AS "legalBasis", to_char("published_on", 'YYYY-MM-DD') AS "publishedOn"`;
  return {
    contributions: await manager.query(
      `SELECT "contribution_code" AS "code", ${period}, "employee_rate"::float8 AS "employeeRate", "employer_rate"::float8 AS "employerRate", "base"::text AS "base",
              "cap_min_wage_multiplier"::float8 AS "capMinWageMultiplier", "floor_min_wage_multiplier"::float8 AS "floorMinWageMultiplier", ${source}
         FROM "payroll_statutory_contributions" WHERE "country_code" = $1`,
      [country],
    ),
    references: await manager.query(
      `SELECT "key"::text AS "key", ${period}, "value"::float8 AS "value", "currency_code" AS "currency", ${source}
         FROM "payroll_statutory_references" WHERE "country_code" = $1`,
      [country],
    ),
    brackets: await manager.query(
      `SELECT ${period}, "lower_annual"::float8 AS "lowerAnnual", "upper_annual"::float8 AS "upperAnnual", "rate"::float8 AS "rate",
              "accumulated_tax"::float8 AS "accumulatedTax", ${source}
         FROM "payroll_income_tax_brackets" WHERE "country_code" = $1`,
      [country],
    ),
  };
}
