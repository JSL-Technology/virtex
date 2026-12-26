import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RATE_LIMITS } from '@virtex/shared/types';
import { IsRate } from './is-rate.decorator';

class Body {
  @IsRate('discount') discount!: number;
  @IsRate('serviceCharge') service!: number;
  @IsRate('tax') tax!: number;
}

const failing = (body: Partial<Body>) =>
  validateSync(plainToInstance(Body, { discount: 0, service: 0, tax: 0, ...body }) as object).map((e) => e.property);

describe('@IsRate (QA-009)', () => {
  it('takes its limits from the shared declaration, as fractions', () => {
    expect(RATE_LIMITS.discount.max).toBe(99.99);
    expect(failing({ discount: 0.9999 })).toEqual([]);
    expect(failing({ discount: 0.99995 })).toEqual(['discount']);
    expect(failing({ discount: 1 })).toEqual(['discount']);
    expect(failing({ service: 0.5 })).toEqual([]);
    expect(failing({ service: 0.51 })).toEqual(['service']);
    expect(failing({ tax: 1 })).toEqual([]);
    expect(failing({ tax: -0.01 })).toEqual(['tax']);
  });

  it('keeps refusing a rate sent as a percentage or as text', () => {
    expect(failing({ tax: 18 })).toEqual(['tax']);
    expect(failing({ discount: '0.1' as never })).toEqual(['discount']);
  });

  it('states its limits in percent, the unit the reader typed', () => {
    const [error] = validateSync(plainToInstance(Body, { discount: 1, service: 0, tax: 0 }) as object);
    expect(Object.values(error.constraints ?? {})).toEqual(['validation.constraints.rate_range|{"min":0,"max":99.99}']);
  });
});
