import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_REQUIREMENTS,
  isAcceptablePassword,
  unmetPasswordRequirements,
} from './password-policy';

describe('the password policy (FU-08)', () => {
  it('accepts a password that meets every requirement, with a number or with a symbol', () => {
    expect(isAcceptablePassword('Contrasena123')).toBe(true);
    expect(isAcceptablePassword('Contrasena!larga')).toBe(true);
  });

  it('counts every printable character that is not a letter as a number or symbol, the underscore included', () => {
    for (let code = 0x20; code < 0x7f; code++) {
      const character = String.fromCharCode(code);
      const expected = !/[A-Za-z]/.test(character);
      expect([character, isAcceptablePassword(`Contrasenalarga${character}`)]).toEqual([character, expected]);
    }
  });

  it('reads letters of any alphabet as letters', () => {
    expect(unmetPasswordRequirements('Contraseñalarga')).toEqual(['number_or_symbol']);
    expect(unmetPasswordRequirements('ñandúes123456')).toEqual(['uppercase']);
    expect(isAcceptablePassword('Ñandúes123456')).toBe(true);
  });

  it.each([
    ['Corta1!', ['min_length']],
    ['A1' + 'a'.repeat(PASSWORD_MAX_LENGTH), ['max_length']],
    ['sin-mayusculas-1', ['uppercase']],
    ['SIN-MINUSCULAS-1', ['lowercase']],
    ['SoloLetrasAqui', ['number_or_symbol']],
    ['', ['min_length', 'uppercase', 'lowercase', 'number_or_symbol']],
  ])('says which requirement %j does not meet', (password, unmet) => {
    expect(unmetPasswordRequirements(password)).toEqual(unmet);
  });

  it('accepts exactly the limits', () => {
    expect(isAcceptablePassword('Aa1'.padEnd(PASSWORD_MIN_LENGTH, 'x'))).toBe(true);
    expect(isAcceptablePassword('Aa1'.padEnd(PASSWORD_MAX_LENGTH, 'x'))).toBe(true);
  });

  it('refuses what is not text', () => {
    for (const value of [undefined, null, 123456789012, {}, ['Contrasena123']]) expect(isAcceptablePassword(value)).toBe(false);
  });

  it('names each requirement once', () => {
    expect(new Set(PASSWORD_REQUIREMENTS.map(({ id }) => id)).size).toBe(PASSWORD_REQUIREMENTS.length);
  });
});
