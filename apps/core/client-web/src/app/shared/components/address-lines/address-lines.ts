import { DestroyRef, Signal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormGroup,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import {
  Observable,
  catchError,
  combineLatest,
  distinctUntilChanged,
  map,
  of,
  shareReplay,
  startWith,
  switchMap,
} from 'rxjs';
import {
  ADDRESS_PARTS,
  ADDRESS_PART_FIELDS,
  type AddressLineName,
  type AddressLocality,
  type PublicAddressModel,
} from '@virtex/shared/types';
import type { AddressModelService } from '../../../core/api/address-model.service';

/**
 * The address lines of a form, drawn and validated by the country's model (F-53a).
 *
 * The signup step, the company profile and the customer form each lay the lines out their own way;
 * what they must not do their own way is decide which lines exist, which are required, and what a
 * coded line holds. That is the server's model (`PublicAddressModel`), applied here once:
 *
 *  - a part the country's documents state (Brazil's número, complemento, bairro) gets its bound
 *    and, on the company's own address, its requirement; a part the country does not have is
 *    emptied, because the server refuses it there;
 *  - a coded locality (the IBGE's município) is chosen from the division's list and stated by its
 *    code, and the city becomes the catalogue's name of it; elsewhere the city is typed;
 *  - the company's own address states every line its documents' issuer needs, and a customer's
 *    may leave any out — the server's rule for each holder (`storedAddress`).
 */

/** Whose address it is: a company's is its documents' issuer; a customer's or supplier's is not. */
export type AddressHolder = 'company' | 'party';

/** The name of the division's control: customers keep it as `stateOrProvince`. */
export type DivisionControl = 'state' | 'stateOrProvince';

/** The controls of the lines a country may add to street, city, division and postal code. */
export function structuredAddressControls(): Record<string, [string]> {
  return {
    ...Object.fromEntries(
      ADDRESS_PARTS.map((part) => [ADDRESS_PART_FIELDS[part], ['']]),
    ),
    localityCode: [''],
  };
}

/** A line's name in the reader's language: its catalogue key where it has one, its own word where not. */
export function addressLineLabel(
  name: AddressLineName,
  translate: (key: string) => string,
): string {
  return name.labelKey ? translate(name.labelKey) : name.label;
}

/**
 * The postal code's shape, checked as the server checks it: trimmed and in capitals, so a Canadian
 * `k1a 0b1` is judged as `K1A 0B1` on both sides.
 */
export function postalCodeShape(pattern: string): ValidatorFn {
  const shape = new RegExp(pattern);
  return (control: AbstractControl): ValidationErrors | null => {
    const value = typeof control.value === 'string' ? control.value.trim() : '';
    return !value || shape.test(value.toUpperCase())
      ? null
      : { pattern: { requiredPattern: pattern } };
  };
}

/** Empty a control that holds a value the model does not admit, as a change the form sends. */
function empty(group: FormGroup, name: string): void {
  const control = group.get(name);
  if (control && control.value) {
    control.setValue('');
    control.markAsDirty();
  }
}

function setValidators(
  group: FormGroup,
  name: string,
  validators: ValidatorFn[],
): void {
  const control = group.get(name);
  if (!control) return;
  control.setValidators(validators);
  control.updateValueAndValidity({ emitEvent: false });
}

/** Shape the address controls of a form for a country's model and the address's holder. */
export function applyAddressModel(
  group: FormGroup,
  model: PublicAddressModel,
  holder: AddressHolder,
  division: DivisionControl = 'state',
): void {
  const required = (flag: boolean): ValidatorFn[] =>
    holder === 'company' && flag ? [Validators.required] : [];

  setValidators(group, 'address', [
    ...required(model.street.requiredOfCompany),
    ...(model.street.maxLength !== null
      ? [Validators.maxLength(model.street.maxLength)]
      : []),
  ]);

  for (const part of ADDRESS_PARTS) {
    const field = ADDRESS_PART_FIELDS[part];
    const spec = model.parts.find((candidate) => candidate.part === part);
    if (spec) {
      setValidators(group, field, [
        ...required(spec.requiredOfCompany),
        Validators.maxLength(spec.maxLength),
      ]);
    } else {
      empty(group, field);
      setValidators(group, field, []);
    }
  }

  if (model.locality.coded) {
    setValidators(
      group,
      'localityCode',
      required(model.locality.requiredOfCompany),
    );
    // The catalogue's name of the locality chosen, never typed.
    setValidators(group, 'city', []);
  } else {
    empty(group, 'localityCode');
    setValidators(group, 'localityCode', []);
    setValidators(group, 'city', required(model.locality.requiredOfCompany));
  }

  const divisionControl = group.get(division);
  if (
    model.divisions &&
    divisionControl?.value &&
    !model.divisions.some((entry) => entry.code === divisionControl.value)
  ) {
    // Another country's code is not one of this country's divisions.
    empty(group, division);
  }
  setValidators(group, division, required(model.division.requiredOfCompany));

  setValidators(group, 'postalCode', [
    ...required(model.postalCode.requiredOfCompany),
    ...(model.postalCode.pattern !== null
      ? [postalCodeShape(model.postalCode.pattern)]
      : []),
  ]);
}

/** What a form holds of the lines' state, for its template. */
export interface AddressLines {
  /** The model of the address's country; null while it loads or where it could not be read. */
  readonly model: Signal<PublicAddressModel | null>;
  /** The model could not be read: the lines are free and the server judges them on save. */
  readonly modelFailed: Signal<boolean>;
  /** The localities of the chosen division, where the country codes them; null where none are offered. */
  readonly localities: Signal<AddressLocality[] | null>;
  /** The division's localities could not be read. */
  readonly localitiesFailed: Signal<boolean>;
}

/**
 * Keep a form's address lines in step with its country's model: shape the controls when the model
 * arrives, offer the division's localities where the country codes them, and write the catalogue's
 * name into the city when one is chosen. Errors are kept and shown, never swallowed: a form whose
 * model did not load says so.
 */
export function bindAddressLines(options: {
  group: FormGroup;
  holder: AddressHolder;
  division?: DivisionControl;
  /** The model of the address's country as it changes (see `addressModelsOf`). */
  models: Observable<PublicAddressModel | 'failed' | null>;
  service: AddressModelService;
  destroyRef: DestroyRef;
  /** Called once the controls follow a new model: the form re-reads its validity. */
  applied?: () => void;
}): AddressLines {
  const { group, holder, service, destroyRef } = options;
  const divisionName = options.division ?? 'state';
  const model = signal<PublicAddressModel | null>(null);
  const modelFailed = signal(false);
  const localities = signal<AddressLocality[] | null>(null);
  const localitiesFailed = signal(false);
  // One subscription to the models, read by both the controls and the localities.
  const models$ = options.models.pipe(
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  models$.pipe(takeUntilDestroyed(destroyRef)).subscribe((next) => {
    modelFailed.set(next === 'failed');
    const known = next === 'failed' ? null : next;
    model.set(known);
    if (known) applyAddressModel(group, known, holder, divisionName);
    options.applied?.();
  });

  /**
   * The city is the catalogue's name of the locality chosen, so the server receives the two agreeing.
   * Only against a list that has loaded: a stored code patched in before its division's list arrives
   * keeps its stored name until the list can say it.
   */
  const nameCity = (code: string | null): void => {
    const list = localities();
    const city = group.get('city');
    if (!list || !city) return;
    const name = list.find((candidate) => candidate.code === code)?.name ?? '';
    if (city.value !== name) {
      city.setValue(name);
      city.markAsDirty();
    }
  };

  const divisionControl = group.get(divisionName);
  const division$ = divisionControl
    ? divisionControl.valueChanges.pipe(
        startWith(divisionControl.value as string | null),
      )
    : of(null);

  // The localities follow the model and the division; a change of division that leaves the
  // locality outside it empties the locality, which the server would refuse.
  combineLatest([models$, division$.pipe(distinctUntilChanged())])
    .pipe(
      switchMap(([current, division]) => {
        const coded =
          current && current !== 'failed' && current.locality.coded
            ? current
            : null;
        if (!coded || !division)
          return of({ list: null as AddressLocality[] | null, failed: false });
        return service.localitiesOf(coded.countryCode, division).pipe(
          map((list) => ({
            list: list as AddressLocality[] | null,
            failed: false,
          })),
          catchError(() =>
            of({ list: null as AddressLocality[] | null, failed: true }),
          ),
        );
      }),
      takeUntilDestroyed(destroyRef),
    )
    .subscribe(({ list, failed }) => {
      localities.set(list);
      localitiesFailed.set(failed);
      if (!list) return;
      const chosen = group.get('localityCode')?.value as string | null;
      if (chosen && !list.some((locality) => locality.code === chosen)) {
        empty(group, 'localityCode');
        empty(group, 'city');
      } else {
        nameCity(chosen);
      }
    });

  group
    .get('localityCode')
    ?.valueChanges.pipe(takeUntilDestroyed(destroyRef))
    .subscribe((code: string | null) => nameCity(code));

  return { model, modelFailed, localities, localitiesFailed };
}

/** The models of the countries an address moves through, or `'failed'` where one could not be read. */
export function addressModelsOf(
  countries: Observable<string | null | undefined>,
  service: AddressModelService,
): Observable<PublicAddressModel | 'failed' | null> {
  return countries.pipe(
    map((country) => (country ?? '').trim().toUpperCase()),
    distinctUntilChanged(),
    switchMap((country) =>
      /^[A-Z]{2}$/.test(country)
        ? service.modelOf(country).pipe(catchError(() => of('failed' as const)))
        : of(null),
    ),
  );
}
