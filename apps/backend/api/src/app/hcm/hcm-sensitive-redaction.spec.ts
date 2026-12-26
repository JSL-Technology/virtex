import { HcmController } from './hcm.controller';
import { PERMISSIONS } from '../shared/permissions';

/**
 * Who receives an employee's cédula and bank account in the ordinary register response.
 *
 * Only a holder of `hcm:view_sensitive`, as the shared matcher decides it. The controller used to
 * compare the exact string and the global wildcard only, so a role granted `hcm:*` (every HCM
 * right, sensitive view included) received the masked record here while the dedicated sensitive
 * route showed it the same data.
 */
describe('HcmController — redaction of an employee', () => {
  const employee = {
    id: 'emp-1',
    firstName: 'Ana',
    identityDocument: '00112345678',
    identityDocumentHash: 'hash',
    bankAccountNumber: '9600123456',
  };
  const controller = new HcmController({ findOneEmployee: jest.fn(async () => ({ ...employee })) } as never);
  const reader = (permissions: string[]) => ({ id: 'u-1', organizationId: 'org-1', permissions }) as never;

  it.each([
    ['the exact permission', [PERMISSIONS.HCM_VIEW, PERMISSIONS.HCM_VIEW_SENSITIVE]],
    ['the HCM wildcard', ['hcm:*']],
    ['the tenant wildcard', ['*']],
  ])('shows the sensitive fields to a reader holding %s', async (_how, permissions) => {
    const shown = await controller.findOneEmployee('emp-1', reader(permissions));
    expect(shown).toMatchObject({ identityDocument: '00112345678', bankAccountNumber: '9600123456' });
    expect(shown).not.toHaveProperty('identityDocumentHash');
  });

  it.each([
    ['the ordinary view only', [PERMISSIONS.HCM_VIEW]],
    ['a wildcard over another module', [PERMISSIONS.HCM_VIEW, 'payroll:*']],
  ])('masks them for a reader holding %s', async (_how, permissions) => {
    const shown = await controller.findOneEmployee('emp-1', reader(permissions));
    expect(shown).toMatchObject({ identityDocument: null, bankAccountNumber: null });
    expect(shown).not.toHaveProperty('identityDocumentHash');
  });
});
