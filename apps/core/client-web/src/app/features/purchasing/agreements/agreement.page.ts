import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormBuilder, FormControl, FormRecord, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DocumentShellComponent } from '../../../shared/components/gestures';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { EditOnlyDirective } from '../../../shared/directives/edit-only.directive';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { injectScreenAccess } from '../../../core/modules/screen-access';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { PurchaseAgreement, PurchasingService } from '../data/purchasing.service';
import { AGREEMENT_TONE } from './agreements.page';

/**
 * One purchase agreement: its prices, what each line has used —read by the server from the orders
 * released against it— and, while it is in force, the next order to release.
 */
@Component({
  selector: 'app-purchase-agreement-page',
  imports: [NonePipe, ReactiveFormsModule, RouterLink, TranslateModule, VxNumberInputDirective, ...FORMAT_PIPES, ...VX_FORM_A11Y, DocumentShellComponent, HasPermissionDirective, EditOnlyDirective],
  templateUrl: './agreement.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseAgreementPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly purchasing = inject(PurchasingService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly router = inject(Router);
  private readonly access = injectScreenAccess();
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly id = input.required<string>();

  readonly agreement = signal<PurchaseAgreement | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  /** How many of each line the next order takes. */
  readonly release: FormRecord<FormControl<number | null>> = this.fb.record({});

  protected readonly tone = computed(() => AGREEMENT_TONE[this.agreement()?.status ?? 'DRAFT']);
  /** An order is released against it while it is in force, by whoever may buy. */
  protected readonly releasing = computed(() => this.agreement()?.status === 'ACTIVE' && this.access.canEdit());

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.purchasing
      .agreement(this.id())
      .subscribe({
        next: (agreement) => {
          this.agreement.set(agreement);
          this.startRelease(agreement);
          this.tab?.setTitle(agreement.number);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(this.notifications.httpErrorMessage(error, 'purchasing.agreements.load_one_failed'));
          this.loading.set(false);
        },
      });
  }

  async activate(agreement: PurchaseAgreement): Promise<void> {
    const consent = await this.consequences.ask('activate_agreement', { number: agreement.number });
    if (consent) this.act(this.purchasing.activateAgreement(agreement.id, consent), 'purchasing.agreements.activated');
  }

  async close(agreement: PurchaseAgreement): Promise<void> {
    const consent = await this.consequences.ask('close_agreement', { number: agreement.number });
    if (consent) this.act(this.purchasing.closeAgreement(agreement.id, consent), 'purchasing.agreements.closed');
  }

  releaseOrder(agreement: PurchaseAgreement): void {
    const lines = Object.entries(this.release.getRawValue())
      .filter(([, quantity]) => (quantity ?? 0) > 0)
      .map(([agreementLineId, quantity]) => ({ agreementLineId, quantity: Number(quantity) }));
    if (lines.length === 0) {
      this.notifications.showError('purchasing.agreements.release_empty');
      return;
    }
    this.busy.set(true);
    this.purchasing.releaseAgreement(agreement.id, lines).subscribe({
      next: (order) => {
        this.busy.set(false);
        this.notifications.showSuccess('purchasing.agreements.released');
        void this.router.navigateByUrl(this.organization.urlFor(`/purchasing/orders/${order.id}/edit`));
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  goToList(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/purchasing/agreements'));
  }

  private startRelease(agreement: PurchaseAgreement): void {
    for (const id of Object.keys(this.release.controls)) this.release.removeControl(id);
    for (const line of agreement.usage ?? []) this.release.addControl(line.agreementLineId, this.fb.control<number | null>(null, [Validators.min(0)]));
  }

  private act(request: Observable<unknown>, doneKey: string): void {
    this.busy.set(true);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess(doneKey);
        this.load();
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  private fail(error: unknown): void {
    this.busy.set(false);
    this.notifications.showHttpError(error, 'purchasing.agreements.not_saved');
  }
}
