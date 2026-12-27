import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';
import { authServiceMock, readMock } from '../../../testing/service-mocks';
import { ShortcutsService } from '../../core/keyboard/shortcuts.service';
import { AuthService } from '../../core/services/auth';
import { BrandingService } from '../../core/services/branding';
import { LanguageService } from '../../core/services/language';
import { NotificationService } from '../../core/services/notification';
import { NonePipe } from '../../core/http/reads/none.pipe';
import { NotificationCenterService } from '../../core/services/notification-center.service';
import { SidebarResizeService } from '../../core/services/sidebar-resize.service';
import { ThemeService } from '../../core/services/theme';
import { ViewportService } from '../../core/services/viewport.service';
import { TabKeyboardService } from '../../core/tabs/tab-keyboard.service';
import { TabPersistenceService } from '../../core/tabs/tab-persistence.service';
import { TabRouterService } from '../../core/tabs/tab-router.service';
import { TabSearchService } from '../../core/tabs/tab-search.service';
import { TabStateService } from '../../core/tabs/tab-state.service';
import { DesktopWindowService } from '../../core/windows/desktop-window.service';
import { ClickOutsideDirective } from '../../shared/directives/click-outside.directive';
import { RoleNamePipe } from '../../shared/pipes/role-name.pipe';
import { MainLayout } from './main.layout';

/**
 * The shell on a phone (auditoría V-25): what does not fit in the bar is in the account menu, and the
 * navigation is a dialog that, closed, nobody lands on.
 */
