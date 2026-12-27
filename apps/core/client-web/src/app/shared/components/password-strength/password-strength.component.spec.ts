import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { isAcceptablePassword } from '@virtex/shared/util-auth';
import { PasswordStrengthComponent } from './password-strength.component';

/** What the meter under the field says about a password: its word, and the lines still missing. */
function read(password: string) {
  TestBed.configureTestingModule({ imports: [PasswordStrengthComponent], providers: [provideTranslateService()] });
  const fixture = TestBed.createComponent(PasswordStrengthComponent);
  fixture.componentRef.setInput('password', password);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const text = (selector: string) => [...host.querySelectorAll(selector)].map((element) => (element.textContent ?? '').trim());
  return {
    level: text('.pw-meter-label')[0]?.replace('password_strength.', ''),
    missing: text('.pw-check:not(.met)').map((line) => line.replace('password_strength.requirement.', '')),
    lines: text('.pw-check').length,
  };
}

describe('PasswordStrengthComponent', () => {
  it.each([
    'Contrasena_larga',
    'solominusculasmuylargas',
    'Contraseñalarga',
    'Corta1!',
    'Contrasena123',
    'A1' + 'a'.repeat(90),
  ])('never ticks everything on %j unless the server would take it, nor calls it good (FU-08)', (password) => {
    const { level, missing } = read(password);
    expect(missing.length === 0).toBe(isAcceptablePassword(password));
    expect(['good', 'strong'].includes(level)).toBe(isAcceptablePassword(password));
  });

  it('says what is missing', () => {
    expect(read('contrasena').missing).toEqual(['min_length', 'uppercase', 'number_or_symbol']);
  });

  it('speaks of the longest admitted only once it is passed', () => {
    expect(read('Contrasena123').lines).toBe(4);
  });

  it('calls strong only what is longer than it needs to be', () => {
    expect(read('Contrasena123').level).toBe('good');
  });

  it('shows nothing until something is typed', () => {
    expect(read('')).toEqual({ level: undefined, missing: [], lines: 0 });
  });
});
