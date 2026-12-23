import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, UrlTree, DefaultUrlSerializer } from '@angular/router';
import { Subject } from 'rxjs';
import { TabRouterService } from './tab-router.service';
import { TabStateService } from './tab-state.service';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';

/**
 * `bootRoute` is what decides whether a link, a bookmark or F5 is honoured over the saved
 * workspace. Each case below is a URL that used to land on whatever tab was active last.
 */
describe('TabRouterService.bootRoute', () => {
  const serializer = new DefaultUrlSerializer();
  let url: string;
  let inFlight: UrlTree | null;

  function setup(): TabRouterService {
    TestBed.configureTestingModule({
      providers: [
        TabRouterService,
        {
          provide: Router,
          useValue: {
            events: new Subject(),
            get url() {
              return url;
            },
            getCurrentNavigation: () => (inFlight ? { finalUrl: inFlight } : null),
            serializeUrl: (tree: UrlTree) => serializer.serialize(tree),
            navigateByUrl: jest.fn().mockResolvedValue(true),
          },
        },
        { provide: TabStateService, useValue: { activeTab: () => null, openTab: jest.fn() } },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => `/e/acme/${path}` } },
      ],
    });
    return TestBed.inject(TabRouterService);
  }

  beforeEach(() => {
    url = '/';
    inFlight = null;
  });

  it('reads the page from the URL the browser opened', () => {
    url = '/e/acme/workflow-instances/run-1';
    expect(setup().bootRoute()).toEqual({ path: '/workflow-instances/run-1', query: {} });
  });

  it('reads the navigation in flight when the router has not settled on it yet', () => {
    inFlight = serializer.parse('/e/acme/workflow-instances/run-1?tab=history');
    expect(setup().bootRoute()).toEqual({ path: '/workflow-instances/run-1', query: { tab: 'history' } });
  });

  it('keeps the page under a settings link, so the link opens both', () => {
    url = '/e/acme/overview#settings/approvals';
    expect(setup().bootRoute()).toEqual({ path: '/overview', query: {} });
  });

  /** Kept as a filter of the window, it came back to the address with it and closed the section (V-34). */
  it('does not take for a filter what the link tells the application', () => {
    url = '/e/acme/invoices?status=draft&step_up=failed#settings/account-security';
    expect(setup().bootRoute()).toEqual({ path: '/invoices', query: { status: 'draft' } });
  });

  it('has nothing to honour at the root', () => {
    expect(setup().bootRoute()).toBeNull();
  });
});

/**
 * The first navigation loaded the app from outside it — a bookmark, a shared link — and opens like
 * a link: a tab of its own. Everything after it is a click inside the app and follows the preview
 * rules, or the menu would leave a permanent tab per click again.
 */
describe('TabRouterService · Router → Tabs', () => {
  const events = new Subject<unknown>();
  const tabState = {
    activeTab: () => null as { route: string } | null,
    openTab: jest.fn().mockReturnValue(true),
    openFromLink: jest.fn().mockReturnValue(true),
  };
  const router = { events, url: '/', navigateByUrl: jest.fn().mockResolvedValue(true) };

  beforeEach(() => {
    tabState.activeTab = () => null;
    tabState.openTab.mockReset().mockReturnValue(true);
    tabState.openFromLink.mockReset().mockReturnValue(true);
    router.url = '/';
    router.navigateByUrl.mockClear();
    TestBed.configureTestingModule({
      providers: [
        TabRouterService,
        { provide: Router, useValue: router },
        { provide: TabStateService, useValue: tabState },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => `/e/acme${path}` } },
      ],
    });
    TestBed.inject(TabRouterService);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('opens the page the app was loaded on like a link, and the next ones normally', () => {
    events.next(new NavigationEnd(1, '/e/acme/invoices/88', '/e/acme/invoices/88'));
    expect(tabState.openFromLink).toHaveBeenCalledWith('/invoices/88', {});

    events.next(new NavigationEnd(2, '/e/acme/customers', '/e/acme/customers'));
    expect(tabState.openFromLink).toHaveBeenCalledTimes(1);
    expect(tabState.openTab).toHaveBeenCalledWith({ route: '/customers', queryParams: {}, preview: undefined });
  });

  it('si la página no se abrió, la dirección vuelve a la pestaña activa (V-36)', () => {
    events.next(new NavigationEnd(1, '/e/acme/overview', '/e/acme/overview'));
    tabState.activeTab = () => ({ route: '/invoices/88' });
    router.url = '/e/acme/customers';

    events.next(new NavigationEnd(2, '/e/acme/customers', '/e/acme/customers'));
    expect(router.navigateByUrl).not.toHaveBeenCalled();

    // The limit was reached, or there is no permission: the tab never came to exist.
    tabState.openTab.mockReturnValue(false);
    events.next(new NavigationEnd(3, '/e/acme/customers', '/e/acme/customers'));
    expect(router.navigateByUrl).toHaveBeenCalledWith('/e/acme/invoices/88', { replaceUrl: true });
  });
});
