import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { MaxLength, ValidateBy, type ValidationArguments, type ValidationOptions } from 'class-validator';
import { compact, emailOf, isAlphanumeric, isBic, isCountryCode, isCurrencyCode, isEmailAddress, isHttpsAddress, isIban, isIsoDate, isIsoInstant, isIsoMonth, isPhoneText, isShortCode, isSlug } from '@virtex/shared/formats';
import { isBarcodeText, isFiscalNumber, isWorkflowEventName } from '@virtex/shared/types';
import { canonicalE164 } from '../phone/e164';

/**
 * The formats of `@virtex/shared/formats` as decorators of a request: the screen and the server ask
 * the same function whether a value is a date, an address or a code.
 *
 * ## Why not the ones `class-validator` brings
 *
 * They answer other questions. Measured with the version installed here:
 *
 * | value             | `@IsDateString({ strict: true })` | what happened next                       |
 * |-------------------|-----------------------------------|------------------------------------------|
 * | `2026`            | accepted                          | the database refused it: a 500           |
 * | `2026-W12`        | accepted                          | the same                                 |
 * | `20260315`        | accepted                          | `slice(0, 10)` read another day          |
 * | `…T22:00:00Z`     | accepted                          | the day moved with the zone              |
 *
 * `@Length(3, 3)` takes `$$$` for a currency and `@Length(2, 2)` takes `XX` for a country. And each
 * one refused with its own sentence, or with none that named the format.
 *
 * ## What each one does besides
 *
 * What can be written in several ways is stored in one: an e-mail in lower case, a code in capitals.
 * It happens before checking it (`class-transformer` runs first) and in the same decorator, so no
 * field can have one half and lack the other. A value that is not text goes through untouched, for the
 * check to refuse it.
 */
const format = (
  name: string,
  message: string,
  accepts: (value: unknown) => boolean,
  options: ValidationOptions | undefined,
  stored?: (text: string) => string,
): PropertyDecorator =>
  applyDecorators(
    ...(stored ? [Transform(({ value }) => eachText(value, stored))] : []),
    ValidateBy({ name, validator: { validate: accepts } }, { message, ...options }),
  );

const eachText = (value: unknown, stored: (text: string) => string): unknown =>
  Array.isArray(value) ? value.map((item) => eachText(item, stored)) : typeof value === 'string' ? stored(value) : value;

const isE164 = (value: unknown): boolean => typeof value === 'string' && canonicalE164(value) === value;

const orBlank = (accepts: (value: unknown) => boolean) => (value: unknown): boolean => value === '' || accepts(value);

const capitals = (text: string): string => text.trim().toUpperCase();

/** A calendar date, `YYYY-MM-DD`, that exists. */
export const IsIsoDate = (options?: ValidationOptions) => format('isIsoDate', 'validation.constraints.is_iso_date', isIsoDate, options);

/** A calendar month, `YYYY-MM`. */
export const IsIsoMonth = (options?: ValidationOptions) => format('isIsoMonth', 'validation.constraints.is_iso_month', isIsoMonth, options);

/** An instant: a date, a time and its zone. For a day of the books, {@link IsIsoDate}. */
export const IsIsoInstant = (options?: ValidationOptions) => format('isIsoInstant', 'validation.constraints.is_iso_instant', isIsoInstant, options);

/** A country that exists, by its ISO 3166-1 code of two letters. */
export const IsCountryCode = (options?: ValidationOptions) => format('isCountryCode', 'validation.constraints.is_country_code', isCountryCode, options, capitals);

/** A currency code, three letters (ISO 4217). Whether the company works with it is for its catalogue to say. */
export const IsCurrencyCode = (options?: ValidationOptions) => format('isCurrencyCode', 'validation.constraints.is_currency_code', isCurrencyCode, options, capitals);

/**
 * An e-mail address, in the one form it is stored and looked for: without it, `Ana@x.do` and `ana@x.do`
 * are two people — one can be registered, and charged, twice, and refused at the door for writing the
 * other. The unique `LOWER(email)` index says the same in the database.
 */
export const IsEmailAddress = (options?: ValidationOptions) => format('isEmail', 'validation.constraints.is_email', isEmailAddress, options, emailOf);

/** A telephone as people write it, extension included. To send a message to it, `IsE164PhoneNumber`. */
export const IsPhoneLike = (options?: ValidationOptions) => format('isPhone', 'validation.constraints.is_phone', isPhoneText, options);

