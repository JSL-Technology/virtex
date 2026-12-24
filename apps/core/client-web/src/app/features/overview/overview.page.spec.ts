import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIVITY_ACTIONS, ACTIVITY_ENTITIES, OVERVIEW_FIGURES, UPCOMING_KINDS, composeKey, destinationAddress, type Destination, type DestinationType, type ModuleInbox, type OverviewFigure, type UpcomingEvent } from '@virtex/shared/types';
import { authServiceMock } from '../../../testing/service-mocks';
import type { PendingDecision } from '../../core/inbox/approvals-inbox.service';
import { resolveRoute } from '../../core/modules/module-registry';
import { AuthService } from '../../core/services/auth';
import { ENTITY_VIEW, EVENT_VIEW, FIGURE_VIEW, QUICK_ACTION_LIMIT } from './overview.service';
import { OverviewPage, WAITING_LIMIT } from './overview.page';

/** The factory roles as `config/roles.config.ts` grants them, and two that nobody ships. */
const PEOPLE: Record<string, string[]> = {
  'nobody in particular': [],
  Miembro: ['invoices:view', 'products:view'],
  Vendedor: ['customers:view', 'customers:create', 'customers:edit', 'products:view', 'invoices:view', 'invoices:create', 'invoices:edit'],
  Contador: ['billing:view', 'reports:view_financial', 'reports:view_sales', 'customers:view', 'invoices:view', 'bills:view', 'journal_entries:create', 'journal_entries:view', 'accounting:view'],
  Administrador: ['*'],
  'an approver': ['workflows:decide'],
};

/** What the page may ask for: sent to anybody, filtered by the server. Nothing else (V-21). */
const ALLOWED = ['/overview/activity', '/overview/events', '/overview/figures', '/me/inbox', '/approvals/inbox'];

const decision = (over: Partial<PendingDecision> = {}): PendingDecision => ({
  source: 'purchase_order', id: 'po-1', documentTypeKey: 'approvals.document_type.purchase_order', number: 'OC-0007', party: 'Ferretería Central',
  amount: 1500, currencyCode: 'DOP', requestedAt: '2026-09-30T12:00:00Z', destination: { type: 'purchase_order', id: 'po-1' }, step: null, canDecide: true, blockedReasonKey: null,
  ...over,
});

const overdue = (id: string, since: string) => ({
  id, titleKey: 'inbox.sales.overdue_invoice', titleParams: { number: id }, destination: { type: 'invoice', id } as const, blockedSince: since, counterparty: 'Caribe SRL', amount: 900, currencyCode: 'DOP',
  action: { labelKey: 'inbox.sales.collect', destination: { type: 'collect_invoice', id } as const },
});

