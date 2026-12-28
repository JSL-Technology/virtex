import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { WorkflowVariable } from '@virtex/shared/types';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { provideChoices } from '../../../../testing/choices';
import { WorkflowFieldsComponent, fieldProblems } from './workflow-fields.component';

/** An amount is asked for with its currency in sight, and a currency is chosen, not typed (SD-06). */
describe('WorkflowFieldsComponent and money', () => {
  const COST: WorkflowVariable = { name: 'costo', label: 'Costo', type: 'amount', currencyVariable: 'moneda', min: 0, max: 100 };
  const CURRENCY: WorkflowVariable = { name: 'moneda', label: 'Moneda', type: 'currency' };

  function open(inputs: Record<string, unknown>): HTMLElement {
    TestBed.configureTestingModule({
      imports: [WorkflowFieldsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideChoices()],
    });
    jest.spyOn(TestBed.inject(LocaleStore), 'currency').mockReturnValue('DOP');
    const fixture = TestBed.createComponent(WorkflowFieldsComponent);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    for (const request of http.match(({ url }) => url.endsWith('/currencies'))) request.flush([{ code: 'DOP' }, { code: 'USD' }]);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const unit = (page: HTMLElement) => page.querySelector('.wff__unit')?.textContent;

  it('says in which currency the amount goes: the one chosen beside it, or the company’s', () => {
    expect(unit(open({ fields: [COST, CURRENCY], value: { moneda: 'USD' } }))).toBe('USD');
    TestBed.resetTestingModule();
    expect(unit(open({ fields: [COST, CURRENCY], value: {} }))).toBe('DOP');
  });

  it('says the one the process states when the step does not ask for it', () => {
    expect(unit(open({ fields: [COST], value: {}, amounts: { costo: 'EUR' } }))).toBe('EUR');
  });

  it('offers the currencies there are, and asks for them only when one is asked for', () => {
    const codes = [...open({ fields: [CURRENCY], value: { moneda: 'USD' } }).querySelectorAll('option')].map((option) => (option as HTMLOptionElement).value);
    expect(codes).toEqual(['', 'DOP', 'USD']);
    TestBed.resetTestingModule();
    open({ fields: [COST], value: {} });
    TestBed.inject(HttpTestingController).expectNone(({ url }) => url.endsWith('/currencies'));
  });

  it('holds an amount to its range, as it does a number', () => {
    expect(fieldProblems([COST], { costo: 150 })).toEqual({ costo: 'workflow_engine.form.max' });
    expect(fieldProblems([COST], { costo: 'abc' })).toEqual({ costo: 'workflow_engine.form.number' });
    expect(fieldProblems([COST], { costo: 99.5 })).toEqual({});
  });
});
