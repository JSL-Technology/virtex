import { DateRangeValue, VxDateRangeComponent, orderedRange, presetDays } from '../../../shared/components/date';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { TranslateModule, FORMAT_PIPES, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { NotificationService } from '../../../core/services/notification';
import type { PartnerStatement } from '@virtex/shared/types';
import { PartnerKind, StatementsService, documentRoute } from '../data/statements.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { Choices } from '../../../shared/choices';

// The company's today, not the browser's or UTC (QA R3-M02).
const todayIso = (): string => tenantToday();

/**
 * Partner ledger (audit H-17): one customer's or supplier's documents, in order, with the balance
 * after each — Odoo's *Partner Ledger*, SAP FBL5N/FBL1N, a customer statement in NetSuite.
 *
 * It replaces «Libros auxiliares», a page with no endpoint that rendered an empty state from the
 * menu. The general ledger's lines do not carry the partner, so the statement is built from the
 * subledger documents themselves: invoices and credit notes, receipts; bills, payments and debit
 * notes — each void appearing on the day its reversal was booked.
 */
@Component({
  selector: 'app-partner-ledger-page',
  standalone: true,
  imports: [VxEmptyStateComponent, VxDateRangeComponent, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, ...FORMAT_PIPES, ...VX_SELECT, ListShellComponent],
  templateUrl: './partner-ledger.page.html',
  styleUrls: ['./partner-ledger.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PartnerLedgerPage implements OnInit {
  private readonly statements = inject(StatementsService);
  private readonly notifications = inject(NotificationService);

  /** `?type=customer|supplier&partnerId=` — from a customer's or supplier's own page. */
  readonly type = input<PartnerKind>();
  readonly partnerId = input<string>();

  readonly kind = signal<PartnerKind>('customer');
  readonly partner = signal<string | null>(null);
  /** The year to date in the company's calendar — the server's own default — either end may be cleared. */
  private readonly openingPeriod = presetDays('year_to_date', todayIso());
  readonly from = signal<string | null>(this.openingPeriod.start);
  readonly to = signal<string | null>(this.openingPeriod.end);
  readonly currency = signal<string | null>(null);
  readonly statement = signal<PartnerStatement | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly movements = computed(() => this.statement()?.movements ?? []);
  readonly empty = computed(() => !this.loading() && !this.error() && !!this.statement() && this.movements().length === 0);
  protected readonly route = documentRoute;

  protected readonly customers = inject(Choices).customers('any');
  protected readonly suppliers = inject(Choices).suppliers('any');

  ngOnInit(): void {
    if (this.type()) this.kind.set(this.type() as PartnerKind);
    if (this.partnerId()) {
      this.partner.set(this.partnerId() as string);
      this.load();
    }
  }

  setKind(kind: PartnerKind): void {
    this.kind.set(kind);
    this.partner.set(null);
    this.currency.set(null);
    this.statement.set(null);
  }

  setPartner(id: string | null): void {
    this.partner.set(id);
    this.currency.set(null);
    this.load();
  }

  /** The period, once per change; both ends are already in `from` and `to`. */
  onRangeChange(range: DateRangeValue): void {
    if (orderedRange(range)) this.load();
  }

  load(): void {
    const partnerId = this.partner();
    if (!partnerId) {
      this.statement.set(null);
      return;
    }
    //  An inverted period has no movements: the field says so, and the statement stays as it was
    //  rather than turning into an empty one that reads as «nothing happened with this partner».
    if (!orderedRange({ from: this.from(), to: this.to() })) return;
    this.loading.set(true);
    this.error.set(null);
    this.statements.statement(this.kind(), partnerId, { from: this.from() ?? undefined, to: this.to() ?? undefined, currency: this.currency() }).subscribe({
      next: (statement) => {
        this.statement.set(statement);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'partner_ledger.load_failed'));
        this.loading.set(false);
      },
    });
  }
}
