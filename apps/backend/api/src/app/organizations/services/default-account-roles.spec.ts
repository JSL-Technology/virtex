import { ACCOUNT_ROLE_SETTING } from '../../contracts/accounting/account-determination.contract';
import { DEFAULT_ACCOUNT_ROLES } from './settings-sections';

/**
 * The settings screen's «default» for an account field and the account a subledger posts to when
 * that field is empty are one fact (ARQ-02): the role → column table of the account-determination
 * contract. They were two lists, and a list that drifts is how two subledgers end up posting the
 * same concept to different accounts.
 */
describe('the role → column table is one fact', () => {
  it('the settings screen reads the same table the posting rule does', () => {
    for (const [role, column] of Object.entries(ACCOUNT_ROLE_SETTING)) {
      expect(DEFAULT_ACCOUNT_ROLES[column as keyof typeof DEFAULT_ACCOUNT_ROLES]).toBe(role);
    }
    expect(Object.keys(DEFAULT_ACCOUNT_ROLES)).toHaveLength(Object.keys(ACCOUNT_ROLE_SETTING).length);
  });

  it('no two roles default from the same column', () => {
    const columns = Object.values(ACCOUNT_ROLE_SETTING);
    expect(new Set(columns).size).toBe(columns.length);
  });
});
