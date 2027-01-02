import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ApproveDto, ReasonDto, RejectDto } from './purchase-order.dto';

const errorsOf = (cls: new () => object, body: object) =>
  validateSync(plainToInstance(cls, body) as object).map((error) => error.property);

describe('decision bodies (QA-003)', () => {
  it('accept the version the decider saw, and no version at all', () => {
    expect(errorsOf(ApproveDto, { expectedVersion: 4 })).toEqual([]);
    expect(errorsOf(ApproveDto, {})).toEqual([]);
  });

  it('refuse a version that cannot be one', () => {
    for (const expectedVersion of [0, -1, 1.5, '3', 2 ** 31]) {
      expect(errorsOf(ApproveDto, { expectedVersion })).toEqual(['expectedVersion']);
    }
  });

  it('validate a rejection reason exactly as a plain reason: the two rules must not drift', () => {
    for (const reason of [undefined, '', 'no', 'x'.repeat(501), 'Precio fuera de contrato', 'x'.repeat(500)]) {
      expect(errorsOf(RejectDto, { reason })).toEqual(errorsOf(ReasonDto, { reason }));
    }
  });
});
