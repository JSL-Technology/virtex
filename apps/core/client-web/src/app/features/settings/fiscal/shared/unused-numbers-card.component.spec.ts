import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { provideTestCountryPack } from '../../../../core/api/country-pack.service.testing';
import { AuthService } from '../../../../core/services/auth';
import { answered, answering } from '../../../../../testing/consequences';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { FiscalDocumentTypeView, NumberVoid, VoidableNumbers, VoidableStretch } from '../../data/fiscal-settings.service';
import { UnusedNumbersCardComponent } from './unused-numbers-card.component';

/**
 * QA-15: the declaration of unused numbers existed and no screen offered it. The card names the
 * stretches, says what closing one costs before it is confirmed, and shows what the authority
 * answered to each — with the way to send again what it has yet to take.
 */
describe('UnusedNumbersCardComponent', () => {
  let fixture: ComponentFixture<UnusedNumbersCardComponent>;
  let http: HttpTestingController;
  let held: string[];
  const dialogs = answering();
  const notifications = { showSuccess: jest.fn(), showWarning: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
  const voidableUrl = `${environment.apiUrl}/einvoicing/sequences/voidable`;
  const voidUrl = `${environment.apiUrl}/einvoicing/sequences/void`;
  const messagesUrl = `${environment.apiUrl}/einvoicing/messages?kind=NUMBER_RANGE_VOID`;

  const inForce: VoidableStretch = {
    rangeId: 'r2', documentType: 'E31', series: '', from: 101, to: 200, count: 100, firstNumber: 'E310000000101', lastNumber: 'E310000000200',
    origin: 'UNISSUED', inForce: true, validUntil: '2027-12-31',
  };
  const leftover: VoidableStretch = { ...inForce, rangeId: 'r1', from: 7, to: 100, count: 94, firstNumber: 'E310000000007', lastNumber: 'E310000000100', inForce: false };
  const released: VoidableStretch = { ...leftover, from: 5, to: 5, count: 1, firstNumber: 'E310000000005', lastNumber: 'E310000000005', origin: 'RELEASED' };
  const declaration: NumberVoid = {
    id: 'v1', documentType: 'E31', sequenceFrom: '7', sequenceTo: '100', firstNumber: 'E310000000007', lastNumber: 'E310000000100', count: 94, status: 'ACCEPTED',
    trackingId: null, authorityMessages: [], notice: null, createdAt: '2026-12-22T14:00:00Z', hasDeclaration: true, resendable: false,
  };

  const root = () => fixture.nativeElement as HTMLElement;
  /** The dialog is drawn over the page, outside the card. */
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = () => `${root().textContent} ${dialog()?.textContent ?? ''}`;
  const last = () => dialog()?.querySelector<HTMLInputElement>('#unused-numbers-last') as HTMLInputElement;
  const button = (key: string) => [...root().querySelectorAll('button'), ...(dialog()?.querySelectorAll('button') ?? [])].filter((b) => b.textContent?.trim() === key);
  const answer = (numbers: VoidableNumbers | null, declarations: NumberVoid[] = []) => {
    http.expectOne(voidableUrl).flush(numbers);
    if (numbers) http.expectOne(messagesUrl).flush(declarations);
    fixture.detectChanges();
  };
  const create = (numbers: VoidableNumbers | null, declarations: NumberVoid[] = []) => {
    fixture = TestBed.createComponent(UnusedNumbersCardComponent);
    fixture.componentRef.setInput('documentTypes', [
      { code: 'E31', labelKey: 'fiscal.do.e31', name: 'Factura', sequenceFormat: 'E31##########', isElectronic: true } as FiscalDocumentTypeView,
    ]);
    fixture.detectChanges();
    answer(numbers, declarations);
  };
  const type = (value: string) => {
    const field = last();
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const understand = () => {
    const box = dialog()?.querySelector<HTMLInputElement>('.unused__understood input') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  const press = (key: string, at = 0) => {
    button(key)[at].click();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    held = ['invoices:view', 'invoices:void'];
    dialogs.confirm.mockClear();
    Object.values(notifications).forEach((mock) => mock.mockReset());
    await TestBed.configureTestingModule({
      imports: [UnusedNumbersCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestCountryPack(),
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialogs },
        { provide: AuthService, useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: (asked: string[]) => asked.every((one) => held.includes(one)) } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('shows nothing in a market whose authority takes no such declaration', () => {
    create(null);
    expect(root().querySelector('section')).toBeNull();
  });

  it('asks the server for nothing for whoever may not see its documents', () => {
    held = ['taxes:view'];
    fixture = TestBed.createComponent(UnusedNumbersCardComponent);
    fixture.detectChanges();
    http.expectNone(voidableUrl);
    expect(root().querySelector('section')).toBeNull();
  });

  it('names each stretch by its ends and why it is unused', () => {
    create({ limitation: null, stretches: [released, leftover, inForce] });
    const rows = [...root().querySelectorAll('tbody tr')].map((row) => row.textContent?.replace(/\s+/g, ' ').trim());
    expect(rows[0]).toMatch(/^fiscal\.do\.e31 E310000000005 /);
    expect(rows[0]).not.toContain('–');
    expect(rows[0]).toContain('settings.fiscal.unused.origin_released');
    expect(rows[1]).toContain('E310000000007 – E310000000100');
    expect(rows[1]).toContain('settings.fiscal.unused.origin_retired');
    expect(rows[2]).toContain('settings.fiscal.unused.origin_in_force');
  });

  it('says of the numbers a restore set aside that they may be in use (R-14)', () => {
    create({ limitation: null, stretches: [{ ...released, origin: 'RECOVERED' }] });
    expect(text()).toContain('settings.fiscal.unused.origin_recovered');
  });

  it('proposes the whole of what is left over, and closes it only once its cost is understood', () => {
    create({ limitation: null, stretches: [leftover] });
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);

    press('settings.fiscal.unused.void');
    expect(last().value).toBe('100');
    expect(text()).not.toContain('settings.fiscal.unused.leaves_none');
    press('settings.fiscal.unused.confirm');
    expect(text()).toContain('settings.fiscal.unused.understood_required');

    understand();
    press('settings.fiscal.unused.confirm');
    const request = http.expectOne(voidUrl);
    expect(request.request.body).toEqual({ type: 'E31', from: 7, to: 100 });
    // A second click while it is being sent asks for nothing more.
    press('settings.fiscal.unused.sending');
    request.flush(declaration);
    answer({ limitation: null, stretches: [] }, [declaration]);

    expect(notifications.showSuccess).toHaveBeenCalledWith('settings.fiscal.unused.declared', { authority: 'DGII' });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(text()).toContain('settings.fiscal.unused.status.accepted');
  });

  it('asks how far to go in a range in force, and says when nothing would be left to issue', () => {
    create({ limitation: null, stretches: [inForce] });
    press('settings.fiscal.unused.void');
    expect(last().value).toBe('');
    understand();

    for (const wrong of ['', '100', '201', '150.5']) {
      type(wrong);
      press('settings.fiscal.unused.confirm');
      expect(text()).toContain('settings.fiscal.unused.last_invalid');
    }
    http.expectNone(voidUrl);

    type('150');
    expect(text()).toContain('settings.fiscal.unused.summary');
    expect(text()).not.toContain('settings.fiscal.unused.leaves_none');
    type('200');
    expect(text()).toContain('settings.fiscal.unused.leaves_none');
  });

  it('shows the refusal in the authority’s words and sends the same stretch again once it was asked', async () => {
    const refused: NumberVoid = {
      ...declaration, status: 'REJECTED', resendable: true,
      authorityMessages: [{ code: null, text: 'La firma del documento no es válida', messageKey: null, params: null } as never],
    };
    create({ limitation: null, stretches: [] }, [refused]);
    expect(text()).toContain('La firma del documento no es válida');

    press('settings.fiscal.unused.resend');
    await answered();
    expect(dialogs.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'consequences.declare_numbers_again.title', messageParams: expect.objectContaining({ first: 'E310000000007', last: 'E310000000100' }) }),
    );
    const request = http.expectOne(voidUrl);
    expect(request.request.body).toEqual({ type: 'E31', from: 7, to: 100 });
    request.flush({ ...refused, status: 'CONTINGENCY' });
    answer({ limitation: null, stretches: [] }, [{ ...refused, status: 'CONTINGENCY' }]);
    expect(notifications.showWarning).toHaveBeenCalledWith('settings.fiscal.unused.declared_later', { authority: 'DGII' });
  });

  it('offers nothing to void where the authority does not take it, and says why', () => {
    create(
      { limitation: { messageKey: 'einvoicing.do.range_void_not_offered_in_environment', params: { environment: 'CerteCF' } }, stretches: [leftover] },
      [{ ...declaration, status: 'ERROR', resendable: true }],
    );
    expect(text()).toContain('einvoicing.do.range_void_not_offered_in_environment');
    expect(button('settings.fiscal.unused.void')).toHaveLength(0);
    expect(button('settings.fiscal.unused.resend')).toHaveLength(0);
  });

  it('is only read by whoever may not void', () => {
    held = ['invoices:view'];
    create({ limitation: null, stretches: [leftover] }, [{ ...declaration, status: 'ERROR', resendable: true }]);
    expect(button('settings.fiscal.unused.void')).toHaveLength(0);
    expect(button('settings.fiscal.unused.resend')).toHaveLength(0);
    expect(button('settings.fiscal.unused.download')).toHaveLength(1);
  });
});
