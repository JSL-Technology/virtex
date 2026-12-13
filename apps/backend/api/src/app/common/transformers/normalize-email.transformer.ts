import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { canonicalE164 } from '../phone/e164';

/**
 * Canonicalise a contact string to its stored form: trimmed and lower-cased.
 *
 * `class-transformer` runs BEFORE `class-validator`, so the value an email address is validated
 * and later persisted under is already the canonical one. Guarded on `typeof === 'string'` so a
 * malformed payload (a number, an object) still reaches `@IsEmail` and fails there rather than
 * throwing inside the transform.
 */
const toCanonical = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * Store and look an email up in ONE canonical case.
 *
 * Without it, `Juan.Perez@x.com` and `juan.perez@x.com` are two different rows — `users.email` is
 * a plain `varchar unique`, and PostgreSQL compares it case-sensitively — so the same person can
 * be materialised twice (and charged twice), while a customer who signs up in one case and later
 * signs in in another is told their credentials are invalid. Applied at the DTO boundary it makes
 * registration, login, password recovery, email change, SSO discovery and invitations all agree
 * on the same identity, and it pairs with the unique `LOWER(email)` index that enforces it in the
 * database.
 */
export const NormalizeEmail = () => applyDecorators(Transform(toCanonical));

/**
 * Canonicalise a verification destination that may be an email OR a phone number.
 *
 * An email is trimmed and lower-cased like `NormalizeEmail`; a phone number is rewritten to E.164
 * (`+1 809-555-0123` → `+18095550123`). Either way the code stored against a `target` on send is
 * found again on verify, and the pre-verification token's `sub` matches the normalised email the
 * checkout submits. A value that is neither is passed through for the validator to refuse.
 */
const toCanonicalTarget = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  return canonicalE164(value) ?? value.trim().toLowerCase();
};

export const NormalizeContactTarget = () => applyDecorators(Transform(toCanonicalTarget));
