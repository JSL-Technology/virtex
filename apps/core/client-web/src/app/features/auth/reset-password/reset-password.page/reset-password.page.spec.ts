import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ResetPasswordPage } from './reset-password.page';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { AuthService } from '../../../../core/services/auth';
import { of, throwError, Observable } from 'rxjs';
import { LanguageService } from '../../../../core/services/language';
import { TranslateLoader, TranslateService, provideTranslateLoader } from '@ngx-translate/core';
import { AuthLayoutComponent } from '../../components/auth-layout/auth-layout.component';
import { AuthInputComponent } from '../../components/auth-input/auth-input.component';
import { AuthButtonComponent } from '../../components/auth-button/auth-button.component';
import { PasswordStrengthComponent } from '../../../../shared/components/password-strength/password-strength.component';

class FakeLoader implements TranslateLoader {
  getTranslation(lang: string): Observable<any> {
    return of({});
  }
}

class MockAuthService {
  resetPassword = jest.fn().mockReturnValue(of({}));
}
class MockLanguageService {
    currentLang = jest.fn().mockReturnValue('es');
}

describe('ResetPasswordPage', () => {
  let component: ResetPasswordPage;
  let fixture: ComponentFixture<ResetPasswordPage>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        ResetPasswordPage,
        NoopAnimationsModule,
        AuthLayoutComponent,
        AuthInputComponent,
        AuthButtonComponent,
        PasswordStrengthComponent
      ],
      providers: [
        provideTranslateLoader(FakeLoader),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', children: [] }]),
        { provide: AuthService, useClass: MockAuthService },
        { provide: LanguageService, useClass: MockLanguageService },
      ]
    }).compileComponents();

    await TestBed.inject(Router).navigateByUrl('/es/auth/reset-password#token=a%2Bb');
    fixture = TestBed.createComponent(ResetPasswordPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('takes the token of the link and leaves the address without it', async () => {
    expect(component.token).toBe('a+b');
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/es/auth/reset-password');
  });

  // It printed `reset_password.two_factor_required`: the page shows `errorMessage` as it is.
  it('says in words that the account needs its second factor', () => {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { reset_password: { two_factor_required: 'Introduce tu código.' } });
    translate.use('es');
    component.resetPasswordForm.get('passwordGroup')?.setValue({ password: 'Contrasena_larga', confirmPassword: 'Contrasena_larga' });
    TestBed.inject(AuthService).resetPassword = jest
      .fn()
      .mockReturnValue(throwError(() => ({ messageKey: 'auth.2_fa_verification_required' })));

    component.onSubmit();
    fixture.detectChanges();

    expect(component.requiresTwoFactor).toBe(true);
    expect(fixture.nativeElement.querySelector('.error-alert').textContent.trim()).toBe('Introduce tu código.');
  });
});
