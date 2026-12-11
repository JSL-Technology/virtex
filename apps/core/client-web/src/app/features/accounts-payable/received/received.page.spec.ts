import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { ReceivedPurchaseDocumentsPage } from './received.page';

describe('ReceivedPurchaseDocumentsPage', () => {
  let fixture: ComponentFixture<ReceivedPurchaseDocumentsPage>;
  let httpMock: HttpTestingController;
  const API = environment.apiUrl;

  const rows = [
    { id: 'r1', countryCode: 'DO', issuerTaxId: '130862346', documentNumber: 'E310000000123', documentType: '31', issueDate: '2026-09-05', total: '1180.00', receivedAt: '2026-09-05T14:00:00Z', supplier: { id: 's1', name: 'Suplidor SRL' }, billId: 'b1' },
    { id: 'r2', countryCode: 'DO', issuerTaxId: '101234563', documentNumber: 'E310000000124', documentType: '31', issueDate: '2026-09-06', total: '590.00', receivedAt: '2026-09-06T14:00:00Z', supplier: null, billId: null },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ReceivedPurchaseDocumentsPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(ReceivedPurchaseDocumentsPage);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    httpMock.expectOne(`${API}/accounts-payable/received-documents`).flush(rows);
    fixture.detectChanges();
  });

  afterEach(() => httpMock.verify());

  it('shows the documents still to enter, each with its way into the bill form', () => {
    const component = fixture.componentInstance;
    expect(component.visible().map((row) => row.documentNumber)).toEqual(['E310000000124']);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('E310000000124');
    expect(text).not.toContain('E310000000123');
  });

  it('shows the entered ones too, linked to their bill, when asked', () => {
    const component = fixture.componentInstance;
    component.togglePending();
    fixture.detectChanges();
    expect(component.visible().map((row) => row.id)).toEqual(['r1', 'r2']);
    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="/accounts-payable/b1"]');
    expect(link).not.toBeNull();
  });
});
