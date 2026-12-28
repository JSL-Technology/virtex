import { VX_DATE } from '../../../shared/components/date';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { plainNameOf } from '@virtex/shared/formats';
import { LocaleStore, TranslateModule, VxCurrencyNamePipe } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VX_SELECT } from '../../../shared/components/select';
import { WorkflowAmounts, WorkflowVariable, isWorkflowNumeric } from '@virtex/shared/types';
import { Choices } from '../../../shared/choices';
import { CurrenciesService } from '../../../core/api/currencies.service';
import { refreshable } from '../../../core/http/reads/refreshable';

/** Problems a set of values has against its fields: `{ field: messageKey }`. */
export function fieldProblems(
  fields: readonly WorkflowVariable[],
  values: Record<string, unknown>,
  options: { relaxRequired?: boolean } = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.name];
    const empty = value === undefined || value === null || value === '';
    const number = Number(value);
    // A refusal (reject, return) does not complete the work the form describes: its required
    // fields are not asked for, exactly as the server decides (QA M-04).
    if (field.required && !options.relaxRequired && empty && field.type !== 'boolean') out[field.name] = 'workflow_engine.form.required';
    else if (!empty && isWorkflowNumeric(field.type) && !Number.isFinite(number)) out[field.name] = 'workflow_engine.form.number';
    else if (!empty && isWorkflowNumeric(field.type) && field.min !== undefined && number < field.min) out[field.name] = 'workflow_engine.form.min';
    else if (!empty && isWorkflowNumeric(field.type) && field.max !== undefined && number > field.max) out[field.name] = 'workflow_engine.form.max';
    else if (!empty && field.type === 'select' && field.options?.length && !field.options.includes(String(value))) out[field.name] = 'workflow_engine.form.option';
  }
  return out;
}

/**
 * A form drawn from a list of typed fields — the variables a process asks for when it starts, or
 * the fields a task asks its assignee to fill in. Each type gets its own control (a number field,
 * a date picker, a yes/no box, a list, a person picker), so what is typed is what the engine
 * expects, and required fields say so before the server has to.
 */
