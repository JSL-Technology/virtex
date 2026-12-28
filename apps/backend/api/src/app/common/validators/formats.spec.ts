import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  IsBic, IsCountryCode, IsCurrencyCode, IsE164PhoneNumber, IsEmailAddress, IsIban, IsIsoDate, IsIsoInstant, IsIsoMonth, IsPhoneLike, IsVerificationTarget,
} from './formats';

/** What a request with this value stores, or the keys of what is wrong with it. */
function read(decorator: PropertyDecorator, value: unknown, rest: Record<string, unknown> = {}): unknown {
  class Shape {
    type?: string;
    field?: unknown;
  }
  decorator(Shape.prototype, 'field');
  const instance = plainToInstance(Shape, { ...rest, field: value });
  const errors = validateSync(instance).flatMap((error) => Object.values(error.constraints ?? {}));
  return errors.length ? errors : instance.field;
}

describe('the formats of a request', () => {
  it('a date is a day of the calendar: a year, a week or an instant are not', () => {
    expect(read(IsIsoDate(), '2024-02-29')).toBe('2024-02-29');
    for (const value of ['2026', '2026-03', '2026-W12', '2026-075', '20260315', '2026-02-31', '2026-03-15T22:00:00Z', 20260315, null]) {
      expect(read(IsIsoDate(), value)).toEqual(['validation.constraints.is_iso_date']);
    }
  });

  it('a month, and an instant with its zone', () => {
    expect(read(IsIsoMonth(), '2026-03')).toBe('2026-03');
    expect(read(IsIsoMonth(), '2026-13')).toEqual(['validation.constraints.is_iso_month']);
    expect(read(IsIsoInstant(), '2026-03-15T22:00:00.000Z')).toBe('2026-03-15T22:00:00.000Z');
    expect(read(IsIsoInstant(), '2026-03-15')).toEqual(['validation.constraints.is_iso_instant']);
  });

  it('a code is stored in capitals, and has to be one', () => {
    expect(read(IsCountryCode(), ' do ')).toBe('DO');
    expect(read(IsCountryCode(), 'XX')).toEqual(['validation.constraints.is_country_code']);
    expect(read(IsCurrencyCode(), 'usd')).toBe('USD');
    // Three characters passed for a currency.
    expect(read(IsCurrencyCode(), '$$$')).toEqual(['validation.constraints.is_currency_code']);
  });

  it('an e-mail is stored in one form', () => {
    expect(read(IsEmailAddress(), ' Ana.Perez@Empresa.DO ')).toBe('ana.perez@empresa.do');
    expect(read(IsEmailAddress(), 'ana@empresa')).toEqual(['validation.constraints.is_email']);
    expect(read(IsEmailAddress(), { $ne: '' })).toEqual(['validation.constraints.is_email']);
  });

  it('a telephone to keep, and one to write to', () => {
    expect(read(IsPhoneLike(), '(809) 555-1234 ext. 12')).toBe('(809) 555-1234 ext. 12');
    expect(read(IsE164PhoneNumber(), '+1 (809) 555-0123')).toBe('+18095550123');
    expect(read(IsE164PhoneNumber(), '809-555-0123')).toEqual(['validation.constraints.is_e164_phone_number']);
  });

  it('bank identifiers lose the spaces people write in them', () => {
    expect(read(IsIban(), 'de89 3704 0044 0532 0130 00')).toBe('DE89370400440532013000');
    expect(read(IsIban(), '###')).toEqual(['validation.constraints.is_iban']);
    expect(read(IsBic(), 'deut deff')).toBe('DEUTDEFF');
  });

  it('several at once, each checked', () => {
    expect(read(IsIsoMonth({ each: true }), ['2026-01', '2026-02'])).toEqual(['2026-01', '2026-02']);
    expect(read(IsIsoMonth({ each: true }), ['2026-01', '2026'])).toEqual(['validation.constraints.is_iso_month']);
  });

  it('where a code is sent answers to the channel asked for', () => {
    expect(read(IsVerificationTarget(), 'Ana@Empresa.do', { type: 'EMAIL_VERIFICATION' })).toBe('ana@empresa.do');
    expect(read(IsVerificationTarget(), '+1 809 555 0123', { type: 'PHONE_VERIFICATION' })).toBe('+18095550123');
    expect(read(IsVerificationTarget(), 'ana@empresa.do', { type: 'PHONE_VERIFICATION' })).toEqual(['validation.constraints.is_e164_phone_number']);
    expect(read(IsVerificationTarget(), '+18095550123', { type: 'EMAIL_VERIFICATION' })).toEqual(['validation.constraints.is_verification_target']);
    // Mail to this address never arrives, and the code was sent to it.
    expect(read(IsVerificationTarget(), 'a..b@x.do', { type: 'EMAIL_VERIFICATION' })).toEqual(['validation.constraints.is_verification_target']);
  });
});
