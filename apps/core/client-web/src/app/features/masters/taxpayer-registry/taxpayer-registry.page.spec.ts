import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/services/auth';
import { DialogService } from '../../../core/services/dialog.service';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { NotificationService } from '../../../core/services/notification';
import { RegistryOverview, RegistryVersion } from '../data/taxpayer-registries.service';
import { TaxpayerRegistryPage } from './taxpayer-registry.page';

const url = `${environment.apiUrl}/taxpayer-registries`;

const version = (over: Partial<RegistryVersion> = {}): RegistryVersion => ({
  id: 7, status: 'QUARANTINED', publishedOn: '2026-12-22', fileName: 'QA.zip', fileBytes: 10, fileSha256: 'abc', rowCount: 800, companyCount: 500, activeCount: 700,
  exceptionCount: 2, doubtfulCount: 1, correctedCount: 3, added: 1, removed: 40, statusChanged: 1, nameChanged: 0,
  report: { transitions: [{ from: 'ACTIVE', to: 'SUSPENDED', count: 1 }], examples: { status_changed: [{ taxId: '199000013', name: 'QA-UNO', from: 'ACTIVE', to: 'SUSPENDED' }] } },
  warnings: [{ code: 'removed', count: 40, limit: 1 }], rejection: null, restoresId: null, uploadedBy: 'other', uploadedByName: 'QA Otra', uploadedAt: '2026-12-22T10:00:00Z',
  reviewedByName: null, reviewedAt: null, reviewReason: null, activatedAt: null, fileKept: true, ...over,
});

const registry = (over: Partial<RegistryOverview> = {}): RegistryOverview => ({
  countryCode: 'DO', authority: 'DGII', publication: 'Registro QA', publishedAt: 'https://example.test',
  settings: { mode: 'ACTIVE', stopSuspendedIssuer: true, showIndividualNames: false, maxRemovedBp: 10, maxStatusChangedBp: 100, maxNameChangedBp: 100, maxAddedBp: 200, warnAfterDays: 3, alertAfterDays: 8, individualHistoryDays: 400, sourceFileDays: 400 },
  inForce: version({ id: 6, status: 'ACTIVE', warnings: [] }), ageDays: 1, freshness: 'current', moving: null, waiting: [], openCorrections: 0, ...over,
});

/** ADR-0034: whoever runs the platform brings the file, and another person answers for the odd one. */
describe('TaxpayerRegistryPage', () => {
  let fixture: ComponentFixture<TaxpayerRegistryPage>;
  let http: HttpTestingController;
  let mayApprove: boolean;
  const prompt = jest.fn();
  const confirm = jest.fn();
  const notifications = { showHttpError: jest.fn(), showSuccess: jest.fn() };

  const root = () => fixture.nativeElement as HTMLElement;
  const button = (key: string) => [...root().querySelectorAll('button')].find((candidate) => candidate.textContent?.trim().startsWith(key));
  const answerPanels = () => {
    for (const request of http.match((asked) => asked.method === 'GET' && asked.url.startsWith(`${url}/DO/`))) request.flush({ rows: [], page: 1, pageSize: 25, total: 0, hasMore: false });
  };
  const show = (view: RegistryOverview) => {
    fixture = TestBed.createComponent(TaxpayerRegistryPage);
    fixture.detectChanges();
    http.expectOne(url).flush([view]);
    fixture.detectChanges();
    answerPanels();
    fixture.detectChanges();
  };

  beforeEach(() => {
    mayApprove = true;
    jest.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [TaxpayerRegistryPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateService({ lang: 'es' }),
        { provide: AuthService, useValue: { hasPermissions: () => mayApprove, currentUser: signal({ id: 'me' }) } },
        { provide: DialogService, useValue: { prompt, confirm } },
        { provide: ErrorHandlerService, useValue: { keyFor: () => 'errors.generic' } },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('shows why a file waits and lets another person release it, with a reason', async () => {
    show(registry({ waiting: [version()] }));
    expect(root().textContent).toContain('taxpayer_registry.operator.warning.removed');
    prompt.mockResolvedValue('Comparado con la publicación del día');
    button('taxpayer_registry.operator.release')?.click();
    await Promise.resolve();
    const request = http.expectOne(`${url}/DO/versions/7/release`);
    expect(request.request.body).toEqual({ reason: 'Comparado con la publicación del día' });
    request.flush(version({ status: 'RELEASED' }));
    http.expectOne(url).flush([registry()]);
    fixture.detectChanges();
    answerPanels();
    expect(notifications.showSuccess).toHaveBeenCalledWith('taxpayer_registry.operator.released');
  });

  it('never offers whoever sent a file to release it, nor somebody who may not', () => {
    show(registry({ waiting: [version({ uploadedBy: 'me' })] }));
    expect(button('taxpayer_registry.operator.release')).toBeUndefined();
    expect(button('taxpayer_registry.operator.discard')).toBeDefined();
    expect(root().textContent).toContain('taxpayer_registry.operator.needs_another');
    fixture.destroy();

    mayApprove = false;
    show(registry({ waiting: [version()] }));
    expect(button('taxpayer_registry.operator.release')).toBeUndefined();
    expect(root().textContent).toContain('taxpayer_registry.operator.needs_approver');
  });

  it('sends the file as it is and looks again until it has been read', fakeAsync(() => {
    show(registry());
    const picker = root().querySelector('#registry-file') as HTMLInputElement;
    const file = new File(['x'], 'QA.zip');
    Object.defineProperty(picker, 'files', { value: [file] });
    picker.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    button('taxpayer_registry.operator.send')?.click();
    const sent = http.expectOne(`${url}/DO/versions`);
    expect((sent.request.body as FormData).get('file')).toBeTruthy();
    expect((sent.request.body as FormData).has('publishedOn')).toBe(false);
    sent.flush(version({ status: 'RECEIVED' }));

    http.expectOne(url).flush([registry({ moving: version({ status: 'READING' }) })]);
    fixture.detectChanges();
    answerPanels();
    expect(root().textContent).toContain('taxpayer_registry.operator.reading');
    tick(4_000);
    http.expectOne(url).flush([registry()]);
    fixture.detectChanges();
    answerPanels();
    tick(60_000);
    http.expectNone(url);
    discardPeriodicTasks();
  }));

  it('keeps what is being typed in the settings, and asks before showing people’s names', async () => {
    show(registry());
    button('taxpayer_registry.operator.tab.settings')?.click();
    fixture.detectChanges();
    const limit = root().querySelector('#registry-maxRemovedBp') as HTMLInputElement;
    expect(limit.value).toBe('0.1');
    limit.value = '0.25';
    limit.dispatchEvent(new Event('change'));
    // The page read again underneath: the same settings, another object.
    (fixture.componentInstance as unknown as { reload(): void }).reload();
    http.expectOne(url).flush([registry()]);
    fixture.detectChanges();
    answerPanels();
    const names = [...root().querySelectorAll<HTMLInputElement>('app-registry-settings input[type=checkbox]')][1];
    names.checked = true;
    names.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const save = () => root().querySelector('app-registry-settings form')?.dispatchEvent(new Event('submit'));
    save();
    await Promise.resolve();
    http.expectNone(`${url}/DO/settings`);
    save();
    await Promise.resolve();
    const request = http.expectOne(`${url}/DO/settings`);
    expect(request.request.body).toMatchObject({ maxRemovedBp: 25, showIndividualNames: true, alertAfterDays: 8 });
    request.flush(registry());
    http.expectOne(url).flush([registry()]);
    fixture.detectChanges();
    answerPanels();
  });
});
