import { IsRecaptchaToken } from '../../../auth/dto/recaptcha-token.decorator';
import {
    IsFiscalProfileValidForCountry,
    IsPostalCodeValidForCountry,
    IsStateValidForCountry,
    IsSupportedCountry,
    IsTaxIdValidForCountry,
} from '../../../common/validators/fiscal-profile.validator';
import { TaxpayerKind } from '../../../markets';
import { IsE164PhoneNumber, NormalizePhone } from '../../../common/validators/is-e164-phone-number.validator';
import {
    IsString,
    IsNotEmpty,
    IsEmail,
    IsEnum,
    MinLength,
    MaxLength,
    Matches,
    IsOptional,
} from 'class-validator';
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_POLICY_REGEX, PASSWORD_POLICY_MESSAGE } from '../../../auth/dto/password-policy';
import { NormalizeEmail } from '../../../common/transformers/normalize-email.transformer';
import { ApiProperty } from '@nestjs/swagger';

export class RegisterUserDto {

    @ApiProperty({ example: 'Acme Corp', description: 'Organization Legal Name' })
    // Presence is declared BEFORE shape on every field in this DTO. With `stopAtFirstError` the
    // first failing constraint is the one the customer sees, and "está vacío" explains an empty
    // field where "debe ser un texto" does not.
    @IsNotEmpty({ message: 'validation.register_user.organization_name_cannot_empty' })
    @IsString({ message: 'validation.register_user.organization_name_must_text' })
    @MinLength(2, {
        message: 'validation.register_user.organization_name_must_least_characters_long',
    })
    organizationName: string;

    /**
     * The market the tenant operates in, ISO 3166-1 alpha-2.
     *
     * The only statement of the market, and required. The payload used to carry only an optional
     * `fiscalRegionId`, and everything downstream — tax id validation, the chart of accounts, the
     * default taxes, the country registration strategy — was conditional on it being present.
     * Omitting it produced a tenant with no fiscal identity and a success message. The region is
     * the catalogue's row for this country; the server reads it, nobody sends it.
     */
    @ApiProperty({ example: 'DO', description: 'ISO 3166-1 alpha-2 country code' })
    @IsString({ message: 'validation.register_user.country_required' })
    @IsNotEmpty({ message: 'validation.register_user.country_required' })
    @IsSupportedCountry()
    countryCode: string;

    /**
     * Whether the tenant is a legal entity or a natural person.
     *
     * Declared BEFORE `taxId` on purpose: class-validator evaluates in declaration order and the
     * tax-id constraint reads this off the same object, so a payload whose kind fails validation
     * should not also produce a confusing tax-id error derived from it.
     *
     * Nine of the nineteen markets issue a different identifier to each kind, or encode the
     * distinction inside one — the United States an EIN versus an SSN/ITIN, Brazil a CNPJ versus a
     * CPF, Mexico a 12- versus a 13-character RFC. It also selects which `regimenFiscal` options
     * the SAT catalogue offers, so it has to be answered before the fiscal profile can be.
     */
    @ApiProperty({ enum: TaxpayerKind, example: TaxpayerKind.COMPANY, description: 'Legal entity or natural person' })
    @IsEnum(TaxpayerKind, { message: 'validation.register_user.state_whether_taxpayer_company_individual' })
    taxpayerKind: TaxpayerKind;

    /**
     * The fiscal identifier, validated arithmetically against the country's algorithm — not a
     * regex — and against the scheme that applies to `taxpayerKind`. Required: a fiscal product
     * whose tenants have no verifiable tax identity cannot issue a compliant document for any of
     * these markets.
     */
    @ApiProperty({ example: '131-12345-7', description: 'Tax ID (RNC, RFC, EIN, NIT, RUT…)' })
    @IsNotEmpty({ message: 'validation.register_user.tax_id_required' })
    @IsString({ message: 'validation.register_user.tax_id_must_text' })
    @IsTaxIdValidForCountry()
    taxId: string;

    /**
     * The country's remaining fiscal data, keyed by the `FiscalFieldSpec.key` it answers.
     *
     * A free-form object rather than nineteen optional properties, because which keys exist is a
     * property of the country and the taxpayer kind. The constraint rejects unknown keys, so this
     * is not a hole: nothing the country did not ask for reaches the database.
     *
     * Deliberately NOT `@IsOptional()` and NOT `@IsObject()`. `@IsOptional()` short-circuits every
     * other constraint when the value is absent, and "absent" is precisely the case this has to
     * catch: a Mexican signup that simply omits the object must fail on the missing
     * `regimenFiscal`, not pass because the whole field was left out. The constraint decides per
     * country whether an empty object is acceptable, and rejects a non-object itself.
     */
    @ApiProperty({
        required: false,
        example: { regimenFiscal: '601' },
        description: 'Country-specific fiscal data (régimen fiscal, condición IVA, CRT, giro…)',
    })
    @IsFiscalProfileValidForCountry()
    fiscalProfile?: Record<string, string>;

    @ApiProperty({ example: 'John', description: 'User First Name' })
    @IsNotEmpty({ message: 'validation.register_user.first_name_cannot_empty' })
    @IsString({ message: 'validation.register_user.first_name_must_text' })
    firstName: string;

    @ApiProperty({ example: 'Doe', description: 'User Last Name' })
    @IsNotEmpty({ message: 'validation.register_user.last_name_cannot_empty' })
    @IsString({ message: 'validation.register_user.last_name_must_text' })
    lastName: string;

