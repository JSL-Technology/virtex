import { VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { LucideAngularModule, Plus } from 'lucide-angular';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { CustomerAdvance, CustomerReceiptsService } from '../../../core/services/customer-receipts';
import { InvoicesService, Invoice } from '../../../core/services/invoices';
import { CustomersService } from '../../../core/api/customers.service';
import { Customer } from '../../../core/models/customer.model';
import { BankAccount, TreasuryService } from '../../../core/api/treasury.service';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxAmountComponent } from '../../../shared/components/amount';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxPaymentMethodComponent, paymentChoices } from '../../../shared/components/payment-method';
import { VX_SELECT } from '../../../shared/components/select';
import { Observable } from 'rxjs';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { roundTyped } from '@virtex/shared/money';
import { RECEIPT_SETTLEMENT_KINDS, type PaymentStatement } from '@virtex/shared/types';

/**
 * Recording a collection from a customer.
 *
 * ## What this page was
 *
 * A form with four fields — customer, date, amount, notes — an empty `invoicesToApply` array with
 * the comment "In a real app, this would be a more complex control to select invoices", and a save
 * method whose body was `console.log('La creación de recibos aún no está conectada al backend.')`.
 * It could not record anything.
 *
 * What a collection actually needs, and what this now carries: the bank account the funds landed
 * in, so the movement can be reconciled against the statement that shows it; the currency, so a
 * collection against a foreign-currency invoice is measured and its exchange difference realised;
 * the withholdings the customer deducted and paid to the authority on our behalf, which settle the
 * receivable without cash arriving; a settlement discount; and an amount received that is allowed
 * to exceed what is applied, so an advance or an overpayment has somewhere to go.
 *
 * The unapplied figure is shown while the user types because it is the one number they cannot
 * infer: it is what the receipt will carry as a customer credit, and a receipt that lands there by
 * accident is a mistake worth catching before it is posted, not after.
 */
