import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  Banknote, BookOpen, BookText, CalendarCheck, CreditCard, FilePlus, FileText, HandCoins, Package, Receipt, Truck, UserPlus, Users, Workflow,
  type LucideIconData,
} from 'lucide-angular';
import type { ActivityEntity, DestinationType, OverviewActivity, OverviewFigure, OverviewFigureId, UpcomingEvent, UpcomingKind } from '@virtex/shared/types';

import { environment } from '../../../environments/environment';
import { OpenableScreens } from '../../core/modules/openable-screens.service';

/** Something the home page offers to start, once, and only to whoever can finish it. */
export interface QuickAction {
  labelKey: string;
  icon: LucideIconData;
  /** The screen it opens. Its permission is the one the manifest declares for that screen. */
  route: string;
}

/** In the order they are offered. The first ones a person can do are shown; the rest stay in the menus. */
const QUICK_ACTIONS: readonly QuickAction[] = [
  { labelKey: 'overview.quick.new_invoice', icon: FilePlus, route: '/invoices/new' },
  { labelKey: 'overview.quick.new_quote', icon: FileText, route: '/quotes/new' },
  { labelKey: 'overview.quick.new_receipt', icon: HandCoins, route: '/customer-receipts/new' },
  { labelKey: 'overview.quick.new_vendor_bill', icon: Truck, route: '/accounts-payable/new' },
  { labelKey: 'overview.quick.new_customer', icon: UserPlus, route: '/contacts/customers/new' },
  { labelKey: 'overview.quick.new_product', icon: Package, route: '/inventory/products/new' },
  { labelKey: 'overview.quick.new_entry', icon: BookText, route: '/accounting/journal-entries/new' },
];
export const QUICK_ACTION_LIMIT = 6;

interface EntityView {
  icon: LucideIconData;
  /** What the record is, for `Destinations`. A deleted one has nothing to open and leads to `list`. */
  opens: DestinationType;
  list: string;
}

/**
 * How each audited document is shown, and where a row about it leads.
 *
 * Keyed by the server's own list: adding a document there without saying here how it is told does
 * not compile. Vendor payments and quotes arrived for months with no sentence and nowhere to go.
 */
export const ENTITY_VIEW: Record<ActivityEntity, EntityView> = {
  invoices: { icon: Receipt, opens: 'invoice', list: '/invoices' },
  quotes: { icon: FileText, opens: 'quote', list: '/quotes' },
  customer_payments: { icon: CreditCard, opens: 'customer_payment', list: '/customer-receipts' },
  vendor_bills: { icon: Truck, opens: 'vendor_bill', list: '/accounts-payable' },
  payment_batches: { icon: Banknote, opens: 'payment_batch', list: '/accounts-payable/payments' },
  journal_entries: { icon: BookOpen, opens: 'journal_entry', list: '/accounting/journal-entries' },
  customers: { icon: Users, opens: 'customer', list: '/contacts/customers' },
  suppliers: { icon: Users, opens: 'supplier', list: '/contacts/suppliers' },
  products: { icon: Package, opens: 'product', list: '/inventory/products' },
  workflow_definitions: { icon: Workflow, opens: 'workflow_definition', list: '/workflows' },
};

interface EventView {
  icon: LucideIconData;
  tone: 'warning' | 'info';
  opens: DestinationType;
}

export const EVENT_VIEW: Record<UpcomingKind, EventView> = {
  RECEIVABLE_DUE: { icon: Receipt, tone: 'warning', opens: 'invoice' },
  PAYABLE_DUE: { icon: Truck, tone: 'warning', opens: 'vendor_bill' },
  PERIOD_CLOSE: { icon: CalendarCheck, tone: 'info', opens: 'accounting_period' },
};

interface FigureView {
  labelKey: string;
  /** The screens that explain the figure, the most precise first: the person is taken to the first one they can open. */
  sources: readonly string[];
  changeKey?: string;
  detailKey?: string;
}

export const FIGURE_VIEW: Record<OverviewFigureId, FigureView> = {
  SALES_TODAY: { labelKey: 'overview.figures.sales_today', sources: ['/invoices'], changeKey: 'overview.figures.than_yesterday' },
  RECEIVABLES: { labelKey: 'overview.figures.receivables', sources: ['/reports/aging/receivables', '/invoices'], detailKey: 'overview.figures.open_invoices' },
  LOW_STOCK: { labelKey: 'overview.figures.low_stock', sources: ['/inventory/stock?level=low', '/inventory/products'], detailKey: 'overview.figures.out_of_stock' },
  CUSTOMERS: { labelKey: 'overview.figures.customers', sources: ['/contacts/customers'], changeKey: 'overview.figures.than_month_start' },
};

/**
 * The home page's data: facts from `/overview`, already limited by the server to what the person
 * may read. The sentence is written here, in the reader's language.
 */
@Injectable({ providedIn: 'root' })
export class OverviewService {
  private readonly http = inject(HttpClient);
  private readonly screens = inject(OpenableScreens);
  private readonly url = `${environment.apiUrl}/overview`;

  quickActions(): QuickAction[] {
    return QUICK_ACTIONS.filter((action) => this.screens.canOpen(action.route)).slice(0, QUICK_ACTION_LIMIT);
  }

  activity(limit = 8): Observable<OverviewActivity[]> {
    return this.http.get<OverviewActivity[]>(`${this.url}/activity`, { params: new HttpParams().set('limit', limit) });
  }

  events(days = 30, limit = 8): Observable<UpcomingEvent[]> {
    return this.http.get<UpcomingEvent[]>(`${this.url}/events`, { params: new HttpParams().set('days', days).set('limit', limit) });
  }

  figures(): Observable<OverviewFigure[]> {
    return this.http.get<OverviewFigure[]>(`${this.url}/figures`);
  }
}
