import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import catalogue from '../../../../assets/i18n/es.json';
import { AuthService } from '../../../core/auth.service';
import { OfflineSignerService, SigningStatus } from '../../../core/offline-signer.service';
import { ToastService } from '../../../core/toast.service';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';
import { OfflineSigningPanelComponent } from './offline-signing-panel.component';

/** R-05: whether this device may issue electronic documents by itself, and whose move it is when not. */
describe('OfflineSigningPanelComponent', () => {
  const status = signal<SigningStatus>('NONE');
  const signer = {
    status,
    state: signal<unknown>(null),
    problem: signal<{ key: string; params: object } | null>(null),
    authorization: signal<unknown>(null),
    refresh: jest.fn(async () => undefined),
    request: jest.fn(async () => undefined),
  };
  const offline = {
    signsUntil: signal<string | null>(null),
    holding: signal<unknown>(null),
    prepare: jest.fn(async () => undefined),
  };
  const till = { shiftReady: signal(true), errorKey: (_: unknown, fallback: string) => fallback, errorParams: () => ({}) };
  const toast = { error: jest.fn() };
  const canSupervise = signal(true);

  function create() {
    TestBed.configureTestingModule({
      imports: [OfflineSigningPanelComponent],
      providers: [
        provideTranslateService(),
        { provide: OfflineSignerService, useValue: signer },
        { provide: OfflineTillStore, useValue: offline },
        { provide: TillStore, useValue: till },
        { provide: ToastService, useValue: toast },
        { provide: AuthService, useValue: { canSupervise } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    TestBed.inject(LocaleStore).setLanguage('es');
    const fixture = TestBed.createComponent(OfflineSigningPanelComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root, text: () => root.textContent?.replace(/\s+/g, ' ').trim() ?? '' };
  }
  const request = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-testid="pos-signing-request"]');

  beforeEach(() => {
    status.set('NONE');
    signer.state.set(null);
    signer.problem.set(null);
    signer.authorization.set(null);
    offline.signsUntil.set(null);
    offline.holding.set(null);
    canSupervise.set(true);
    till.shiftReady.set(true);
    jest.clearAllMocks();
  });

  it('shows nothing where the company has not turned it on, or until it is known', () => {
    status.set('OFF');
    expect(create().text()).toBe('');
    TestBed.resetTestingModule();
    status.set('UNKNOWN');
    expect(create().text()).toBe('');
    expect(signer.refresh).toHaveBeenCalledWith(true);
  });

  it('lets a supervisor ask for it, and sends a cashier to one', async () => {
    const { root } = create();
    request(root)?.click();
    expect(signer.request).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    canSupervise.set(false);
    const cashier = create();
    expect(request(cashier.root)).toBeNull();
    expect(cashier.text()).toContain('Un supervisor puede solicitarlo');
  });

  it('says why the request failed', async () => {
    signer.request.mockRejectedValueOnce(new Error('refused'));
    const { root } = create();
    request(root)?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toast.error).toHaveBeenCalledWith('pos.signing.request_failed', {});
  });

  it('shows the code the administrator compares, while it waits', () => {
    status.set('PENDING');
    signer.state.set({ device: { verificationCode: 'K7QF-2MXD', requestedAt: '2026-12-22T14:00:00.000Z' } });
    const { root, text } = create();
    expect(root.querySelector('[data-testid="pos-signing-code"]')?.textContent).toBe('K7QF-2MXD');
    expect(text()).toContain('Configuración › Comprobantes fiscales');
    expect(request(root)).toBeNull();
  });

  it('says until when it is ready and what it has left of each document', () => {
    status.set('AUTHORIZED');
    signer.authorization.set({ documentTypes: { consumer: 'E32', taxpayer: 'E31' } });
    offline.signsUntil.set('2026-12-25T14:00:00.000Z');
    const one = (documentType: string, electronic: boolean) => ({ documentType, electronic });
    offline.holding.set({ numbers: [one('E32', true), one('E32', true), one('E31', true), one('B02', false)] });
    const { root, text } = create();
    expect(text()).toContain('Listo para emitir sin conexión hasta el');
    expect(Array.from(root.querySelectorAll('dd')).map((value) => value.textContent)).toEqual(['2', '1']);
  });

  it('authorised but without the key, says what it waits for or what went wrong', () => {
    status.set('AUTHORIZED');
    till.shiftReady.set(false);
    const { fixture, text } = create();
    expect(text()).toContain('al abrir un turno');
    signer.problem.set({ key: 'pos.offline_signing.kit_unusable', params: {} });
    fixture.detectChanges();
    expect(text()).toContain('no pudo usarla');
  });

  it('says why the authorisation was withdrawn, and lets it be asked for again', () => {
    status.set('REVOKED');
    signer.state.set({ device: { revokedAt: '2026-12-22T14:00:00.000Z', revokeReason: 'Equipo perdido' } });
    const { root, text } = create();
    expect(text()).toContain('Motivo: Equipo perdido');
    expect(request(root)).not.toBeNull();
  });
});
