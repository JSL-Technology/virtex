import { ACCOUNT_ROLE_SETTING } from '../../contracts/accounting/account-determination.contract';
import { DEFAULT_ACCOUNT_TYPES } from './account-defaults.service';

/**
 * Every column the posting contract defaults a role from (`ACCOUNT_ROLE_SETTING`, ARQ-02) is one
 * the company can set on the account defaults screen, with the account type it must have: a role
 * whose column the screen does not offer would post to an account nobody can choose.
 */
describe('the account defaults cover every role of the posting contract', () => {
  it('names only columns the company can set, each with the account type it must have', () => {
    const settable = new Set(Object.keys(DEFAULT_ACCOUNT_TYPES));
    for (const column of Object.values(ACCOUNT_ROLE_SETTING)) {
      expect({ column, settable: settable.has(column) }).toEqual({ column, settable: true });
    }
  });
});
