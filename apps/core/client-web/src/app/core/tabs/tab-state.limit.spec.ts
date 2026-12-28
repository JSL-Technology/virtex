import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { TabStateService } from './tab-state.service';
import { TabRegistryService } from './tab-registry.service';
import { TabPreferencesService } from './tab-preferences.service';
import { DialogService } from '../services/dialog.service';
import { NotificationService } from '../services/notification';
import { TabEventBusService } from './tab-event-bus.service';
import { TranslateService } from '@ngx-translate/core';
import { TabModel, TabType, TabDefinition } from './tab.model';

/**
 * The tab limit holds for a restored workspace too (QA A-04).
 *
 * Opening a tab respected the cap, but restoring took the saved list whole, so a few days of use
 * came back as 40 tabs: titles cut to six letters and every hidden page loading its data.
 */

const listDef: TabDefinition = {
  pattern: '/x',
  tabType: TabType.MODULE_LIST,
  icon: 'List',
  title: 'X',
  isCloseable: true,
  entityKeyFn: (params) => `module:${params['route']}`,
  load: () => Promise.resolve(class {}),
};

function savedTab(i: number, extra: Partial<TabModel> = {}): TabModel {
  return {
    id: `t${i}`,
    type: TabType.MODULE_LIST,
    title: `Tab ${i}`,
    icon: 'List',
    route: `/screen-${i}`,
    routeParams: {},
    isDirty: false,
    isLoading: false,
    isCloseable: true,
    isPinned: false,
    isPreview: false,
    entityKey: `module:/screen-${i}`,
    createdAt: new Date(2026, 0, 1),
    //  Tab i was used at minute i: higher numbers are more recent.
    lastActivatedAt: new Date(2026, 0, 1, 0, i),
    order: i,
    ...extra,
  };
}

describe('TabStateService — tope de pestañas', () => {
  let tabs: TabStateService;
  const maxTabs = signal(12);
  const notify = { showWarning: jest.fn(), showInfo: jest.fn() };

  beforeEach(() => {
    maxTabs.set(12);
    notify.showWarning.mockReset();
    notify.showInfo.mockReset();
    TestBed.configureTestingModule({
      providers: [
        TabStateService,
        //  Keyed by route, as the real registry does: one shared key would fold every saved tab into one.
        {
          provide: TabRegistryService,
          useValue: {
            resolve: (route: string) => ({ definition: { ...listDef, entityKeyFn: () => `module:${route}` }, params: {}, isFallback: false }),
            denial: () => null,
          },
        },
        {
          provide: TabPreferencesService,
          useValue: { enablePreview: () => false, maxTabs, setMaxTabs: (v: number) => maxTabs.set(v) },
        },
        { provide: DialogService, useValue: { confirmClose: () => Promise.resolve('discard') } },
        { provide: NotificationService, useValue: notify },
        { provide: TabEventBusService, useValue: { on: () => of(), emit: jest.fn() } },
        { provide: TranslateService, useValue: { instant: (k: string) => k, onLangChange: new Subject<void>() } },
      ],
    });
    tabs = TestBed.inject(TabStateService);
  });

  it('un espacio restaurado con 40 pestañas vuelve con el tope, conservando las más recientes', () => {
    tabs.setTabs(Array.from({ length: 40 }, (_, i) => savedTab(i)));

    expect(tabs.tabs().length).toBe(12);
    expect(tabs.tabs().map((t) => t.id)).toEqual(Array.from({ length: 12 }, (_, i) => `t${28 + i}`));
  });

  it('nunca cierra una fijada, una con cambios sin guardar ni la activa', () => {
    const saved = Array.from({ length: 40 }, (_, i) => savedTab(i));
    saved[0] = savedTab(0, { isPinned: true });
    saved[1] = savedTab(1, { isDirty: true });
    tabs.setTabs(saved);
    tabs.activateTab('t2');
    tabs.setTabs(tabs.tabs().concat(savedTab(2)).filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i));

    const ids = tabs.tabs().map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(['t0', 't1']));
    expect(ids.length).toBe(12);
  });

  it('bajar el tope cierra al momento las menos usadas', () => {
    tabs.setTabs(Array.from({ length: 12 }, (_, i) => savedTab(i)));

    tabs.setMaxTabs(8);

    expect(tabs.tabs().length).toBe(8);
    expect(tabs.tabs().map((t) => t.id)).toEqual(['t4', 't5', 't6', 't7', 't8', 't9', 't10', 't11']);
  });

  describe('lo que se cierra o no se abre, se dice (V-36)', () => {
    const workspace = (count: number, extra: (i: number) => Partial<TabModel> = () => ({})) => {
      tabs.setTabs(Array.from({ length: count }, (_, i) => savedTab(i, extra(i))));
      tabs.activateTab(`t${count - 1}`);
    };
    const routes = () => tabs.tabs().map((t) => t.route);

    it('para abrir la 13.ª cierra la más antigua sin cambios, lo avisa y deja reabrirla', () => {
      workspace(12, (i) => ({ isDirty: i === 0 }));

      expect(tabs.openTab({ route: '/nueva', preview: false })).toBe(true);
      expect(routes()).not.toContain('/screen-1');
      expect(routes()).toContain('/screen-0');

      const [key, params, action] = notify.showInfo.mock.calls[0];
      expect([key, params]).toEqual(['core.tabs.oldest_closed_for_limit', { tab: 'Tab 1', maxTabs: 12 }]);
      action.handler();
      expect(tabs.activeTab()?.route).toBe('/screen-1');
    });

    it('si ninguna se puede cerrar, no abre, sigue donde estaba y lleva a la más antigua', () => {
      workspace(12, () => ({ isDirty: true }));

      expect(tabs.openTab({ route: '/nueva', preview: false })).toBe(false);
      expect(tabs.activeTab()?.route).toBe('/screen-11');

      const [key, , action] = notify.showWarning.mock.calls[0];
      expect(key).toBe('core.tabs.you_have_reached_maximum_max_tabs');
      action.handler();
      expect(tabs.activeTab()?.route).toBe('/screen-0');
    });

    it('«Cerrar todas» dice cuáles siguen abiertas y por qué', () => {
      workspace(6, (i) => ({ isDirty: i === 2 || i === 4, isPinned: i === 0 }));

      tabs.closeAll();

      expect(tabs.tabs().map((t) => t.id)).toEqual(['t0', 't2', 't4']);
      expect(tabs.activeTabId()).toBe('t2');
      expect(notify.showInfo.mock.calls[0].slice(0, 2)).toEqual([
        'core.tabs.kept_unsaved',
        { count: 2, tabs: 'Tab 2, Tab 4' },
      ]);
      // Closed together or one by one, they can be brought back.
      expect(tabs.recentlyClosed().map((t) => t.route)).toEqual(['/screen-5', '/screen-3', '/screen-1']);
    });

    it('si cerró todo lo pedido, no interrumpe', () => {
      workspace(5, (i) => ({ isDirty: i === 1 }));

      tabs.closeToRight('t2');
      expect(tabs.tabs().map((t) => t.id)).toEqual(['t0', 't1', 't2']);
      expect(notify.showInfo).not.toHaveBeenCalled();

      tabs.closeOthers('t2');
      expect(tabs.tabs().map((t) => t.id)).toEqual(['t1', 't2']);
      expect(tabs.activeTabId()).toBe('t2');
      expect(notify.showInfo).toHaveBeenCalledTimes(1);
    });
  });
});
