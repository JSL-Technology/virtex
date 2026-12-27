import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { Contingency, ContingencyOverview, PaperDocument, PaperDocumentPage } from '../../data/fiscal-contingency.service';
import { answered } from '../../../../../testing/consequences';
import { ContingencyCardComponent } from './contingency-card.component';

/**
 * R-03: the server refused every paper document outside a declared contingency and told the person
 * to record it, and no screen did. The card records it and its end, says what it covers and until
 * when, and replaces what was issued on paper with electronic documents.
 */
describe('ContingencyCardComponent', () => {
  let fixture: ComponentFixture<ContingencyCardComponent>;
  let http: HttpTestingController;
  let permissions: string[];
  const notifications = { showSuccess: jest.fn(), showWarning: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
  const prompts: Array<string | null> = [];
  const dialogs = { confirm: jest.fn(async () => true), prompt: jest.fn(async () => prompts.shift() ?? null) };
  const base = `${environment.apiUrl}/einvoicing/contingencies`;
  const NOW = new Date('2026-12-22T14:00:00Z');

  const north = { id: 'b1', code: 'SUC-1', name: 'Norte' };
  const south = { id: 'b2', code: 'SUC-2', name: 'Sur' };
  const regime = { authority: 'DGII', termDays: 15, replacementDays: 30, issuesElectronically: true, branches: [north, south] };
  const open: Contingency = {
    id: 'c1', scope: 'TOTAL', branches: [], reason: 'Avería del proveedor de firma', authorityReference: 'OFV-1',
    startedAt: '2026-12-20T12:00:00Z', endedAt: null, endNote: null, expiresAt: '2027-01-04T12:00:00Z', exceeded: false, replacementDeadline: null,
    documents: 3, pending: 3, inProcess: 0, attention: 0, replaced: 0,
  };
  const past: Contingency = { ...open, endedAt: '2026-12-21T12:00:00Z', replacementDeadline: '2027-01-20T12:00:00Z' };
  const paper: PaperDocument = {
    contingencyId: 'c1', kind: 'POS_SALE', invoiceId: null, posSaleId: 'ps1', posSaleReturnId: null, vendorBillId: null,
    fiscalNumber: 'B0200000007', documentType: 'B02', electronicType: 'E32', issuedOn: '2026-12-20', party: null, total: 118, currencyCode: 'DOP',
    state: 'PENDING', deadline: past.replacementDeadline, overdue: false, replacement: null,
  };
  const pageOf = (items: PaperDocument[], counts: Partial<PaperDocumentPage['counts']> = {}): PaperDocumentPage => ({
    items, counts: { PENDING: 0, IN_PROCESS: 0, ATTENTION: 0, REPLACED: 0, ...counts },
  });

  const root = () => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = () => `${root().textContent} ${dialog()?.textContent ?? ''}`.replace(/\s+/g, ' ');
  const buttons = (key: string) =>
    [...root().querySelectorAll('button'), ...(dialog()?.querySelectorAll('button') ?? [])].filter((button) => button.textContent?.trim() === key);
  const press = (key: string) => {
    buttons(key)[0].click();
    fixture.detectChanges();
  };
  const settle = async () => {
    await fixture.whenStable();
    await answered();
    fixture.detectChanges();
  };
  const overview = (contingencies: Contingency[], rules: ContingencyOverview['regime'] = regime) => {
    http.expectOne((request) => request.url === base && request.method === 'GET').flush({ regime: rules, contingencies });
    fixture.detectChanges();
  };
  const documents = (page: PaperDocumentPage): TestRequest => {
    const request = http.expectOne((candidate) => candidate.url === `${base}/documents`);
    request.flush(page);
    fixture.detectChanges();
    return request;
  };
  const create = (contingencies: Contingency[], rules?: ContingencyOverview['regime']) => {
    fixture = TestBed.createComponent(ContingencyCardComponent);
    fixture.detectChanges();
    overview(contingencies, rules);
  };
  const write = (selector: string, value: string) => {
    const field = dialog()?.querySelector<HTMLInputElement>(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  beforeEach(async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval', 'requestAnimationFrame'] });
    permissions = ['settings:edit_company', 'invoices:create', 'invoices:view'];
    prompts.length = 0;
    [...Object.values(notifications), dialogs.confirm, dialogs.prompt].forEach((mock) => mock.mockClear());
    dialogs.confirm.mockResolvedValue(true);
    await TestBed.configureTestingModule({
      imports: [ContingencyCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialogs },
        {
          provide: AuthService,
          useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: (asked: string[]) => asked.every((one) => permissions.includes(one)) },
        },
      ],
    }).compileComponents();
    TestBed.inject(LocaleStore).setTenantContext({ timezone: 'America/Santo_Domingo' } as never);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    jest.useRealTimers();
  });

  describe('where it applies', () => {
    it('shows nothing in a market with no such regime, nor to a company that issues nothing electronic', () => {
      create([], null);
      expect(root().querySelector('section')).toBeNull();
      create([], { ...regime, issuesElectronically: false });
      expect(root().querySelector('section')).toBeNull();
    });

    it('shows nothing to someone who may not read it, and asks the server for nothing', () => {
      permissions = ['settings:edit_company'];
      fixture = TestBed.createComponent(ContingencyCardComponent);
      fixture.detectChanges();
      http.expectNone(base);
      expect(root().querySelector('section')).toBeNull();
    });

    it('is read by whoever may see it, and recorded only by whoever may edit the company', () => {
      permissions = ['invoices:view'];
      create([]);
      expect(text()).toContain('settings.fiscal.contingency.none_open');
      expect(buttons('settings.fiscal.contingency.declare')).toHaveLength(0);
    });
  });

  describe('recording one', () => {
    it('records it for some branches, at the time the company declared it', () => {
      create([]);
      const changed = jest.fn();
      fixture.componentInstance.changed.subscribe(changed);
      press('settings.fiscal.contingency.declare');
      // It says that this is not the declaration itself.
      expect(dialog()?.querySelector('[role="note"]')?.textContent).toContain('settings.fiscal.contingency.declare_note');

      const partial = dialog()?.querySelector<HTMLInputElement>('input[value="PARTIAL"]') as HTMLInputElement;
      partial.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      press('settings.fiscal.contingency.declare');
      const declaring = () => http.match((request) => request.url === base && request.method === 'POST');
      const send = () => {
        const confirm = [...(dialog()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'settings.fiscal.contingency.declare');
        confirm?.click();
        fixture.detectChanges();
      };
      send();
      expect(text()).toContain('settings.fiscal.contingency.branches_required');
      expect(text()).toContain('settings.fiscal.contingency.reason_required');
      expect(declaring()).toHaveLength(0);

      const southBox = dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1] as HTMLInputElement;
      southBox.dispatchEvent(new Event('change'));
      write('#contingency-reason', ' Sin energía eléctrica ');
      write('#contingency-reference', 'OFV-2026-77');
      // Later than now, and then nine in the morning in Santo Domingo.
      write('input[type="time"]', '23:59');
      send();
      expect(text()).toContain('settings.fiscal.contingency.moment_invalid');
      expect(declaring()).toHaveLength(0);
      write('input[type="time"]', '09:00');
      send();

      const [request] = declaring();
      expect(request.request.body).toEqual({
        scope: 'PARTIAL', branchIds: ['b2'], reason: 'Sin energía eléctrica', authorityReference: 'OFV-2026-77', startedAt: '2026-12-22T13:00:00.000Z',
      });
      request.flush({ ...open, scope: 'PARTIAL', branches: [south], documents: 0, pending: 0 });
      overview([{ ...open, scope: 'PARTIAL', branches: [south], documents: 0, pending: 0 }]);
      expect(notifications.showSuccess).toHaveBeenCalledWith('settings.fiscal.contingency.declared', { date: expect.any(String) });
      expect(changed).toHaveBeenCalledTimes(1);
      expect(dialog()).toBeNull();
      expect(text()).toContain('SUC-2 · Sur');
    });

    it('asks a company without branches nothing about them', () => {
      create([], { ...regime, branches: [] });
      press('settings.fiscal.contingency.declare');
      expect(dialog()?.querySelector('input[type="radio"]')).toBeNull();
      write('#contingency-reason', 'Avería');
      [...(dialog()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'settings.fiscal.contingency.declare')?.click();
      const request = http.expectOne((candidate) => candidate.method === 'POST');
      expect(request.request.body).toEqual({ scope: 'TOTAL', reason: 'Avería', startedAt: NOW.toISOString() });
      request.flush('', { status: 409, statusText: 'Conflict' });
      fixture.detectChanges();
      // The answer is said and what was typed stays there to be corrected.
      expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), 'settings.fiscal.contingency.declare_failed');
      expect(dialog()).not.toBeNull();
    });
  });

  describe('the one in course', () => {
    it('says until when it covers paper documents, and offers another only once it ends', () => {
      create([open]);
      expect(text()).toContain('settings.fiscal.contingency.badge_open');
      expect(text()).toContain('settings.fiscal.contingency.paper_until');
      expect(text()).toContain('Avería del proveedor de firma');
      expect(buttons('settings.fiscal.contingency.declare')).toHaveLength(0);
    });

    it('warns, as the first thing, that its term is over', () => {
      create([{ ...open, exceeded: true }]);
      expect(text()).toContain('settings.fiscal.contingency.badge_exceeded');
      expect(root().querySelector('[role="alert"]')?.textContent).toContain('settings.fiscal.contingency.exceeded');
    });

    it('records its end and goes on to what has to be replaced', () => {
      create([open]);
      press('settings.fiscal.contingency.end');
      expect(text()).toContain('settings.fiscal.contingency.end_consequence');
      const confirm = () => [...(dialog()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === 'settings.fiscal.contingency.end')?.click();
      write('.vx-date-field__input', '2026-12-19');
      confirm();
      fixture.detectChanges();
      expect(text()).toContain('settings.fiscal.contingency.ended_too_early');
      write('.vx-date-field__input', '2026-12-21');
      write('#contingency-end-note', 'Restablecido');
      confirm();
      const request = http.expectOne(`${base}/c1/end`);
      expect(request.request.body).toEqual({ endedAt: '2026-12-21T14:00:00.000Z', note: 'Restablecido' });
      request.flush(past);
      // What was issued on paper is on screen already, with the list of declarations being read.
      fixture.detectChanges();
      overview([past]);
      documents(pageOf([paper], { PENDING: 3 }));
      expect(notifications.showSuccess).toHaveBeenCalledWith('settings.fiscal.contingency.ended', { date: expect.any(String) });
      expect(text()).toContain('B0200000007');
    });

    it('lists what was issued on paper, to be replaced only once it ends', () => {
      create([open]);
      press('settings.fiscal.contingency.view_documents');
      documents(pageOf([paper], { PENDING: 3 }));
      expect(text()).toContain('settings.fiscal.contingency.replace_after_end');
      expect(buttons('settings.fiscal.contingency.replace')).toHaveLength(0);
    });
  });

  describe('replacing what was issued on paper', () => {
    it('opens on the oldest one that still owes something, and on what needs attention', () => {
      const newer = { ...past, id: 'c2', startedAt: '2026-12-21T13:00:00Z' };
      create([{ ...newer, pending: 1 }, { ...past, pending: 1, attention: 1, replaced: 1 }]);
      const asked = documents(pageOf([], { ATTENTION: 1, PENDING: 1, REPLACED: 1 }));
      expect(asked.request.params.get('contingencyId')).toBe('c1');
      expect(asked.request.params.get('state')).toBe('ATTENTION');
    });

    it('says when they are all done, and when the term to do it is over', () => {
      create([
        { ...past, id: 'done', pending: 0, replaced: 3 },
        { ...past, id: 'late', replacementDeadline: '2026-12-22T00:00:00Z', pending: 0, inProcess: 3 },
      ]);
      const rows = [...root().querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');
      expect(rows[0]).toContain('settings.fiscal.contingency.complete');
      expect(rows[1]).toContain('settings.fiscal.contingency.overdue');
    });

    it('replaces one once it was asked, naming only the document it is', async () => {
      create([{ ...past, documents: 1, pending: 1 }]);
      documents(pageOf([paper], { PENDING: 1 }));
      expect(buttons('settings.fiscal.contingency.replace_all')).toHaveLength(0);
      press('settings.fiscal.contingency.replace');
      await settle();
      expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'consequences.replace_paper_document.title' }));
      const request = http.expectOne(`${base}/replacements`);
      expect(request.request.body).toEqual({ posSaleId: 'ps1' });
      // While one is being replaced, nothing else is asked for.
      expect(buttons('settings.fiscal.contingency.replacing')[0].disabled).toBe(true);
      request.flush({ fiscalNumber: 'E320000000001' });
      documents(pageOf([], { IN_PROCESS: 1 }));
      overview([{ ...past, documents: 1, pending: 0, inProcess: 1 }]);
      expect(notifications.showSuccess).toHaveBeenCalledWith('settings.fiscal.contingency.document_replaced', { number: 'B0200000007', replacement: 'E320000000001' });
    });

    it('replaces them all, a batch after another, and says which could not be and why', async () => {
      create([past]);
      documents(pageOf([paper], { PENDING: 3 }));
      press('settings.fiscal.contingency.replace_all');
      await settle();
      expect(dialogs.confirm).toHaveBeenCalledTimes(1);

      const first = http.expectOne(`${base}/c1/replacements`);
      expect(first.request.body).toEqual({ limit: 20 });
      first.flush({
        replaced: [{ number: 'B0200000007', replacement: 'E320000000001' }],
        failed: [{ number: 'B0100000002', messageKey: 'einvoicing.do.buyer_tax_id_required', params: {} }],
        next: '2026-12-20 12:00:00.000001|ps2',
      });
      await settle();
      expect(root().querySelector('progress')?.value).toBe(2);
      const second = http.expectOne(`${base}/c1/replacements`);
      expect(second.request.body).toEqual({ limit: 20, after: '2026-12-20 12:00:00.000001|ps2' });
      second.flush({ replaced: [{ number: 'B0200000009', replacement: 'E320000000002' }], failed: [], next: null });
      await settle();
      documents(pageOf([paper], { PENDING: 1, IN_PROCESS: 2 }));
      overview([{ ...past, pending: 1, inProcess: 2 }]);

      expect(text()).toContain('settings.fiscal.contingency.run_result');
      expect(root().querySelector('.contingency-documents__failures')?.textContent).toContain('B0100000002: einvoicing.do.buyer_tax_id_required');
    });

    it('stops after the batch in course when asked to', async () => {
      create([past]);
      documents(pageOf([paper], { PENDING: 3 }));
      press('settings.fiscal.contingency.replace_all');
      await settle();
      const first = http.expectOne(`${base}/c1/replacements`);
      press('settings.fiscal.contingency.stop');
      first.flush({ replaced: [{ number: 'B0200000007', replacement: 'E320000000001' }], failed: [], next: '2026-12-20 12:00:00.000001|ps2' });
      await settle();
      documents(pageOf([], { PENDING: 2, IN_PROCESS: 1 }));
      overview([past]);
      // No second batch: `http.verify()` would find it.
      expect(text()).toContain('settings.fiscal.contingency.run_result');
    });

    it('asks for no more batches once the page is left', async () => {
      create([past]);
      documents(pageOf([paper], { PENDING: 3 }));
      press('settings.fiscal.contingency.replace_all');
      await settle();
      const first = http.expectOne(`${base}/c1/replacements`);
      fixture.destroy();
      first.flush({ replaced: [], failed: [], next: '2026-12-20 12:00:00.000001|ps2' });
      await new Promise((resolve) => setTimeout(resolve));
      expect(http.match(() => true)).toHaveLength(0);
    });

    it("shows the authority's refusal, and sends a corrected ticket again with what was corrected", async () => {
      const refused: PaperDocument = {
        ...paper,
        state: 'ATTENTION',
        replacement: {
          submissionId: 's1', fiscalNumber: 'E320000000001', status: 'REJECTED', cause: 'REJECTED', notice: null, refusal: [],
          authorityMessages: [{ code: null, text: 'RNC comprador inválido', messageKey: null, params: {} } as never],
        },
      };
      const invoice: PaperDocument = { ...refused, kind: 'INVOICE', invoiceId: 'i1', posSaleId: null, fiscalNumber: 'B0100000002' };
      const unknown: PaperDocument = {
        ...refused, posSaleId: 'ps3', fiscalNumber: 'B0200000010',
        replacement: { ...(refused.replacement as NonNullable<PaperDocument['replacement']>), submissionId: 's3', status: 'UNKNOWN', cause: null, authorityMessages: [] },
      };
      create([{ ...past, pending: 0, attention: 3 }]);
      documents(pageOf([refused, invoice, unknown], { ATTENTION: 3 }));
      expect(text()).toContain('RNC comprador inválido');
      // An invoice is corrected on its own page; one of unknown fate, with the authority's documents.
      expect([...root().querySelectorAll('td.actions-column a')].map((link) => link.getAttribute('href'))).toEqual(['/invoices/i1']);
      expect(buttons('invoices.detail.unreceived.reissue')).toHaveLength(1);
      expect(text()).toContain('settings.fiscal.contingency.review_above');

      prompts.push('RNC corregido en el cliente');
      press('invoices.detail.unreceived.reissue');
      await settle();
      const request = http.expectOne(`${base}/replacements/s1/reissue`);
      expect(request.request.body).toEqual({ reason: 'RNC corregido en el cliente' });
      request.flush({ fiscalNumber: 'E320000000009' });
      documents(pageOf([invoice, unknown], { ATTENTION: 2, IN_PROCESS: 1 }));
      overview([{ ...past, pending: 0, attention: 2, inProcess: 1 }]);
      expect(notifications.showSuccess).toHaveBeenCalledWith('invoices.detail.rejection.reissued', { number: 'E320000000009' });
    });

    it('pages a long list, and says when it could not be read', () => {
      create([{ ...past, documents: 60, pending: 60 }]);
      documents(pageOf([paper], { PENDING: 60 }));
      (root().querySelector('.vx-pager__page:not(.is-current)') as HTMLButtonElement).click();
      const second = http.expectOne((candidate) => candidate.url === `${base}/documents`);
      expect(second.request.params.get('offset')).toBe('25');
      second.flush('', { status: 500, statusText: 'Error' });
      fixture.detectChanges();
      expect(text()).toContain('settings.fiscal.contingency.load_failed');
      press('common.retry');
      documents(pageOf([paper], { PENDING: 60 }));
      expect(text()).toContain('B0200000007');
    });
  });
});
