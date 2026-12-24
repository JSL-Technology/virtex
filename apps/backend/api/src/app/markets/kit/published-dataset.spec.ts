import type { PublishedTable } from '../contracts';
import { canonicalContent, changesBetween, issuesOf, publishedDataset } from './published-dataset';

const RATES: PublishedTable = {
  name: 'rates',
  key: ['code', 'from'],
  minRows: 1,
  validity: { from: 'from', to: 'to', per: ['code'] },
  columns: [
    { name: 'code', type: 'text', required: true, pattern: '[A-Z]+', maxLength: 10 },
    { name: 'rate', type: 'decimal', required: true, min: 0, max: 100 },
    { name: 'kind', type: 'choice', required: false, choices: ['GOODS', 'SERVICES'] },
    { name: 'from', type: 'date', required: true },
    { name: 'to', type: 'date', required: false },
  ],
};
const row = (over: object = {}) => ({ code: 'IVA', rate: 18, kind: null, from: '2020-01-01', to: null, ...over });

const dataset = () =>
  publishedDataset({
    key: 'QA.RATES',
    country: 'QA',
    subject: 'tax_rates',
    authority: 'QA-Autoridad',
    tables: [RATES],
    factory: { content: { rates: [row()] }, source: { title: 'QA', url: null, legalBasis: null, publishedOn: null } },
    read: (content) => (content['rates'] ?? []).map((rate) => Number(rate['rate'])),
    coversUntil: () => null,
    confirmedUntil: null,
    warnDays: 30,
    watched: [],
  });
const problems = (...rows: object[]) => issuesOf(dataset().definition, { rates: rows as never }).map((issue) => [issue.key.replace('published_data.issue.', ''), issue.row, issue.column]);

describe('a dataset of published facts', () => {
  it('answers what the program ships with until a version takes its place, and goes back to it', () => {
    const rates = dataset();
    expect([rates.current, rates.inForce.revision]).toEqual([[18], 0]);
    rates.install({ rates: [row({ rate: 20 })] }, { versionId: 'v1', revision: 1 });
    expect([rates.current, rates.inForce]).toEqual([[20], { versionId: 'v1', revision: 1 }]);
    rates.reset();
    expect([rates.current, rates.inForce.versionId]).toEqual([[18], null]);
  });

  it('keeps one form of a content, whatever order and types it came in', () => {
    const typed = canonicalContent([RATES], { rates: [{ to: '', from: ' 2021-01-01', rate: '16', code: 'IVA', extra: 'x' }, row({ to: '2020-12-31' })], other: [1] });
    expect(typed).toEqual({ rates: [row({ to: '2020-12-31' }), row({ rate: 16, from: '2021-01-01' })] });
    expect(canonicalContent([RATES], typed)).toEqual(typed);
    expect(canonicalContent([RATES], 'nothing')).toEqual({ rates: [] });
  });

  it('says what is wrong by row and column, and never two things about the same cell', () => {
    expect(problems()).toEqual([['too_few_rows', null, null]]);
    expect(problems(row({ code: 'iva' }))).toEqual([['wrong_format', 1, 'code']]);
    expect(problems(row({ rate: 101 }), row({ from: '2020-02-30' }), row({ from: '2021-01-01', kind: 'BOTH', rate: 'x' }))).toEqual([
      ['above_maximum', 1, 'rate'], ['not_a_date', 2, 'from'], ['not_a_number', 3, 'rate'], ['not_a_choice', 3, 'kind'],
    ]);
    expect(problems(row(), row())).toEqual([['repeated_row', 2, 'code']]);
    expect(problems(row({ rate: null }))).toEqual([['required', 1, 'rate']]);
  });

  it('refuses two answers for the same day, and a period that ends before it begins', () => {
    expect(problems(row(), row({ from: '2021-01-01' }))).toEqual([['overlapping_period', 2, 'from']]);
    expect(problems(row({ to: '2019-12-31' }))).toEqual([['overlapping_period', 1, 'from']]);
    expect(problems(row({ to: '2020-12-31' }), row({ from: '2021-01-01' }))).toEqual([]);
  });

  it('shows what changes row by row', () => {
    const before = { rates: [row(), row({ code: 'OLD' })] };
    const after = { rates: [row({ to: '2027-12-31' }), row({ rate: 20, from: '2028-01-01' })] };
    expect(changesBetween([RATES], before, after).map(({ change, key, columns }) => [change, key['code'], key['from'], columns])).toEqual([
      ['changed', 'IVA', '2020-01-01', ['to']],
      ['added', 'IVA', '2028-01-01', []],
      ['removed', 'OLD', '2020-01-01', []],
    ]);
    expect(changesBetween([RATES], before, before)).toEqual([]);
  });
});
