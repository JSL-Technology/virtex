import { Banknote, Calculator, CheckCircle, XCircle } from 'lucide-angular';
import type { PayrollRunStatusValue } from '@virtex/shared/types';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../shared/components/context-menu';
import type { PayrollRun } from './payroll.service';

export type PayrollRunAction = 'calculate' | 'approve' | 'pay' | 'cancel';

/**
 * What can be done with a payroll: who may, and in which status. Read by the payroll's own bar and by
 * its row in the list; the permissions are the API's (`payroll.controller.ts`).
 */
export function payrollRunActions(
  payroll: Pick<PayrollRun, 'status' | 'calculatedBy'>,
  viewerId: string | null,
  run: (action: PayrollRunAction) => void,
): MenuItem[] {
  const only = (...statuses: PayrollRunStatusValue[]): MenuBlock | null =>
    onlyInStatus(payroll.status, statuses, 'payroll.runs.status_label.');
  // The server refuses whoever calculated it: known before pressing, and before a password (QA R3-M06).
  const calculatedByViewer = (): MenuBlock | null =>
    payroll.calculatedBy && payroll.calculatedBy === viewerId
      ? { key: 'payroll.whoever_approves_payroll_cannot_whoever_calculated' }
      : null;
  return [
    { id: 'calculate', label: 'payroll.runs.calculate', icon: Calculator, permission: 'payroll:process', primary: payroll.status === 'DRAFT', blocked: () => only('DRAFT', 'CALCULATED'), run: () => run('calculate') },
    { id: 'approve', label: 'payroll.runs.approve', icon: CheckCircle, permission: 'payroll:approve', primary: true, blocked: () => only('CALCULATED') ?? calculatedByViewer(), run: () => run('approve') },
    { id: 'pay', label: 'payroll.runs.pay', icon: Banknote, permission: 'payroll:pay', primary: true, blocked: () => only('APPROVED'), run: () => run('pay') },
    { id: 'cancel', label: 'payroll.runs.cancel', icon: XCircle, danger: true, occasional: true, permission: 'payroll:process', blocked: () => only('DRAFT', 'CALCULATED'), run: () => run('cancel') },
  ];
}
