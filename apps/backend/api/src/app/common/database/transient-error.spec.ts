import { QueryFailedError } from 'typeorm';
import { ConflictError } from '../../i18n/localized.exception';
import { isTransientDatabaseError } from './transient-error';

const fromPostgres = (code: string) => new QueryFailedError('SELECT 1', [], Object.assign(new Error('QA'), { code }));

describe('isTransientDatabaseError', () => {
  it.each([
    ['a deadlock', '40P01'],
    ['a serialization failure', '40001'],
    ['a connection that broke', '08006'],
    ['no connection left', '53300'],
    ['a server shutting down', '57P01'],
    ['a statement that ran out of time', '57014'],
    ['a transaction left idle too long', '25P03'],
    ['a lock that did not come', '55P03'],
  ])('tries %s again', (_what, code) => {
    expect(isTransientDatabaseError(fromPostgres(code))).toBe(true);
  });

  it.each([
    ['a unique violation', '23505'],
    ['a row the policies refuse', '42501'],
    ['a value that does not fit', '22001'],
    ['a transaction already failed', '25P02'],
  ])('does not try %s again', (_what, code) => {
    expect(isTransientDatabaseError(fromPostgres(code))).toBe(false);
  });

  it('knows a server that cannot be reached, with a code of Node’s or with none', () => {
    expect(isTransientDatabaseError(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))).toBe(true);
    expect(isTransientDatabaseError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isTransientDatabaseError(new Error('timeout exceeded when trying to connect'))).toBe(true);
  });

  it('takes a refusal of ours, a defect and what is not an error as final', () => {
    // A localized error has a `code` too: five characters of one are not an SQLSTATE of these.
    expect(isTransientDatabaseError(new ConflictError('auth.registration_could_not_completed_check_details'))).toBe(false);
    expect(isTransientDatabaseError(new TypeError('x is not a function'))).toBe(false);
    expect(isTransientDatabaseError('40001')).toBe(false);
    expect(isTransientDatabaseError(null)).toBe(false);
  });
});
