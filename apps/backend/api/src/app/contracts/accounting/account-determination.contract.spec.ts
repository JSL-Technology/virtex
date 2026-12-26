import { ACCOUNT_ROLE_SETTING, ROLE_OF_ACCOUNT_SETTING, invertRoleSettings } from './account-determination.contract';

/**
 * The settings screen's «default» for an account field and the account a subledger posts to when
 * that field is empty are one fact (ARQ-02): the role → column table of this contract. The screen
 * reads it turned round (`ROLE_OF_ACCOUNT_SETTING`), so the two cannot drift; what is left to prove
 * is that turning it round loses nothing. That every column it names is one the company can set is
 * the chart of accounts' to prove (`chart-of-accounts/services/account-defaults.roles.spec.ts`).
 */
describe('the role → column table is one fact', () => {
  it('the screen reads the same table the posting rule does, every role and no other', () => {
    const roles = Object.entries(ACCOUNT_ROLE_SETTING);
    for (const [role, column] of roles) expect(ROLE_OF_ACCOUNT_SETTING[column]).toBe(role);
    expect(Object.keys(ROLE_OF_ACCOUNT_SETTING)).toHaveLength(roles.length);
  });

  it('refuses a column two roles default from, instead of keeping one of them in silence', () => {
    expect(() => invertRoleSettings({ CASH: 'defaultCashId', BANK: 'defaultCashId' })).toThrow(
      'The account settings column defaultCashId is the default of two roles: CASH and BANK',
    );
  });
});
