import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule, translateOrLiteral } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { FiscalFieldSpec, TaxpayerKind } from '../../../core/services/country.service';
import { fiscalOptionsFor } from './fiscal-field-controls';
import { VxOptionCodePipe } from './option-code.pipe';

/**
 * The inputs for a market's fiscal fields, drawn from what the server publishes
 * (`CountryConfig.fiscalFields`): a select per catalogue, a box per free value, and the authority's
 * own explanation under each. One component for every screen that answers them, so a market that
 * adds a field gets it everywhere at once and a fix to one screen is a fix to all.
 *
 * The group's controls are built by `syncFiscalFieldControls`; this component only draws them.
 *
 * A single-valued and a multi-valued select are two SEPARATE elements, and the multi-valued one
 * carries a STATIC `multiple` attribute: Angular picks a select's value accessor from the template
 * statically, and a `[multiple]` binding — even bound to false — installs the multiple accessor,
 * which stores `['01']` where the server expects `'01'`.
 */
@Component({
  selector: 'vx-fiscal-fields',
  standalone: true,
  imports: [ReactiveFormsModule, TranslateModule, VxOptionCodePipe, ...VX_FORM_A11Y],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fiscal-fields" [formGroup]="group()">
      @for (field of fields(); track field.key) {
        <div class="form-field" [class.full-width]="field.type === 'select' && options(field).length > 6">
          <label [attr.for]="idPrefix() + field.key">
            {{ field.labelKey ? (field.labelKey | translate) : field.label }}@if (field.required && !optional()) {<span aria-hidden="true"> *</span>}
          </label>
          @if (field.type === 'select' && !field.multiple) {
            <select [id]="idPrefix() + field.key" [formControlName]="field.key"
                    [attr.aria-describedby]="idPrefix() + field.key + '-hint'">
              <option value="">{{ emptyOption() | translate }}{{ defaultOf(field) }}</option>
              @for (option of options(field); track option.code) {
                <option [value]="option.code">{{ option.code | vxOptionCode: field }}{{ option.labelKey ? (option.labelKey | translate) : option.label }}</option>
              }
            </select>
          } @else if (field.type === 'select') {
            <select [id]="idPrefix() + field.key" [formControlName]="field.key" multiple [attr.size]="5"
                    [attr.aria-describedby]="idPrefix() + field.key + '-hint'">
              @for (option of options(field); track option.code) {
                <option [value]="option.code">{{ option.code | vxOptionCode: field }}{{ option.labelKey ? (option.labelKey | translate) : option.label }}</option>
              }
            </select>
          } @else {
            <input type="text" [id]="idPrefix() + field.key" [formControlName]="field.key" [placeholder]="field.example ?? ''"
                   autocomplete="off" [attr.aria-describedby]="idPrefix() + field.key + '-hint'">
          }
          <p class="field-hint" [id]="idPrefix() + field.key + '-hint'">
            @if (field.multiple) {{{ 'fiscal.fields.select_several' | translate }} }
            {{ field.helpKey ? (field.helpKey | translate) : (field.help ?? '') }}
          </p>
          @if (invalid(field.key)) {
            <p class="field-error" role="alert">
              {{ errorKey(field.key) | translate }}
            </p>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      .fiscal-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: var(--space-4); }
      .full-width { grid-column: 1 / -1; }
    `,
  ],
})
export class VxFiscalFieldsComponent {
  private readonly translate = inject(TranslateService);

  /** The message of a field's first problem: missing, an answer that must stand alone, or malformed. */
  protected errorKey(key: string): string {
    const errors = this.group().get(key)?.errors ?? {};
    if (errors['required']) return 'fiscal.fields.required';
    if (errors['not_combinable']) return 'fiscal.fields.not_combinable';
    return 'fiscal.fields.invalid';
  }

  /** The group whose controls `syncFiscalFieldControls` built for `fields`. */
  readonly group = input.required<FormGroup>();
  readonly fields = input.required<readonly FiscalFieldSpec[]>();
  readonly kind = input<TaxpayerKind | null>(null);
  /** Every field optional: a document's, where an empty answer means «the company's». */
  readonly optional = input(false);
  /** The key of the empty option's text: «Select», or «As the company declares». */
  readonly emptyOption = input('fiscal.fields.select');
  readonly idPrefix = input('fiscal-');
  /** What an empty answer stands for, by field: the company's own answer, named in the empty option. */
  readonly defaults = input<Readonly<Record<string, string | null>>>({});
  /** The first-level division of the address, for the fields whose answers are places within it. */
  readonly division = input<string | null>(null);

  protected options(field: FiscalFieldSpec) {
    return fiscalOptionsFor(field, this.kind(), this.division());
  }

  /** « (01 — Ingresos por operaciones)» when an empty answer stands for a known one. */
  protected defaultOf(field: FiscalFieldSpec): string {
    const code = this.defaults()[field.key];
    if (!code) return '';
    const option = (field.options ?? []).find((candidate) => candidate.code === code);
    const label = option ? translateOrLiteral(this.translate, option.labelKey, undefined, option.label) : null;
    return ` (${option ? `${new VxOptionCodePipe().transform(option.code, field)}${label}` : code})`;
  }

  protected invalid(key: string): boolean {
    const control = this.group().get(key);
    return !!control && control.invalid && control.touched;
  }
}
