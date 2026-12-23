import { HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SwPush } from '@angular/service-worker';
import { EMPTY, throwError, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { MODULES } from '../app/core/modules/module-registry';
import { AuthService } from '../app/core/services/auth';
import { readFailuresInterceptor } from '../app/core/http/reads/read-failures.interceptor';
import { WindowReadsService } from '../app/core/http/reads/window-reads.service';
import { TabWrapperComponent } from '../app/core/tabs/components/tab-wrapper.component';
import { TabStateService } from '../app/core/tabs/tab-state.service';
import { TabType } from '../app/core/tabs/tab.model';
import { SettingsModalComponent } from '../app/features/settings/modal/settings-modal.component';
import { SETTINGS_SECTIONS } from '../app/features/settings/shell';
import { CLAIMS_NOTHING, NOT_ABOUT_DATA } from './claims-nothing';

/**
 * Every screen of the menu, opened in its real window with the network cut (auditoría V-22).
 *
 * «Con la red cortada, ninguna pantalla dice que no hay datos» is a promise about ALL the screens,
 * including the one somebody adds next month, so it is checked on all of them: the list comes from
 * the module manifests. A test run renders catalogue KEYS instead of sentences, which is what lets
 * this recognise a claim of emptiness without knowing its wording.
 */

// The spreadsheet grid ships a bundle jest cannot evaluate, and it never asks the server for anything.
jest.mock('@handsontable/angular-wrapper', () => {
  const { Component, Input } = jest.requireActual<typeof import('@angular/core')>('@angular/core');
  class HotTableComponent {}
  Input()(HotTableComponent.prototype, 'data');
  Input()(HotTableComponent.prototype, 'settings');
  Component({ selector: 'hot-table', standalone: true, template: '' })(HotTableComponent);
  return { HotTableComponent };
});
jest.mock('handsontable', () => ({ __esModule: true, default: class {} }));
jest.mock('handsontable/registry', () => ({ registerAllModules: () => undefined }));

const ID = '11111111-1111-4111-8111-111111111111';

/** Accounting is being corrected in its own piece of work; these leave the list there. */
export const PENDING: Readonly<Record<string, readonly string[]>> = {
  '/accounting/audit-adjustments/new': ['audit_adjustments.no_closed_years'],
  '/accounting/consolidation': ['consolidation.page.no_runs'],
  '/accounting/reconciliation/import': ['treasury.no_bank_accounts_have_registered'],
  '/accounting/fixed-assets/categories/:id/revaluation': ['fixed_assets.class_revaluation.empty'],
};

/** Accounting screens that stop drawing when their read fails, by what they then ask for. */
export const PENDING_BREAKS: Readonly<Record<string, string>> = {
  '/accounting/chart-of-accounts/:id/edit': "Cannot find control with name: 'reasonForChange'",
};

/** More than any screen asks for when it opens: past this, it is asking again because it failed. */
const REQUEST_STORM = 60;

interface ScreenUnderCut {
  readonly requests: readonly string[];
  readonly failures: number;
  /** The sentences claiming there is nothing. */
  readonly claims: readonly string[];
  /** The window says that something could not be read. */
  readonly admits: boolean;
}

/** Cuts the network for whatever is created next, and gives the requests that were tried. */
function cutTheNetwork(component: Type<unknown>, tab: Record<string, unknown>): { requests: string[]; logged: jest.SpyInstance } {
  const requests: string[] = [];
  const cut: HttpInterceptorFn = (request) => {
    requests.push(request.url);
    if (requests.length > REQUEST_STORM) return EMPTY;
    // Later, as a network does: a failure in the very same instant is something no browser produces.
    return timer(0).pipe(switchMap(() => throwError(() => new HttpErrorResponse({ status: 0, url: request.url }))));
  };
  const tabState: Record<string, unknown> = { tabs: signal([tab]), activeTabId: signal(tab['id']), activeTab: signal(tab) };

  TestBed.configureTestingModule({
    imports: [component],
    providers: [
      provideHttpClient(withInterceptors([readFailuresInterceptor, cut])),
      { provide: TabStateService, useValue: new Proxy(tabState, { get: (target, key: string) => target[key] ?? (() => undefined) }) },
      { provide: SwPush, useValue: { isEnabled: false, subscription: EMPTY, messages: EMPTY, notificationClicks: EMPTY } },
    ],
  });
  const auth = TestBed.inject(AuthService);
  jest.spyOn(auth, 'hasPermissions').mockReturnValue(true);
  jest.spyOn(auth, 'hasFeature').mockReturnValue(true);
  // The failure is the point; what each screen logs about it is not.
  return { requests, logged: jest.spyOn(console, 'error').mockImplementation(() => undefined) };
}

/** Lets every request fail and every screen react to it, and reads what the screen says then. */
async function lookAt(
  fixture: ComponentFixture<unknown>,
  surface: string,
  requests: readonly string[],
  drawnIn: () => HTMLElement | null = () => fixture.nativeElement as HTMLElement,
): Promise<ScreenUnderCut> {
  for (let pass = 0; pass < 4; pass++) {
    await turnOfTheLoop(2);
    TestBed.tick();
    fixture.detectChanges();
  }
  const element = drawnIn();
  if (!element) throw new Error(`${surface} drew nothing`);
  const result: ScreenUnderCut = {
    requests: [...requests],
    failures: TestBed.inject(WindowReadsService).of(() => surface)().length,
    claims: sentencesOf(element).filter((text) => CLAIMS_NOTHING.test(text) && !(text in NOT_ABOUT_DATA)),
    admits: !!element.querySelector('app-window-reads-notice .reads-notice, vx-error-state, vx-unknown-state'),
  };
  fixture.destroy();
  return result;
}

async function openWithNetworkCut(url: string, routeParams: Record<string, string>): Promise<ScreenUnderCut> {
  const { requests, logged } = cutTheNetwork(TabWrapperComponent, {
    id: 't', type: TabType.MODULE_LIST, route: url, title: '', icon: '', routeParams, queryParams: {},
  });
  const fixture = TestBed.createComponent(TabWrapperComponent);
  fixture.componentInstance.params = { tabId: 't' };
  fixture.detectChanges();
  for (let turn = 0; turn < 200 && fixture.componentInstance.loading(); turn++) await turnOfTheLoop(5);
  if (fixture.componentInstance.failed()) throw new Error(`${url} could not be mounted: ${logged.mock.calls.flat().join(' ')}`);
  return lookAt(fixture, 't', requests);
}

async function openSettingsWithNetworkCut(section: string): Promise<ScreenUnderCut> {
  const { requests } = cutTheNetwork(SettingsModalComponent, { id: 't', type: TabType.MODULE_LIST, route: '/', title: '', icon: '' });
  const fixture = TestBed.createComponent(SettingsModalComponent);
  fixture.componentRef.setInput('sectionName', section);
  fixture.detectChanges();
  for (let turn = 0; turn < 200 && !fixture.componentInstance.component(); turn++) await turnOfTheLoop(5);
  if (!fixture.componentInstance.component()) throw new Error(`settings/${section} could not be mounted`);
  // A dialog is drawn outside its component, in the overlay.
  return lookAt(fixture, 'settings', requests, () => document.querySelector<HTMLElement>('.vx-dialog__panel'));
}

function expectHonest(screen: ScreenUnderCut, pending: readonly string[] = []): void {
  expect(screen.claims).toEqual(pending);
  expect(screen.admits || screen.failures === 0).toBe(true);
  expect(screen.requests.length).toBeLessThanOrEqual(REQUEST_STORM);
}

const turnOfTheLoop = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function sentencesOf(element: HTMLElement): string[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const texts = new Set<string>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of (node.textContent ?? '').trim().split(/\s+/)) if (word) texts.add(word.replace(/[.:,;]+$/, ''));
  }
  return [...texts];
}

