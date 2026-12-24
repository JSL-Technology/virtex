import {
  allMarkets,
  type PublishedContent,
  type PublishedDatasetHandle,
  type PublishedIssue,
  type PublishedRow,
  publishedDataset,
  type PublishedTable,
} from '../../markets';
import { BANK_KINDS, type BankKind } from '../entities/bank.entity';
import { REFERENCE_BANKS, type ReferenceBank, RETIRED_BICS, type RetiredBic } from './index';

/** An institution of the official list, with the code it keeps whatever it is called. */
export interface ListedBank {
  readonly code: string;
  readonly name: string;
  readonly legalName: string;
  readonly kind: BankKind;
  readonly swiftBic: string | null;
  readonly localCode: string | null;
  readonly taxId: string | null;
}

export interface BankList {
  readonly banks: readonly ListedBank[];
  readonly retired: readonly RetiredBic[];
}

const BIC = '[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?';

const TABLES: readonly PublishedTable[] = [
  {
    name: 'banks',
    key: ['code'],
    columns: [
      // Stable for ever: it is how an institution that changes its name is told from a new one.
      { name: 'code', type: 'text', required: true, maxLength: 40, pattern: '[A-Z0-9]+(_[A-Z0-9]+)*' },
      { name: 'name', type: 'text', required: true, maxLength: 120 },
      { name: 'legalName', type: 'text', required: true, maxLength: 200 },
      { name: 'kind', type: 'choice', required: true, choices: BANK_KINDS },
      { name: 'swiftBic', type: 'text', required: false, pattern: BIC },
      { name: 'localCode', type: 'text', required: false, maxLength: 20 },
      { name: 'taxId', type: 'text', required: false, maxLength: 20, pattern: '[0-9A-Z]+' },
      { name: 'source', type: 'text', required: true, maxLength: 500 },
    ],
  },
  {
    // The ones a payment must no longer be sent to, and the one that took their place.
    name: 'retiredBics',
    key: ['bic'],
    columns: [
      { name: 'bic', type: 'text', required: true, pattern: '[A-Z]{6}[A-Z0-9]{2}' },
      { name: 'institution', type: 'text', required: true, maxLength: 200 },
      { name: 'successor', type: 'text', required: false, pattern: BIC },
    ],
  },
];

/** Who licenses the banks of a market, as it is known, and the page where it lists them. */
const SUPERVISORS: Readonly<Record<string, { authority: string; title: string; url: string }>> = {
  DO: {
    authority: 'Superintendencia de Bancos',
    title: 'Entidades de intermediación financiera',
    url: 'https://sb.gob.do/supervisados/entidades-de-intermediacion-financiera/',
  },
};

function checkList(content: PublishedContent): PublishedIssue[] {
  const rows = content['banks'] ?? [];
  const retired = new Set((content['retiredBics'] ?? []).map((row) => String(row['bic'])));
  const issues = ['name', 'legalName', 'swiftBic', 'taxId'].flatMap((column) => repeated(rows, column));
  rows.forEach((row, index) => {
    if (row['swiftBic'] !== null && retired.has(String(row['swiftBic']).slice(0, 8))) {
      issues.push({ key: 'published_data.issue.retired_bic', table: 'banks', row: index + 1, column: 'swiftBic', args: { bic: String(row['swiftBic']) } });
    }
  });
  return issues;
}

function repeated(rows: readonly PublishedRow[], column: string): PublishedIssue[] {
  const seen = new Map<string, number>();
  return rows.flatMap((row, index) => {
    if (row[column] === null || row[column] === undefined) return [];
    const value = String(row[column]).toLowerCase();
    const first = seen.get(value);
    if (first === undefined) {
      seen.set(value, index + 1);
      return [];
    }
    return [{ key: 'published_data.issue.repeated_value', table: 'banks', row: index + 1, column, args: { first } }];
  });
}

/** `BANCO_BHD`: the code an institution of the shipped list starts with. */
const codeOf = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

function shippedContent(country: string, banks: readonly ReferenceBank[]): PublishedContent {
  return {
    banks: banks.map(({ name, legalName, kind, swiftBic, localCode, taxId, sources }) => ({
      code: codeOf(name), name, legalName, kind, swiftBic, localCode, taxId, source: sources[0],
    })),
    retiredBics: RETIRED_BICS.filter(({ bic }) => bic.slice(4, 6) === country).map((retired) => ({ ...retired })),
  };
}

/**
 * The financial institutions of each open market, as versions the platform's team keeps (ADR-0035).
 * One without a shipped list starts empty: a list is taken from its supervisor or not at all.
 */
export const BANK_LISTS: ReadonlyMap<string, PublishedDatasetHandle<BankList>> = new Map(
  allMarkets()
    .filter((market) => market.profile.marketStatus === 'available')
    .map(({ code, profile }) => {
      const supervisor = SUPERVISORS[code];
      const shipped = REFERENCE_BANKS[code] ?? [];
      return [
        code,
        publishedDataset<BankList>({
          key: `${code}.BANKS`,
          country: code,
          subject: 'banks',
          authority: supervisor?.authority ?? profile.fiscalAuthority,
          tables: TABLES,
          factory: {
            content: shippedContent(code, shipped),
            source: { title: supervisor?.title ?? '', url: supervisor?.url ?? null, legalBasis: null, publishedOn: null },
          },
          read: (content) => ({
            banks: (content['banks'] ?? []) as unknown as ListedBank[],
            retired: (content['retiredBics'] ?? []) as unknown as RetiredBic[],
          }),
          check: checkList,
          coversUntil: () => null,
          confirmedUntil: '2027-01-31',
          warnDays: 45,
          watched: supervisor ? [{ code: 'SUPERVISOR_LIST', url: supervisor.url, title: supervisor.title }] : [],
        }),
      ] as const;
    }),
);

const NO_LIST: BankList = { banks: [], retired: [] };

export function bankListOf(country: string | null | undefined): BankList {
  return BANK_LISTS.get((country ?? '').toUpperCase())?.current ?? NO_LIST;
}

/** Whether a BIC must no longer be used to route a payment. Its fifth and sixth letters are its country. */
export function retiredBic(bic: string | null | undefined): RetiredBic | null {
  const head = bic?.trim().toUpperCase().slice(0, 8);
  if (!head) return null;
  return bankListOf(head.slice(4, 6)).retired.find((retired) => retired.bic === head) ?? null;
}