@Component({
  selector: 'app-workflow-fields',
  standalone: true,
  imports: [...VX_DATE, FormsModule, TranslateModule, VxCurrencyNamePipe, ...VX_SELECT, ...VX_FORM_A11Y],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (field of fields(); track field.name) {
      <div class="wff">
        @if (field.type === 'boolean') {
          <label class="wff__check">
            <input type="checkbox" [checked]="!!value()[field.name]" [disabled]="readonly()" (change)="set(field, $any($event.target).checked)" />
            {{ labelOf(field) }}
          </label>
        } @else {
          <label class="wff__label" [attr.for]="idFor(field)">
            {{ labelOf(field) }}
            @if (currencyOf(field); as currency) {
              <span class="wff__unit">{{ currency }}</span>
            }
            @if (field.required) {
              <span class="wff__required" aria-hidden="true">*</span>
            }
          </label>
          @switch (field.type) {
            @case ('text') {
              <textarea [id]="idFor(field)" rows="3" maxlength="4000" [value]="text(field)" [readOnly]="readonly()"
                [attr.aria-required]="field.required || null" [attr.aria-invalid]="showProblem(field) || null" [attr.aria-describedby]="showProblem(field) ? idFor(field) + '-err' : null"
                (input)="set(field, $any($event.target).value)"></textarea>
            }
            @case ('currency') {
              <select [id]="idFor(field)" [disabled]="readonly()" [attr.aria-required]="field.required || null"
                [attr.aria-invalid]="showProblem(field) || null" [attr.aria-describedby]="showProblem(field) ? idFor(field) + '-err' : null"
                (change)="set(field, $any($event.target).value)">
                <option value="" [selected]="!text(field)">{{ field.required ? '—' : ('workflow_engine.form.company_currency' | translate: { currency: locale.currency() }) }}</option>
                @for (code of currencyCodes(); track code) {
                  <option [value]="code" [selected]="code === text(field)">{{ code }} · {{ code | vxCurrencyName }}</option>
                }
              </select>
            }
            @case (isNumeric(field.type) ? field.type : null) {
              <input [id]="idFor(field)" type="number" inputmode="decimal" [value]="text(field)" [readOnly]="readonly()"
                [attr.min]="field.min ?? null" [attr.max]="field.max ?? null"
                [attr.aria-required]="field.required || null" [attr.aria-invalid]="showProblem(field) || null" [attr.aria-describedby]="showProblem(field) ? idFor(field) + '-err' : null"
                (input)="setNumber(field, $any($event.target).value)" />
            }
            @case ('date') {
              <vx-date-field [inputId]="idFor(field)" [value]="text(field) || null" [readonly]="readonly()" [required]="!!field.required"
                [ariaDescribedBy]="showProblem(field) ? idFor(field) + '-err' : null"
                (valueChange)="set(field, $event ?? '')" />
            }
            @case ('select') {
              <select [id]="idFor(field)" [value]="text(field)" [disabled]="readonly()" [attr.aria-required]="field.required || null"
                [attr.aria-invalid]="showProblem(field) || null" (change)="set(field, $any($event.target).value)">
                <option value="">—</option>
                @for (option of field.options ?? []; track option) {
                  <option [value]="option" [selected]="option === text(field)">{{ option }}</option>
                }
              </select>
            }
            @case ('user') {
              <vx-select [inputId]="idFor(field)" [ngModel]="value()[field.name] ?? null" (ngModelChange)="set(field, $event)" [disabled]="readonly()"
                [source]="people"
                [required]="!!field.required" />
            }
            @default {
              <input [id]="idFor(field)" type="text" maxlength="500" [value]="text(field)" [readOnly]="readonly()"
                [attr.aria-required]="field.required || null" [attr.aria-invalid]="showProblem(field) || null" [attr.aria-describedby]="showProblem(field) ? idFor(field) + '-err' : null"
                (input)="set(field, $any($event.target).value)" />
            }
          }
        }
        @if (field.description) {
          <p class="wff__hint">{{ field.description }}</p>
        }
        @if (showProblem(field)) {
          <p class="wff__error" [id]="idFor(field) + '-err'" role="alert">{{ problems()[field.name] | translate: { min: field.min, max: field.max } }}</p>
        }
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
      }
      .wff {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
      }
      .wff__label {
        font-size: var(--text-sm);
        font-weight: var(--font-medium);
        color: var(--content-secondary);
      }
      .wff__unit {
        margin-inline-start: var(--space-1);
        color: var(--content-tertiary);
        font-weight: var(--font-regular);
      }
      .wff__required {
        color: var(--error-text);
        margin-inline-start: 2px;
      }
      .wff input:not([type='checkbox']),
      .wff select,
      .wff textarea {
        width: 100%;
        min-height: var(--control-height-md);
        padding: var(--space-2) var(--control-padding-x);
        border: 1px solid var(--border-default);
        border-radius: var(--radius-md);
        background: var(--surface-base);
        color: var(--content-primary);
        font: inherit;
        font-size: var(--text-sm);
        box-sizing: border-box;
      }
      .wff input[aria-invalid='true'],
      .wff textarea[aria-invalid='true'],
      .wff select[aria-invalid='true'] {
        border-color: var(--error-solid);
      }
      .wff__check {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        font-size: var(--text-sm);
        color: var(--content-primary);
      }
      .wff__hint {
        margin: 0;
        font-size: var(--text-xs);
        color: var(--content-tertiary);
      }
      .wff__error {
        margin: 0;
        font-size: var(--text-xs);
        color: var(--error-text);
      }
    `,
  ],
})
export class WorkflowFieldsComponent {
  readonly fields = input<WorkflowVariable[]>([]);
  readonly value = input<Record<string, unknown>>({});
  readonly readonly = input(false);
  /** Errors show once the reader tried to submit, not while they are still typing the first field. */
  readonly submitted = input(false);
  readonly idPrefix = input('wf-field');
  readonly valueChange = output<Record<string, unknown>>();

  /** Required fields are not demanded (the chosen answer is a refusal). */
  readonly relaxRequired = input(false);
  readonly problems = computed(() => fieldProblems(this.fields(), this.value(), { relaxRequired: this.relaxRequired() }));

  /** The currency of the amounts asked for when it is not asked for here too. */
  readonly amounts = input<WorkflowAmounts>({});

  protected readonly people = inject(Choices).people();
  protected readonly locale = inject(LocaleStore);
  protected readonly isNumeric = isWorkflowNumeric;
  private readonly currencies = inject(CurrenciesService);
  protected readonly currenciesRead = refreshable(() => this.currencies.getCurrencies());
  readonly currencyCodes = computed(() => (this.currenciesRead.value() ?? []).map(({ code }) => code));

  constructor() {
    effect(() => {
      if (this.fields().some((field) => field.type === 'currency')) this.currenciesRead.load();
    });
  }

  labelOf(field: WorkflowVariable): string {
    return field.label?.trim() || field.name;
  }

  /** What an amount is typed in: the currency chosen beside it, the one the process says, or the company's. */
  currencyOf(field: WorkflowVariable): string | null {
    if (field.type !== 'amount') return null;
    const chosenHere = this.fields().find((other) => other.name === field.currencyVariable);
    return (chosenHere ? this.text(chosenHere) : this.amounts()[field.name]) || this.locale.currency();
  }

  idFor(field: WorkflowVariable): string {
    return `${this.idPrefix()}-${plainNameOf(field.name, '_')}`;
  }

  text(field: WorkflowVariable): string {
    const value = this.value()[field.name];
    return value === undefined || value === null ? '' : String(value);
  }

  showProblem(field: WorkflowVariable): boolean {
    return this.submitted() && !!this.problems()[field.name];
  }

  set(field: WorkflowVariable, raw: unknown): void {
    const next = { ...this.value() };
    if (raw === undefined || raw === null || raw === '') delete next[field.name];
    else next[field.name] = raw;
    this.valueChange.emit(next);
  }

  setNumber(field: WorkflowVariable, raw: string): void {
    this.set(field, raw === '' ? undefined : Number(raw));
  }
}