describe('MainLayout', () => {
  const compact = signal(false);
  let fixture: ComponentFixture<MainLayout>;
  let auth: ReturnType<typeof authServiceMock>;

  beforeEach(() => {
    compact.set(false);
    auth = authServiceMock({ user: { firstName: 'Ana', lastName: 'Sol' }, permissions: ['*'] });
    TestBed.configureTestingModule({
      imports: [MainLayout, TranslateModule.forRoot()],
      providers: [
        provideRouter([{ path: '**', component: MainLayout }]),
        { provide: ViewportService, useValue: { compact } },
        { provide: AuthService, useValue: auth },
        { provide: BrandingService, useValue: { follow: jest.fn() } },
        { provide: NotificationService, useValue: { showInfo: jest.fn() } },
        { provide: NotificationCenterService, useValue: { initialize: jest.fn(), setActiveOrganization: jest.fn(), unreadCount: () => 0, notifications: () => [], read: readMock() } },
        { provide: LanguageService, useValue: { availableLanguages: [], currentLanguage: () => 'es' } },
        { provide: ThemeService, useValue: { mode: () => 'light' } },
        { provide: SidebarResizeService, useValue: { widthStyle: () => null } },
        { provide: TabKeyboardService, useValue: { init: jest.fn() } },
        { provide: TabPersistenceService, useValue: { restoreState: jest.fn() } },
        { provide: TabRouterService, useValue: {} },
        { provide: DesktopWindowService, useValue: { isDesktop: () => false, isMac: () => false, isWindows: () => false, showsWindowControls: () => false } },
        { provide: ShortcutsService, useValue: { createMenu: () => [], matches: () => false, matchCreate: () => null, capturing: () => false } },
      ],
    }).overrideComponent(MainLayout, { set: { imports: [ClickOutsideDirective, NonePipe, RoleNamePipe, TranslateModule, ...FORMAT_PIPES], schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    fixture = TestBed.createComponent(MainLayout);
    document.body.append(document.createElement('app-root'));
    document.querySelector('app-root')?.append(fixture.nativeElement);
    draw();
  });
  afterEach(() => document.querySelector('app-root')?.remove());

  const draw = () => {
    fixture.detectChanges();
    TestBed.tick();
  };
  const $ = (selector: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(selector);
  const press = (selector: string) => {
    $(selector)?.focus();
    $(selector)?.click();
    draw();
  };
  const escape = () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    draw();
  };
  const phone = () => {
    compact.set(true);
    draw();
  };
  const MENU = '[aria-controls="navigation"]';
  const account = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('.user-menu-dropdown .dropdown-item span')].map((item) => item.textContent);

  it('lo que no cabe en la barra de un teléfono está en el menú de la cuenta, y cerrar sesión siempre', () => {
    press('[data-menu="account"]');
    expect(account()).not.toContain('nav.history.back');
    expect($('.history-actions')).not.toBeNull();
    escape();

    phone();
    expect($('.history-actions')).toBeNull();
    press('[data-menu="account"]');
    expect(account()).toEqual(expect.arrayContaining(['nav.history.back', 'nav.history.next', 'ai.copilot.open', 'auth.sign_out']));
  });

  it('el menú abierto es un diálogo: el foco dentro, lo de detrás callado, y al cerrarlo todo como estaba', () => {
    phone();
    press(MENU);
    expect($('.navigation')?.getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe($('.navigation'));
    expect([$('.main-topbar'), $('.main-content')].map((piece) => piece?.hasAttribute('inert'))).toEqual([true, true]);
    expect($('.navigation')?.closest('[inert]')).toBeNull();

    escape();
    expect($('.drawer-backdrop')).toBeNull();
    expect($('.main-topbar')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe($(MENU));
  });

  it('elegir una pantalla —también la que ya está abierta— cierra el menú y lleva el foco a ella', async () => {
    phone();
    for (const url of ['/quotes', '/quotes']) {
      press(MENU);
      await TestBed.inject(Router).navigateByUrl(url);
      draw();
      expect($('.drawer-backdrop')).toBeNull();
      expect(document.activeElement).toBe($('#main-content'));
    }
  });

  it('si la ventana crece con el menú abierto, deja de ser un diálogo y nada queda callado', () => {
    phone();
    press(MENU);
    compact.set(false);
    draw();
    expect($('.navigation')?.hasAttribute('role')).toBe(false);
    expect($('.main-content')?.hasAttribute('inert')).toBe(false);
    phone();
    expect($('.drawer-backdrop')).toBeNull();
  });

  it('un menú de la barra abre solo, Escape lo cierra y el foco vuelve a su botón', () => {
    press('[data-menu="notices"]');
    press('[data-menu="account"]');
    expect($('.notification-dropdown')).toBeNull();
    expect($('.user-menu-dropdown')).not.toBeNull();
    escape();
    expect($('.user-menu-dropdown')).toBeNull();
    expect(document.activeElement).toBe($('[data-menu="account"]'));
  });

  /** The panel is a stand-in here: something inside takes the focus, as its field does, and closes it. */
  it('al cerrar el asistente, el foco vuelve a donde estaba; si la persona ya salió de él, se queda con ella', () => {
    phone();
    const openPanel = (): HTMLElement => {
      press('[data-menu="account"]');
      [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.user-menu-dropdown .dropdown-item')]
        .find((item) => item.textContent?.includes('ai.copilot.open'))
        ?.click();
      draw();
      const panel = $('app-copilot-panel') as HTMLElement;
      panel.tabIndex = -1;
      panel.focus();
      return panel;
    };

    openPanel().dispatchEvent(new CustomEvent('dismissed'));
    draw();
    expect($('app-copilot-panel')).toBeNull();
    expect(document.activeElement).toBe($('[data-menu="account"]'));

    const panel = openPanel();
    $('#main-content')?.focus();
    panel.dispatchEvent(new CustomEvent('dismissed'));
    draw();
    expect(document.activeElement).toBe($('#main-content'));
  });

  /** The strip of tabs is hidden there, and nothing else led back to a window already open. */
  it('en un teléfono, las pestañas abiertas se alcanzan desde un botón de la barra que dice cuántas hay', () => {
    const TABS = '[aria-label="tabs.open_tabs_aria"]';
    expect($(TABS)).toBeNull();

    phone();
    const search = TestBed.inject(TabSearchService);
    const toggle = jest.spyOn(search, 'toggle').mockImplementation(() => undefined);
    expect($(TABS)?.textContent?.trim()).toBe(String(TestBed.inject(TabStateService).tabs().length));
    press(TABS);
    expect(toggle).toHaveBeenCalledWith($(TABS));
  });
});