    @ApiProperty({ example: 'john.doe@example.com', description: 'User Email' })
    // Canonicalised (trim + lowercase) so the address stored here is the same one login,
    // recovery and the "already a customer, add a company" reuse path look up — see NormalizeEmail.
    @NormalizeEmail()
    @IsEmail({}, { message: 'validation.register_user.email_address_not_valid' })
    @IsNotEmpty({ message: 'validation.register_user.email_address_cannot_empty' })
    @MaxLength(254, { message: 'validation.register_user.email_cannot_longer_than_254_characters' })
    email: string;

    @ApiProperty({ example: 'StrongP@ssw0rd', description: 'User Password' })
    @IsNotEmpty({ message: 'validation.register_user.password_cannot_empty' })
    @IsString({ message: 'validation.register_user.password_must_text' })
    @MinLength(PASSWORD_MIN_LENGTH, { message: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.` })
    @MaxLength(PASSWORD_MAX_LENGTH, { message: `La contraseña no puede tener más de ${PASSWORD_MAX_LENGTH} caracteres.` })
    @Matches(PASSWORD_POLICY_REGEX, { message: PASSWORD_POLICY_MESSAGE })
    password: string;

    @IsRecaptchaToken()
    recaptchaToken: string;

    // Added fields for provisioning
    @ApiProperty({ example: 'technology', description: 'Industry', required: false })
    @IsString()
    @IsOptional()
    industry?: string;

    @ApiProperty({ example: '1-10', description: 'Company Size', required: false })
    @IsString()
    @IsOptional()
    companySize?: string;

    /**
     * The fiscal address, structured.
     *
     * A single free-text line cannot support any of the electronic-invoicing regimes these markets
     * mandate: CFDI 4.0 stamps a `LugarExpedicion` postal code, DIAN and SII require a coded
     * municipality, and United States sales tax is destination-based and undeterminable without
     * state and ZIP. Collecting one line means re-collecting all of it before invoicing can work.
     */
    @ApiProperty({ example: 'Av. Winston Churchill 1099', description: 'Fiscal street address' })
    @IsNotEmpty({ message: 'validation.register_user.registered_address_required' })
    @IsString({ message: 'validation.register_user.address_must_text' })
    @MaxLength(200, { message: 'validation.register_user.address_cannot_longer_than_200_characters' })
    address: string;

    /**
     * The parts of the street line the company's market states apart from it, and its locality by
     * the authority's code: Brazil's `nro`, `xCpl`, `xBairro` and IBGE município. What each market
     * declares, and which the company must state, is its address model's (`storedAddress`), judged
     * by the registration strategy.
     */
    @ApiProperty({ example: '1578', description: 'Number on the street, where the market states it apart', required: false })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    addressNumber?: string;

    @ApiProperty({ example: 'Andar 4', description: 'Complement of the number, where the market states it apart', required: false })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    addressComplement?: string;

    @ApiProperty({ example: 'Bela Vista', description: 'Neighbourhood, where the market states it', required: false })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    addressDistrict?: string;

    @ApiProperty({ example: '3550308', description: "The authority's code of the locality, where the market codes them", required: false })
    @IsOptional()
    @IsString()
    @MaxLength(12)
    localityCode?: string;

    /**
     * The locality as text, where the market names it so. Where the market names it by the
     * authority's code (`localityCode`), this is the catalogue's name or nothing: the address model
     * decides which the company must state (`storedAddress`).
     */
    @ApiProperty({ example: 'Santo Domingo', description: 'City / municipality', required: false })
    @IsOptional()
    @IsString({ message: 'validation.register_user.city_must_text' })
    @MaxLength(120, { message: 'validation.register_user.city_cannot_longer_than_120_characters' })
    city?: string;

    @ApiProperty({ example: '32', description: 'First-level administrative division code or name' })
    @IsStateValidForCountry()
    state: string;

    /**
     * Deliberately NOT `@IsOptional()`. That decorator short-circuits every other constraint when
     * the value is absent, which is exactly the case this field has to catch: the United States
     * requires a ZIP because its sales tax is destination-based, so "missing" is the failure, not
     * the exemption. The constraint itself decides per country whether an empty value is allowed.
     */
    @ApiProperty({ example: '10101', description: 'Postal code, where the country requires one', required: false })
    @IsPostalCodeValidForCountry()
    postalCode?: string;

    /**
     * Optional, and validated as E.164 when present.
     *
     * It was `@IsString() @IsOptional()` with no format check, while `UpdateProfileDto.phone` —
     * the same datum on the same person — required E.164. The signup form meanwhile marked it
     * required and gated the whole wizard on an SMS verification, so the three layers disagreed
     * three ways. Optional is the right answer for a B2B ERP: mandatory SMS at signup is real
     * friction for corporate buyers and an SMS-pumping surface, and the second factor is enrolled
     * later from the security settings by whoever wants one.
     */
    @ApiProperty({ example: '+18090000000', description: 'User phone in E.164 format', required: false })
    @IsOptional()
    @IsString()
    @NormalizePhone()
    @IsE164PhoneNumber({ message: 'validation.register_user.phone_must_international_164_format_example' })
    phone?: string;

    @ApiProperty({ example: '123456', description: 'Email Verification Code', required: false })
    @IsString()
    @IsOptional()
    emailVerificationCode?: string;

    @ApiProperty({ example: '123456', description: 'Phone Verification Code', required: false })
    @IsString()
    @IsOptional()
    phoneVerificationCode?: string;

    @ApiProperty({ description: 'Honeypot field (should be empty)', required: false })
    @IsString()
    @IsOptional()
    fax?: string;
}
