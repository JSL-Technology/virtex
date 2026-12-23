import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { authServiceMock } from '../../../testing/service-mocks';
import { resolveRoute } from '../../core/modules/module-registry';
import { AuthService } from '../../core/services/auth';
import { NotificationService } from '../../core/services/notification';
import { ContextMenuService, type MenuItem, type MenuSection } from '../../shared/components/context-menu';
import { DEFAULT_BOARD, INDICATORS, INDICATOR_IDS } from './board/indicator-catalogue';
import { DashboardPage } from './dashboard.page';

const kpis = {
  period: { from: '2026-01-01', to: '2026-10-11' },
  ebitda: 120_000, netMargin: 0.0441, freeCashFlow: -5_000, returnOnEquity: 0.12, returnOnAssets: 0.05,
  currentRatio: 1.05, quickRatio: 0.8, workingCapital: 9_000, debtToEquity: null,
};
const ANSWERS: Record<string, unknown> = {
  '/dashboard/financial-kpis': kpis,
  '/dashboard/consolidated-cash-flow-waterfall': { openingBalance: 0, operating: 0, investing: 0, financing: 0, endingBalance: 0 },
  '/dashboard/alerts': [{ id: 'receivables-overdue', severity: 'critical', params: { count: 3, amount: 900 } }],
  '/me/preferences/reports.indicators': null,
};

