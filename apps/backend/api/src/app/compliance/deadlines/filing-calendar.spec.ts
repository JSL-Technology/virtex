import type { Deadline, FilingObligation } from '../../markets';
import { appliesTo, companyDeadlines, type CompanyFacts, reminderAt } from './filing-calendar';

const obligation = (over: Partial<FilingObligation> = {}): FilingObligation => ({ code: 'QA-606', name: 'QA', authority: 'QA', frequency: 'MONTHLY', audience: 'ALL', filing: null, ...over });
const facts = (over: Partial<CompanyFacts> = {}): CompanyFacts => ({
  today: '2026-12-20',
  activeSince: '2020-01-01',
  isIndividual: false,
  hasEmployees: false,
  concerned: new Map(),
  choices: new Map(),
  filed: new Map(),
  dispensations: new Map(),
  ...over,
});
const deadline = (over: Partial<Deadline> = {}): Deadline => ({
  obligation: obligation(),
  period: '2026-11',
  periodEnd: '2026-11-30',
  dueOn: '2026-12-22',
  movedFrom: null,
  basis: 'RULE',
  provisional: false,
  legalBasis: 'QA',
  ...over,
});

describe('Whether a company files a return', () => {
  it('is what its market says of a taxpayer like it', () => {
    expect(appliesTo(obligation(), facts())).toBe(true);
    expect(appliesTo(obligation({ audience: 'COMPANIES' }), facts())).toBe(true);
    expect(appliesTo(obligation({ audience: 'INDIVIDUALS' }), facts())).toBe(false);
    expect(appliesTo(obligation({ audience: 'INDIVIDUALS' }), facts({ isIndividual: true }))).toBe(true);
    expect(appliesTo(obligation({ audience: 'EMPLOYERS' }), facts())).toBe(false);
    expect(appliesTo(obligation({ audience: 'EMPLOYERS' }), facts({ hasEmployees: true }))).toBe(true);
  });

  it('is unknown, and not «no», where only the company can tell', () => {
    expect(appliesTo(obligation({ audience: 'CHOICE' }), facts())).toBeNull();
    expect(companyDeadlines([deadline({ obligation: obligation({ audience: 'CHOICE' }) })], facts())).toEqual([]);
  });

  it('follows the regime the company declared, and before anything its own answer', () => {
    const special = obligation({ audience: 'CHOICE', filing: 'QA-REGIMEN' });
    expect(appliesTo(special, facts({ concerned: new Map([['QA-REGIMEN', true]]) }))).toBe(true);
    expect(appliesTo(special, facts({ concerned: new Map([['QA-REGIMEN', false]]) }))).toBe(false);
    expect(appliesTo(special, facts({ concerned: new Map([['QA-REGIMEN', false]]), choices: new Map([['QA-606', true]]) }))).toBe(true);
    expect(appliesTo(obligation(), facts({ choices: new Map([['QA-606', false]]) }))).toBe(false);
  });
});

describe('A company\'s deadlines', () => {
  it('are pending until their day has passed on its own clock', () => {
    const statusOn = (today: string) => companyDeadlines([deadline()], facts({ today }))[0].status;
    expect(statusOn('2026-12-21')).toBe('PENDING');
    expect(statusOn('2026-12-22')).toBe('PENDING');
    expect(statusOn('2026-12-23')).toBe('OVERDUE');
  });

  it('are filed or not required before they are late', () => {
    const late = facts({ today: '2027-02-01' });
    const filed = { on: '2026-12-21', reference: 'QA-1', withFile: false };
    expect(companyDeadlines([deadline()], { ...late, filed: new Map([['QA-606|2026-11', filed]]) })[0]).toMatchObject({ status: 'FILED', filed });
    const dispensation = { messageKey: 'qa', basis: 'QA' };
    const prepared = deadline({ obligation: obligation({ filing: 'F' }) });
    expect(companyDeadlines([prepared], { ...late, dispensations: new Map([['F', dispensation]]) })[0]).toMatchObject({ status: 'DISPENSED', dispensation });
  });

  it('leave out the periods that ended before it had anything to report', () => {
    expect(companyDeadlines([deadline()], facts({ activeSince: '2026-12-01' }))).toEqual([]);
    expect(companyDeadlines([deadline()], facts({ activeSince: '2026-11-30' }))).toHaveLength(1);
  });
});

describe('Which reminder a deadline is at', () => {
  const at = (today: string, days: readonly number[] = [7, 1, 0]) => reminderAt('2026-12-22', today, days);

  it('is the shortest that covers the days left, so a day the job did not run is made up for', () => {
    expect(at('2026-12-14')).toBeNull();
    expect(at('2026-12-15')).toBe(7);
    expect(at('2026-12-18')).toBe(7);
    expect(at('2026-12-21')).toBe(1);
    expect(at('2026-12-22')).toBe(0);
  });

  it('says once that it passed, while it is news', () => {
    expect(at('2026-12-23')).toBe(-1);
    expect(at('2026-12-27')).toBe(-1);
    expect(at('2026-12-28')).toBeNull();
  });

  it('is none for a company that wants no reminder that early', () => {
    expect(at('2026-12-20', [0])).toBeNull();
  });
});
