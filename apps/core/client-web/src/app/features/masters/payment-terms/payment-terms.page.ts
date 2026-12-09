import { Component, ChangeDetectionStrategy, OnInit, computed, inject, signal } from '@angular/core';
import { FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, PlusCircle, Trash2 } from 'lucide-angular';
import { TranslateModule, VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';
import {
  MAX_PAYMENT_TERM_DAYS,
  MAX_PAYMENT_TERM_INSTALLMENTS,
  paymentTermProblem,
  type LocalizedName,
  type PaymentTermDefinition,
} from '@virtex/shared/types';

import { ListShellComponent } from '../../../shared/components/gestures';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxNameTranslationsComponent } from '../../../shared/components/name-translations';
import {
  PaymentTermException,
  PaymentTermInput,
  PaymentTermRow,
  PaymentTermsService,
} from '../../../core/api/payment-terms.service';

/** A term's definition from the row the API returns. */
export function definitionOfRow(row: PaymentTermRow): PaymentTermDefinition {
  return {
    installments: [...row.installments]
      .sort((a, b) => a.sequence - b.sequence)
      .map((part) => ({ percentage: Number(part.percentage), dueDays: part.dueDays })),
    earlyPaymentDiscount:
      row.earlyDiscountPercentage !== null && row.earlyDiscountDays !== null
        ? { percentage: Number(row.earlyDiscountPercentage), withinDays: row.earlyDiscountDays }
        : null,
  };
}

/**
 * The company's payment terms (ARQ-11).
 *
 * ## What this was
 *
 * A read-only tally of the free text and day counts on customers, because there was no master to
 * show: a term was a sentence on the customer and a number of days beside it, which disagreed, and
 * the screen could only count them. Terms are a master now — a code, a name in each language, one
 * or more installments (a percentage at a number of days each) and an optional early-payment
 * discount — and every customer, supplier, invoice and bill points at one. This is where they are
 * created, edited, made the company default, retired and deleted, and where a person reviews the
 * sentences the migration could not read for certain.
 *
 * The form checks a term with `paymentTermProblem`, the same function the API refuses it with, so
 * the message under the form is the one the server would send.
 */
