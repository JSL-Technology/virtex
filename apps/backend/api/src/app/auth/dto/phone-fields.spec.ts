import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SendPhoneOtpDto } from './auth-payloads.dto';
import { UpdateProfileDto } from '../../users/dto/update-profile.dto';
import { normalizeToE164 } from '../services/sms.provider';

/**
 * The identity module's phone fields take the canonical E.164 form `common/phone/e164` defines.
 * Asserted here, beside the DTOs, rather than in the platform's own spec: `common` may not reach
 * into a business module, not even from a test (verify:boundaries).
 */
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
