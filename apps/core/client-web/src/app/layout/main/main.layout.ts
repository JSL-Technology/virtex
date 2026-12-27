import { BrandingService } from '../../core/services/branding';
import { LanguageService } from '../../core/services/language';
import { ThemeService } from '../../core/services/theme';
import { ViewportService } from '../../core/services/viewport.service';
import { TabStateService } from '../../core/tabs/tab-state.service';
import { TabSearchService } from '../../core/tabs/tab-search.service';
import { NonePipe } from '../../core/http/reads/none.pipe';
import { RoleNamePipe } from '../../shared/pipes/role-name.pipe';
// ../app/layout/main/main.layout.ts

import {
  Component,
  inject,
  signal,
  HostListener,
  ElementRef,
  HostBinding,
  OnInit,
  afterRenderEffect,
  computed,
  effect,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { NavigationEnd, NavigationSkipped, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map, startWith } from 'rxjs/operators';
import { SettingsModalComponent } from '../../features/settings/modal/settings-modal.component';
import { readSettingsFragment, settingsFragment } from '../../core/navigation/settings-address';
import { AuthService } from '../../core/services/auth';
import { Notification, NotificationCenterService } from '../../core/services/notification-center.service';
import { NotificationService } from '../../core/services/notification';
import { ThemeToggle } from '../../shared/components/theme-toggle/theme-toggle';
import {
  LucideAngularModule,
  PlusCircle,
  Bell,
  User,
  Settings,
  LogOut,
  ChevronDown,
  Receipt,
  Package,
  Users as ContactsIcon,
  X,
  ArrowRight,
  FileText,
  User as UserIcon2,
  UserPlus,
  Menu,
  ArrowLeft,
  HelpCircle,
  Keyboard,
  MessageSquare,
  Bug,
  Lightbulb,
  Sparkles,
  Star,
  Minus,
  Square,
  Copy,
} from 'lucide-angular';

import { Sidebar } from '../sidebar/sidebar';
import { ClickOutsideDirective } from '../../shared/directives/click-outside.directive'; // ✅ Directiva añadida
import { CompanySwitcherComponent } from './components/company-switcher/company-switcher.component';
import { BrandLogo } from '../../shared/components/brand-logo/brand-logo';
import { TabContainerComponent } from '../../core/tabs/components/tab-container.component';
import { TabPersistenceService } from '../../core/tabs/tab-persistence.service';
import { TabKeyboardService } from '../../core/tabs/tab-keyboard.service';
import { TabRouterService } from '../../core/tabs/tab-router.service';
import { ModalStackService } from '../../shared/components/dialog/modal-stack.service';
import { DialogHostComponent } from '../../shared/components/dialog-host/dialog-host.component';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { StatusBarComponent } from '../status-bar/status-bar.component';
import { ModuleRailComponent } from '../module-rail/module-rail.component';
import { DesktopWindowService } from '../../core/windows/desktop-window.service';
import { VxKbdComponent } from '../../shared/components/kbd';
import { ShortcutsDialogComponent } from '../../shared/components/shortcuts-dialog';
import { CopilotPanelComponent } from '../../features/ai/copilot/copilot-panel.component';
import { VxResizeHandleComponent } from '../../shared/components/resize-handle';
import { ShortcutsService } from '../../core/keyboard/shortcuts.service';
import { SidebarResizeService } from '../../core/services/sidebar-resize.service';

import { GlobalSearchComponent } from './components/global-search/global-search.component';

/** The menus that hang from the top bar. Opening one closes the others. */
type TopbarMenu = 'create' | 'notices' | 'account';

const DRAWER_BUTTON = '[aria-controls="navigation"]';

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [RoleNamePipe,
    NonePipe,
    GlobalSearchComponent,
    RouterLink,
    ThemeToggle,
    LucideAngularModule,
    TranslateModule,
    Sidebar,
    ClickOutsideDirective,
    SettingsModalComponent,
    CompanySwitcherComponent,
    BrandLogo,
    TabContainerComponent,
    DialogHostComponent,
    StatusBarComponent,
    ModuleRailComponent,
    ...FORMAT_PIPES, VxKbdComponent, ShortcutsDialogComponent, VxResizeHandleComponent, CopilotPanelComponent],
  templateUrl: './main.layout.html',
  styleUrls: ['./main.layout.scss'],
})
export class MainLayout implements OnInit {
  notificationCenter = inject(NotificationCenterService);
  private readonly branding = inject(BrandingService);
  private readonly notifications = inject(NotificationService);
  tabPersistence = inject(TabPersistenceService);
  tabRouter = inject(TabRouterService);
  private tabKeyboard = inject(TabKeyboardService);
  private readonly shortcuts = inject(ShortcutsService);

