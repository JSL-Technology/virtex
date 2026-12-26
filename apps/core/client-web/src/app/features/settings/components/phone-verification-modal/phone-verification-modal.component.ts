
import { Component, EventEmitter, Input, Output, ChangeDetectionStrategy, signal, inject } from '@angular/core';
import { ReactiveFormsModule, FormControl, Validators } from '@angular/forms';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { IntlPhoneInputComponent } from '../../../../shared/components/intl-phone-input/intl-phone-input.component';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { VxSpinnerComponent } from '../../../../shared/components/feedback';

@Component({
  selector: 'app-phone-verification-modal',
  standalone: true,
  imports: [ReactiveFormsModule, TranslateModule, IntlPhoneInputComponent, ...VX_FORM_A11Y, VxDialogComponent, VxSpinnerComponent],
  templateUrl: './phone-verification-modal.component.html',
  styleUrls: ['./phone-verification-modal.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhoneVerificationModalComponent {
  @Input() isOpen = signal(false);
  @Output() closed = new EventEmitter<void>();
  @Output() verified = new EventEmitter<void>();

  private authService = inject(AuthService);
  private notificationService = inject(NotificationService);

  // Holds an E.164 number. The IntlPhoneInputComponent bound to this control does the normalization
  // and validation with libphonenumber, so `sendPhoneOtp`/`verifyPhoneOtp` receive exactly the shape
  // the API's IsE164PhoneNumber validator requires.
  phoneControl = new FormControl('', [Validators.required]);
  otpControl = new FormControl('', [Validators.required, Validators.minLength(6)]);

  isLoading = signal(false);
  otpSent = signal(false);

  sendOtp() {
    if (this.phoneControl.invalid) return;
    this.isLoading.set(true);

    this.authService.sendPhoneOtp(this.phoneControl.value!).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.otpSent.set(true);
        this.notificationService.showSuccess('settings.profile.otp_sent');
      },
      error: () => {
        this.isLoading.set(false);
        this.notificationService.showError('settings.profile.errors.otp_send');
      }
    });
  }

  verifyOtp() {
    if (this.otpControl.invalid) return;
    this.isLoading.set(true);

    this.authService.verifyPhoneOtp(this.otpControl.value!, this.phoneControl.value!).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.notificationService.showSuccess('settings.profile.phone_verified');
        this.verified.emit();
        this.closed.emit();
      },
      error: () => {
        this.isLoading.set(false);
        this.notificationService.showError('settings.profile.errors.otp_invalid');
      }
    });
  }
}
