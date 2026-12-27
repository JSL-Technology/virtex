import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { InvoicesListPage } from './list.page';
import { Invoice, InvoicesService, PaginatedInvoices } from '../../../core/services/invoices';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { notificationMock } from '../../../../testing/service-mocks';
import { NotificationService } from '../../../core/services/notification';

/**
 * The list asks the SERVER to filter and paginate.
 *
 * It used to fetch every invoice of the tenant on every visit and filter in memory, over a table
 * whose only index was its primary key.
 */
describe('InvoicesListPage', () => {
  let component: InvoicesListPage;
  let fixture: ComponentFixture<InvoicesListPage>;
  let invoicesService: { getInvoices: jest.Mock };

  const page = (overrides: Partial<PaginatedInvoices> = {}): PaginatedInvoices => ({
    items: [],
    total: 0,
    page: 1,
    limit: 50,
    pages: 1,
    ...overrides,
  });

  beforeEach(async () => {
    invoicesService = { getInvoices: jest.fn().mockReturnValue(of(page())) };

    await TestBed.configureTestingModule({
      imports: [InvoicesListPage],
      providers: [
        { provide: InvoicesService, useValue: invoicesService },
        { provide: NotificationService, useValue: notificationMock() },
        provideTestCountryPack(),
        provideRouter([]),
      ],
    }).compileComponents();

    // El rótulo del rango se traduce, así que la prueba necesita traducciones: antes afirmaba una
    // cadena en español incrustada en el componente, que era justamente el defecto.
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', {
      // Flat, like the real catalogues: the key IS the property name, dots and all.
      'invoices.list.range': '{{from}}–{{to}} de {{total}}',
      'invoices.list.range_empty': 'Sin facturas',
    });
    translate.use('es');

    fixture = TestBed.createComponent(InvoicesListPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('requests one page rather than the whole table', () => {
    expect(invoicesService.getInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 50 }),
    );
  });

  it('sends the search term to the server instead of filtering in memory', () => {
    component.searchTerm.set('FAC-0001');
    component.applyFilters();

    expect(invoicesService.getInvoices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'FAC-0001', page: 1 }),
    );
  });

  it('sends the status filter to the server', () => {
    component.statusFilter.set('Paid');
    component.applyFilters();

    expect(invoicesService.getInvoices).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'Paid' }),
    );
  });

  it('returns to the first page when a filter changes', () => {
    invoicesService.getInvoices.mockReturnValue(of(page({ total: 200, pages: 4 })));
    component['invoicesRead'].load();
    //  El paginador compartido pide una página CONCRETA, no un desplazamiento: sabe a cuál quiere
    //  ir porque puede numerarlas.
    component.goToPage(2);
    expect(component.page()).toBe(2);

    component.searchTerm.set('algo');
    component.applyFilters();
    expect(component.page()).toBe(1);
  });

  it('does not page past the end', () => {
    invoicesService.getInvoices.mockReturnValue(of(page({ total: 10, pages: 1 })));
    component['invoicesRead'].load();

    //  Una sola página: ni la 2 ni la 0 existen, y pedirlas no mueve nada.
    component.goToPage(2);
    expect(component.page()).toBe(1);
    component.goToPage(0);
    expect(component.page()).toBe(1);
  });

  it('describes the range on screen, in the reader\'s language', () => {
    invoicesService.getInvoices.mockReturnValue(
      of(page({ items: new Array(50).fill(null).map((_, i) => ({ id: String(i) })) as never, total: 120, pages: 3 })),
    );
    component['invoicesRead'].load();
    expect(component.rangeLabel()).toBe('1–50 de 120');
  });

  it('says there are none rather than describing an empty range', () => {
    component['invoicesRead'].load();
    expect(component.rangeLabel()).toBe('Sin facturas');
  });

  it('traduce el estado de la fila', () => {
    // The badge printed 'Cobrada' / 'Por cobrar' as literals in the template, and then, once it
    // used keys, kept its OWN five-case map whose default was `invoices.list.status_filter` — the
    // column heading "Estado". Every draft invoice in the register therefore wore a badge reading
    // "Status". One shared table now answers for every screen that shows an invoice status.
    const key = (status: Invoice['status']) => component.standingOf({ status }).key;
    expect(key('Paid')).toBe('invoices.status.paid');
    expect(key('Pending')).toBe('invoices.status.pending');
    expect(key('Void')).toBe('invoices.status.void');
    expect(key('Draft')).toBe('invoices.status.draft');
    expect(key('Partially Paid')).toBe('invoices.status.partially_paid');
    expect(key('Credit Note')).toBe('invoices.status.credit_note');
  });

  it('strikes out what is annulled, and not a credit note, which is a document in force', () => {
    expect(component.isVoid('Void')).toBe(true);
    expect(component.isVoid('Credit Note')).toBe(false);
  });

  describe('a document without fiscal validity (QA-20)', () => {
    // E310000000004 of the QA run: the authority rejected it, and the register still read «Por cobrar».
    const rejected = {
      id: 'inv-4',
      invoiceNumber: 'FAC-4',
      fiscalNumber: 'E310000000004',
      customerName: 'Comercial Alfa SRL',
      status: 'Pending',
      fiscalCause: 'REJECTED',
      total: 11800,
      balance: 11800,
      currencyCode: 'DOP',
      issueDate: '2026-12-18',
      dueDate: '2026-12-18',
    } as unknown as Invoice;

    beforeEach(() => {
      TestBed.inject(TranslateService).setTranslation(
        'es',
        {
          'invoices.status.pending': 'Por cobrar',
          'invoices.status.no_fiscal_validity': 'Sin validez fiscal',
          'invoices.status.no_fiscal_validity_rejected': '{{authority}} lo rechazó: no es un comprobante válido.',
        },
        true,
      );
    });

    it('reads «Sin validez fiscal» in the register, not «Por cobrar», and says why on hover', () => {
      invoicesService.getInvoices.mockReturnValue(of(page({ items: [rejected], total: 1 })));
      component['invoicesRead'].load();
      fixture.detectChanges();
      const badge = (fixture.nativeElement as HTMLElement).querySelector('vx-badge') as HTMLElement;
      expect(badge.textContent?.trim()).toBe('Sin validez fiscal');
      expect(badge.className).toContain('vx-badge--danger');
      expect(badge.getAttribute('title')).toBe('DGII lo rechazó: no es un comprobante válido.');
    });

    it('keeps the status of a document already annulled, and of one the authority holds', () => {
      expect(component.standingOf({ status: 'Void', fiscalCause: 'REJECTED' }).key).toBe('invoices.status.void');
      expect(component.standingOf({ status: 'Pending', fiscalCause: null }).key).toBe('invoices.status.pending');
      expect(component.standingOf({ status: 'Paid', fiscalCause: 'NEVER_DELIVERED' })).toEqual({
        key: 'invoices.status.no_fiscal_validity',
        tone: 'danger',
        reasonKey: 'invoices.status.no_fiscal_validity_never_delivered',
      });
    });

    it('filters on it, and a filter on a stored status asks only for the documents with fiscal validity', () => {
      component.statusFilter.set(component['withoutFiscalValidity']);
      component.applyFilters();
      const asked = invoicesService.getInvoices.mock.lastCall?.[0];
      expect(asked).toEqual(expect.objectContaining({ fiscalValidity: 'none' }));
      expect(asked.status).toBeUndefined();

      component.statusFilter.set('Pending');
      component.applyFilters();
      expect(invoicesService.getInvoices).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'Pending', fiscalValidity: 'valid' }));

      component.statusFilter.set('Void');
      component.applyFilters();
      expect(invoicesService.getInvoices.mock.lastCall?.[0].fiscalValidity).toBeUndefined();
    });
  });

  it('surfaces a load failure instead of showing an empty list', () => {
    invoicesService.getInvoices.mockReturnValue(throwError(() => new Error('boom')));
    component.statusFilter.set('Paid');
    component.applyFilters();

    fixture.detectChanges();

    const screen = fixture.nativeElement as HTMLElement;
    expect(screen.querySelector('vx-error-state')?.textContent).toContain('invoices.list.load_failed');
    expect(screen.querySelector('vx-empty-state')).toBeNull();
  });
});
