import { ConflictException } from '@nestjs/common';
import { assertExpectedVersion, DOCUMENT_CHANGED_CODE } from './expected-version';

const DOC = { number: 'PO-1' };

describe('assertExpectedVersion', () => {
  it('accepts the version that was seen', () => {
    expect(() => assertExpectedVersion({ version: 3 }, 3, DOC)).not.toThrow();
  });

  it('accepts a caller that did not say which version it saw', () => {
    expect(() => assertExpectedVersion({ version: 3 }, undefined, DOC)).not.toThrow();
    expect(() => assertExpectedVersion({ version: 3 }, null, DOC)).not.toThrow();
  });

  it('refuses a decision on a version that is no longer current, naming both', () => {
    try {
      assertExpectedVersion({ version: 4 }, 3, { number: 'PO-1' });
      fail('expected a conflict');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({ code: DOCUMENT_CHANGED_CODE, params: { number: 'PO-1', expected: 3, current: 4 } });
    }
  });

  it('refuses a version that cannot exist', () => {
    expect(() => assertExpectedVersion({ version: 1 }, 0, DOC)).toThrow(ConflictException);
    expect(() => assertExpectedVersion({ version: 1 }, 1.5, DOC)).toThrow(ConflictException);
  });

  it('compares numerically when the driver returns the column as a string', () => {
    expect(() => assertExpectedVersion({ version: '2' as unknown as number }, 2, DOC)).not.toThrow();
  });
});
