import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { WorkflowVariable } from '@virtex/shared/types';
import { provideTranslateService } from '@ngx-translate/core';
import { VariablesEditorComponent } from './variables-editor.component';

/** Money is declared, with its currency and with which one is approved; nobody reads it from a name (SD-06). */
describe('VariablesEditorComponent and the money of a process', () => {
  const COST: WorkflowVariable = { name: 'costo', label: 'Costo', type: 'amount', currencyVariable: 'moneda', decisionAmount: true, min: 0 };
  const ADVANCE: WorkflowVariable = { name: 'anticipo', label: 'Anticipo', type: 'amount' };
  const CURRENCY: WorkflowVariable = { name: 'moneda', label: 'Moneda', type: 'currency' };
  const DAYS: WorkflowVariable = { name: 'totalDias', label: 'Total de días', type: 'number', max: 30 };

  let fixture: ComponentFixture<VariablesEditorComponent>;
  const value = signal<WorkflowVariable[]>([]);

  function open(variables: WorkflowVariable[], { decides = true } = {}): HTMLElement {
    TestBed.configureTestingModule({ imports: [VariablesEditorComponent], providers: [provideTranslateService()] });
    fixture = TestBed.createComponent(VariablesEditorComponent);
    fixture.componentInstance.valueChange.subscribe((change) => show(change.value));
    fixture.componentRef.setInput('decides', decides);
    show(variables);
    return fixture.nativeElement as HTMLElement;
  }
  function show(variables: WorkflowVariable[]): void {
    value.set(variables);
    fixture.componentRef.setInput('value', variables);
    fixture.componentRef.setInput('currencies', variables.filter(({ type }) => type === 'currency').map(({ name, label }) => ({ name, label: label ?? name })));
    fixture.detectChanges();
  }
  const card = (page: HTMLElement, index: number) => page.querySelectorAll('li')[index] as HTMLElement;
  const decided = (page: HTMLElement, index: number) => card(page, index).querySelector<HTMLInputElement>('input[aria-describedby$="decision"]');
  const currencyOf = (page: HTMLElement, index: number) => card(page, index).querySelector<HTMLSelectElement>('select[id*="currency"]');

  it('asks an amount for its currency and whether it is the one approved, and a number for neither', () => {
    const page = open([COST, DAYS]);
    expect(decided(page, 0)?.checked).toBe(true);
    expect(currencyOf(page, 0)).not.toBeNull();
    expect(decided(page, 1)).toBeNull();
    expect(currencyOf(page, 1)).toBeNull();
  });

  it('keeps one amount as the one approved: marking another takes the mark from the first', () => {
    const page = open([COST, ADVANCE, CURRENCY]);
    decided(page, 1)?.click();
    expect(value().map(({ name, decisionAmount }) => [name, decisionAmount])).toEqual([['costo', undefined], ['anticipo', true], ['moneda', undefined]]);
  });

  it('does not offer it for the data a step asks for, which arrives with the answer', () => {
    expect(decided(open([ADVANCE], { decides: false }), 0)).toBeNull();
  });

  it('becomes an amount in the only currency the process speaks of, keeping its range', () => {
    open([DAYS, CURRENCY]);
    fixture.componentInstance.setType(0, 'amount');
    expect(value()[0]).toEqual({ ...DAYS, type: 'amount', currencyVariable: 'moneda' });
    fixture.componentInstance.setType(0, 'string');
    expect(value()[0]).toEqual({ name: 'totalDias', label: 'Total de días', type: 'string' });
  });

  it('follows its currency when that is renamed, and shows the one it lost when it is removed', () => {
    const page = open([COST, CURRENCY]);
    fixture.componentInstance.patch(1, { name: 'divisa' });
    expect(value()[0].currencyVariable).toBe('divisa');
    fixture.componentInstance.remove(1);
    expect(currencyOf(page, 0)?.selectedOptions[0].textContent).toBe('divisa');
  });
});
