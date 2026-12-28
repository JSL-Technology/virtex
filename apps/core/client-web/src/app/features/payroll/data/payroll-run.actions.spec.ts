import type { PayrollRunStatusValue } from '@virtex/shared/types';
import { offerOf, reasonOf } from '../../../../testing/document-actions';
import { payrollRunActions } from './payroll-run.actions';

const run = (status: PayrollRunStatusValue, calculatedBy: string | null = 'ana') => payrollRunActions({ status, calculatedBy }, 'luis', () => undefined);

describe('payroll actions', () => {
  it.each<[PayrollRunStatusValue, string[]]>([
    ['DRAFT', ['calculate', 'cancel']],
    ['CALCULATED', ['calculate', 'approve', 'cancel']],
    ['APPROVED', ['pay']],
    ['PAID', []],
    ['CANCELLED', []],
  ])('%s: %j', (status, free) => {
    expect(offerOf(run(status)).free.sort()).toEqual([...free].sort());
  });

  it('whoever calculated it is told, before the password, that another person approves', () => {
    expect(reasonOf(run('CALCULATED', 'luis'), 'approve')).toEqual({ key: 'payroll.whoever_approves_payroll_cannot_whoever_calculated' });
  });

  it('preparing, approving and paying are three people’s permissions', () => {
    expect(offerOf(run('APPROVED'), ['payroll:process'])).toMatchObject({ free: [], absent: ['approve', 'pay'] });
    expect(offerOf(run('APPROVED'), ['payroll:pay']).free).toEqual(['pay']);
  });
});