@Component({
  selector: 'app-customer-receipt-form-page',
  standalone: true,
  imports: [NonePipe, VxNumberInputDirective, 
    VxBranchPickerComponent,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
    ...VX_FORM_A11Y, VxAmountComponent, VxDateFieldComponent, VxPaymentMethodComponent, ...VX_SELECT],
  templateUrl: './form.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomerReceiptFormPage implements OnInit {
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  /** The chips add a document to the receipt; the icon is what says so. */
  protected readonly AddIcon = Plus;


  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly receipts = inject(CustomerReceiptsService);
  private readonly invoicesApi = inject(InvoicesService);
  private readonly customersApi = inject(CustomersService);
  private readonly treasury = inject(TreasuryService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly route = inject(ActivatedRoute);

  /**
   * Whether the receipt is still distributing itself (QA A-07).
   *
   * A receipt used to be applied to nothing unless the person discovered that the invoice chips
   * had to be pressed; the money was saved as an «unapplied advance» and the invoice stayed «Por
   * cobrar». Now the amount received is spread over the open invoices, oldest due date first,
   * until the person adds or removes a line by hand — from then on the lines are theirs.
   */
  private autoAllocate = true;
  /** The invoice the receipt was opened for («Registrar cobro» on an invoice), if any. */
  private presetInvoiceId: string | null = null;
  /** Until a customer is chosen there is nothing to say about their invoices. */
  readonly customerChosen = signal(false);

  /** Only what brings money in: a receipt does not record a sale on credit. */
  protected readonly payments = paymentChoices(RECEIPT_SETTLEMENT_KINDS);

  form!: FormGroup;
  /**
   * Busca clientes en el servidor.
   *
   * Campo de función y no método: `vx-select` lo recibe como entrada y una referencia a método
   * llegaría sin `this`.
   */
  protected readonly searchCustomers = (query: string, limit: number): Observable<Customer[]> =>
    this.customersApi.searchCustomers(query, limit);

  /** Nombra el cliente que un id designa: un recibo guardado se reabre con el suyo puesto. */
  protected readonly resolveCustomer = (id: string): Observable<Customer> =>
    this.customersApi.getCustomerById(id);

  protected readonly customerName = (customer: Customer): string => customer.companyName;
  protected readonly customerId = (customer: Customer): string => customer.id;
  protected readonly customerTaxId = (customer: Customer): string | null => customer.taxId ?? null;
  readonly bankAccounts = signal<BankAccount[]>([]);

  /** «BHD Corriente (DOP)»: la moneda importa tanto como el nombre para elegir una cuenta. */
  protected readonly bankAccountLabel = (account: BankAccount): string =>
    `${account.name} (${account.currencyCode})`;
  protected readonly bankAccountId = (account: BankAccount): string => account.id;

  /** Everything this customer still owes, in any currency. */
  private readonly receivableInvoices = signal<Invoice[]>([]);
  /**
   * What this receipt can settle: the open invoices in the receipt's own currency. A dollar receipt
   * against a peso invoice used to be offered here and applied one-for-one, booking a fictitious
   * exchange gain (audit 2026-11-07, TES-01); the server now refuses it too.
   */
  readonly openInvoices = computed(() => {
    const currency = this.currency();
    return this.receivableInvoices().filter((invoice) => !currency || invoice.currencyCode === currency);
  });
  readonly saving = signal(false);
  /** Recomputed on every keystroke, so the arithmetic is visible before it is committed. */
  readonly totals = signal({ applied: 0, unapplied: 0 });
  /** What this customer has already paid ahead, per currency. */
  readonly advances = signal<CustomerAdvance[]>([]);

  readonly activeBankAccounts = computed(() =>
    this.bankAccounts().filter((account) => account.isActive),
  );

  /**
   * What may be drawn on this receipt: the advance held in the receipt's own currency.
   *
   * Money held in pesos cannot settle a dollar invoice at a rate nobody has stated, so the offer
   * is restricted to the currency the funds are actually in — which is also the rule the server
   * enforces.
   */
  readonly availableAdvance = computed(() => {
    const currency = this.currency();
    return this.advances().find((advance) => advance.currencyCode === currency)?.amount ?? 0;
  });

  /** The receipt's currency, as a signal so the available advance follows the bank account. */
  private readonly currency = signal('');

  ngOnInit(): void {
    this.form = this.fb.group({
      customerId: ['', [Validators.required]],
      paymentDate: [todayIso(), [Validators.required]],
      bankAccountId: ['', [Validators.required]],
      // Zero cash is legitimate: a receipt funded entirely from an advance the customer already
      // paid. What may not be zero is cash *and* advance together, which `save()` checks.
      amountReceived: [0, [Validators.required, Validators.min(0)]],
      advanceApplied: [0, [Validators.min(0)]],
      currencyCode: ['', [Validators.required]],
      payment: [{ kind: 'BANK_TRANSFER', code: null } as PaymentStatement],
      reference: [''],
      branchId: [null as string | null],
      lines: this.fb.array([]),
    });

    this.treasury.listBankAccounts().subscribe({
      next: (data) => {
        this.bankAccounts.set(data);
        const first = data.find((account) => account.isActive);
        if (first) {
          this.form.patchValue({ bankAccountId: first.id, currencyCode: first.currencyCode });
          this.currency.set(first.currencyCode);
        }
      },
      error: () => this.bankAccounts.set([]),
    });

    this.form.valueChanges.subscribe(() => this.recomputeTotals());
    this.form.get('amountReceived')?.valueChanges.subscribe(() => {
      if (this.autoAllocate) this.allocate();
    });

    // «Registrar cobro» on an invoice opens this page with the customer and the invoice already
    // chosen, so the most common receipt — one invoice, paid in full — is a single click on Save.
    const query = this.route.snapshot?.queryParamMap;
    const presetCustomer = query?.get('customerId');
    this.presetInvoiceId = query?.get('invoiceId') ?? null;
    if (presetCustomer) {
      this.form.patchValue({ customerId: presetCustomer });
      this.onCustomerChange(presetCustomer);
    } else if (this.presetInvoiceId) {
      // Opened from «Próximos vencimientos», which knows the invoice but not its customer.
      this.invoicesApi.getInvoiceById(this.presetInvoiceId).subscribe({
        next: (invoice) => {
          this.form.patchValue({ customerId: invoice.customerId });
          this.onCustomerChange(invoice.customerId);
        },
        error: () => (this.presetInvoiceId = null),
      });
    }
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  /**
   * The account's currency decides the receipt's.
   *
   * The server refuses a receipt whose currency the account cannot receive — it would need a rate
   * nobody has stated — so following the account is the only combination that always posts.
   */
  onBankAccountChange(account: BankAccount | null): void {
    if (!account) return;
    const changed = this.currency() !== account.currencyCode;
    this.form.patchValue({ currencyCode: account.currencyCode });
    this.currency.set(account.currencyCode);
    // Lines chosen in the previous currency cannot be settled by this receipt.
    if (changed && this.lines.length) {
      this.lines.clear();
      this.recomputeTotals();
    }
    // What was on offer was the old currency's advance; keeping it would post a draw the server
    // will refuse.
    this.form.patchValue({ advanceApplied: 0 });
  }

  /** Only what the customer still owes can be collected, so only that is offered. */
  onCustomerChange(customerId: string): void {
    this.lines.clear();
    this.receivableInvoices.set([]);
    this.advances.set([]);
    this.form.patchValue({ advanceApplied: 0 });
    this.customerChosen.set(!!customerId);
    if (!customerId) return;

    this.invoicesApi.getInvoices({ customerId, limit: 200 }).subscribe({
      next: (page) => {
        // A draft is not a receivable. Offering one led to a receipt the server refuses, with the
        // user left staring at an invoice the page had just shown them as collectible.
        const open = page.items
          .filter((invoice) => invoice.balance > 0 && COLLECTIBLE.includes(invoice.status))
          .sort((a, b) => (a.dueDate || a.issueDate).localeCompare(b.dueDate || b.issueDate));
        this.receivableInvoices.set(open);

        const preset = this.presetInvoiceId ? open.find((invoice) => invoice.id === this.presetInvoiceId) : null;
        this.presetInvoiceId = null;
        if (preset) {
          // Collecting a specific invoice: receive it in that invoice's currency when an account can.
          if (preset.currencyCode !== this.currency()) {
            const account = this.bankAccounts().find((a) => a.isActive && a.currencyCode === preset.currencyCode);
            if (account) {
              this.form.patchValue({ bankAccountId: account.id });
              this.onBankAccountChange(account);
            }
          }
          this.autoAllocate = false;
          this.pushLine(preset, preset.balance);
          if (!Number(this.form.get('amountReceived')?.value)) {
            this.form.patchValue({ amountReceived: preset.balance });
          }
          this.recomputeTotals();
        } else if (this.autoAllocate) {
          this.allocate();
        }
      },
      error: () => this.receivableInvoices.set([]),
    });

    // Money the customer already left on account: it settles an invoice without them paying twice.
    this.receipts.advances(customerId).subscribe({
      next: (data) => this.advances.set(data),
      error: () => this.advances.set([]),
    });
  }

  /** Fill the draw with everything on account, up to what this receipt still needs. */
  applyFullAdvance(): void {
    const applied = this.totals().applied;
    const received = Number(this.form.get('amountReceived')?.value || 0);
    const needed = roundTyped(Math.max(applied - received, 0));
    this.form.patchValue({ advanceApplied: Math.min(needed, this.availableAdvance()) });
  }

  /** Spreads what was received over the open invoices, oldest due date first. */
  private allocate(): void {
    this.lines.clear();
    let left = roundTyped(
      Number(this.form.get('amountReceived')?.value || 0) + Number(this.form.get('advanceApplied')?.value || 0),
    );
    for (const invoice of this.openInvoices()) {
      if (left <= 0) break;
      const amount = roundTyped(Math.min(invoice.balance, left));
      this.pushLine(invoice, amount);
      left = roundTyped(left - amount);
    }
    this.recomputeTotals();
  }

  private pushLine(invoice: Invoice, amount: number): void {
    this.lines.push(
      this.fb.group({
        invoiceId: [invoice.id],
        invoiceNumber: [invoice.invoiceNumber],
        balance: [invoice.balance],
        amount: [amount, [Validators.min(0), Validators.max(invoice.balance)]],
        taxWithheld: [0, [Validators.min(0)]],
        incomeTaxWithheld: [0, [Validators.min(0)]],
        discount: [0, [Validators.min(0)]],
      }),
    );
  }

  addInvoice(invoice: Invoice): void {
    if (this.lines.controls.some((line) => line.value.invoiceId === invoice.id)) return;
    this.autoAllocate = false;
    // What is left of the money received, not the invoice's whole balance (QA M-07): applying
    // 5,000 against a 3,640 receipt showed «No aplicado −1,360» the moment the line appeared. With
    // nothing received entered yet, the balance is the sensible starting point.
    const received = Number(this.form.get('amountReceived')?.value || 0);
    const drawn = Number(this.form.get('advanceApplied')?.value || 0);
    const left = roundTyped(Math.max(received + drawn - this.totals().applied, 0));
    const amount = received + drawn > 0 ? Math.min(invoice.balance, left) : invoice.balance;
    this.pushLine(invoice, amount);
    this.recomputeTotals();
  }

  removeLine(index: number): void {
    this.autoAllocate = false;
    this.lines.removeAt(index);
    this.recomputeTotals();
  }

  /**
   * What each line settles: cash, plus what the customer withheld, plus any discount granted.
   *
   * Withholding relieves the invoice without cash arriving — the customer paid it to the tax
   * authority on our behalf — which is exactly what the previous model could not express, leaving
   * the balance permanently short by the withheld amount.
   */
  settledBy(line: { amount: number; taxWithheld: number; incomeTaxWithheld: number; discount: number }): number {
    return roundTyped(
      Number(line.amount || 0) +
        Number(line.taxWithheld || 0) +
        Number(line.incomeTaxWithheld || 0) +
        Number(line.discount || 0),
    );
  }

  private recomputeTotals(): void {
    const applied = roundTyped(
      this.lines.controls.reduce((sum, line) => sum + Number(line.value.amount || 0), 0),
    );
    const received = Number(this.form.get('amountReceived')?.value || 0);
    const drawn = Number(this.form.get('advanceApplied')?.value || 0);
    this.totals.set({ applied, unapplied: roundTyped(received + drawn - applied) });
  }

  /** Qué falta antes de guardar. Los campos no llevan `id`; el armazón los localiza por control. */
  readonly problems = signal<DraftProblem[]>([]);

  cancel(): void {
    void this.router.navigate(['/customer-receipts']);
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.problems.set(
        draftProblems(this.form, {
          customerId: 'customer_receipts.list.customer',
          paymentDate: 'customer_receipts.list.date',
          bankAccountId: 'customer_receipts.form.bank_account',
          amountReceived: 'customer_receipts.form.amount_received',
          currencyCode: 'treasury.currency',
          reference: 'accounting.reconciliation.reference',
        }),
      );
      return;
    }

    this.problems.set([]);
    const raw0 = this.form.getRawValue();
    const drawn = Number(raw0.advanceApplied || 0);
    if (Number(raw0.amountReceived || 0) + drawn <= 0) {
      this.notifications.showError('customer_receipts.form.enter_amount_received_advance_apply');
      return;
    }
    if (drawn > this.availableAdvance()) {
      this.notifications.showError('customer_receipts.form.advance_apply_exceeds_what_customer_holds');
      return;
    }
    if (this.totals().unapplied < 0) {
      this.notifications.showError('customer_receipts.form.what_applied_invoices_exceeds_amount_received');
      return;
    }
    // Taking money off account only to put it straight back is not a transaction, and the server
    // refuses it — better said here, before the round trip.
    if (drawn > 0 && this.totals().unapplied > 0) {
      this.notifications.showError('customer_receipts.form.you_drawing_more_advance_than_receipt');
      return;
    }

    // Money left unapplied while the customer still owes invoices is almost always a slip, not an
    // advance. Saying so before posting is cheaper than a credit note afterwards (QA A-07).
    if (this.totals().unapplied > 0 && this.openInvoices().length > 0) {
      const confirmed = await this.dialog.confirm({
        title: 'customer_receipts.form.unapplied_confirm_title',
        message: 'customer_receipts.form.unapplied_confirm_message',
        messageParams: { amount: this.totals().unapplied.toFixed(2), currency: raw0.currencyCode },
        confirmText: 'customer_receipts.form.save_as_advance',
        cancelText: 'customer_receipts.form.review_application',
        variant: 'warning',
      });
      if (!confirmed) return;
    }

    this.saving.set(true);
    const raw = this.form.getRawValue();
    const payment = this.payments.stated(raw.payment);

    this.receipts
      .create({
        customerId: raw.customerId,
        paymentDate: raw.paymentDate,
        bankAccountId: raw.bankAccountId,
        amountReceived: Number(raw.amountReceived),
        advanceApplied: drawn || undefined,
        currencyCode: raw.currencyCode,
        paymentMethod: payment.kind,
        paymentMethodCode: payment.code ?? undefined,
        reference: raw.reference || undefined,
        branchId: raw.branchId || undefined,
        lines: (raw.lines as Record<string, number | string>[]).map((line) => ({
          invoiceId: String(line['invoiceId']),
          amount: Number(line['amount']),
          taxWithheld: Number(line['taxWithheld']) || 0,
          incomeTaxWithheld: Number(line['incomeTaxWithheld']) || 0,
          discount: Number(line['discount']) || 0,
        })),
      })
      .subscribe({
        next: () => {
          this.notifications.showSuccess('customer_receipts.form.collection_recorded');
          //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
          //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
          //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
          void this.router.navigate(['/customer-receipts']).then(() => this.tab?.close());
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'customer_receipts.form.collection_could_not_recorded');
        },
      });
  }
}

/** The statuses a receipt may actually be applied to; the server accepts no others. */
const COLLECTIBLE = ['Pending', 'Partially Paid'];

function todayIso(): string {
  // The company's today, not the browser's or UTC (QA R3-M02).
  return tenantToday();
}
