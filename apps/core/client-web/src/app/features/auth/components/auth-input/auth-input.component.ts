import { TranslateModule } from '@virtex/shared/ui-i18n';
import { Component, Input, forwardRef, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ControlValueAccessor, NG_VALUE_ACCESSOR, ReactiveFormsModule, FormControl } from '@angular/forms';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';

@Component({
  selector: 'app-auth-input',
  host: { class: 'vx-control' },
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, TranslateModule, ...VX_FORM_A11Y],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => AuthInputComponent),
      multi: true
    }
  ],
  templateUrl: './auth-input.component.html',
  styleUrls: ['./auth-input.component.scss']
})
export class AuthInputComponent implements ControlValueAccessor, OnInit {
  @Input() id = `input-${Math.random().toString(36).substr(2, 9)}`;
  @Input() label = '';
  @Input() type = 'text';
  @Input() placeholder = '';
  @Input() required = false;
  @Input() hasIcon = false;
  /** A catalogue key (`register.errors.required`) or an already translated sentence. */
  @Input() errorMessage = '';
  @Input() autocomplete = '';
  @Input() showForgotPassword = false; // Added property to support logic if needed, though currently controlled externally

  control = new FormControl();
  inputType = 'text';

  // ControlValueAccessor callbacks. No-ops until Angular registers the real ones; typed and named
  // so the empty body reads as the contract it is rather than as an unfinished implementation.
  onChange: (value: unknown) => void = () => undefined;
  onTouched: () => void = () => undefined;

  ngOnInit() {
    this.inputType = this.type;
  }

  togglePasswordVisibility() {
    this.inputType = this.inputType === 'password' ? 'text' : 'password';
  }

  get hasError(): boolean {
    return !!(this.control.invalid && (this.control.dirty || this.control.touched)) || !!this.errorMessage;
  }

  // ControlValueAccessor Interface Implementation
  writeValue(value: any): void {
    this.control.setValue(value, { emitEvent: false });
  }

  registerOnChange(fn: any): void {
    this.onChange = fn;
    this.control.valueChanges.subscribe(fn);
  }

  registerOnTouched(fn: any): void {
    this.onTouched = fn;
  }

  setDisabledState?(isDisabled: boolean): void {
    if (isDisabled) {
      this.control.disable();
    } else {
      this.control.enable();
    }
  }
}