describe('OverviewPage', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<OverviewPage>;

  function open(held: string[]) {
    TestBed.configureTestingModule({
      imports: [OverviewPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1', firstName: 'Ana' }, permissions: held }) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OverviewPage);
    fixture.detectChanges();
  }

  /** Answers what is on its way and gives back what was asked. */
  async function answer(answers: Record<string, unknown> = {}): Promise<string[]> {
    const requests = http.match(() => true);
    for (const request of requests) {
      const path = Object.keys(answers).find((one) => request.request.url.endsWith(one));
      const body = path ? answers[path] : [];
      if (body === null) request.flush(null, { status: 503, statusText: 'Unavailable' });
      else request.flush(body as object);
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return requests.map((request) => new URL(request.request.url, 'http://x').pathname.replace(/^\/api\/v1/, ''));
  }

  const element = () => fixture.nativeElement as HTMLElement;
  const text = () => element().textContent ?? '';

  it.each(Object.entries(PEOPLE))('asks %s only for what is sent to anybody', async (_who, held) => {
    open(held);
    const asked = await answer();
    expect(asked.sort()).toEqual([...ALLOWED].sort());
    fixture.componentInstance.onTabActivated();
    expect((await answer()).every((path) => ALLOWED.includes(path))).toBe(true);
    http.verify();
  });

  it.each(Object.entries(PEOPLE))('offers %s each action once, and only the ones they can finish', async (_who, held) => {
    open(held);
    await answer();
    const offered = [...element().querySelectorAll('.ov__quick a')].map((link) => link.getAttribute('href') ?? '');
    expect(new Set(offered).size).toBe(offered.length);
    expect(offered.length).toBeLessThanOrEqual(QUICK_ACTION_LIMIT);
    for (const route of offered) {
      const permission = resolveRoute(route)?.entry.route.permission ?? 'unknown';
      expect(held.includes('*') || held.includes(permission)).toBe(true);
    }
    // «Nueva factura» was the hero button and the first shortcut of the same screen (V-12).
    const everywhere = [...element().querySelectorAll('a')].filter((link) => link.getAttribute('href')?.endsWith('/invoices/new'));
    expect(everywhere.length).toBe(held.includes('*') || held.includes('invoices:create') ? 1 : 0);
  });

  it('puts what the person can decide first, then what has waited longest in any module', async () => {
    open(['*']);
    const sales: ModuleInbox = { moduleId: 'ventas', count: 9, complete: true, items: [overdue('F-2', '2026-11-02T00:00:00Z'), overdue('F-3', '2026-12-01T00:00:00Z')] };
    const books: ModuleInbox = { moduleId: 'contabilidad', count: 1, complete: true, items: [{ id: 'j1', titleKey: 'inbox.accounting.draft_entry', destination: { type: 'journal_entry', id: 'j1' }, blockedSince: '2026-10-01T00:00:00Z' }] };
    await answer({ '/approvals/inbox': [decision(), decision({ id: 'po-2', canDecide: false })], '/me/inbox': [sales, books] });

    expect(fixture.componentInstance.waiting().map((item) => item.id)).toEqual(['purchase_order:po-1', 'contabilidad:j1', 'ventas:F-2', 'ventas:F-3']);
    // Everything that waits, not only what fits: 1 to decide + 9 + 1.
    expect(fixture.componentInstance.waitingTotal()).toBe(11);
    expect(text()).toContain('Caribe SRL');
    const collect = [...element().querySelectorAll<HTMLAnchorElement>('.il__action')].find((link) => link.textContent?.includes('inbox.sales.collect'));
    expect(collect?.getAttribute('href')).toContain('/customer-receipts/new?invoiceId=F-2');
  });

  it('never lists more than fits', async () => {
    open(['*']);
    const many = Array.from({ length: 20 }, (_, i) => overdue(`F-${i}`, `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00Z`));
    await answer({ '/me/inbox': [{ moduleId: 'ventas', count: 20, complete: true, items: many }] });
    expect(element().querySelectorAll('.il__item')).toHaveLength(WAITING_LIMIT);
  });

  it('says there is nothing pending only when everything was counted', async () => {
    open([]);
    expect(text()).not.toContain('overview.waiting.none');
    await answer();
    expect(text()).toContain('overview.waiting.none');

    fixture.componentInstance.refresh();
    await answer({ '/me/inbox': [{ moduleId: 'ventas', count: 0, complete: false, items: [] }] });
    expect(text()).not.toContain('overview.waiting.none');
    expect(text()).toContain('shell.inbox_section_incomplete');
  });

  it('a panel that could not be read says so instead of being empty', async () => {
    open([]);
    await answer({ '/overview/events': null, '/overview/activity': null, '/overview/figures': null });
    for (const claim of ['overview.events.empty', 'overview.activity.empty']) expect(text()).not.toContain(claim);
    expect(text().split('window_reads.unknown_short')).toHaveLength(4);
  });

  it('shows the figures it was sent, and links each to a screen the person can open', async () => {
    open(['invoices:view']);
    const figures: OverviewFigure[] = [
      { id: 'SALES_TODAY', value: 1200, currencyCode: 'DOP', change: 0.25, detail: null },
      { id: 'RECEIVABLES', value: 5000, currencyCode: 'DOP', change: null, detail: 4 },
    ];
    await answer({ '/overview/figures': figures });
    expect(fixture.componentInstance.figureCards().map((card) => [card.id, card.link])).toEqual([['SALES_TODAY', '/invoices'], ['RECEIVABLES', '/invoices']]);
    expect(text()).toContain('overview.figures.than_yesterday');
    // The way to the whole company's indicators is for whoever can open them.
    const indicators = element().querySelector<HTMLElement>('a[href="/reports/indicators"]');
    expect(indicators?.hidden).toBe(true);
  });

  it('names a closing by its month and opens the document of each due date', async () => {
    open(['*']);
    const event = (over: Partial<UpcomingEvent>): UpcomingEvent => ({ id: 'e', kind: 'RECEIVABLE_DUE', documentId: 'd1', date: '2026-12-31', reference: 'FAC-1', counterparty: null, amount: null, currencyCode: null, ...over });
    await answer({ '/overview/events': [event({ id: '1' }), event({ id: '2', kind: 'PAYABLE_DUE', documentId: 'b1' }), event({ id: '3', kind: 'PERIOD_CLOSE', documentId: 'p1' })] });
    expect(fixture.componentInstance.eventRows().map((row) => row.link)).toEqual([
      { type: 'invoice', id: 'd1' },
      { type: 'vendor_bill', id: 'b1' },
      { type: 'accounting_period', id: 'p1' },
    ]);
  });
});

/** The server's lists are the keys of these tables; what no type can check is the wording and the address. */
describe('what the home page knows how to tell', () => {
  const opens = (type: DestinationType) => !!resolveRoute(destinationAddress({ type, id: 'x' } as Destination).split('?')[0]);
  const texts = JSON.parse(readFileSync(join(__dirname, '../../../../../../../libs/shared/locales/src/base/overview.json'), 'utf8')) as Record<string, unknown>;

  it('has a sentence and an existing screen for every document it may be sent', () => {
    for (const entity of ACTIVITY_ENTITIES) {
      for (const action of ACTIVITY_ACTIONS) expect(Object.keys(texts)).toContain(composeKey('overview.activity.item', entity, action));
      expect([entity, opens(ENTITY_VIEW[entity].opens), !!resolveRoute(ENTITY_VIEW[entity].list)]).toEqual([entity, true, true]);
    }
  });

  it('and for every due date and figure', () => {
    for (const kind of UPCOMING_KINDS) {
      expect(Object.keys(texts)).toEqual(expect.arrayContaining([composeKey('overview.events.item', kind), composeKey('overview.events.kind', kind)]));
      expect([kind, opens(EVENT_VIEW[kind].opens)]).toEqual([kind, true]);
    }
    for (const id of OVERVIEW_FIGURES) {
      const view = FIGURE_VIEW[id];
      expect(Object.keys(texts)).toEqual(expect.arrayContaining([view.labelKey, view.changeKey, view.detailKey].filter((key): key is string => !!key)));
      for (const route of view.sources) expect([route, !!resolveRoute(route)]).toEqual([route, true]);
    }
  });
});
