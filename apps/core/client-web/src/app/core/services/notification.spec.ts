import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { Destinations } from '../navigation/destinations.service';
import { ToastService } from '../../shared/services/toast.service';
import { NotificationService } from './notification';

/** A refusal named the place where it is solved and left the person to look for it (auditoría V-34). */
describe('NotificationService: a refusal that is solved somewhere else', () => {
  const error = jest.fn();
  const refusal = (remedy?: unknown) =>
    new HttpErrorResponse({ status: 400, error: { code: 'invoices.issuer_tax_id_required', messageKey: 'invoices.issuer_tax_id_required', params: {}, remedy } });
  const remedy = { labelKey: 'remedy.complete_company_profile', destination: { type: 'settings_company' } };

  function show(answer: HttpErrorResponse, canOpen = true) {
    error.mockClear();
    TestBed.configureTestingModule({
      providers: [
        { provide: ToastService, useValue: { error } },
        { provide: Destinations, useValue: { canOpen: () => canOpen } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { 'invoices.issuer_tax_id_required': 'Falta el RNC.', 'remedy.complete_company_profile': 'Completar los datos', 'invoices.failed': 'No se pudo.' });
    translate.use('es');
    TestBed.inject(NotificationService).showHttpError(answer, 'invoices.failed');
    return error.mock.calls[0];
  }

  it('offers to go there', () => {
    const [message, , action] = show(refusal(remedy));
    expect(message).toBe('Falta el RNC.');
    expect(action).toMatchObject({ label: 'Completar los datos', destination: { type: 'settings_company' } });
  });

  it('but not to whoever cannot open it', () => {
    expect(show(refusal(remedy), false)[2]).toBeUndefined();
  });

  it('nor to a place this version does not know', () => {
    expect(show(refusal({ labelKey: 'remedy.x', destination: { type: 'a_newer_screen' } }))[2]).toBeUndefined();
  });

  it('and offers nothing when the refusal is solved right here', () => {
    expect(show(refusal())[2]).toBeUndefined();
  });
});
