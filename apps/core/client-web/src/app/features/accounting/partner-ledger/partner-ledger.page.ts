import { DateRangeValue, VxDateRangeComponent, orderedRange, presetDays } from '../../../shared/components/date';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subscription, map } from 'rxjs';
import { TranslateModule, FORMAT_PIPES, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { AppLinkPipe } from '../../../core/tenancy/app-link.pipe';
import { NotificationService } from '../../../core/services/notification';
import { CustomersService } from '../../contacts/data/customers.service';
import { SuppliersService } from '../../contacts/data/suppliers.service';
import { Customer } from '../../../core/models/customer.model';
import { Supplier } from '../../../core/models/supplier.model';
import { PartnerKind, PartnerStatement, PartnerTieOut, StatementsService, statementLineRoute } from '../data/statements.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';

// The company's today, not the browser's or UTC (QA R3-M02).
const todayIso = (): string => tenantToday();

interface Partner {
  id: string;
  name: string;
}

/**
 * Partner ledger (audit H-17): one customer's or supplier's documents, in order, with the balance
 * after each — Odoo's *Partner Ledger*, SAP FBL5N/FBL1N, a customer statement in NetSuite.
 *
 * It replaces «Libros auxiliares», a page with no endpoint that rendered an empty state from the
 * menu. The statement is built from the subledger documents themselves — invoices and credit notes,
 * receipts; bills, payments and debit notes, each void appearing on the day its reversal was booked —
 * and the journal entries of the partner no document explains (audit 2026-12-21, C-08).
 *
 * With no partner chosen it answers the question that comes first: whether all of them together agree
 * with the ledger on the last day of the period, and who does not.
 */
@Component({
  selector: 'app-partner-ledger-page',
  standalone: true,
  imports: [VxDateRangeComponent, FormsModule, ...VX_FORM_A11Y, RouterLink, AppLinkPipe, TranslateModule, ...FORMAT_PIPES, ...VX_SELECT, ListShellComponent],
  templateUrl: './partner-ledger.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss', './partner-ledger.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PartnerLedgerPage implements OnInit {
  private readonly statements = inject(StatementsService);
  private readonly customers = inject(CustomersService);
  private readonly suppliers = inject(SuppliersService);
  private readonly notifications = inject(NotificationService);

  /** `?type=customer|supplier&partnerId=` — from a customer's or supplier's own page. */
  readonly type = input<PartnerKind>();
  readonly partnerId = input<string>();
  /** `?asOf=` — the closing date of the period a checklist line comes from. */
  readonly asOf = input<string>();

  readonly kind = signal<PartnerKind>('customer');
  readonly partner = signal<string | null>(null);
  /** The year to date in the company's calendar — the server's own default — either end may be cleared. */
  private readonly openingPeriod = presetDays('year_to_date', todayIso());
  readonly from = signal<string | null>(this.openingPeriod.start);
  readonly to = signal<string | null>(this.openingPeriod.end);
  readonly currency = signal<string | null>(null);
  readonly statement = signal<PartnerStatement | null>(null);
  readonly tieOut = signal<PartnerTieOut | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly movements = computed(() => this.statement()?.movements ?? []);
  readonly empty = computed(() => !this.loading() && !this.error() && !!this.statement() && this.movements().length === 0);
  private request?: Subscription;
  protected readonly route = statementLineRoute;

  protected readonly searchPartners = (query: string, limit: number): Observable<Partner[]> => {
    const rows: Observable<Array<Customer | Supplier>> =
      this.kind() === 'customer' ? this.customers.searchCustomers(query, limit) : this.suppliers.searchSuppliers(query, limit);
    return rows.pipe(map((list) => (list ?? []).map(toPartner)));
  };
  protected readonly resolvePartner = (id: string): Observable<Partner> => {
    const row: Observable<Customer | Supplier> =
      this.kind() === 'customer' ? this.customers.getCustomerById(id) : this.suppliers.getSupplierById(id);
    return row.pipe(map(toPartner));
  };
  protected readonly partnerName = (partner: Partner): string => partner.name;
  protected readonly partnerValue = (partner: Partner): string => partner.id;

  ngOnInit(): void {
    if (this.type()) this.kind.set(this.type() as PartnerKind);
    const asOf = this.asOf();
    if (asOf) {
      this.from.set(`${asOf.slice(0, 4)}-01-01`);
      this.to.set(asOf);
    }
    this.partner.set(this.partnerId() ?? null);
    this.load();
  }

  setKind(kind: PartnerKind): void {
    this.kind.set(kind);
    this.partner.set(null);
    this.currency.set(null);
    this.load();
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
    // One answer on the page at a time: a slow one must not land over what was asked after it.
    this.request?.unsubscribe();
    const partnerId = this.partner();
    if (!partnerId) {
      this.statement.set(null);
      this.loadTieOut();
      return;
    }
    this.tieOut.set(null);
    //  An inverted period has no movements: the field says so, and the statement stays as it was
    //  rather than turning into an empty one that reads as «nothing happened with this partner».
    if (!orderedRange({ from: this.from(), to: this.to() })) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.request = this.statements.statement(this.kind(), partnerId, { from: this.from() ?? undefined, to: this.to() ?? undefined, currency: this.currency() }).subscribe({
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

  private loadTieOut(): void {
    this.loading.set(true);
    this.error.set(null);
    this.tieOut.set(null);
    this.request = this.statements.tieOut(this.kind(), this.to() ?? undefined).subscribe({
      next: (tieOut) => {
        this.tieOut.set(tieOut);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        // It is a total of the whole company: whoever sees only some branches still has the statements.
        const refused = error instanceof HttpErrorResponse && error.status === 403;
        if (!refused) this.error.set(this.notifications.httpErrorMessage(error, 'partner_ledger.tie_out.load_failed'));
        this.loading.set(false);
      },
    });
  }
}

function toPartner(row: Customer | Supplier): Partner {
  return { id: row.id as string, name: 'companyName' in row ? row.companyName : (row as Supplier).name };
}
