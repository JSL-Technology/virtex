import { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { canonicalPublishedContent, type PublishedContent, publishedContentIssues } from '../markets';
import { payrollFigureDatasets } from './payroll-figures.dataset';

jest.setTimeout(60_000);

const [owner] = payrollFigureDatasets();
const { definition } = owner.dataset;

/**
 * What is approved here is what every payroll of the country is computed with: the figures the
 * tables hold today pass the checks, and each way of getting them wrong does not.
 */
describeWithDb('Payroll figures as published data', () => {
  let ds: DataSource;
  let figures: PublishedContent;
  const problems = (change: (content: Record<string, Array<Record<string, unknown>>>) => void) => {
    const copy = structuredClone(figures) as unknown as Record<string, Array<Record<string, unknown>>>;
    change(copy);
    return publishedContentIssues(definition, canonicalPublishedContent(definition.tables, copy)).map((issue) => [issue.key.replace('published_data.issue.', ''), issue.table, issue.column]);
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    figures = canonicalPublishedContent(definition.tables, await owner.readCurrent?.(ds.manager));
  });
  afterAll(async () => ds?.destroy());

  it('reads the tables as they are, and finds nothing wrong with them', () => {
    expect(definition.key).toBe('DO.PAYROLL');
    expect(publishedContentIssues(definition, figures)).toEqual([]);
    expect(figures['contributions'].map((row) => row['code'])).toEqual(expect.arrayContaining(['AFP', 'SFS', 'SRL', 'INFOTEP']));
    expect(figures['brackets'].filter((row) => row['from'] === '2027-01-01')).toHaveLength(5);
  });

  it('refuses a contribution the engine does not know and a payroll without a minimum wage', () => {
    expect(problems((content) => (content['contributions'][0]['code'] = 'AFPP'))).toEqual([['unknown_contribution', 'contributions', 'code']]);
    expect(problems((content) => content['references'].forEach((row) => (row['to'] ??= '2099-12-31')))).toEqual([['minimum_wage_missing', 'references', 'key']]);
  });

  it('refuses a scale that does not begin at zero, leaves a gap, has no top or accumulates wrong', () => {
    const scale = (content: Record<string, Array<Record<string, unknown>>>) =>
      content['brackets'].filter((row) => row['from'] === '2027-01-01').sort((a, b) => Number(a['lowerAnnual']) - Number(b['lowerAnnual']));
    expect(problems((content) => (scale(content)[0]['lowerAnnual'] = 10))).toContainEqual(['scale_starts_above_zero', 'brackets', 'lowerAnnual']);
    expect(problems((content) => (scale(content)[1]['upperAnnual'] = 600_000))).toContainEqual(['scale_with_gap', 'brackets', 'upperAnnual']);
    expect(problems((content) => (scale(content)[4]['upperAnnual'] = 9_000_000))).toEqual([['scale_without_top', 'brackets', 'upperAnnual']]);
    expect(problems((content) => (scale(content)[2]['accumulatedTax'] = 37_500))).toContainEqual(['scale_accumulated_tax', 'brackets', 'accumulatedTax']);
    expect(problems((content) => (scale(content)[3]['to'] = '2027-12-31'))).toContainEqual(['scale_with_two_ends', 'brackets', 'to']);
  });

  it('refuses two scales in force the same day', () => {
    expect(problems((content) => content['brackets'].filter((row) => row['from'] === '2017-01-01').forEach((row) => (row['to'] = null)))).toContainEqual(['overlapping_period', 'brackets', 'from']);
  });
});