  /**
   * The create shortcuts, from the service the help dialog also reads — so a rebind in the dialog
   * shows here too. Each carries its route, the effective chord, and (mapped below) the row icon.
   *
   * The icon lives here and not in the registry because it is an Angular/lucide object, not data a
   * handler can serialise; mapping it by route keeps the registry framework-free.
   */
  protected readonly quickCreateShortcuts = this.shortcuts.createMenu;
  private readonly quickCreateIcons: Record<string, typeof FileText> = {
    '/invoices/new': FileText,
    '/quotes/new': Receipt,
    '/contacts/customers/new': UserPlus,
    '/inventory/products/new': Package,
  };

  /** The lucide icon for a create row, by route. */
  protected quickCreateIcon(route: string): typeof FileText {
    return this.quickCreateIcons[route] ?? FileText;
  }

  protected readonly viewport = inject(ViewportService);
  protected readonly tabState = inject(TabStateService);
  protected readonly tabSearch = inject(TabSearchService);
  private readonly shell = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The open menu of the top bar, if any. */
  protected readonly openMenu = signal<TopbarMenu | null>(null);

  toggleMenu(menu: TopbarMenu): void {
    this.isFeedbackOpen.set(false);
    this.openMenu.update((open) => (open === menu ? null : menu));
  }

  /** A click elsewhere: the focus goes where the person clicked. */
  closeMenu(menu: TopbarMenu): void {
    if (this.openMenu() === menu) this.toggleMenu(menu);
  }

  /**
   * Escape, or something chosen in the menu: it closes, and the focus returns to its button (QA B-02).
   * A window opened from the menu gives the focus back there too, and not to an item that is gone.
   */
  leaveMenu(): void {
    const menu = this.openMenu();
    if (!menu) return;
    this.shell.querySelector<HTMLElement>(`[data-menu="${menu}"]`)?.focus();
    this.toggleMenu(menu);
  }

  // ── The navigation of a phone ───────────────────────────────────────────────
  /** Closed whenever the window crosses to the other shell, where there is no drawer. */
  protected readonly drawerOpen = linkedSignal({ source: this.viewport.compact, computation: () => false });
  /** The search has the whole bar (a phone's only). */
  protected readonly searchExpanded = linkedSignal({ source: this.viewport.compact, computation: () => false });
  private readonly drawer = viewChild.required<ElementRef<HTMLElement>>('drawer');
  private readonly search = viewChild(GlobalSearchComponent);

  /** Where the focus goes when the drawer closes: its button, unless a screen was chosen in it. */
  private afterDrawer = DRAWER_BUTTON;

  private readonly modals = inject(ModalStackService);

  /** Open, the drawer is a dialog: the focus inside, and nothing behind it answering. */
  private readonly drawerIsModal = afterRenderEffect((onCleanup) => {
    if (!this.drawerOpen()) return;
    const drawer = this.drawer().nativeElement;
    const leave = this.modals.enter(drawer);
    drawer.focus();
    onCleanup(() => {
      leave();
      // A window opened from the drawer has the focus already, and keeps it.
      const active = document.activeElement;
      if (active === document.body || drawer.contains(active)) this.shell.querySelector<HTMLElement>(this.afterDrawer)?.focus();
      this.afterDrawer = DRAWER_BUTTON;
    });
  });

