import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { useCatalogue } from '../../../../../testing/api-errors';
import { SettingsShellService } from '../../shell';
import type { NumberSeriesView } from '@virtex/shared/types';
import { SequenceSettingsPage } from './sequences.page';

/**
 * CG-15 / CG-19: one save for the numbering, said before it is done; CG-17: no «retry» on a 403.
 * ARQ-04: every series of the company, keyed by id, with an editable format previewed exactly as the
 * API will number with it.
 */
describe('SequenceSettingsPage', () => {
  let http: HttpTestingController;
  const dialog = { confirm: jest.fn() };
  const notifications = { showSuccess: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: jest.fn(() => 'No tienes permiso') };
  const rows: NumberSeriesView[] = [
    { id: 's-1', type: 'CUSTOMER_INVOICE', scopeLabel: null, prefix: 'FAC-', pattern: '{prefix}{number:8}', reset: 'NEVER', period: 0, nextNumber: 10, nextFormatted: 'FAC-00000010' },
    { id: 's-2', type: 'QUOTE', scopeLabel: null, prefix: 'COT-', pattern: '{prefix}{number:8}', reset: 'NEVER', period: 0, nextNumber: 3, nextFormatted: 'COT-00000003' },
  ];
  const purchaseOrder: NumberSeriesView = {
    id: 's-3', type: 'PURCHASE_ORDER', scopeLabel: null, prefix: 'PO', pattern: '{prefix}-{year}-{number:6}', reset: 'YEARLY', period: 2031, nextNumber: 42, nextFormatted: 'PO-2031-000042',
  };
  const salesJournal: NumberSeriesView = {
    id: 's-4', type: 'JOURNAL_ENTRY', scopeLabel: 'VEN', prefix: 'VEN', pattern: '{prefix}-{year}-{number:6}', reset: 'YEARLY', period: 2031, nextNumber: 7, nextFormatted: 'VEN-2031-000007',
  };
  const list = (r: { url: string; method: string }) => r.method === 'GET' && r.url.endsWith('/number-series');

  function create() {
    TestBed.configureTestingModule({
      imports: [SequenceSettingsPage, TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        SettingsShellService,
        { provide: DialogService, useValue: dialog },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    useCatalogue({});
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SequenceSettingsPage);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    http.verify();
    jest.clearAllMocks();
  });

  it('saves every changed row at once, after confirming, and tells the shell there is unsaved work', async () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne(list).flush(rows);
    const shell = TestBed.inject(SettingsShellService);

    page.edit(rows[0], { prefix: 'F-' });
    page.edit(rows[1], { nextNumber: 9 });
    expect(shell.dirty()).toBe(true);

    dialog.confirm.mockResolvedValueOnce(true);
    const saving = page.saveAll();
    await Promise.resolve();
    await Promise.resolve();
    const requests = http.match((r) => r.method === 'PATCH');
    expect(requests.map((r) => r.request.url.split('/').pop())).toEqual(['s-1', 's-2']);
    expect(requests.map((r) => r.request.body)).toEqual([{ prefix: 'F-' }, { nextNumber: 9 }]);
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'settings.sequences.confirm_message_gap' }));
    requests[0].flush({ ...rows[0], prefix: 'F-', nextFormatted: 'F-00000010' });
    requests[1].flush({ ...rows[1], nextNumber: 9, nextFormatted: 'COT-00000009' });
    await expect(saving).resolves.toBe(true);
    expect(shell.dirty()).toBe(false);
  });

  it('sends nothing when the confirmation is declined, and keeps the edits', async () => {
    const page = create().componentInstance;
    http.expectOne(list).flush(rows);
    page.edit(rows[0], { prefix: 'F-' });
    dialog.confirm.mockResolvedValueOnce(false);
    await expect(page.saveAll()).resolves.toBe(false);
    http.expectNone((r) => r.method === 'PATCH');
    expect(page.dirty()).toBe(true);
  });

  it('refuses a number that goes back, without asking', async () => {
    const page = create().componentInstance;
    http.expectOne(list).flush(rows);
    page.edit(rows[0], { nextNumber: 2 });
    expect(page.invalid()).toBe(true);
    await expect(page.saveAll()).resolves.toBe(false);
    expect(dialog.confirm).not.toHaveBeenCalled();
  });

  it('offers no «retry» when the server refuses to show the numbering', () => {
    const fixture = create();
    http.expectOne(list).flush({ statusCode: 403 }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.forbidden()).toBe(true);
    expect(element.querySelector('.seq__state--error button')).toBeNull();
  });

  it('is read only without the permission', () => {
    const fixture = create();
    TestBed.inject(SettingsShellService).canEdit.set(false);
    http.expectOne(list).flush(rows);
    fixture.detectChanges();
    const inputs = [...(fixture.nativeElement as HTMLElement).querySelectorAll('input')];
    expect(inputs.length).toBe(6);
    expect(inputs.every((input) => input.disabled)).toBe(true);
    expect((fixture.nativeElement as HTMLElement).querySelector('vx-settings-save-bar')).toBeNull();
  });

  it('previews a new format exactly as the API will number with it, and sends it', async () => {
    const page = create().componentInstance;
    http.expectOne(list).flush([purchaseOrder]);

    page.edit(purchaseOrder, { prefix: 'OC', pattern: ' {prefix}/{year}/{number:4} ' });
    expect(page.preview(purchaseOrder)).toBe('OC/2031/0042');
    expect(page.invalid()).toBe(false);

    dialog.confirm.mockResolvedValueOnce(true);
    const saving = page.saveAll();
    await Promise.resolve();
    await Promise.resolve();
    const [request] = http.match((r) => r.method === 'PATCH');
    expect(request.request.body).toEqual({ prefix: 'OC', pattern: '{prefix}/{year}/{number:4}' });
    request.flush({ ...purchaseOrder, prefix: 'OC', pattern: '{prefix}/{year}/{number:4}', nextFormatted: 'OC/2031/0042' });
    await expect(saving).resolves.toBe(true);
  });

  it('refuses a yearly format without the year, or any format without the number, without asking', async () => {
    const fixture = create();
    const page = fixture.componentInstance;
    http.expectOne(list).flush([purchaseOrder, rows[0]]);

    page.edit(purchaseOrder, { pattern: '{prefix}-{number:6}' });
    fixture.detectChanges();
    expect(page.patternInvalid(purchaseOrder)).toBe(true);
    const input = (fixture.nativeElement as HTMLElement).querySelector('.seq__input--pattern') as HTMLInputElement;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('seq-pattern-error-s-3');
    expect((fixture.nativeElement as HTMLElement).querySelector('#seq-pattern-error-s-3')).not.toBeNull();

    // A series that never restarts may leave the year out, but never the number.
    page.edit(purchaseOrder, { pattern: '{prefix}-{year}-{number:6}' });
    page.edit(rows[0], { pattern: '{prefix}-{year}' });
    expect(page.patternInvalid(rows[0])).toBe(true);
    expect(page.invalid()).toBe(true);
    await expect(page.saveAll()).resolves.toBe(false);
    expect(dialog.confirm).not.toHaveBeenCalled();
  });

  it("names a journal's own series with the journal's code", () => {
    const fixture = create();
    useCatalogue({ 'settings.sequences.type.JOURNAL_ENTRY': 'Asiento contable' });
    http.expectOne(list).flush([salesJournal]);
    fixture.detectChanges();
    expect(fixture.componentInstance.nameOf(salesJournal)).toContain('· VEN');
    expect(((fixture.nativeElement as HTMLElement).querySelector('tbody th') as HTMLElement).textContent).toContain('VEN');
  });
});
