import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateService } from '@ngx-translate/core';
import { environment } from '../../../../../environments/environment';
import { provideTestCountryPack } from '../../../../core/api/country-pack.service.testing';
import { NotificationService } from '../../../../core/services/notification';
import { FiscalDocumentTypeView } from '../../data/fiscal-settings.service';
import { OfflinePolicyView, SigningDevice } from '../../data/offline-tills.service';
import { OfflineTillsCardComponent } from './offline-tills-card.component';

/**
 * R-05: which tills may sign electronic documents while they have no connection is the company's
 * decision, taken here: turned on, bounded in hours and numbers, and given to one device at a time
 * after comparing its code.
 */
describe('OfflineTillsCardComponent', () => {
  let fixture: ComponentFixture<OfflineTillsCardComponent>;
  let http: HttpTestingController;
  const notifications = { showSuccess: jest.fn(), showWarning: jest.fn(), showHttpError: jest.fn() };
  const base = `${environment.apiUrl}/pos/offline-signing`;
  const P = 'settings.fiscal.offline_tills';
  const HOUR = 3_600_000;

  const policy = (over: Partial<OfflinePolicyView> = {}): OfflinePolicyView => ({
    signingEnabled: true, leaseHours: 72, consumerReserve: 100, taxpayerReserve: 20, paperReserve: 20, supported: true,
    documentTypes: { consumer: 'E32', taxpayer: 'E31', paper: 'B02' },
    limits: { leaseHours: { min: 1, max: 168 }, consumerReserve: { min: 0, max: 1000 }, taxpayerReserve: { min: 0, max: 500 }, paperReserve: { min: 0, max: 500 } },
    updatedAt: null, ...over,
  });
  const device = (over: Partial<SigningDevice> = {}): SigningDevice => ({
    id: 'd1', terminalId: 'main', label: null, branch: { id: 'b1', code: '001', name: 'Tienda Norte' }, status: 'PENDING', fingerprint: 'ab'.repeat(32),
    verificationCode: 'K7QF-2MXD', requestedAt: '2026-12-22T14:00:00Z', requestedBy: 'Ana', authorizedAt: null, authorizedBy: null, revokedAt: null, revokedBy: null,
    revokeReason: null, leaseExpiresAt: null, numbersHeld: 0, canRetireNumbers: false, ...over,
  });

  const root = () => fixture.nativeElement as HTMLElement;
  /** The dialog is drawn over the page, outside the card. */
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = (of: HTMLElement | null = root()) => of?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const button = (key: string) => [...root().querySelectorAll('button')].find((b) => b.textContent?.trim() === key);
  const field = (name: string) => root().querySelector<HTMLInputElement>(`#offline-${name}`);
  const save = () => root().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  const write = (name: string, value: string) => {
    const input = field(name) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const tick = (box: HTMLInputElement | null | undefined, checked: boolean) => {
    if (!box) throw new Error('no checkbox');
    box.checked = checked;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  const confirm = () => {
    dialog()?.querySelector<HTMLButtonElement>('[data-testid="offline-confirm"]')?.click();
    fixture.detectChanges();
  };
  /** Presses an act; the list is read again first, and the dialog opens on what it says now. */
  const act = (name: string, now: SigningDevice[]) => {
    button(`${P}.act.${name}`)?.click();
    http.expectOne(`${base}/devices`).flush(now);
    fixture.detectChanges();
  };
  const create = (rules: OfflinePolicyView, devices: SigningDevice[] = [], readonly = false) => {
    fixture = TestBed.createComponent(OfflineTillsCardComponent);
    fixture.componentRef.setInput('readonly', readonly);
    fixture.componentRef.setInput('documentTypes', ['E31', 'E32', 'B02'].map((code) => ({ code, labelKey: `type.${code}`, name: code }) as FiscalDocumentTypeView));
    fixture.detectChanges();
    http.expectOne({ url: `${base}/policy`, method: 'GET' }).flush(rules);
    if (rules.supported) http.expectOne(`${base}/devices`).flush(devices);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    Object.values(notifications).forEach((mock) => mock.mockReset());
    await TestBed.configureTestingModule({
      imports: [OfflineTillsCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTestCountryPack(), { provide: NotificationService, useValue: notifications }],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('shows nothing to whoever may not decide it, nor where a till has nothing to keep', () => {
    fixture = TestBed.createComponent(OfflineTillsCardComponent);
    fixture.detectChanges();
    http.expectOne(`${base}/policy`).flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(root().querySelector('section')).toBeNull();
    expect(notifications.showHttpError).not.toHaveBeenCalled();
    create(policy({ supported: false, documentTypes: { consumer: null, taxpayer: null, paper: null } }));
    expect(root().querySelector('section')).toBeNull();
  });

  it('in a market whose tills sign nothing, asks only for the pre-printed reserve', () => {
    create(policy({ supported: false, signingEnabled: false, documentTypes: { consumer: null, taxpayer: null, paper: 'B02' } }));
    expect(root().querySelector('input[type="checkbox"]')).toBeNull();
    expect([...root().querySelectorAll('.field label')].map((label) => text(label as HTMLElement))).toEqual(['type.B02 *']);
  });

  it('turns it on with the hours and numbers the company chooses, each within what the server takes', () => {
    create(policy({ signingEnabled: false }));
    expect(field('leaseHours')).toBeNull();
    expect(root().querySelector<HTMLButtonElement>('[data-testid="offline-save"]')?.disabled).toBe(true);
    tick(root().querySelector<HTMLInputElement>('input[type="checkbox"]'), true);
    write('leaseHours', '200');
    write('taxpayerReserve', '');
    save();
    fixture.detectChanges();
    expect(field('leaseHours')?.getAttribute('aria-invalid')).toBe('true');
    expect(root().querySelector('#offline-taxpayerReserve-help')?.textContent).toContain(`${P}.out_of_range`);
    http.expectNone(`${base}/policy`);

    write('leaseHours', '48');
    write('taxpayerReserve', '30');
    save();
    const request = http.expectOne({ url: `${base}/policy`, method: 'PUT' });
    expect(request.request.body).toEqual({ signingEnabled: true, leaseHours: 48, consumerReserve: 100, taxpayerReserve: 30, paperReserve: 20 });
    request.flush(policy({ leaseHours: 48, taxpayerReserve: 30 }));
    fixture.detectChanges();
    expect(notifications.showSuccess).toHaveBeenCalledWith(`${P}.saved`);
    expect(root().querySelector<HTMLButtonElement>('[data-testid="offline-save"]')?.disabled).toBe(true);
  });

  it('turning it off is never held up by a number that is no longer on screen', () => {
    create(policy());
    write('leaseHours', '');
    tick(root().querySelector<HTMLInputElement>('input[type="checkbox"]'), false);
    save();
    const request = http.expectOne({ url: `${base}/policy`, method: 'PUT' });
    expect(request.request.body).toMatchObject({ signingEnabled: false, leaseHours: 72 });
    request.flush({ message: 'refused' }, { status: 400, statusText: 'Bad Request' });
    // Why it was not taken, and what was typed stays.
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), `${P}.save_failed`);
    expect(root().querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  });

  it('authorises a device only after its code was compared, naming the key that was seen', () => {
    const both = [device(), device({ id: 'd0', status: 'AUTHORIZED', verificationCode: 'AAAA-1111' })];
    create(policy(), both);
    expect(text()).toContain(`${P}.waiting`);
    act('authorize', both);
    expect(dialog()?.querySelector('[data-testid="offline-code"]')?.textContent).toBe('K7QF-2MXD');
    // The till had another device: it is said that it stops being it.
    expect(text(dialog())).toContain(`${P}.replaces`);
    confirm();
    expect(text(dialog())).toContain(`${P}.compared_required`);
    tick(dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), true);
    confirm();
    const request = http.expectOne(`${base}/devices/d1/authorize`);
    expect(request.request.body).toEqual({ fingerprint: 'ab'.repeat(32) });
    request.flush(device({ status: 'AUTHORIZED' }));
    http.expectOne(`${base}/devices`).flush([device({ status: 'AUTHORIZED', authorizedAt: '2026-12-22T15:00:00Z' })]);
    fixture.detectChanges();
    expect(dialog()).toBeNull();
    expect(notifications.showSuccess).toHaveBeenCalledWith(`${P}.done.authorize`, { till: 'pos.terminal_default_name' });
    expect(text()).toContain(`${P}.no_lease`);
  });

  it('calls each till what the till itself is called, never by the id of an unnamed one', () => {
    create(policy(), [device(), device({ id: 'd2', terminalId: 'CAJA-2' }), device({ id: 'd3', terminalId: 'CAJA-3', label: 'Mostrador' })]);
    const named = jest.spyOn(TestBed.inject(TranslateService), 'instant');
    fixture.componentRef.setInput('readonly', true);
    fixture.detectChanges();
    expect(named).toHaveBeenCalledWith('pos.terminal_default_name');
    expect(fixture.componentInstance['nameOf'](device({ terminalId: 'CAJA-2' }))).toBe('CAJA-2');
    expect(fixture.componentInstance['nameOf'](device({ terminalId: 'CAJA-3', label: 'Mostrador' }))).toBe('Mostrador');
  });

  it('withdraws one with a reason, and says until when it can still sign', () => {
    const until = new Date(Date.now() + 40 * HOUR).toISOString();
    // The page was read before the till was handed the key.
    create(policy(), [device({ status: 'AUTHORIZED' })]);
    act('revoke', [device({ status: 'AUTHORIZED', leaseExpiresAt: until, numbersHeld: 118 })]);
    expect(text(dialog())).toContain(`${P}.still_signs`);
    confirm();
    expect(dialog()?.querySelector('#offline-reason-help')?.textContent).toContain(`${P}.reason_required`);
    const reason = dialog()?.querySelector('textarea') as HTMLTextAreaElement;
    reason.value = ' Equipo perdido ';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    confirm();
    const request = http.expectOne(`${base}/devices/d1/revoke`);
    expect(request.request.body).toEqual({ reason: 'Equipo perdido' });
    const revoked = device({ status: 'REVOKED', revokedAt: '2026-12-22T15:00:00Z', revokeReason: 'Equipo perdido', leaseExpiresAt: until, numbersHeld: 118 });
    request.flush(revoked);
    http.expectOne(`${base}/devices`).flush([revoked]);
    fixture.detectChanges();
    // It may still sign: its numbers cannot be given up yet, and the list warns of it.
    expect(root().querySelector('tbody .vx-badge--danger')).not.toBeNull();
    expect(button(`${P}.act.retire`)).toBeUndefined();
  });

  it('gives up the numbers of a device that can no longer sign', () => {
    const spent = [device({ status: 'REVOKED', revokedAt: '2026-12-01T15:00:00Z', leaseExpiresAt: '2026-12-02T15:00:00Z', numbersHeld: 118, canRetireNumbers: true })];
    create(policy(), spent);
    act('retire', spent);
    expect(text(dialog())).toContain(`${P}.retire_consequence`);
    confirm();
    http.expectOne(`${base}/devices/d1/retire-numbers`).flush({}, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), `${P}.act_failed`);
    expect(dialog()).not.toBeNull();
  });

  it('acts on nothing that changed meanwhile: it says so and shows the list as it is', () => {
    create(policy(), [device()]);
    act('authorize', [device({ status: 'REVOKED', revokedAt: '2026-12-22T15:00:00Z' })]);
    expect(dialog()).toBeNull();
    expect(notifications.showWarning).toHaveBeenCalledWith(`${P}.changed`);
    expect(button(`${P}.act.authorize`)).toBeUndefined();
  });

  it('read only, shows it and offers nothing', () => {
    create(policy(), [device()], true);
    expect(root().querySelector('fieldset')?.disabled).toBe(true);
    expect(button(`${P}.act.authorize`)).toBeUndefined();
  });
});
