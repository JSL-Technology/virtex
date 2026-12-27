import {
  ChangeDetectionStrategy,
  Component,
  Input,
  computed,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, Check, X } from 'lucide-angular';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PASSWORD_REQUIREMENTS } from '@virtex/shared/util-auth';

/** A password comfortably past the minimum: long beats complicated. */
const LONG_PASSWORD = PASSWORD_MIN_LENGTH + 4;

type StrengthLevel = 0 | 1 | 2 | 3 | 4;

/**
 * How strong the password being typed is, and which requirements it still misses.
 *
 * It draws `PASSWORD_REQUIREMENTS`, the list the API decides with: a requirement ticked here is a
 * requirement the server accepts. And it never calls a password good while one is missing — it used
 * to, when the password was long enough (FU-08).
 */
@Component({
  selector: 'app-password-strength',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './password-strength.component.html',
  styleUrls: ['./password-strength.component.scss'],
})
export class PasswordStrengthComponent {
  /** The password to evaluate. Bind it to the form control's value. */
  @Input()
  set password(value: string | null | undefined) {
    this._password.set(value ?? '');
  }
  get password(): string {
    return this._password();
  }
  private readonly _password = signal('');

  protected readonly CheckIcon = Check;
  protected readonly XIcon = X;

  protected readonly bounds = { min: PASSWORD_MIN_LENGTH, max: PASSWORD_MAX_LENGTH };

  /** Each requirement and whether it is met. The longest admitted is only worth a line once passed. */
  protected readonly checks = computed(() => {
    const value = this._password();
    return PASSWORD_REQUIREMENTS.map(({ id, met }) => ({ id, met: met(value) })).filter(({ id, met }) => id !== 'max_length' || !met);
  });

  /** Whether the user has typed anything yet — controls visibility. */
  protected readonly hasInput = computed(() => this._password().length > 0);

  /** 0 to 4. Below 3 while a requirement is missing: such a password cannot be used. */
  protected readonly strength = computed<StrengthLevel>(() => {
    const value = this._password();
    if (!value) return 0;
    const met = this.checks().filter((check) => check.met).length;
    if (met < this.checks().length) return met > 1 ? 2 : 1;
    return value.length >= LONG_PASSWORD ? 4 : 3;
  });

  /** The catalogue key for the current level; the template renders it. */
  protected readonly labelKey = computed(() => {
    switch (this.strength()) {
      case 1:
        return 'password_strength.weak';
      case 2:
        return 'password_strength.fair';
      case 3:
        return 'password_strength.good';
      case 4:
        return 'password_strength.strong';
      default:
        return 'password_strength.very_weak';
    }
  });

  /** CSS modifier reflecting the current strength, used for colour theming. */
  protected readonly levelClass = computed(() => `level-${this.strength()}`);
}
