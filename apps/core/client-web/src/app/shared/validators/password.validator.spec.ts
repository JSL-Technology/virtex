import { FormControl, FormGroup } from '@angular/forms';
import { samePasswordValidator, strongPasswordValidator } from './password.validator';

describe('strongPasswordValidator', () => {
  const validate = (value: string) => strongPasswordValidator()(new FormControl(value));

  it('leaves an empty value to Validators.required', () => {
    expect(validate('')).toBeNull();
  });

  // The policy itself is proved in `@virtex/shared/util-auth`; here, that this form asks it.
  it('accepts what the policy accepts, the underscore included (FU-08)', () => {
    expect(validate('Contrasena_larga')).toBeNull();
  });

  it('says which requirements are missing', () => {
    expect(validate('corta')).toEqual({ strongPassword: ['min_length', 'uppercase', 'number_or_symbol'] });
  });
});

describe('samePasswordValidator', () => {
  const validate = (password: string, confirmation: string) =>
    samePasswordValidator('password', 'again')(new FormGroup({ password: new FormControl(password), again: new FormControl(confirmation) }));

  it('refuses two that differ, and waits while either is empty', () => {
    expect(validate('una', 'otra')).toEqual({ passwordMismatch: true });
    expect(validate('una', 'una')).toBeNull();
    expect(validate('una', '')).toBeNull();
  });
});