@Component({
  selector: 'app-payment-terms-page',
  standalone: true,
  imports: [
    ...VX_SORT,
    ReactiveFormsModule,
    RouterLink,
    ...VX_FORM_A11Y,
    LucideAngularModule,
    TranslateModule,
    VxLocalizedNamePipe,
    ListShellComponent,
    VxNameTranslationsComponent,
    VxBadgeComponent,
    HasPermissionDirective,
  ],
  templateUrl: './payment-terms.page.html',
  styleUrls: ['./payment-terms.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaymentTermsPage implements OnInit {
  private readonly api = inject(PaymentTermsService);
  private readonly notifications = inject(NotificationService);
  private readonly fb = inject(FormBuilder);
  private readonly dialog = inject(DialogService);

  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly TrashIcon = Trash2;
  protected readonly maxDays = MAX_PAYMENT_TERM_DAYS;
  protected readonly maxInstallments = MAX_PAYMENT_TERM_INSTALLMENTS;

  /** Named in full so the key checker sees every label the review list can show. */
  protected readonly partyLabel: Record<PaymentTermException['partyType'], string> = {
    CUSTOMER: 'payment_terms.page.party_customer',
    SUPPLIER: 'payment_terms.page.party_supplier',
  };
  protected readonly reasonLabel: Record<PaymentTermException['reason'], string> = {
    TEXT_NOT_UNDERSTOOD: 'payment_terms.page.reason_text_not_understood',
    TEXT_CONTRADICTS_DAYS: 'payment_terms.page.reason_text_contradicts_days',
    DAYS_FROM_TEXT: 'payment_terms.page.reason_days_from_text',
  };

  readonly terms = signal<PaymentTermRow[]>([]);
  readonly exceptions = signal<PaymentTermException[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  /** `'new'`, a term's id while it is edited, or null. One editor at a time. */
  readonly editing = signal<string | null>(null);
  private editingVersion: number | undefined;

  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.terms(), {
    installments: (term) => term.installments.length,
  });

  readonly form = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.maxLength(20), Validators.pattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/)]],
    name: ['', [Validators.required, Validators.maxLength(100)]],
    nameTranslations: [{} as LocalizedName],
    isDefault: [false],
    installments: this.fb.array([this.installmentGroup(100, 30)]),
    hasDiscount: [false],
    discountPercentage: [2],
    discountDays: [10],
  });

  get installments(): FormArray {
    return this.form.controls.installments;
  }

  /** What is wrong with the term as typed: the API's own rule, under the form. Null when nothing. */
  private readonly formValue = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });
  readonly problem = computed(() => {
    this.formValue();
    return paymentTermProblem(this.definitionInForm());
  });
  /** The percentages typed so far, so the person sees how far from 100 % they are. */
  readonly percentageTotal = computed(() => {
    this.formValue();
    return Math.round(this.definitionInForm().installments.reduce((sum, part) => sum + part.percentage, 0) * 100) / 100;
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list(true).subscribe({
      next: (rows) => {
        this.terms.set(rows);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(err, 'payment_terms.page.load_failed'));
        this.loading.set(false);
      },
    });
    this.api.exceptions().subscribe({
      next: (rows) => this.exceptions.set(rows),
      // The review list is secondary: the terms still show without it.
      error: () => this.exceptions.set([]),
    });
  }

  /** "50 % a 30 días · 50 % a 60 días", in the page's language. */
  installmentsOf(term: PaymentTermRow): PaymentTermDefinition['installments'] {
    return definitionOfRow(term).installments;
  }

  discountOf(term: PaymentTermRow): PaymentTermDefinition['earlyPaymentDiscount'] {
    return definitionOfRow(term).earlyPaymentDiscount ?? null;
  }

  startNew(): void {
    this.resetForm({ code: '', name: '', nameTranslations: {}, isDefault: false }, { installments: [{ percentage: 100, dueDays: 30 }] }, false);
    this.editingVersion = undefined;
    this.editing.set('new');
  }

  startEdit(term: PaymentTermRow): void {
    this.resetForm(
      { code: term.code, name: term.name, nameTranslations: { ...(term.nameTranslations ?? {}) }, isDefault: term.isDefault },
      definitionOfRow(term),
      true,
    );
    this.editingVersion = term.version;
    this.editing.set(term.id);
  }

  cancel(): void {
    this.editing.set(null);
  }

  addInstallment(): void {
    const parts = this.installments.length;
    if (parts >= this.maxInstallments) return;
    const typed = this.definitionInForm().installments;
    const last = typed[parts - 1];
    // The new installment starts on what is left to reach 100 %, thirty days after the last one.
    const left = Math.max(0, Math.round((100 - this.percentageTotal()) * 100) / 100);
    this.installments.push(this.installmentGroup(left, Math.min((last?.dueDays ?? 0) + 30, this.maxDays)));
  }

  removeInstallment(index: number): void {
    if (this.installments.length > 1) this.installments.removeAt(index);
  }

  save(): void {
    if (this.form.invalid || this.problem()) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const editing = this.editing();
    const definition = this.definitionInForm();
    const input: PaymentTermInput = {
      code: value.code.trim().toUpperCase(),
      name: value.name.trim(),
      nameTranslations: value.nameTranslations,
      isDefault: value.isDefault,
      installments: [...definition.installments],
      earlyPaymentDiscount: definition.earlyPaymentDiscount ?? null,
      version: editing === 'new' ? undefined : this.editingVersion,
    };
    this.busy.set(true);
    const request = editing === 'new' ? this.api.create(input) : this.api.update(editing ?? '', input);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.editing.set(null);
        this.notifications.showSuccess(editing === 'new' ? 'payment_terms.page.created' : 'payment_terms.page.updated');
        this.load();
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'payment_terms.page.save_failed');
      },
    });
  }

  /** Retire a term from the pickers, or bring it back. Documents and parties keep it. */
  toggleActive(term: PaymentTermRow): void {
    this.busy.set(true);
    this.api.setActive(term.id, !term.isActive).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess(term.isActive ? 'payment_terms.page.retired' : 'payment_terms.page.reinstated', { code: term.code });
        this.load();
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'payment_terms.page.save_failed');
      },
    });
  }

  /** Deleted only when nothing uses it; the API says so otherwise, and retiring is the way. */
  async remove(term: PaymentTermRow): Promise<void> {
    const confirmed = await this.dialog.confirm({
      title: 'payment_terms.page.delete_title',
      message: 'payment_terms.page.delete_message',
      messageParams: { code: term.code },
      confirmText: 'payment_terms.page.delete',
      variant: 'danger',
    });
    if (!confirmed) return;
    this.busy.set(true);
    this.api.remove(term.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('payment_terms.page.deleted', { code: term.code });
        this.load();
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'payment_terms.page.save_failed');
      },
    });
  }

  /** A person read the original sentence and agrees with the term assigned (or fixed the party). */
  resolve(exception: PaymentTermException): void {
    this.busy.set(true);
    this.api.resolveException(exception.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.exceptions.update((rows) => rows.filter((row) => row.id !== exception.id));
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'payment_terms.page.save_failed');
      },
    });
  }

  partyRoute(exception: PaymentTermException): string[] {
    return exception.partyType === 'CUSTOMER'
      ? ['/contacts/customers', exception.partyId, 'edit']
      : ['/contacts/suppliers', exception.partyId, 'edit'];
  }

  private definitionInForm(): PaymentTermDefinition {
    const value = this.form.getRawValue();
    return {
      installments: value.installments.map((part) => ({ percentage: Number(part.percentage), dueDays: Number(part.dueDays) })),
      earlyPaymentDiscount: value.hasDiscount
        ? { percentage: Number(value.discountPercentage), withinDays: Number(value.discountDays) }
        : null,
    };
  }

  private installmentGroup(percentage: number, dueDays: number) {
    return this.fb.nonNullable.group({
      percentage: [percentage, [Validators.required, Validators.min(0.01), Validators.max(100)]],
      dueDays: [dueDays, [Validators.required, Validators.min(0), Validators.max(MAX_PAYMENT_TERM_DAYS)]],
    });
  }

  private resetForm(
    fields: { code: string; name: string; nameTranslations: LocalizedName; isDefault: boolean },
    definition: PaymentTermDefinition,
    lockCode: boolean,
  ): void {
    this.installments.clear();
    for (const part of definition.installments) this.installments.push(this.installmentGroup(part.percentage, part.dueDays));
    const discount = definition.earlyPaymentDiscount ?? null;
    this.form.reset({
      ...fields,
      installments: [...definition.installments],
      hasDiscount: discount !== null,
      discountPercentage: discount?.percentage ?? 2,
      discountDays: discount?.withinDays ?? 10,
    });
    this.form.enable();
    // The code is what documents and import files name; changing it is not offered once created.
    if (lockCode) this.form.controls.code.disable();
  }
}
