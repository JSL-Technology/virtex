import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';

import { of, throwError } from 'rxjs';
import { CustomerQuickCreateComponent } from './customer-quick-create.component';
import { CustomersService } from '../data/customers.service';
import { IdentityDocumentsService } from '../../../core/api/identity-documents.service';
import { TranslateModule, LocaleStore } from '@virtex/shared/ui-i18n';
import { TRANSLATE_STORE_PROVIDERS, apiError, useCatalogue } from '../../../../testing/api-errors';
import { provideTranslateService } from '@ngx-translate/core';
import {
  AR_RECEIVER_VAT_CONDITION,
  provideMutableTestCountryPack,
  testCountryPack,
} from '../../../core/api/country-pack.service.testing';

/**
 * The short form that lets an invoice be finished.
 *
 * Its contract with whatever opened it is one output with two possible answers — the customer, or
 * `null` — and neither of them may be silence: the field that opened this dialog is waiting on it.
 */
describe('CustomerQuickCreateComponent', () => {
  /**
   * El contenido vive en el contenedor del overlay del CDK, no bajo el host.
   *
   * Es lo mismo que ocurre en el navegador —y es justo lo que permite que un diálogo se salga de
   * cualquier contenedor con overflow oculto—, así que la prueba busca donde está de verdad.
   */
  const inDialog = (selector: string) => document.querySelector(selector);

  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
  });

  let fixture: ComponentFixture<CustomerQuickCreateComponent>;
  let customers: { createCustomer: jest.Mock };
  let pack: ReturnType<typeof provideMutableTestCountryPack>;

  beforeEach(async () => {
    customers = {
      createCustomer: jest.fn().mockReturnValue(
        of({ id: 'c-9', companyName: 'Bloques del Sur' }),
      ),
    };

    pack = provideMutableTestCountryPack();
    //  Sin `resetTestingModule`: el arnés global (`test-setup.ts`) ya instala las animaciones
    //  «noop» que el modal compartido necesita, y reiniciarlo las tiraría.
    await TestBed.configureTestingModule({
        imports: [CustomerQuickCreateComponent],
        providers: [
          provideTranslateService(),
          ...TRANSLATE_STORE_PROVIDERS,
          pack.provider,
          { provide: CustomersService, useValue: customers },
          {
            provide: IdentityDocumentsService,
            useValue: {
              list: () =>
                of([
                  {
                    code: 'RNC',
                    countryCode: 'DO',
                    labelKey: 'identity_document.do.rnc',
                    labelVerbatim: 'RNC',
                    example: '131000001',
                    pattern: '^\\d{9}$',
                    requirement: 'optional',
                    appliesTo: 'company',
                    isDefault: true,
                  },
                  {
                    code: 'PASSPORT',
                    countryCode: 'XX',
                    labelKey: 'identity_document.passport',
                    labelVerbatim: 'Pasaporte',
                    example: null,
                    pattern: '.*',
                    requirement: 'optional',
                    appliesTo: 'both',
                    isDefault: false,
                  },
                ]),
              label: (type: { labelVerbatim: string | null }) => type.labelVerbatim ?? '',
            },
          },
        ],
      })
      .compileComponents();

    //  El país nace con el del inquilino, no con una constante: sin contexto el campo queda vacío
    //  y el formulario —con razón— se niega a enviarse.
    TestBed.inject(LocaleStore).setTenantContext({ countryCode: 'DO' } as never);

    fixture = TestBed.createComponent(CustomerQuickCreateComponent);
    fixture.componentRef.setInput('initialName', 'Bloques del Sur');
    fixture.detectChanges();
  });

  it('arranca con lo que ya se había tecleado en el campo', () => {
    //  Quien escribió el nombre en el buscador y no lo encontró no debería escribirlo otra vez.
    const name = inDialog('#companyName') as HTMLInputElement;
    expect(name.value).toBe('Bloques del Sur');
  });

  it('no envía nada mientras falte el nombre', () => {
    const name = inDialog('#companyName') as HTMLInputElement;
    name.value = '';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (inDialog('.quick-create__save') as HTMLButtonElement).click();

    expect(customers.createCustomer).not.toHaveBeenCalled();
  });

  it('devuelve el cliente creado a quien abrió el diálogo', () => {
    let answer: unknown = 'nada';
    fixture.componentInstance.resolved.subscribe((customer) => (answer = customer));

    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(customers.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ companyName: 'Bloques del Sur' }),
    );
    expect(answer).toEqual({ id: 'c-9', companyName: 'Bloques del Sur' });
  });

  it('no manda una cadena vacía como documento fiscal', () => {
    //  El servidor validaría `''` COMO documento y respondería 422. Vacío es ausencia, no valor.
    (inDialog('.quick-create__save') as HTMLButtonElement).click();

    const payload = customers.createCustomer.mock.calls[0][0];
    expect(payload.taxId).toBeUndefined();
    expect(payload.identityDocumentTypeCode).toBeUndefined();
  });

  it('deja el motivo del rechazo dentro del diálogo, donde está el dato a corregir', fakeAsync(() => {
    useCatalogue({ 'customers.tax_id_invalid': 'El RNC no es válido.' });
    customers.createCustomer.mockReturnValue(
      throwError(() => apiError(400, 'customers.tax_id_invalid')),
    );
    let answered = false;
    fixture.componentInstance.resolved.subscribe(() => (answered = true));

    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    tick();
    fixture.detectChanges();

    expect(inDialog('.quick-create__error')?.textContent).toContain(
      'El RNC no es válido.',
    );
    //  Y sobre todo: el diálogo NO se cierra, porque cerrarlo devolvería al usuario al formulario
    //  sin el cliente y sin saber por qué.
    expect(answered).toBe(false);
    flush();
  }));

  //  Lo que el servidor exige y el diálogo no preguntaba: solo podía mostrar el rechazo (L-8b2, L-8b3b).
  it('pregunta si es empresa o persona solo para un documento que se expide a ambas', () => {
    const form = fixture.componentInstance['form'];
    form.patchValue({ identityDocumentTypeCode: 'PASSPORT', taxId: 'X1234567' });
    fixture.detectChanges();
    expect(inDialog('#quickTaxpayerKind')).not.toBeNull();

    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer).not.toHaveBeenCalled();

    form.patchValue({ taxpayerKind: 'individual' });
    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ taxpayerKind: 'individual' }));

    //  Un RNC dice por sí mismo que es de una empresa: no se pregunta ni se manda.
    form.patchValue({ identityDocumentTypeCode: 'RNC', taxId: '131000001' });
    fixture.detectChanges();
    expect(inDialog('#quickTaxpayerKind')).toBeNull();
    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer.mock.calls.at(-1)[0].taxpayerKind).toBeUndefined();
  });

  it('pide lo que la autoridad de la empresa exige del comprador, y no se envía sin ello', () => {
    pack.set(testCountryPack({ countryCode: 'AR', customers: { fiscalAttributes: [AR_RECEIVER_VAT_CONDITION] } }));
    fixture.detectChanges();
    const condition = inDialog('#quick-fiscal-condicionIva') as HTMLSelectElement;
    expect([...condition.options].map((option) => option.value)).toEqual(['', '1', '5', '6']);

    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer).not.toHaveBeenCalled();

    condition.value = '5';
    condition.dispatchEvent(new Event('change'));
    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalProfile: { condicionIva: '5' } }));
  });

  it('no pregunta nada más donde la autoridad no pide nada del comprador', () => {
    expect(document.querySelector('vx-fiscal-fields')).toBeNull();
    (inDialog('.quick-create__save') as HTMLButtonElement).click();
    expect(customers.createCustomer.mock.calls[0][0].fiscalProfile).toEqual({});
  });

  it('responde con null cuando se cancela, en vez de callar', () => {
    let answer: unknown = 'nada';
    fixture.componentInstance.resolved.subscribe((customer) => (answer = customer));

    (inDialog('.quick-create__cancel') as HTMLButtonElement).click();

    expect(answer).toBeNull();
  });
});