  openDrawer(): void {
    this.openMenu.set(null);
    this.drawerOpen.set(true);
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  isGracePeriodActive(): boolean {
    const org = this.authService.currentUser()?.organization;
    if (!org?.gracePeriodEnd) return false;
    return new Date(org.gracePeriodEnd) > new Date();
  }

  /**
   * The company's brand — colour, typeface, logo — comes from the server whenever a company opens,
   * so every member sees the brand its administrator saved, not whatever this browser cached.
   */
  private readonly brandingFollowsCompany = effect(() => {
    const organizationId = this.authService.currentUser()?.organizationId ?? null;
    if (!organizationId) return;
    untracked(() => this.branding.follow(organizationId));
  });

  /** The bell lists the active company's notices; a switch reloads them. */
  private readonly notificationsFollowCompany = effect(() => {
    const organizationId = this.authService.currentUser()?.organizationId ?? null;
    untracked(() => this.notificationCenter.setActiveOrganization(organizationId));
  });

  ngOnInit(): void {
    this.notificationCenter.initialize();
    this.tabPersistence.restoreState();
    this.tabKeyboard.init();

    // Something was chosen in the drawer —even the screen already open—: it closes, and the focus goes
    // to that screen.
    this.router.events
      .pipe(filter((e) => (e instanceof NavigationEnd || e instanceof NavigationSkipped) && this.drawerOpen()))
      .subscribe(() => {
        this.afterDrawer = '#main-content';
        this.drawerOpen.set(false);
      });
  }

  authService = inject(AuthService);
  //  El topbar HACE de barra de título en el escritorio. Este servicio dice si
  //  estamos ahí, en qué sistema, y ejecuta las acciones de ventana.
  readonly desktop = inject(DesktopWindowService);
  /** Language and theme in the user menu (QA M-10). */
  protected readonly languageService = inject(LanguageService);
  protected readonly themeService = inject(ThemeService);
  protected readonly THEME_MODES = ['light', 'dark', 'system'] as const;
  protected readonly router = inject(Router);
  private readonly location = inject(Location);

  private readonly currentFragment = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => {
        const url = this.router.url;
        const idx = url.indexOf('#');
        return idx >= 0 ? url.slice(idx + 1) : '';
      }),
      startWith(
        (() => {
          const url = this.router.url;
          const idx = url.indexOf('#');
          return idx >= 0 ? url.slice(idx + 1) : '';
        })(),
      ),
    ),
    { initialValue: '' },
  );

  private readonly settingsAddress = computed(() => readSettingsFragment(this.currentFragment()));
  readonly isSettingsOpen = computed(() => this.settingsAddress() !== null);
  /** `section`, `section/action` or nothing: what the link brought for it is read by the section itself. */
  readonly settingsSection = computed(() => {
    const address = this.settingsAddress();
    return [address?.section, address?.action].filter(Boolean).join('/');
  });

  openSettings(section?: string): void {
    void this.router.navigate([], { fragment: settingsFragment(section), queryParamsHandling: 'preserve' });
  }

  closeSettings(): void {
    const path = this.router.url.split('#')[0];
    this.router.navigateByUrl(path);
  }

  /** The feedback actions, unfolded inside the account menu. */
  protected readonly isFeedbackOpen = signal(false);

  //  Las clases del armazón, en un solo binding. Aparte del cajón del teléfono
  //  (`drawer-open`), marcan si el topbar actúa como barra de título del
  //  escritorio y en qué sistema: el SCSS reordena la rejilla, activa el
  //  arrastre y reserva el hueco de los semáforos según estas clases.
  @HostBinding('class')
  get layoutClass(): string {
    const classes: string[] = [];
    if (this.drawerOpen()) classes.push('drawer-open');
    if (this.desktop.isDesktop()) classes.push('desktop');
    if (this.desktop.isMac()) classes.push('platform-mac');
    if (this.desktop.isWindows()) classes.push('platform-windows');
    // While dragging the sidebar edge, the grid-template-columns transition is suspended so the
    // column tracks the pointer instead of easing toward each new width (which would feel laggy).
    if (this.isResizing()) classes.push('is-resizing');
    return classes.join(' ');
  }

  /**
   * The chosen sidebar width, written to the grid's `--panel-width`. `null` while the reader has
   * not resized, so the responsive CSS defaults keep deciding (see SidebarResizeService).
   */
  @HostBinding('style.--panel-width')
  get panelWidth(): string | null {
    return this.sidebarResize.widthStyle();
  }

  // ── Sidebar resize ──────────────────────────────────────────────────────────
  protected readonly sidebarResize = inject(SidebarResizeService);
  protected readonly SIDEBAR_MIN = SidebarResizeService.MIN;
  protected readonly SIDEBAR_MAX = SidebarResizeService.MAX;
  protected readonly isResizing = signal(false);

  onSidebarResizeStart(): void {
    this.isResizing.set(true);
  }

  onSidebarResize(width: number): void {
    this.sidebarResize.setWidth(width);
  }

  onSidebarResizeEnd(): void {
    this.isResizing.set(false);
  }

  stopImpersonation(): void {
    this.authService.stopImpersonation().subscribe();
  }

  // Íconos expuestos a la plantilla
  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly BellIcon = Bell;
  protected readonly UserIcon = User;
  protected readonly SettingsIcon = Settings;
  protected readonly LogOutIcon = LogOut;
  protected readonly ChevronDownIcon = ChevronDown;
  protected readonly XIcon = X;
  protected readonly ArrowRightIcon = ArrowRight;
  protected readonly ArrowLeftIcon = ArrowLeft;
  protected readonly ContactsIcon = ContactsIcon;
  protected readonly UserIcon2 = UserIcon2;
  protected readonly MenuIcon = Menu; // ✅ Toggle de sidebar
  protected readonly HelpCircleIcon = HelpCircle;
  protected readonly KeyboardIcon = Keyboard;
  protected readonly CopilotIcon = Sparkles;
  protected readonly MessageSquareIcon = MessageSquare;
  protected readonly BugIcon = Bug;
  protected readonly LightbulbIcon = Lightbulb;
  protected readonly StarIcon = Star;
  protected readonly MinimizeIcon = Minus; // Control de ventana
  protected readonly MaximizeIcon = Square; // Control de ventana
  protected readonly RestoreIcon = Copy; // Control de ventana (maximizada)
  protected readonly CloseWindowIcon = X; // Control de ventana

  toggleFeedback(): void {
    this.isFeedbackOpen.update((isOpen) => !isOpen);
  }

  /**
   * Marcador de posición para Ayuda, Atajos y las acciones de Feedback.
   *
   * Todavía no hay backend ni destino real para estas opciones, así que en vez
   * de un botón muerto se avisa —sin interrumpir— de que la función llegará
   * pronto. Cuando exista el flujo real cada botón llamará a su propia acción y
   * este método desaparecerá.
   */
  comingSoon(): void {
    this.leaveMenu();
    this.notifications.showInfo('feedback.coming_soon');
  }

  /**
   * The copilot panel. Offered to whoever holds `ai_copilot:use` in a company whose plan includes
   * the assistant: offered on the permission alone, it opened on a 403 for every plan without it
   * (IA-01).
   */
  readonly isCopilotOpen = signal(false);
  readonly canUseCopilot = computed(
    () => this.authService.hasPermissions(['ai_copilot:use']) && this.authService.hasFeature('ai_assistant'),
  );

  private readonly copilotPanel = viewChild<unknown, ElementRef<HTMLElement>>('copilotPanel', { read: ElementRef });
  /** What had the focus when the panel opened: a button of the bar, or the field a shortcut was pressed in. */
  private copilotOpener: Element | null = null;

  toggleCopilot(): void {
    if (this.isCopilotOpen()) return this.closeCopilot();
    this.copilotOpener = document.activeElement;
    this.isCopilotOpen.set(true);
  }

  /** The focus goes back to where it was, unless the person already took it out of the panel. */
  closeCopilot(): void {
    const inside = this.copilotPanel()?.nativeElement.contains(document.activeElement);
    if (inside && this.copilotOpener instanceof HTMLElement) this.copilotOpener.focus();
    this.isCopilotOpen.set(false);
  }

  /** The keyboard-shortcuts help window. */
  readonly isShortcutsOpen = signal(false);

  openShortcuts(): void {
    this.leaveMenu();
    this.isShortcutsOpen.set(true);
  }

  closeShortcuts(): void {
    this.isShortcutsOpen.set(false);
  }

  /**
   * Dispatch the global application shortcuts. Returns true when one fired, so the caller stops.
   *
   * These are the Teams-style "General" shortcuts that make sense for an ERP — show this help,
   * jump to search, open settings or help, step through history, report a problem — each bound to
   * an action the shell already has. Everything is read from `ShortcutsService` by id, so a rebind
   * in the dialog moves the key here too.
   */
  private handleAppShortcut(event: KeyboardEvent): boolean {
    const run = (action: () => void): boolean => {
      event.preventDefault();
      action();
      return true;
    };
    if (this.shortcuts.matches(event, 'app.show_shortcuts')) return run(() => this.openShortcuts());
    if (this.shortcuts.matches(event, 'app.search')) return run(() => this.focusSearch());
    if (this.shortcuts.matches(event, 'app.settings')) return run(() => this.openSettings());
    if (this.shortcuts.matches(event, 'app.help')) return run(() => this.comingSoon());
    if (this.shortcuts.matches(event, 'app.back')) return run(() => this.location.back());
    if (this.shortcuts.matches(event, 'app.forward')) return run(() => this.location.forward());
    if (this.shortcuts.matches(event, 'app.report_problem')) return run(() => this.comingSoon());
    if (this.shortcuts.matches(event, 'app.copilot') && this.canUseCopilot()) return run(() => this.toggleCopilot());
    return false;
  }

  private focusSearch(): void {
    this.drawerOpen.set(false);
    this.openMenu.set(null);
    this.search()?.focus();
  }

  /**
   * Doble clic sobre la zona de arrastre del topbar: maximiza o restaura.
   *
   * Solo en Windows/Linux. En macOS lo resuelve el propio sistema sobre la
   * región `-webkit-app-region: drag` (según la preferencia de «doble clic en la
   * barra de título»), así que aquí no se toca para no duplicar el gesto. Se
   * ignora cualquier doble clic que caiga sobre un elemento interactivo —esos
   * son `no-drag` y tienen su propia acción—, de modo que un doble clic en el
   * buscador o en un botón nunca redimensiona la ventana.
   */
  onTitlebarDoubleClick(event: MouseEvent): void {
    if (!this.desktop.showsWindowControls()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(this.INTERACTIVE_TOPBAR_SELECTOR)) return;
    this.desktop.toggleMaximize();
  }

  //  Lo que NO arrastra la ventana ni la maximiza al doble clic: todo lo que ya
  //  tiene una acción propia. Es el mismo conjunto que el SCSS marca como
  //  `no-drag`, escrito aquí una vez para el guardado del doble clic.
  private readonly INTERACTIVE_TOPBAR_SELECTOR =
    'button, a, input, select, textarea, [role="button"], [contenteditable="true"],' +
    'app-global-search, .user-menu, .notification-menu, .quick-create-menu,' +
    'app-theme-toggle, .window-controls';

  goBack(): void {
    this.location.back();
  }

  goForward(): void {
    this.location.forward();
  }

  /** The notice opens what it is about; the panel closes behind it. */
  openNotification(notification: Notification): void {
    this.leaveMenu();
    this.notificationCenter.open(notification);
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    // Escape closes what the shell has open, and only that: a dialog or a menu inside the drawer takes
    // its own first.
    if (event.key === 'Escape' && !event.defaultPrevented && (this.openMenu() || this.drawerOpen())) {
      event.preventDefault();
      if (this.openMenu()) this.leaveMenu();
      else this.closeDrawer();
      return;
    }
    // The shortcuts editor owns the keyboard while capturing a new binding; stand down.
    if (this.shortcuts.capturing()) return;

    // Global application shortcuts (open search/settings/help, navigate history…). Handled before
    // the typing gate so ⌘K or ⌘. work even from inside a field. The service itself keeps an
    // Alt+Shift chord from firing while typing (QA A-14); one with Ctrl/⌘ is never a character.
    if (this.handleAppShortcut(event)) return;

    if (this.isTypingContext(event.target)) return;

    // The service matches on the EFFECTIVE binding (which the reader may have rebound) and on
    // `event.code`, not `event.key` — on macOS Option is a compose key, so Option+Shift+I yields a
    // dead-key character instead of 'i' and `event.key` would never match.
    const match = this.shortcuts.matchCreate(event);
    // Only the shortcuts of this person match: one to a screen they may not open does nothing.
    if (!match?.route) return;

    event.preventDefault();
    this.openMenu.set(null);
    this.router.navigateByUrl(match.route);
  }

  private isTypingContext(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return (
      target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
    );
  }
}
