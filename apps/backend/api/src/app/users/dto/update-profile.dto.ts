import { IsString, IsOptional, MaxLength, IsIn, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { RegionalFormatDto } from '../../i18n/dto/regional-format.dto';
import { IsE164PhoneNumber, NormalizePhone } from '../../common/validators/is-e164-phone-number.validator';
import { LanguageCode, SUPPORTED_LANGUAGES } from '@virtex/shared/types';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'validation.constraints.max_length|{"max":100}' })
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'validation.constraints.max_length|{"max":100}' })
  lastName?: string;

  @IsOptional()
  @IsString()
  @NormalizePhone()
  @IsE164PhoneNumber({ message: 'validation.update_profile.phone_number_must_be_in_e_164_format' })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(150, { message: 'validation.constraints.max_length|{"max":150}' })
  jobTitle?: string | null;

  // H-01 FIX: Email cannot be changed through the generic profile update.
  // Use POST /users/profile/email-change/request + confirm flow instead.
  // The field is intentionally omitted so the ValidationPipe (whitelist: true)
  // strips it from any incoming payload before it reaches the service.
  // (OWASP ASVS V2 Authentication; CWE-620 Unverified Password Change)

  /**
   * The interface language, constrained to a catalogue that actually exists.
   *
   * This accepted any well-formed BCP-47 tag, so `fr-FR` was stored happily — and then nothing
   * could render it: `LanguageService.setLanguage` ignores an unsupported code, the profile
   * `<select>` has no matching option, and the link builder falls back to Spanish. The value was
   * accepted, persisted, and unreachable. The invitation endpoint meanwhile used
   * `@IsIn(['en','es'])`, so the same field had two different contracts depending on which door
   * it came through. Both now read the one catalogue.
   *
   * (OWASP ASVS 5.1.3/5.1.4; CWE-20 Improper Input Validation.)
   */
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_LANGUAGES as readonly string[], {
    message: `preferredLanguage must be one of: ${SUPPORTED_LANGUAGES.join(', ')}`,
  })
  preferredLanguage?: LanguageCode;

  /**
   * How this person wants dates, numbers and times written, over the company's default. Replaces
   * the whole preference; `null` returns every field to the company's.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => RegionalFormatDto)
  regionalFormat?: RegionalFormatDto | null;

  // No `avatarUrl`. It took any https address and showed it, as this person's photo, to everyone
  // who saw them — a pixel on a server of their choosing, told who looked and when. A photo is
  // uploaded (`POST /users/profile/avatar`) and stored as a key; the only address shown as it is
  // is the one an identity provider gave at sign-in.
}