/** A code people write on paper —of a branch, of a unit—: letters, digits and hyphens. */
export const IsShortCode = (options?: ValidationOptions) => format('isShortCode', 'validation.constraints.is_short_code', isShortCode, options);

/** Words in lower case joined by hyphens, as the address of a plan or of a process. */
export const IsSlug = (options?: ValidationOptions) => format('isSlug', 'validation.constraints.is_slug', isSlug, options);

/** Letters and digits and nothing else. */
export const IsAlphanumericCode = (options?: ValidationOptions) => format('isAlphanumericCode', 'validation.constraints.is_alphanumeric_code', isAlphanumeric, options);

/**
 * The code a tax authority gives a type of document (`B01`, `33`, `55`). Its form, and no more: whether the
 * market has it, and whether its ranges expire, is for the market's catalogue to say.
 */
export const IsFiscalDocumentType = () =>
  applyDecorators(
    MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' }),
    IsAlphanumericCode({ message: 'invoices.document_type_may_contain_only_letters' }),
  );

/** The same where a form may send the field blank, which is how it takes the code off. */
export const IsAlphanumericOrBlank = (options?: ValidationOptions) => format('isAlphanumericCode', 'validation.constraints.is_alphanumeric_code', orBlank(isAlphanumeric), options);

/** The code on a packaging, or blank to take it off. */
export const IsBarcodeOrBlank = () => format('isBarcode', 'validation.product.barcode_format', orBlank(isBarcodeText), undefined);

/** The name a company gives an event of its own that starts a process. */
export const IsWorkflowEventName = () => format('isWorkflowEventName', 'validation.constraints.is_workflow_event_name', isWorkflowEventName, undefined);

/** A fiscal number as it is printed: capitals and digits. */
export const IsFiscalNumber = (options?: ValidationOptions) => format('isFiscalNumber', 'validation.constraints.is_fiscal_number', isFiscalNumber, options);

/** An address of the web that travels encrypted. */
export const IsHttpsAddress = (options?: ValidationOptions) => format('isHttpsAddress', 'validation.https_url_required', isHttpsAddress, options);

/** An IBAN, its check digits included, stored without spaces. */
export const IsIban = (options?: ValidationOptions) => format('isIban', 'validation.constraints.is_iban', isIban, options, compact);

/** A BIC («SWIFT code»), stored without spaces. */
export const IsBic = (options?: ValidationOptions) => format('isBic', 'validation.constraints.is_bic', isBic, options, compact);

/**
 * A telephone a message can be sent to, stored as E.164: `+1 (809) 555-0123` → `+18095550123`. The
 * number must be one its country's numbering plan issues; {@link canonicalE164} says why one without
 * its `+<country code>` is refused rather than guessed.
 */
export const IsE164PhoneNumber = (options?: ValidationOptions) =>
  format('isE164PhoneNumber', 'validation.constraints.is_e164_phone_number', isE164, options, (text) => canonicalE164(text) ?? text);

/**
 * Where a public verification code goes, checked against the channel the same request names in `type`:
 * an e-mail address or a telephone in E.164, each in its stored form, so the code kept on sending is
 * found again on checking.
 *
 * `POST /auth/send-public-verification` has to be open —whoever signs up has no account— and it hands
 * `target` to a real provider. With any text allowed there, the SMS branch dials whatever the body
 * holds, which is how a campaign of paid numbers lives off a signup form.
 */
export const IsVerificationTarget = (options?: ValidationOptions) =>
  applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? (canonicalE164(value) ?? emailOf(value)) : value)),
    ValidateBy(
      {
        name: 'isVerificationTarget',
        validator: {
          validate: (value, args) => {
            const channel = channelOf(args);
            return (channel !== 'phone' && isEmailAddress(value)) || (channel !== 'email' && isE164(value));
          },
          defaultMessage: (args) =>
            channelOf(args) === 'phone' ? 'validation.constraints.is_e164_phone_number' : 'validation.constraints.is_verification_target',
        },
      },
      options,
    ),
  );

/** The channel by its name: a channel nobody knows is refused by the rule of `type`, and here either form will do. */
function channelOf(args: ValidationArguments | undefined): 'phone' | 'email' | null {
  const type = String((args?.object as { type?: unknown } | undefined)?.type ?? '').toUpperCase();
  return type.includes('PHONE') ? 'phone' : type.includes('EMAIL') ? 'email' : null;
}
