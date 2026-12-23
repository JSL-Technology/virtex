import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { InvoiceToolbarComponent } from './invoice-toolbar.component';

describe('«Registrar cobro» in the invoice bar (QA-20)', () => {
  const collect = (inputs: Partial<InvoiceToolbarComponent>) => {
    TestBed.configureTestingModule({ imports: [InvoiceToolbarComponent], providers: [provideRouter([]), provideTranslateService()] });
    const fixture = TestBed.createComponent(InvoiceToolbarComponent);
    for (const [name, value] of Object.entries({ canCollect: true, ...inputs })) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')];
    return buttons.find((button) => button.textContent?.includes('invoices.invoice_toolbar.collect'));
  };

  it('is the main action of an invoice that is owed', () => {
    expect(collect({})?.classList).toContain('tool-btn--primary');
  });

  it('stays, without being the main one, while the document has no fiscal validity: correcting it comes first', () => {
    const button = collect({ collectIsMain: false });
    expect(button).toBeDefined();
    expect(button?.classList).not.toContain('tool-btn--primary');
  });

  it('the invoice says which of the two it is', () => {
    const page = readFileSync(join(__dirname, '..', '..', 'detail', 'detail.page.html'), 'utf8');
    expect(page).toContain('[collectIsMain]="!standing().reasonKey"');
  });
});
