import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  Banknote, BookOpen, BookText, CalendarCheck, CreditCard, FilePlus, FileText, HandCoins, Package, Receipt, Truck, UserPlus, Users, Workflow,
  type LucideIconData,
} from 'lucide-angular';
import type { ActivityEntity, OverviewActivity, OverviewFigure, OverviewFigureId, UpcomingEvent, UpcomingKind } from '@virtex/shared/types';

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
  /** Where the record opens. A deleted one has nothing to open and leads to `list`. */
  record: (id: string) => string;
  list: string;
}

/**
 * How each audited document is shown, and where a row about it leads.
 *
 * Keyed by the server's own list: adding a document there without saying here how it is told does
 * not compile. Vendor payments and quotes arrived for months with no sentence and nowhere to go.
 */
export const ENTITY_VIEW: Record<ActivityEntity, EntityView> = {
  invoices: { icon: Receipt, record: (id) => `/invoices/${id}`, list: '/invoices' },
  quotes: { icon: FileText, record: (id) => `/quotes/${id}/edit`, list: '/quotes' },
  customer_payments: { icon: CreditCard, record: () => '/customer-receipts', list: '/customer-receipts' },
  vendor_bills: { icon: Truck, record: (id) => `/accounts-payable/${id}`, list: '/accounts-payable' },
  payment_batches: { icon: Banknote, record: (id) => `/accounts-payable/payments/${id}`, list: '/accounts-payable/payments' },
  journal_entries: { icon: BookOpen, record: (id) => `/accounting/journal-entries/${id}/edit`, list: '/accounting/journal-entries' },
  customers: { icon: Users, record: (id) => `/contacts/customers/${id}/edit`, list: '/contacts/customers' },
  suppliers: { icon: Users, record: (id) => `/contacts/suppliers/${id}/edit`, list: '/contacts/suppliers' },
  products: { icon: Package, record: (id) => `/inventory/products/${id}/edit`, list: '/inventory/products' },
  workflow_definitions: { icon: Workflow, record: (id) => `/workflows/${id}/edit`, list: '/workflows' },
};

interface EventView {
  icon: LucideIconData;
  tone: 'warning' | 'info';
  document: (id: string) => string;
}

export const EVENT_VIEW: Record<UpcomingKind, EventView> = {
  RECEIVABLE_DUE: { icon: Receipt, tone: 'warning', document: (id) => `/invoices/${id}` },
  PAYABLE_DUE: { icon: Truck, tone: 'warning', document: (id) => `/accounts-payable/${id}` },
  PERIOD_CLOSE: { icon: CalendarCheck, tone: 'info', document: () => '/accounting/periods' },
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
  LOW_STOCK: { labelKey: 'overview.figures.low_stock', sources: ['/inventory/stock', '/inventory/products'], detailKey: 'overview.figures.out_of_stock' },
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
