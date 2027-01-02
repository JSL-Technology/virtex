import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormGroup } from '@angular/forms';
import { Subject, of } from 'rxjs';
import type { PublicAddressModel } from '@virtex/shared/types';
import {
  BR_ADDRESS_MODEL,
  DO_ADDRESS_MODEL,
  ES_ADDRESS_MODEL,
  TestAddressModelService,
  provideTestAddressModels,
} from '../../../core/api/address-model.service.testing';
import type { AddressModelService } from '../../../core/api/address-model.service';
import {
  addressLineLabel,
  addressModelsOf,
  applyAddressModel,
  bindAddressLines,
  postalCodeShape,
  structuredAddressControls,
} from './address-lines';

const form = (values: Record<string, string> = {}): FormGroup => {
  const group = new FormBuilder().group({
    address: [''],
    city: [''],
    state: [''],
    postalCode: [''],
    ...structuredAddressControls(),
  });
  group.patchValue(values);
  return group;
};

const errors = (group: FormGroup): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(group.controls)
      .filter(([, control]) => control.errors)
      .map(([name, control]) => [name, Object.keys(control.errors ?? {})]),
  );

/** The lines of a form, by the country's model (F-53a). */
describe('address lines', () => {
  it('asks of a Brazilian company what its NF-e cannot go without, and names the município by its code', () => {
    const group = form();
    applyAddressModel(group, BR_ADDRESS_MODEL, 'company');
    expect(errors(group)).toEqual({
      address: ['required'],
      addressNumber: ['required'],
      addressDistrict: ['required'],
      localityCode: ['required'],
      state: ['required'],
      postalCode: ['required'],
    });
    // The city is the catalogue's name of the município, never typed; the complement is optional.
    group.patchValue({
      address: 'x'.repeat(61),
      addressNumber: '1000',
      addressDistrict: 'Bela Vista',
      localityCode: '3550308',
      state: 'SP',
      postalCode: '01310100',
    });
    expect(errors(group)).toEqual({ address: ['maxlength'] });
  });

  it('asks nothing of a customer’s address, and bounds what it states', () => {
    const group = form();
    applyAddressModel(group, BR_ADDRESS_MODEL, 'party');
    expect(errors(group)).toEqual({});
    group.patchValue({ addressDistrict: 'x'.repeat(61), postalCode: '0131' });
    expect(errors(group)).toEqual({
      addressDistrict: ['maxlength'],
      postalCode: ['pattern'],
    });
  });

  it('empties the lines a country does not have when the address moves to it, as a change the form sends', () => {
    const group = form({
      addressNumber: '1000',
      addressDistrict: 'Bela Vista',
      localityCode: '3550308',
      city: 'São Paulo',
      state: 'SP',
    });
    applyAddressModel(group, DO_ADDRESS_MODEL, 'party');
    expect(group.getRawValue()).toMatchObject({
      addressNumber: '',
      addressComplement: '',
      addressDistrict: '',
      localityCode: '',
      state: '',
      city: 'São Paulo',
    });
    for (const name of [
      'addressNumber',
      'addressDistrict',
      'localityCode',
      'state',
    ])
      expect(group.get(name)?.dirty).toBe(true);
    // A Dominican company types its city and chooses its province by the DGII's code.
    applyAddressModel(group, DO_ADDRESS_MODEL, 'company');
    group.patchValue({ city: '' });
    expect(errors(group)).toEqual({
      address: ['required'],
      city: ['required'],
      state: ['required'],
    });
  });

  it('writes an address freely where the product is not sold', () => {
    const group = form({ state: 'Madrid', postalCode: 'anything' });
    applyAddressModel(group, ES_ADDRESS_MODEL, 'company');
    expect(errors(group)).toEqual({});
    expect(group.get('state')?.value).toBe('Madrid');
  });

  it('checks the postal code as the server does: trimmed and in capitals', () => {
    const shape = postalCodeShape('^[A-Z]\\d[A-Z] \\d[A-Z]\\d$');
    expect(shape(new FormBuilder().control(' k1a 0b1 '))).toBeNull();
    expect(shape(new FormBuilder().control(''))).toBeNull();
    expect(shape(new FormBuilder().control('K1A'))).toEqual({
      pattern: { requiredPattern: '^[A-Z]\\d[A-Z] \\d[A-Z]\\d$' },
    });
  });

  it('names a line by its catalogue key, or by the authority’s own word', () => {
    const translate = (key: string) => `«${key}»`;
    expect(
      addressLineLabel(
        { label: 'Bairro', labelKey: 'fiscal.labels.district' },
        translate,
      ),
    ).toBe('«fiscal.labels.district»');
    expect(addressLineLabel({ label: 'CEP', labelKey: null }, translate)).toBe(
      'CEP',
    );
  });

  describe('bound to a form', () => {
    let service: TestAddressModelService;
    let destroyRef: DestroyRef;

    beforeEach(() => {
      const test = provideTestAddressModels();
      TestBed.configureTestingModule({ providers: [test.provider] });
      service = test.service;
      destroyRef = TestBed.inject(DestroyRef);
    });

    const bind = (
      group: FormGroup,
      models: Subject<PublicAddressModel | 'failed' | null>,
    ) =>
      bindAddressLines({
        group,
        holder: 'company',
        models,
        service: service as unknown as AddressModelService,
        destroyRef,
      });

    it('offers the municípios of the UF chosen, and writes the catalogue’s name into the city', () => {
      const group = form();
      const models = new Subject<PublicAddressModel | 'failed' | null>();
      const lines = bind(group, models);
      models.next(BR_ADDRESS_MODEL);
      expect(lines.model()).toBe(BR_ADDRESS_MODEL);
      expect(lines.localities()).toBeNull();

      group.get('state')?.setValue('SP');
      expect(service.localityRequests).toEqual(['BR/SP']);
      expect(lines.localities()?.map((locality) => locality.name)).toEqual([
        'Campinas',
        'São Paulo',
      ]);

      group.get('localityCode')?.setValue('3550308');
      expect(group.get('city')?.value).toBe('São Paulo');
      expect(group.get('city')?.dirty).toBe(true);

      // Another UF: the município of the first is not one of it, and neither is its name.
      group.get('state')?.setValue('RJ');
      expect(group.getRawValue()).toMatchObject({
        state: 'RJ',
        localityCode: '',
        city: '',
      });
      expect(lines.localities()?.map((locality) => locality.code)).toEqual([
        '3303302',
        '3304557',
      ]);
    });

    it('keeps a stored município’s name until its UF’s list has loaded', () => {
      const group = form({
        state: 'SP',
        localityCode: '3550308',
        city: 'São Paulo',
      });
      const models = new Subject<PublicAddressModel | 'failed' | null>();
      bind(group, models);
      models.next(BR_ADDRESS_MODEL);
      expect(group.getRawValue()).toMatchObject({
        state: 'SP',
        localityCode: '3550308',
        city: 'São Paulo',
      });
      expect(group.dirty).toBe(false);
    });

    it('says so when the model or a list could not be read, instead of offering nothing silently', () => {
      const group = form();
      const models = new Subject<PublicAddressModel | 'failed' | null>();
      const lines = bind(group, models);
      models.next('failed');
      expect(lines.modelFailed()).toBe(true);
      expect(lines.model()).toBeNull();

      models.next(BR_ADDRESS_MODEL);
      expect(lines.modelFailed()).toBe(false);
      group.get('state')?.setValue('AC');
      expect(lines.localitiesFailed()).toBe(true);
      expect(lines.localities()).toBeNull();
    });
  });

  it('follows the address’s country, and reads no model for something that is not a country code', () => {
    const test = provideTestAddressModels();
    const seen: Array<string | null> = [];
    addressModelsOf(
      of('br', 'BR', '', 'XX'),
      test.service as unknown as AddressModelService,
    ).subscribe((model) => {
      if (model === null) seen.push(null);
      else seen.push(typeof model === 'string' ? model : model.countryCode);
    });
    expect(seen).toEqual(['BR', null, 'failed']);
    expect(test.service.modelRequests).toEqual(['BR', 'XX']);
  });
});
