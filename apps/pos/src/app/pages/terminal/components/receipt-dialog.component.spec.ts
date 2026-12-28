import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { DocumentsService } from '../../../core/documents.service';
import type { PosContext, PosSale } from '../../../core/pos-api.service';
import { TillStore } from '../../../state/till.store';
import { ReceiptDialogComponent } from './receipt-dialog.component';

/**
 * Audit 2026-11-07, INV-02: the sale's confirmation names the comprobante the customer was handed,
 * as the ticket does, so the cashier sees at a glance that the sale is a tax document.
 */
describe('ReceiptDialogComponent', () => {
  const context = signal<PosContext | null>(null);
  const till = { currency: signal('DOP'), context };
  const documents = { printReceipt: jest.fn() };

  /** The labels as the catalogue words them, so the number shows in the rendered text. */
  const catalogue = {
    pos: {
      ticket: {
        document_type: { b02: 'Factura de Consumo', e32: 'Factura de Consumo Electrónica' },
        encf: 'e-NCF: {{number}}',
        fiscal_document: 'Comprobante fiscal',
        fiscal_number: 'N.º fiscal: {{number}}',
        ncf: 'NCF: {{number}}',
        number_label: 'Ticket',
      },
    },
  };

  const sale = (over: Partial<PosSale> = {}): PosSale => ({
    id: 'abcdef12-0000-4000-8000-000000000000',
    terminalId: 'CAJA-1',
    shiftId: 's1',
    cashierId: 'u1',
    items: [],
    subtotal: 100,
    tax: 18,
    total: 118,
    paymentMethod: 'cash',
    customerName: null,
    payments: [{ method: 'cash', amount: 118 }],
    amountTendered: 118,
    changeDue: 0,
    status: 'PAID',
    createdAt: '2026-12-13T14:00:00Z',
    ...over,
  });

  /** The comprobante row: its title and its number line, as the cashier reads them. */
  function render(country: string, value: PosSale) {
    context.set({
      organization: { legalName: 'QA Colmado', taxId: '131-12345-6', country },
      currency: 'DOP',
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
    } as PosContext);
    TestBed.configureTestingModule({
      imports: [ReceiptDialogComponent],
      providers: [
        provideTranslateService(),
        { provide: TillStore, useValue: till },
        { provide: DocumentsService, useValue: documents },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', catalogue);
    translate.use('es');
    const fixture = TestBed.createComponent(ReceiptDialogComponent);
    fixture.componentRef.setInput('sale', value);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector('[data-testid="pos-sale-fiscal-document"]');
    return {
      root,
      title: row?.querySelector('dt')?.textContent?.trim() ?? null,
      number: row?.querySelector('dd')?.textContent?.trim() ?? null,
    };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    jest.clearAllMocks();
  });

  it('a Dominican B02: titled «Factura de Consumo» and numbered by its NCF', () => {
    const shown = render('DO', sale({ fiscalNumber: 'B0200000001', fiscalDocumentType: 'B02' }));
    expect(shown.title).toBe('Factura de Consumo');
    expect(shown.number).toBe('NCF: B0200000001');
  });

  it('an electronic E32, typed only by its stamp: numbered by its e-NCF', () => {
    const shown = render(
      'DO',
      sale({
        fiscalNumber: 'E320000000007',
        fiscalDocumentType: null,
        fiscalStamp: {
          documentType: 'E32',
          status: 'PENDING',
          securityCode: null,
          signedAt: null,
          verificationUrl: null,
          qrDataUri: null,
          contingencyLegend: null,
        },
      }),
    );
    expect(shown.title).toBe('Factura de Consumo Electrónica');
    expect(shown.number).toBe('e-NCF: E320000000007');
  });

  it('elsewhere: a generic title and the market’s number line', () => {
    const shown = render('EC', sale({ fiscalNumber: '001-002-000000123', fiscalDocumentType: '01' }));
    expect(shown.title).toBe('Comprobante fiscal');
    expect(shown.number).toBe('N.º fiscal: 001-002-000000123');
  });

  it('a sale without a comprobante shows no row for one, and still names the ticket', () => {
    const shown = render('EC', sale());
    expect(shown.title).toBeNull();
    expect(shown.root.textContent).toContain('ABCDEF12');
  });
});
