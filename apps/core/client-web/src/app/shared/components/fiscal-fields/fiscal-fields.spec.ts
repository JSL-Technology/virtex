import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormGroup } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { FiscalFieldSpec } from '../../../core/services/country.service';
import { VxFiscalFieldsComponent } from './fiscal-fields.component';
import { answeredFiscalFields, buyerFieldsBinding, fiscalFieldsFor, fiscalOptionsFor, syncFiscalFieldControls } from './fiscal-field-controls';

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

  /**
   * A field that follows another answer is required, optional or not asked by that answer, as the
   * server binds it (`markets/queries/identity.ts` `bindingOf`): Brazil's Inscrição Estadual is
   * required of a contribuinte, not asked of an isento and free for a não contribuinte (L-8b3d).
   */
  it('binds a field that follows another answer as that answer requires', () => {
    const STANDING: FiscalFieldSpec = {
      key: 'indicadorIE',
      label: 'Indicador da IE',
      required: true,
      requiredOf: 'identified',
      type: 'select',
      options: [{ code: '1', label: 'Contribuinte' }, { code: '2', label: 'Isento' }, { code: '9', label: 'Não contribuinte' }],
    };
    const REGISTRATION: FiscalFieldSpec = {
      key: 'inscricaoEstadual',
      label: 'Inscrição Estadual',
      required: false,
      type: 'text',
      dependsOn: { key: 'indicadorIE', requiredFor: ['1'], refusedFor: ['2'] },
    };
    const bound = (answers: Record<string, unknown>) =>
      buyerFieldsBinding([STANDING, REGISTRATION], { kind: 'company', identified: true, answers }).map((field) => `${field.key}:${field.required}`);

    expect(bound({})).toEqual(['indicadorIE:true', 'inscricaoEstadual:false']);
    expect(bound({ indicadorIE: '1' })).toEqual(['indicadorIE:true', 'inscricaoEstadual:true']);
    expect(bound({ indicadorIE: ' 1 ' })).toEqual(['indicadorIE:true', 'inscricaoEstadual:true']);
    expect(bound({ indicadorIE: '2' })).toEqual(['indicadorIE:true']);
    expect(bound({ indicadorIE: '9' })).toEqual(['indicadorIE:true', 'inscricaoEstadual:false']);
    // Without a tax ID the standing is not required, and the field that follows it is not either.
    expect(buyerFieldsBinding([STANDING, REGISTRATION], { kind: null, identified: false }).map((field) => field.required)).toEqual([false, false]);
  });

  // Colombia's «No aplica – Otros» is stated when none of the other responsibilities applies: the
  // form refuses it beside another one, as the server does (`not_combinable`), before it is sent.
  it('refuses an option that stands alone chosen beside another one', () => {
    const fb = new FormBuilder();
    const group: FormGroup = fb.group({});
    const alone: FiscalFieldSpec = { ...RESPONSIBILITIES, options: [...(RESPONSIBILITIES.options ?? []), { code: 'R-99-PN', label: 'No aplica – Otros', exclusive: true }] };
    syncFiscalFieldControls(group, [alone], fb);
    const control = group.get('responsabilidades')!;

    control.setValue(['O-13', 'O-15']);
    expect(control.errors).toBeNull();
    control.setValue(['R-99-PN']);
    expect(control.errors).toBeNull();
    control.setValue(['O-13', 'R-99-PN']);
    expect(control.errors).toEqual({ not_combinable: true });

    // A field none of whose options stands alone carries no such rule.
    const plain: FormGroup = fb.group({});
    syncFiscalFieldControls(plain, [RESPONSIBILITIES], fb);
    plain.get('responsabilidades')!.setValue(['O-13', 'O-15']);
    expect(plain.get('responsabilidades')!.errors).toBeNull();
  });

  // Mexico's use of the CFDI follows the receiver's regime (c_UsoCFDI, CFDI40161): the form offers
  // only the uses the regime admits, and clears one the new regime no longer does.
  it('offers only the options another answer leaves, and clears one it no longer offers', () => {
    const REGIME: FiscalFieldSpec = {
      key: 'regimenFiscal',
      label: 'Régimen',
      required: true,
      type: 'select',
      options: [{ code: '601', label: 'General' }, { code: '616', label: 'Sin obligaciones' }],
    };
    const USE: FiscalFieldSpec = {
      key: 'usoCfdi',
      label: 'Uso',
      required: true,
      type: 'select',
      options: [
        { code: 'G03', label: 'Gastos en general', onlyWith: { key: 'regimenFiscal', codes: ['601'] } },
        { code: 'S01', label: 'Sin efectos fiscales', onlyWith: { key: 'regimenFiscal', codes: ['601', '616'] } },
      ],
    };
    const uses = (answers: Record<string, unknown>) =>
      buyerFieldsBinding([REGIME, USE], { kind: 'company', identified: true, answers })[1].options?.map((option) => option.code);
    expect(uses({})).toEqual(['G03', 'S01']);
    expect(uses({ regimenFiscal: '601' })).toEqual(['G03', 'S01']);
    expect(uses({ regimenFiscal: '616' })).toEqual(['S01']);

    const group: FormGroup = fb.group({});
    syncFiscalFieldControls(group, buyerFieldsBinding([REGIME, USE], { kind: 'company', identified: true, answers: { regimenFiscal: '601' } }), fb);
    group.get('usoCfdi')!.setValue('G03');
    syncFiscalFieldControls(group, buyerFieldsBinding([REGIME, USE], { kind: 'company', identified: true, answers: { regimenFiscal: '616' } }), fb);
    expect(group.get('usoCfdi')!.value).toBe('');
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

  it('says why a choice that combines an option standing alone is refused', () => {
    TestBed.configureTestingModule({ imports: [VxFiscalFieldsComponent], providers: [provideTranslateService()] });
    const fixture = TestBed.createComponent(VxFiscalFieldsComponent);
    const fb = new FormBuilder();
    const group: FormGroup = fb.group({});
    const alone: FiscalFieldSpec = { ...RESPONSIBILITIES, options: [...(RESPONSIBILITIES.options ?? []), { code: 'R-99-PN', label: 'No aplica – Otros', exclusive: true }] };
    syncFiscalFieldControls(group, [alone], fb);
    fixture.componentRef.setInput('group', group);
    fixture.componentRef.setInput('fields', [alone]);
    const control = group.get('responsabilidades')!;
    control.setValue(['O-13', 'R-99-PN']);
    control.markAsTouched();
    fixture.detectChanges();
    // The message key, untranslated under an empty catalogue: the reason, not «malformed».
    expect(fixture.nativeElement.textContent).toContain('fiscal.fields.not_combinable');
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
