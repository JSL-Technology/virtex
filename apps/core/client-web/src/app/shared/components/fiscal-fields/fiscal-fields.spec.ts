import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormGroup } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { FiscalFieldSpec } from '../../../core/services/country.service';
import { VxFiscalFieldsComponent } from './fiscal-fields.component';
import { answeredFiscalFields, fiscalFieldsFor, fiscalOptionsFor, syncFiscalFieldControls } from './fiscal-field-controls';

const INCOME: FiscalFieldSpec = {
  key: 'tipoIngreso',
  label: 'Tipo de ingreso',
  required: true,
  type: 'select',
  documentLevel: true,
  options: [
    { code: '01', label: 'Ingresos por operaciones (no financieros)' },
    { code: '04', label: 'Ingresos por arrendamientos' },
  ],
};
const RESPONSIBILITIES: FiscalFieldSpec = {
  key: 'responsabilidades',
  label: 'Responsabilidades',
  required: true,
  type: 'select',
  multiple: true,
  options: [{ code: 'O-13', label: 'Gran contribuyente' }, { code: 'O-15', label: 'Autorretenedor' }],
};
const MUNICIPALITY: FiscalFieldSpec = {
  key: 'municipio',
  label: 'Municipio',
  required: false,
  type: 'select',
  options: [
    { code: '320100', label: 'Santo Domingo Este', division: '32' },
    { code: '250700', label: 'Villa González', division: '25' },
  ],
};
const PERSON_ONLY: FiscalFieldSpec = { key: 'curp', label: 'CURP', required: false, type: 'text', pattern: '[A-Z]{4}\\d{6}', appliesTo: ['individual'] };

describe('fiscal field controls', () => {
  const fb = new FormBuilder();

  it('offers a place only within the division of the address, and none before one is chosen (L-7)', () => {
    expect(fiscalOptionsFor(MUNICIPALITY, null, '32').map((option) => option.code)).toEqual(['320100']);
    expect(fiscalOptionsFor(MUNICIPALITY, null, null)).toEqual([]);
    // An option of no division is offered everywhere.
    expect(fiscalOptionsFor(INCOME, null, null).map((option) => option.code)).toEqual(['01', '04']);
  });

  it('clears a place once the address moves to another division, as the server would refuse it', () => {
    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, [MUNICIPALITY], fb, { division: '32' });
    group.get('municipio')?.setValue('320100');
    syncFiscalFieldControls(group, [MUNICIPALITY], fb, { division: '32' });
    expect(group.get('municipio')?.value).toBe('320100');
    syncFiscalFieldControls(group, [MUNICIPALITY], fb, { division: '25' });
    expect(group.get('municipio')?.value).toBe('');
  });

  it('builds one control per field, required where the authority requires it', () => {
    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, [INCOME, RESPONSIBILITIES], fb);
    expect(Object.keys(group.controls)).toEqual(['tipoIngreso', 'responsabilidades']);
    expect(group.valid).toBe(false);
    // A multi-valued field holds a list from the start, so an empty choice is not `['']`.
    expect(group.get('responsabilidades')?.value).toEqual([]);
  });

  it('builds a document’s fields optional: an empty answer declares the company’s', () => {
    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, [INCOME], fb, { required: false });
    expect(group.valid).toBe(true);
  });

  it('drops a field that no longer applies and an answer its list no longer offers', () => {
    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, [INCOME, PERSON_ONLY], fb);
    group.get('tipoIngreso')?.setValue('99');
    syncFiscalFieldControls(group, fiscalFieldsFor([INCOME, PERSON_ONLY], 'company'), fb, { kind: 'company' });
    expect(Object.keys(group.controls)).toEqual(['tipoIngreso']);
    expect(group.get('tipoIngreso')?.value).toBe('');
  });

  it('sends only what was answered', () => {
    expect(answeredFiscalFields({ tipoIngreso: ' 04 ', other: '', list: ['O-13', ''], none: [] })).toEqual({ tipoIngreso: '04', list: ['O-13'] });
  });
});

describe('VxFiscalFieldsComponent', () => {
  it('shows the authority’s code beside its label, and never the product’s own (QA-24)', () => {
    const REGIME: FiscalFieldSpec = {
      key: 'regimenTributario',
      label: 'Régimen de tributación',
      required: false,
      type: 'select',
      hideCodes: true,
      options: [{ code: 'RST_INGRESOS', label: 'RST por ingresos' }],
    };
    TestBed.configureTestingModule({ imports: [VxFiscalFieldsComponent], providers: [provideTranslateService({ lang: 'es' })] });
    const fb = TestBed.inject(FormBuilder);
    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, [INCOME, REGIME], fb);
    const fixture = TestBed.createComponent(VxFiscalFieldsComponent);
    fixture.componentRef.setInput('group', group);
    fixture.componentRef.setInput('fields', [INCOME, REGIME]);
    fixture.componentRef.setInput('defaults', { regimenTributario: 'RST_INGRESOS' });
    fixture.detectChanges();
    const texts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('option')].map((option) => option.textContent?.trim());
    expect(texts).toContain('01 — Ingresos por operaciones (no financieros)');
    expect(texts).toContain('RST por ingresos');
    expect(texts.join(' ')).not.toContain('RST_INGRESOS');
  });

  it('names the company’s answer in the empty option of a document’s field', () => {
    TestBed.configureTestingModule({ imports: [VxFiscalFieldsComponent], providers: [provideTranslateService()] });
    const fixture = TestBed.createComponent(VxFiscalFieldsComponent);
    const group = new FormBuilder().group({});
    syncFiscalFieldControls(group, [INCOME], new FormBuilder(), { required: false });
    fixture.componentRef.setInput('group', group);
    fixture.componentRef.setInput('fields', [INCOME]);
    fixture.componentRef.setInput('optional', true);
    fixture.componentRef.setInput('defaults', { tipoIngreso: '01' });
    fixture.detectChanges();
    const options = Array.from(fixture.nativeElement.querySelectorAll('option') as NodeListOf<HTMLOptionElement>).map((o) => o.textContent?.trim());
    expect(options[0]).toContain('(01 — Ingresos por operaciones (no financieros))');
    expect(options).toContain('04 — Ingresos por arrendamientos');
    // Optional: no required marker.
    expect(fixture.nativeElement.querySelector('label').textContent).not.toContain('*');
  });

  it('a multi-valued field is a list, never a single code', () => {
    TestBed.configureTestingModule({ imports: [VxFiscalFieldsComponent], providers: [provideTranslateService()] });
    const fixture = TestBed.createComponent(VxFiscalFieldsComponent);
    const group = new FormBuilder().group({});
    syncFiscalFieldControls(group, [RESPONSIBILITIES], new FormBuilder());
    fixture.componentRef.setInput('group', group);
    fixture.componentRef.setInput('fields', [RESPONSIBILITIES]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('select').multiple).toBe(true);
  });
});
