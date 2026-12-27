import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getMetadataStorage, validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { PASSWORD_MAX_LENGTH } from '@virtex/shared/util-auth';
import { GIVEN_PASSWORD, NEW_PASSWORD, IsGivenPassword, IsNewPassword } from './passwords.validator';

const APP = join(__dirname, '../..');

/** Not somebody's password: the one that opens a certificate file its owner did not choose here. */
const NOT_AN_ACCOUNT = new Set(['einvoicing/dto/upload-certificate.dto.ts']);

/** The passwords a person CHOOSES. Any other is one they already have. */
const CHOSEN = [
  'auth/dto/change-password.dto.ts#newPassword',
  'auth/dto/register-user.dto.ts#password',
  'auth/dto/reset-password.dto.ts#password',
  'auth/dto/set-password-from-invitation.dto.ts#password',
];

const files = (readdirSync(APP, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.dto.ts') && /^\s*(?:readonly\s+)?\w*password\w*[!?]?:/im.test(readFileSync(join(APP, file), 'utf8')))
  .map((file) => relative('.', file))
  .filter((file) => !NOT_AN_ACCOUNT.has(file));

/** Every password property of every request body, with the rule it declares. */
const fields = files.flatMap((file) =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the list of files is read from disk
  Object.values(require(join(APP, file)) as Record<string, unknown>).flatMap((exported) => {
    if (typeof exported !== 'function') return [];
    const rules = getMetadataStorage().getTargetValidationMetadatas(exported, '', false, false);
    const names = [...new Set(rules.map((rule) => rule.propertyName).filter((name) => /password/i.test(name)))];
    return names.map((name) => ({
      field: `${file}#${name}`,
      rules: rules.filter((rule) => rule.propertyName === name).map((rule) => rule.name),
    }));
  }),
);

describe('every password a request carries (FU-08)', () => {
  it('finds the fields it is meant to watch', () => {
    expect(fields.length).toBeGreaterThanOrEqual(8);
  });

  it.each(fields)('$field declares one of the two rules, and nothing of its own', ({ field, rules }) => {
    const chosen = CHOSEN.includes(field);
    expect(rules.filter((name) => name !== undefined && name !== 'isOptional')).toEqual([chosen ? NEW_PASSWORD : GIVEN_PASSWORD]);
  });

  it('knows every field where a password is chosen', () => {
    expect(fields.filter(({ rules }) => rules.includes(NEW_PASSWORD)).map(({ field }) => field).sort()).toEqual(CHOSEN);
  });
});

class Chosen {
  @IsNewPassword()
  password!: string;
}
class Typed {
  @IsGivenPassword()
  password!: string;
}
const problems = (type: new () => object, password: unknown) =>
  validateSync(plainToInstance(type, { password })).flatMap((error) => Object.values(error.constraints ?? {}));

describe('IsNewPassword and IsGivenPassword', () => {
  it('holds a new password to the policy, and says it once', () => {
    expect(problems(Chosen, 'Contrasena_larga')).toEqual([]);
    expect(problems(Chosen, 'Corta1!')).toEqual([`validation.password.new|{"min":12,"max":${PASSWORD_MAX_LENGTH}}`]);
    expect(problems(Chosen, undefined)).toHaveLength(1);
  });

  it('never holds a password somebody already has to the policy', () => {
    expect(problems(Typed, 'corta')).toEqual([]);
    expect(problems(Typed, '')).toEqual(['validation.password.given']);
    expect(problems(Typed, 'a'.repeat(129))).toEqual(['validation.password.given']);
    expect(problems(Typed, 12345)).toEqual(['validation.password.given']);
  });
});
