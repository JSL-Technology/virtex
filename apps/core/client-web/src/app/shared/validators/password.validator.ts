import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { unmetPasswordRequirements } from '@virtex/shared/util-auth';

/**
 * A password somebody is choosing, held to the same function the API decides with.
 *
 * The error carries which requirements are missing; the checklist under the field says them.
 */
export function strongPasswordValidator(): ValidatorFn {
  return (control: AbstractControl<string | null>): ValidationErrors | null => {
    if (!control.value) return null;
    const unmet = unmetPasswordRequirements(control.value);
    return unmet.length ? { strongPassword: unmet } : null;
  };
}

/** The two fields where a new password is typed say the same. Silent while either is empty. */
export function samePasswordValidator(password: string, confirmation: string): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const typed = group.get(password)?.value;
    const repeated = group.get(confirmation)?.value;
    return typed && repeated && typed !== repeated ? { passwordMismatch: true } : null;
  };
}

/** What to say under a password field, once it has been touched. The checklist names the rest. */
export function passwordErrorKey(control: AbstractControl | null | undefined): string {
  if (!control?.touched || !control.errors) return '';
  return control.errors['required'] ? 'register.errors.required' : 'password_strength.unmet';
}