describe('DashboardPage: the business indicators', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<DashboardPage>;
  let sections: MenuSection[] = [];
  const notifications = { showInfo: jest.fn(), showHttpError: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: AuthService, useValue: { ...authServiceMock({ user: { id: 'u1' }, permissions: ['*'] }), hasModule: () => true, hasFeature: () => true } },
        { provide: NotificationService, useValue: notifications },
        { provide: ContextMenuService, useValue: { open: (_event: unknown, given: MenuSection[]) => (sections = given) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
  });

  /** Answers everything on its way until nothing more is asked, and says what was. */
  async function settle(answers: Record<string, unknown> = {}): Promise<string[]> {
    const asked: string[] = [];
    for (let requests = http.match(() => true); requests.length; requests = http.match(() => true)) {
      for (const request of requests) {
        const path = new URL(request.request.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
        asked.push(path);
        const all = { ...ANSWERS, ...answers };
        const body = path in all ? all[path] : [];
        if (body === 'fails') request.flush(null, { status: 503, statusText: 'Unavailable' });
        else request.flush(body as object);
      }
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return asked;
  }

  const element = () => fixture.nativeElement as HTMLElement;
  const text = () => element().textContent ?? '';
  const cards = () => [...element().querySelectorAll('.db-card')].map((card) => card.getAttribute('aria-label'));
  const names = (ids: readonly { id: keyof typeof INDICATORS }[]) => ids.map((card) => INDICATORS[card.id].nameKey);
  const press = (key: string) => {
    const button = [...element().querySelectorAll('button')].find((one) => (one.textContent ?? '').includes(key) || (one.getAttribute('aria-label') ?? '').includes(key));
    if (!button) throw new Error(`no button «${key}»`);
    button.click();
    fixture.detectChanges();
  };
  const item = (id: string) => sections.flatMap((section) => section.items as MenuItem[]).find((one) => one.id === id);

  it('is a screen of Análisis with its own permission', () => {
    expect(resolveRoute('/reports/indicators')?.entry.access.permission).toBe('dashboard:view');
  });

  it('reads each thing once, however many cards show it, and nothing no card shows', async () => {
    const asked = await settle();
    const figures = asked.filter((path) => path.startsWith('/dashboard/'));
    expect([...new Set(figures)].sort()).toEqual(figures.sort());
    // Nine indicators on the usual board come from one request; there were nine.
    expect(figures).toEqual([
      '/dashboard/alerts', '/dashboard/budget-vs-actual', '/dashboard/consolidated-cash-flow-waterfall', '/dashboard/financial-kpis', '/dashboard/receivables-ageing',
    ]);
  });

  it('draws the usual board, with the unknown said and not painted as zero', async () => {
    await settle({ '/dashboard/receivables-ageing': 'fails' });
    expect(cards()).toEqual(names(DEFAULT_BOARD));
    expect(text()).toContain('indicators.figure.not_enough');
    expect(text()).toContain('indicators.alerts.receivables_overdue');
    expect(text()).toContain('window_reads.unknown_short');
  });

  it('asks again on «Actualizar», only for what is on the board', async () => {
    const first = await settle();
    press('indicators.refresh');
    const again = await settle();
    expect(again.sort()).toEqual(first.filter((path) => path.startsWith('/dashboard/')).sort());
  });

  it('arranges without dragging: each card is moved, resized and drawn otherwise from its menu (WCAG 2.5.7)', async () => {
    await settle();
    press('indicators.board.arrange');
    const adjust = [...element().querySelectorAll<HTMLElement>('.db-card__bar button')];
    expect(adjust).toHaveLength(DEFAULT_BOARD.length);
    adjust[4].click();
    expect(item('line')?.checked?.({} as never)).toBe(false);
    expect(item('column')?.checked?.({} as never)).toBe(true);
    expect(item('left')?.disabled?.({} as never)).toBe(true);
    item('wider')?.run?.({} as never);
    item('line')?.run?.({} as never);
    press('indicators.board.done');
    const put = http.expectOne((request) => request.method === 'PUT');
    expect(put.request.body.payload.items).toContainEqual({ id: 'budget-vs-actual', x: 0, y: 3, cols: 3, rows: 8, chartType: 'line' });
    put.flush({ schemaVersion: 1, revision: 1, payload: put.request.body.payload, updatedAt: '' });
  });

  it('says each name once while arranging, and leaves the figure whole', async () => {
    await settle();
    const first = () => element().querySelector('.db-card')?.textContent ?? '';
    expect(first()).toContain('indicators.figure.ebitda.about');
    press('indicators.board.arrange');
    expect(first().split('indicators.figure.ebitda.name')).toHaveLength(2);
    expect(first()).not.toContain('indicators.figure.ebitda.about');
  });

  it('is read in the order it is seen after a drag', async () => {
    await settle();
    press('indicators.board.arrange');
    // What the library does on release: it writes the new places on the tiles, and says so.
    const [ebitda, margin] = fixture.componentInstance['tiles']();
    [ebitda.x, margin.x] = [margin.x, ebitda.x];
    fixture.componentInstance['gridOptions'].itemChangeCallback?.(ebitda, undefined as never);
    await Promise.resolve();
    fixture.detectChanges();
    expect(cards().slice(0, 2)).toEqual(['indicators.figure.net_margin.name', 'indicators.figure.ebitda.name']);
  });

  it('removes a card and brings another from the list, which offers only what is not there', async () => {
    await settle();
    press('indicators.board.arrange');
    element().querySelector<HTMLElement>('.db-card__bar button')?.click();
    item('remove')?.run?.({} as never);
    fixture.detectChanges();
    expect(cards()).toHaveLength(DEFAULT_BOARD.length - 1);
    expect(fixture.componentInstance.toAdd()).toContain('ebitda');
    expect(fixture.componentInstance.toAdd()).toHaveLength(INDICATOR_IDS.length - DEFAULT_BOARD.length + 1);
    fixture.componentInstance.add('sales-today');
    fixture.detectChanges();
    expect(await settle()).toContain('/dashboard/summary');
    expect(fixture.componentInstance.toAdd()).not.toContain('sales-today');
  });

  it('gives back the arrangement it replaced with the usual one', async () => {
    await settle({ '/me/preferences/reports.indicators': { schemaVersion: 1, revision: 2, payload: { items: [{ id: 'alerts', x: 0, y: 0, cols: 2, rows: 7 }] }, updatedAt: '' } });
    expect(cards()).toEqual(['indicators.alerts.name']);
    press('indicators.board.arrange');
    press('indicators.board.restore');
    expect(cards()).toHaveLength(DEFAULT_BOARD.length);
    const [, , undo] = notifications.showInfo.mock.calls[0];
    undo.handler();
    fixture.detectChanges();
    expect(cards()).toEqual(['indicators.alerts.name']);
  });

  it('leaves every card where the board says when the whole board changes, and asks the library nothing', async () => {
    const warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await settle({ '/me/preferences/reports.indicators': { schemaVersion: 1, revision: 2, payload: { items: [{ id: 'alerts', x: 0, y: 0, cols: 2, rows: 7 }] }, updatedAt: '' } });
    press('indicators.board.arrange');
    press('indicators.board.restore');
    await settle();
    expect(warned).not.toHaveBeenCalled();
    expect(fixture.componentInstance['tiles']().map(({ card, x, y }) => ({ id: card.id, x, y }))).toEqual(DEFAULT_BOARD.map(({ id, x, y }) => ({ id, x, y })));
    http.expectNone((request) => request.method === 'PUT');
    warned.mockRestore();
  });

  it('cannot be arranged while it is not known what the person had', async () => {
    await settle({ '/me/preferences/reports.indicators': 'fails' });
    const arrange = [...element().querySelectorAll('button')].find((one) => one.textContent?.includes('indicators.board.arrange'));
    expect(arrange?.disabled).toBe(true);
  });
});
