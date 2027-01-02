import { AbstractControl, FormBuilder, FormGroup, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import type { CountryPackFiscalField } from '@virtex/shared/types';
import { FiscalFieldOption, FiscalFieldSpec, TaxpayerKind } from '../../../core/services/country.service';

/**
 * A field the company's country pack publishes (`CountryPackFiscalField`) as the fiscal-field
 * controls and `vx-fiscal-fields` take it: the same declaration, with its catalogue keys kept so the
 * component reads them in the reader's language and the authority's own wording where there is none.
 */
export function fiscalFieldOfPack(field: CountryPackFiscalField): FiscalFieldSpec {
  return {
    key: field.key,
    label: field.label,
    labelKey: field.labelKey ?? undefined,
    help: field.help ?? undefined,
    helpKey: field.helpKey ?? undefined,
    required: field.required,
    type: field.type,
    multiple: field.multiple,
    options: field.options.map((option) => ({
      code: option.code,
      label: option.label,
      labelKey: option.labelKey ?? undefined,
      appliesTo: option.appliesTo ?? undefined,
      exclusive: option.exclusive || undefined,
      onlyWith: option.onlyWith ? { key: option.onlyWith.key, codes: [...option.onlyWith.codes] } : undefined,
    })),
    hideCodes: field.hideCodes,
    pattern: field.pattern ?? undefined,
    example: field.example ?? undefined,
    appliesTo: field.appliesTo ?? undefined,
    requiredOf: field.requiredOf ?? undefined,
    dependsOn: field.dependsOn
      ? { key: field.dependsOn.key, requiredFor: [...field.dependsOn.requiredFor], refusedFor: [...field.dependsOn.refusedFor] }
      : undefined,
  };
}

/**
 * The buyer fields of the company's market as they bind one buyer, as the server judges them
 * (`markets/queries/identity.ts`): those of its kind; a field required only of an identified buyer
 * optional while it states no tax ID; and a field that follows another answer (`dependsOn`)
 * required, optional or not asked at all by that answer as the buyer has given it; and only the
 * options another answer leaves offered (`onlyWith`) — so the form marks, requires and offers what
 * the server will accept.
 */
export function buyerFieldsBinding(
  fields: readonly FiscalFieldSpec[],
  buyer: { kind: TaxpayerKind | null; identified: boolean; answers?: Readonly<Record<string, unknown>> },
): FiscalFieldSpec[] {
  const answers = buyer.answers ?? {};
  return fiscalFieldsFor(fields, buyer.kind).flatMap((field) => {
    const required = field.requiredOf === 'identified' && !buyer.identified ? { ...field, required: false } : field;
    const bound = offeredBeside(required, answers);
    if (!bound.dependsOn) return [bound];
    const binding = dependentBinding(bound.dependsOn, answers);
    return binding === 'refused' ? [] : [{ ...bound, required: binding === 'required' }];
  });
}

/**
 * A field with only the options the other answers leave offered (`FiscalFieldOption.onlyWith`, the
 * server's `ruledOut`): Mexico's uses of the CFDI follow the receiver's regime. An option whose
 * deciding field is unanswered stays offered, as the server accepts it.
 */
export function offeredBeside(field: FiscalFieldSpec, answers: Readonly<Record<string, unknown>>): FiscalFieldSpec {
  if (!field.options?.some((option) => option.onlyWith)) return field;
  const options = field.options.filter((option) => {
    if (!option.onlyWith) return true;
    const raw = answers[option.onlyWith.key];
    const decided = typeof raw === 'string' ? raw.trim() : '';
    return decided === '' || option.onlyWith.codes.includes(decided);
  });
  return { ...field, options };
}

/** How a field that follows another answer binds, given the answers (the server's `bindingOf`). */
export function dependentBinding(
  dependency: NonNullable<FiscalFieldSpec['dependsOn']>,
  answers: Readonly<Record<string, unknown>>,
): 'required' | 'optional' | 'refused' {
  const raw = answers[dependency.key];
  const decided = typeof raw === 'string' ? raw.trim() : '';
  if (dependency.requiredFor.includes(decided)) return 'required';
  if (dependency.refusedFor.includes(decided)) return 'refused';
  return 'optional';
}

/** The fields that apply to one kind of taxpayer. With no kind, every field. */
export function fiscalFieldsFor(fields: readonly FiscalFieldSpec[], kind?: TaxpayerKind | null): FiscalFieldSpec[] {
  return fields.filter((field) => !field.appliesTo || !kind || field.appliesTo.includes(kind));
}

/**
 * The options of a select field that apply to one kind of taxpayer and, for a catalogue of places, to
 * the division of the address (`FiscalFieldOption.division`): a Dominican municipality is offered
 * within its province, and none is before a province is chosen. The server accepts the same set.
 */
export function fiscalOptionsFor(
  field: FiscalFieldSpec,
  kind?: TaxpayerKind | null,
  division?: string | null,
): FiscalFieldOption[] {
  const place = division?.trim().toUpperCase() || null;
  return (field.options ?? []).filter(
    (option) =>
      (!option.appliesTo || !kind || option.appliesTo.includes(kind)) &&
      (option.division === undefined || option.division === place),
  );
}

/**
 * Give a form group exactly one control per fiscal field, with the field's validators — the one
 * place every screen that answers a market's fiscal fields builds its controls (signup, the company
 * profile, a document).
 *
 * A field that no longer applies loses its control; one that survives keeps its answer, unless the
 * answer is a code its list no longer offers: one of another taxpayer kind, or a place of another
 * division once the address moves. `required: false` builds every control optional: a
 * document's fields, where an empty answer means «the company's».
 */
export function syncFiscalFieldControls(
  group: FormGroup,
  specs: readonly FiscalFieldSpec[],
  fb: FormBuilder,
  options: { kind?: TaxpayerKind | null; required?: boolean; division?: string | null } = {},
): void {
  const wanted = new Set(specs.map((field) => field.key));
  for (const existing of Object.keys(group.controls)) {
    if (!wanted.has(existing)) group.removeControl(existing, { emitEvent: false });
  }

  for (const field of specs) {
    const validators: ValidatorFn[] = field.required && options.required !== false ? [Validators.required] : [];
    if (field.type === 'text' && field.pattern) validators.push(Validators.pattern(field.pattern));
    if (field.multiple && field.options?.some((option) => option.exclusive)) validators.push(exclusiveOptions(field));
    const current = group.get(field.key);
    if (!current) {
      // A multi-valued field holds an array from the start: initialised with `''`, a control whose
      // template pushes strings in passes `Validators.required` for `['']`.
      group.addControl(field.key, fb.control(field.multiple ? [] : '', validators), { emitEvent: false });
      continue;
    }
    if (field.type === 'select' && current.value) {
      const allowed = fiscalOptionsFor(field, options.kind, options.division);
      if (field.multiple) {
        // Drop only the entries no longer offered, keeping the rest of the choice.
        const kept = (current.value as string[]).filter((code) => allowed.some((option) => option.code === code));
        if (kept.length !== (current.value as string[]).length) current.setValue(kept, { emitEvent: false });
      } else if (!allowed.some((option) => option.code === current.value)) {
        current.setValue('', { emitEvent: false });
      }
    }
    current.setValidators(validators);
    current.updateValueAndValidity({ emitEvent: false });
  }
}

/**
 * A multi-valued answer that names an option standing alone (`exclusive`) beside another one, as the
 * server refuses it (`not_combinable`): Colombia's «No aplica – Otros» is stated when none of the
 * other responsibilities applies.
 */
export function exclusiveOptions(field: FiscalFieldSpec): ValidatorFn {
  const alone = new Set((field.options ?? []).filter((option) => option.exclusive).map((option) => option.code));
  return (control: AbstractControl): ValidationErrors | null => {
    const chosen = Array.isArray(control.value) ? (control.value as string[]).filter(Boolean) : [];
    return chosen.length > 1 && chosen.some((code) => alone.has(code)) ? { not_combinable: true } : null;
  };
}

/** The answers worth sending: trimmed, without the ones left empty. */
export function answeredFiscalFields(values: Record<string, unknown> | null | undefined): Record<string, string | string[]> {
  const answered: Record<string, string | string[]> = {};
  for (const [key, raw] of Object.entries(values ?? {})) {
    if (Array.isArray(raw)) {
      const codes = raw.filter((code): code is string => typeof code === 'string' && code.trim() !== '');
      if (codes.length) answered[key] = codes;
    } else if (typeof raw === 'string' && raw.trim()) {
      answered[key] = raw.trim();
    }
  }
  return answered;
}
