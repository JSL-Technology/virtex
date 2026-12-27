/**
 * What a new password must satisfy. The only place that says it.
 *
 * It used to be written four times and no two agreed (FU-08): the API refused `Contrasena_larga`
 * because `\W` does not count an underscore, the meter under the field called it «Fuerte», and the
 * password chosen from an invitation was held to eight characters while the rest of the product
 * asked for twelve. So the rule is the FUNCTION, not a description of it: the API decides with it,
 * the form refuses with it and the meter draws it, one line per requirement.
 *
 * Letters are letters in any alphabet the reader types: `Ñ` is upper case, and `ñ` is not a symbol.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 72;

/**
 * The longest password somebody can be asked to type back. Above the maximum for a new one because
 * an invitation used to admit 128: whoever chose one that long must still be able to sign in.
 */
export const GIVEN_PASSWORD_MAX_LENGTH = 128;

export type PasswordRequirementId = 'min_length' | 'max_length' | 'uppercase' | 'lowercase' | 'number_or_symbol';

export interface PasswordRequirement {
  readonly id: PasswordRequirementId;
  readonly met: (password: string) => boolean;
}

/** In the order a person is told about them. */
export const PASSWORD_REQUIREMENTS: readonly PasswordRequirement[] = [
  { id: 'min_length', met: (password) => password.length >= PASSWORD_MIN_LENGTH },
  { id: 'max_length', met: (password) => password.length <= PASSWORD_MAX_LENGTH },
  { id: 'uppercase', met: (password) => /\p{Lu}/u.test(password) },
  { id: 'lowercase', met: (password) => /\p{Ll}/u.test(password) },
  { id: 'number_or_symbol', met: (password) => /[^\p{L}]/u.test(password) },
];

/** The requirements this password does not meet yet; none when it can be used. */
export function unmetPasswordRequirements(password: string): PasswordRequirementId[] {
  return PASSWORD_REQUIREMENTS.filter(({ met }) => !met(password)).map(({ id }) => id);
}

/** Whether somebody may choose this password. */
export function isAcceptablePassword(password: unknown): password is string {
  return typeof password === 'string' && unmetPasswordRequirements(password).length === 0;
}
