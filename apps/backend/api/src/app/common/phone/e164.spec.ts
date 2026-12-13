import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { canonicalE164 } from './e164';
import { SendPhoneOtpDto } from '../../auth/dto/auth-payloads.dto';
import { UpdateProfileDto } from '../../users/dto/update-profile.dto';
import { normalizeToE164 } from '../../auth/services/sms.provider';

describe('canonicalE164', () => {
  it('returns the E.164 form of a number typed with separators', () => {
    expect(canonicalE164('+1 (809) 555-1234')).toBe('+18095551234');
    expect(canonicalE164('+52 55 1234 5678')).toBe('+525512345678');
    expect(canonicalE164('+18095551234')).toBe('+18095551234');
  });

  it('refuses a number without its country calling code instead of guessing one', () => {
    expect(canonicalE164('8095551234')).toBeNull();
    expect(canonicalE164('5512345678')).toBeNull();
  });

  it('refuses digit strings no numbering plan issues, which the old pattern admitted', () => {
    expect(canonicalE164('+1000000000')).toBeNull();
    expect(canonicalE164('+1809123')).toBeNull();
    expect(canonicalE164('+999123456789')).toBeNull();
  });

  it('refuses anything that is not a phone number', () => {
    expect(canonicalE164('+1809abc1234')).toBeNull();
    expect(canonicalE164('')).toBeNull();
    expect(canonicalE164(18095551234)).toBeNull();
    expect(canonicalE164(null)).toBeNull();
  });
});

describe('phone fields at the DTO boundary', () => {
  it('stores the canonical form of a formatted number', () => {
    const dto = plainToInstance(SendPhoneOtpDto, { phoneNumber: '+1 809-555-1234' });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.phoneNumber).toBe('+18095551234');
  });

  it('reports an invalid number with the localized key', () => {
    const dto = plainToInstance(SendPhoneOtpDto, { phoneNumber: '+1000000000' });
    const [error] = validateSync(dto);
    expect(error.constraints).toEqual({ isE164PhoneNumber: 'validation.constraints.is_e164_phone_number' });
  });

  it('canonicalises the profile phone the same way', () => {
    const dto = plainToInstance(UpdateProfileDto, { phone: '+1 (829) 555 1234' });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.phone).toBe('+18295551234');
  });

  it('the SMS sender dials only the canonical form', () => {
    expect(normalizeToE164('+1 809 555 1234')).toBe('+18095551234');
    expect(() => normalizeToE164('8095551234')).toThrow();
  });
});
