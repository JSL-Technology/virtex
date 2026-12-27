import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/services/auth';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { ReceivedPurchaseDocumentsPage } from './received.page';

describe('ReceivedPurchaseDocumentsPage', () => {
  let fixture: ComponentFixture<ReceivedPurchaseDocumentsPage>;
  let httpMock: HttpTestingController;
  const API = environment.apiUrl;

  const rows = [
    { id: 'r1', countryCode: 'DO', issuerTaxId: '130862346', documentNumber: 'E310000000123', documentType: '31', issueDate: '2026-09-05', total: '1180.00', receivedAt: '2026-09-05T14:00:00Z', supplier: { id: 's1', name: 'Suplidor SRL' }, issuerName: 'Suplidor SRL', billId: 'b1', takesAnswer: true, answer: null },
    { id: 'r2', countryCode: 'DO', issuerTaxId: '101234563', documentNumber: 'E310000000124', documentType: '31', issueDate: '2026-09-06', total: '590.00', receivedAt: '2026-09-06T14:00:00Z', supplier: null, issuerName: 'Colmado La Fe', billId: null, takesAnswer: true, answer: null },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ReceivedPurchaseDocumentsPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTestCountryPack(),
        { provide: AuthService, useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: () => true } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ReceivedPurchaseDocumentsPage);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    flushList({ pending: 'true' }, [rows[1]]);
  });

  afterEach(() => httpMock.verify());

  /** The request for one page of the list, answered. */
  function flushList(asked: Record<string, string>, items: unknown[], nextCursor: string | null = null) {
    const page = httpMock.expectOne((candidate) => candidate.url === `${API}/accounts-payable/received-documents`);
    const params = page.request.params;
    expect(Object.fromEntries(params.keys().map((key) => [key, params.get(key)]))).toEqual(asked);
    page.flush({ items, nextCursor });
    fixture.detectChanges();
  }
  const element = () => fixture.nativeElement as HTMLElement;
  const more = () => element().querySelector<HTMLButtonElement>('button.doc-more');

  it('shows the documents still to enter, each with its way into the bill form', () => {
    const component = fixture.componentInstance;
    expect(component.visible().map((row) => row.documentNumber)).toEqual(['E310000000124']);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('E310000000124');
    expect(text).not.toContain('E310000000123');
  });

  it('names a supplier not recorded yet as its document does, with its identifier (QA-16)', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Colmado La Fe');
    expect(text).toContain('101234563');
  });

  it('offers to answer each document, and takes a rejected one out of the purchases to enter (QA-16)', () => {
    const component = fixture.componentInstance;
    const answer = {
      receivedId: 'r2', verdict: 'REJECTED' as const, reason: 'Precio distinto', answeredAt: '2026-09-07T14:00:00Z',
      authority: { status: 'ACCEPTED', messages: [], notice: null }, supplier: { status: 'DELIVERED' as const, error: null }, resendable: false,
    };
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('app-received-answer button')).toHaveLength(2);

    component.onAnswered(answer);
    fixture.detectChanges();
    expect(component.visible()).toEqual([]);

    component.togglePending();
    flushList({}, [rows[0], { ...rows[1], answer }]);
    const row = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')[1];
    expect(row.textContent).toContain('accounts_payable.received.refused_not_a_purchase');
    // Neither entered nor answered again.
    expect(row.querySelector('a')).toBeNull();
    expect(row.querySelectorAll('button')).toHaveLength(0);
  });

  it('shows the entered ones too, linked to their bill, when asked', () => {
    const component = fixture.componentInstance;
    component.togglePending();
    flushList({}, rows);
    expect(component.visible().map((row) => row.id)).toEqual(['r1', 'r2']);
    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="/accounts-payable/b1"]');
    expect(link).not.toBeNull();
  });

  // It asked for everything once and got the newest 500: with more than that, the purchases to enter
  // that were older were nowhere, and the page said it had them all.
  it('asks the server for those still to enter, and for the next page of them', () => {
    const component = fixture.componentInstance;
    expect(more()).toBeNull();
    expect(component.count()).toBe(1);

    component['firstRead'].load();
    flushList({ pending: 'true' }, [rows[1]], 'c1');
    // How many there are is not known while there is more to read.
    expect(component.count()).toBeNull();

    more()!.click();
    fixture.detectChanges();
    expect(more()!.disabled).toBe(true);
    expect(element().querySelectorAll('tbody tr')).toHaveLength(1);
    flushList({ pending: 'true', cursor: 'c1' }, [{ ...rows[1], id: 'r3', documentNumber: 'E310000000007' }]);
    expect(component.visible().map((row) => row.id)).toEqual(['r2', 'r3']);
    expect(more()).toBeNull();
  });

  it('keeps what it shows when the next page cannot be read, and lets it be asked again', () => {
    fixture.componentInstance['firstRead'].load();
    flushList({ pending: 'true' }, [rows[1]], 'c1');
    more()!.click();
    httpMock.expectOne((candidate) => candidate.params.get('cursor') === 'c1').flush({}, { status: 503, statusText: 'Service Unavailable' });
    fixture.detectChanges();
    expect(element().querySelectorAll('tbody tr')).toHaveLength(1);
    expect(more()!.disabled).toBe(false);
  });

  it('drops the answer to a filter that was changed while it was being read', () => {
    const component = fixture.componentInstance;
    component.togglePending();
    const slow = httpMock.expectOne((candidate) => candidate.url.endsWith('/received-documents'));
    component.togglePending();
    expect(slow.cancelled).toBe(true);
    flushList({ pending: 'true' }, [rows[1]]);
    expect(component.visible().map((row) => row.id)).toEqual(['r2']);
  });

  it('reads on when the last one shown is rejected and there are more to enter', () => {
    const component = fixture.componentInstance;
    component['firstRead'].load();
    flushList({ pending: 'true' }, [rows[1]], 'c1');
    component.onAnswered({
      receivedId: 'r2', verdict: 'REJECTED', reason: 'Precio distinto', answeredAt: '2026-09-07T14:00:00Z',
      authority: { status: 'ACCEPTED', messages: [], notice: null }, supplier: { status: 'DELIVERED', error: null }, resendable: false,
    });
    flushList({ pending: 'true' }, [{ ...rows[1], id: 'r3' }]);
    expect(component.visible().map((row) => row.id)).toEqual(['r3']);
  });
});
