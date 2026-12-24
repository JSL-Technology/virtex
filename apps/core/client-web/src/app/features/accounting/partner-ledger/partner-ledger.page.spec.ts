import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject, of, throwError } from 'rxjs';
import { PartnerLedgerPage } from './partner-ledger.page';
import { StatementsService, statementLineRoute } from '../data/statements.service';
import { CustomersService } from '../../contacts/data/customers.service';
import { SuppliersService } from '../../contacts/data/suppliers.service';
import { NotificationService } from '../../../core/services/notification';

describe('PartnerLedgerPage', () => {
  const statement = {
    partnerId: 's-1', partnerName: 'Suplidora', currencyCode: 'DOP', currencies: ['DOP', 'USD'], from: '2026-04-01', to: '2026-04-30',
    openingBalance: 12000,
    movements: [{ date: '2026-04-02', kind: 'vendor_debit_note', documentId: 'n-1', reference: 'ND-2026-000001', amount: -1000, balance: 11000 }],
    totals: { increases: 0, decreases: 1000 }, closingBalance: 11000,
  };
  const gap = { currencyCode: 'DOP', subledger: 4000, ledger: 4900, difference: -900 };
  const tieOut = { asOf: '2026-03-31', tied: false, totals: [gap], gaps: [{ ...gap, partyId: 's-1', partyName: 'Suplidora' }] };
  let statementFn: jest.Mock;
  let tieOutFn: jest.Mock;
  let text: () => string;

  function create(inputs: Record<string, string> = {}, answer: Observable<unknown> = of(tieOut)) {
    tieOutFn = jest.fn().mockReturnValue(answer);
    statementFn = jest.fn().mockReturnValue(of(statement));
    TestBed.configureTestingModule({
      imports: [PartnerLedgerPage],
      providers: [
        provideRouter([]),
        { provide: StatementsService, useValue: { statement: statementFn, tieOut: tieOutFn } },
        { provide: CustomersService, useValue: { searchCustomers: () => of([]), getCustomerById: (id: string) => of({ id, companyName: 'Cliente' }) } },
        { provide: SuppliersService, useValue: { searchSuppliers: () => of([]), getSupplierById: (id: string) => of({ id, name: 'Suplidora' }) } },
        { provide: NotificationService, useValue: { httpErrorMessage: () => 'x' } },
      ],
    });
    const fixture = TestBed.createComponent(PartnerLedgerPage);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    text = () => fixture.nativeElement.textContent;
    return fixture.componentInstance;
  }

  it('opens on the partner it was sent to and loads the statement', () => {
    const page = create({ type: 'supplier', partnerId: 's-1' });
    expect(page.kind()).toBe('supplier');
    expect(statementFn).toHaveBeenCalledWith('supplier', 's-1', expect.objectContaining({ currency: null }));
    expect(page.statement()?.closingBalance).toBe(11000);
  });

  it('switching partner type clears the statement', () => {
    const page = create({ type: 'supplier', partnerId: 's-1' });
    page.setKind('customer');
    expect(page.statement()).toBeNull();
    expect(page.partner()).toBeNull();
  });

  it('asks again in another currency', () => {
    const page = create({ type: 'supplier', partnerId: 's-1' });
    page.currency.set('USD');
    page.load();
    expect(statementFn).toHaveBeenLastCalledWith('supplier', 's-1', expect.objectContaining({ currency: 'USD' }));
  });

  it('links each line to its document', () => {
    expect(statementLineRoute('invoice', 'i')).toBe('/invoices/i');
    expect(statementLineRoute('payment_void', 'p')).toBe('/accounts-payable/payments/p');
    expect(statementLineRoute('vendor_debit_note', 'n')).toBe('/accounts-payable/debit-notes/n');
    expect(statementLineRoute('journal_entry', 'e')).toBe('/accounting/journal-entries/e/edit');
    expect(statementLineRoute('receipt', 'r')).toBeNull();
  });

  // Audit 2026-12-21, C-08: whether the subledger agrees with the ledger is asked before any partner.
  it('with no partner, says who does not tie to the ledger on the date the link names', () => {
    const page = create({ type: 'supplier', asOf: '2026-03-31' });
    expect(tieOutFn).toHaveBeenCalledWith('supplier', '2026-03-31');
    expect(page.from()).toBe('2026-01-01');
    expect(text()).toContain('Suplidora');
    expect(text()).toContain('900.00');
    page.setPartner('s-1');
    expect(page.tieOut()).toBeNull();
    expect(statementFn).toHaveBeenCalledWith('supplier', 's-1', expect.anything());
  });

  it('a reader of some branches only is not shown an error for a total they may not see', () => {
    const page = create({}, throwError(() => new HttpErrorResponse({ status: 403 })));
    expect(page.error()).toBeNull();
    expect(page.loading()).toBe(false);
  });

  it('an answer that arrives late does not land over what was asked after it', () => {
    const late = new Subject<unknown>();
    const page = create({}, late);
    page.setPartner('c-1');
    late.next(tieOut);
    expect(page.tieOut()).toBeNull();
    expect(page.statement()?.closingBalance).toBe(11000);
  });
});