/** One test per screen of the modules whose position is `part` of `parts`, so the parts run in parallel. */
export function describeScreensWithNetworkCut(part: number, parts: number): void {
  const screens = MODULES.flatMap((module) =>
    module.routes.map((route) => ({
      path: `/${[module.basePath, route.path].filter(Boolean).join('/')}`,
      params: Object.fromEntries([...route.path.matchAll(/:([a-zA-Z]+)/g)].map((match) => [match[1], ID])),
    })),
  ).filter((_, index) => index % parts === part);

  describe(`screens with the network cut never claim there is no data (${part + 1} of ${parts})`, () => {
    it.each(screens.map((screen) => [screen.path, screen.params] as const))('%s', async (path, params) => {
      const url = path.replace(/:[a-zA-Z]+/g, ID);
      if (path in PENDING_BREAKS) {
        await expect(openWithNetworkCut(url, params)).rejects.toThrow(PENDING_BREAKS[path]);
        return;
      }
      expectHonest(await openWithNetworkCut(url, params), PENDING[path]);
    }, 20_000);
  });
}

/** The settings sections are not routes: they open in their own dialog, from their own registry. */
export function describeSettingsWithNetworkCut(): void {
  describe('settings sections with the network cut never claim there is no data', () => {
    it.each(SETTINGS_SECTIONS.map((section) => section.id))('%s', async (section) => {
      expectHonest(await openSettingsWithNetworkCut(section));
    }, 20_000);
  });
}
