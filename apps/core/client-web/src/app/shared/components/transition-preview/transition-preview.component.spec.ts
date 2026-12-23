import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { TransitionPreviewComponent } from './transition-preview.component';
import { TransitionPreview } from './transition-preview.model';

/**
 * The dialog that stands between a person and a posting.
 *
 * What it shows has to be exactly what the server said, and what it allows has to follow from it.
 * A preview that renders a blocked transition with an enabled confirm button is worse than no
 * preview: it invites the click it exists to prevent.
 */
describe('TransitionPreviewComponent', () => {
  let fixture: ComponentFixture<TransitionPreviewComponent>;

  const blocked: TransitionPreview = {
    canExecute: false,
    preconditions: [
      //  Keys, not sentences. The API used to send this precondition already translated while
      //  `effects[].titleKey` in the same payload was a key, so one response carried two contracts.
      { code: 'invoices.precondition.draft', status: 'passed', messageKey: 'invoices.precondition.draft' },
      {
        code: 'accounting.period_closed',
        status: 'failed',
        messageKey: 'accounting.period_closed',
        params: { period: '2026-08' },
        remedy: { labelKey: 'remedy.open_period', route: '/accounting/periods' },
      },
    ],
    effects: [],
  };

  const executable: TransitionPreview = {
    canExecute: true,
    preconditions: [
      { code: 'invoices.precondition.draft', status: 'passed', messageKey: 'invoices.precondition.draft' },
    ],
    effects: [
      {
        kind: 'sequence',
        titleKey: 'invoices.effect.fiscal_number',
        value: 'E310000000247',
      },
      {
        kind: 'ledger',
        titleKey: 'invoices.effect.revenue_entry',
        currencyCode: 'DOP',
        lines: [
          { accountCode: '1101', accountName: 'Cuentas por cobrar', debit: 45800, credit: 0 },
          { accountCode: '4101', accountName: 'Ingresos', debit: 0, credit: 38813.56 },
          { accountCode: '2105', accountName: 'ITBIS por pagar', debit: 0, credit: 6986.44 },
        ],
        totalDebit: 45800,
        totalCredit: 45800,
      },
    ],
  };

  async function render(preview: TransitionPreview) {
    await TestBed.configureTestingModule({
      imports: [TransitionPreviewComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(TransitionPreviewComponent);
    fixture.componentRef.setInput('preview', preview);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('muestra las precondiciones fallidas antes que las cumplidas', async () => {
    const el = await render(blocked);
    const checks = [...el.querySelectorAll('.tp__check')];
    expect(checks[0].classList).toContain('tp__check--failed');
  });

  it('un aviso se lee antes que lo cumplido, y no impide confirmar', async () => {
    const el = await render({
      ...executable,
      preconditions: [
        ...executable.preconditions,
        { code: 'taxpayer_not_active', status: 'warning', messageKey: 'taxpayer_registry.notice.suspended', params: { taxId: '199000013' }, remedy: { labelKey: 'remedy.review_customer', route: '/contacts/customers' } },
      ],
    });
    const checks = [...el.querySelectorAll('.tp__check')];
    expect(checks[0].classList).toContain('tp__check--warning');
    expect(checks[0].textContent).toContain('taxpayer_registry.notice.suspended');
    expect(checks[0].querySelector('.tp__remedy')?.getAttribute('href')).toBe('/contacts/customers');
    expect((el.querySelector('.btn-primary') as HTMLButtonElement).disabled).toBe(false);
  });

  it('una precondición bloqueante ofrece a dónde ir a resolverla', async () => {
    const el = await render(blocked);
    const remedy = el.querySelector('.tp__remedy');
    expect(remedy).toBeTruthy();
    expect(remedy?.getAttribute('href')).toBe('/accounting/periods');
  });

  it('no deja confirmar lo que el servidor dijo que no se puede ejecutar', async () => {
    const el = await render(blocked);
    const confirm = el.querySelector('.btn-primary') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
  });

  it('no muestra efectos cuando la transición está bloqueada', async () => {
    // Showing what "would" happen next to a reason it cannot happen reads as if the block were
    // advisory. It is not.
    const el = await render(blocked);
    expect(el.querySelector('.tp__table')).toBeNull();
  });

  it('muestra el asiento con sus líneas de debe y haber', async () => {
    const el = await render(executable);
    const rows = [...el.querySelectorAll('.tp__table tbody tr')];
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('1101');
    expect(rows[0].textContent).toContain('Cuentas por cobrar');
  });

  it('muestra el número fiscal que se consumiría', async () => {
    const el = await render(executable);
    expect(el.textContent).toContain('E310000000247');
  });

  it('deja confirmar cuando el servidor dice que se puede', async () => {
    const el = await render(executable);
    const confirm = el.querySelector('.btn-primary') as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
  });

  it('avisa cuando el asiento no cuadra, en vez de callarlo', async () => {
    // An entry whose sides differ is a bug in the posting, and the user is the last person who
    // should find out afterwards.
    const el = await render({
      ...executable,
      effects: [
        {
          kind: 'ledger',
          titleKey: 'invoices.effect.revenue_entry',
          currencyCode: 'DOP',
          lines: [{ accountCode: '1101', accountName: 'CxC', debit: 100, credit: 0 }],
          totalDebit: 100,
          totalCredit: 90,
        },
      ],
    });
    expect(el.querySelector('.tp__warning')).toBeTruthy();
  });
});
