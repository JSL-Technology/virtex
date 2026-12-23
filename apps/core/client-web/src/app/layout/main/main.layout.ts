import { BrandingService } from '../../core/services/branding';
import { LanguageService } from '../../core/services/language';
import { ThemeService } from '../../core/services/theme';
import { SearchResultTextService } from '../../core/services/search-result-text.service';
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
  WritableSignal,
  computed,
  effect,
  untracked,
  viewChild,
} from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map, startWith } from 'rxjs/operators';
import { SettingsModalComponent } from '../../features/settings/modal/settings-modal.component';
import { AuthService } from '../../core/services/auth';
import { Notification, NotificationCenterService } from '../../core/services/notification-center.service';
import { NotificationService } from '../../core/services/notification';
import { ThemeToggle } from '../../shared/components/theme-toggle/theme-toggle';
import {
  SearchService,
  SearchResultGroup,
} from '../../core/services/search.service';
import { Subject, of } from 'rxjs';
import {
  debounceTime,
  switchMap,
  catchError,
  distinctUntilChanged,
  tap,
} from 'rxjs/operators';
import {
  LucideAngularModule,
  Search,
  PlusCircle,
  Bell,
  User,
  Settings,
  LogOut,
  ChevronDown,
  LayoutDashboard,
  ShoppingCart,
  Receipt,
  Package,
  Users as ContactsIcon,
  HardHat,
  CheckSquare,
  FolderArchive,
  Database,
  UploadCloud,
  DownloadCloud,
  BookCopy,
  BarChartBig,
  Truck,
  X,
  ChevronRight,
  ArrowRight,
  FileText,
  Building,
  CreditCard,
  Calendar,
  User as UserIcon2,
  Box,
  FileSearch,
  UserPlus, // ✅ Icono añadido
  Menu, // ✅ Toggle de sidebar (responsive)
  ArrowLeft,
  HelpCircle, // ✅ Ayuda
  Keyboard, // ✅ Atajos de teclado
  MessageSquare, // ✅ Feedback (abre submenú)
  Bug, // ✅ Reportar un problema
  Lightbulb, // ✅ Sugerir una mejora
  Sparkles, // Copiloto
  Star, // ✅ Dejar una valoración
  Minus, // ✅ Control de ventana: minimizar (escritorio)
  Square, // ✅ Control de ventana: maximizar (escritorio)
  Copy, // ✅ Control de ventana: restaurar, dos cuadros superpuestos (escritorio)
  type LucideIconData,
} from 'lucide-angular';

import { Sidebar } from '../sidebar/sidebar';
import { ClickOutsideDirective } from '../../shared/directives/click-outside.directive'; // ✅ Directiva añadida
import { CompanySwitcherComponent } from './components/company-switcher/company-switcher.component';
import { BrandLogo } from '../../shared/components/brand-logo/brand-logo';
import { TabContainerComponent } from '../../core/tabs/components/tab-container.component';
import { TabPersistenceService } from '../../core/tabs/tab-persistence.service';
import { TabKeyboardService } from '../../core/tabs/tab-keyboard.service';
import { TabRouterService } from '../../core/tabs/tab-router.service';
import { DialogHostComponent } from '../../shared/components/dialog-host/dialog-host.component';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { StatusBarComponent } from '../status-bar/status-bar.component';
import { ModuleRailComponent } from '../module-rail/module-rail.component';
import { DesktopWindowService } from '../../core/windows/desktop-window.service';
import { VxSpinnerComponent } from '../../shared/components/feedback';
import { VxKbdComponent } from '../../shared/components/kbd';
import { ShortcutsDialogComponent } from '../../shared/components/shortcuts-dialog';
import { CopilotPanelComponent } from '../../features/ai/copilot/copilot-panel.component';
import { VxResizeHandleComponent } from '../../shared/components/resize-handle';
import { ShortcutsService } from '../../core/keyboard/shortcuts.service';
import { SidebarResizeService } from '../../core/services/sidebar-resize.service';

import { CanOpenDirective } from '../../core/modules/can-open.directive';
import { canAccess } from '../../core/modules/route-access';
import { resolveRoute } from '../../core/modules/module-registry';
import { ambientRead } from '../../core/http/reads/read-failure';

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [RoleNamePipe, 
    CommonModule,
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
    CanOpenDirective,
    ...FORMAT_PIPES, VxSpinnerComponent, VxKbdComponent, ShortcutsDialogComponent, VxResizeHandleComponent, CopilotPanelComponent], // ✅ Directiva añadida a los imports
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

  // ✅ Lógica para la Modal "Crear Nuevo"
  isQuickCreateModalOpen: WritableSignal<boolean> = signal(false);

  toggleQuickCreateModal(): void {
    this.isQuickCreateModalOpen.update((value) => !value);
    this.isUserMenuOpen.set(false);
    this.isNotificationMenuOpen.set(false);
  }

  closeQuickCreateModal(): void {
    this.isQuickCreateModalOpen.set(false);
  }
  // --- Fin de la lógica para la modal ---

  isGracePeriodActive(): boolean {
    const org = this.authService.currentUser()?.organization;
    if (!org?.gracePeriodEnd) return false;
    return new Date(org.gracePeriodEnd) > new Date();
  }

  /** The bell's button, so closing its panel with Escape returns the focus there. */
  private readonly notificationButton = viewChild<ElementRef<HTMLButtonElement>>('notificationButton');

  /**
   * The company's brand — colour, typeface, logo — comes from the server whenever a company opens,
   * so every member sees the brand its administrator saved, not whatever this browser cached.
   */
  private readonly brandingFollowsCompany = effect(() => {
    const organizationId = this.authService.currentUser()?.organizationId ?? null;
    if (!organizationId) return;
    untracked(() => this.branding.loadFromServer().subscribe());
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

    // Cierra el overlay del sidebar (móvil) al navegar a otra pestaña.
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd))
      .subscribe(() => this.closeSidebar());
    this.searchQuery$
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        tap((query) => {
          if (query.trim().length > 0) {
            this.isSearchLoading.set(true);
            this.isSearchOpen.set(true);
          } else {
            this.isSearchLoading.set(false);
            this.isSearchOpen.set(false);
            this.searchResults.set([]);
          }
        }),
        switchMap((query) => {
          if (query.trim().length > 0) {
            return this.searchService
              .search(query.trim(), ambientRead())
              .pipe(
                tap(() => this.searchFailed.set(false)),
                catchError(() => {
                  this.searchFailed.set(true);
                  return of([] as SearchResultGroup[]);
                }),
              );
          } else {
            return of([] as SearchResultGroup[]);
          }
        }),
      )
      .subscribe((results) => {
        this.searchResults.set(results);
        this.isSearchLoading.set(false);
      });
  }
  private elementRef = inject(ElementRef);
  authService = inject(AuthService);
  //  El topbar HACE de barra de título en el escritorio. Este servicio dice si
  //  estamos ahí, en qué sistema, y ejecuta las acciones de ventana.
  readonly desktop = inject(DesktopWindowService);
  private searchService = inject(SearchService);
  /** Result text shared with the search page, so invoices read the same in both (QA A-19). */
  protected readonly searchText = inject(SearchResultTextService);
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

  readonly isSettingsOpen = computed(() =>
    this.currentFragment().startsWith('settings'),
  );

  readonly settingsSection = computed(() => {
    const frag = this.currentFragment();
    if (frag.startsWith('settings/')) return frag.slice('settings/'.length);
    if (frag === 'settings') return 'my-profile';
    return 'my-profile';
  });

  openSettings(section = 'my-profile'): void {
    this.router.navigate([], { fragment: 'settings/' + section });
  }

  closeSettings(): void {
    const path = this.router.url.split('#')[0];
    this.router.navigateByUrl(path);
  }

  isUserMenuOpen = signal(false);
  isNotificationMenuOpen = signal(false);
  isFeedbackOpen = signal(false); // acordeón de Feedback dentro del menú de usuario
  isSidebarOpen = signal(false); // overlay de sidebar en móvil
  isSearchOpen = signal(false);

  toggleSidebar(): void {
    this.isSidebarOpen.update((v) => !v);
  }

  closeSidebar(): void {
    this.isSidebarOpen.set(false);
  }
  searchResults = signal<SearchResultGroup[]>([]);
  /** The last search did not come back: «no results» is not known. */
  readonly searchFailed = signal(false);
  isSearchLoading = signal(false);
  private searchQuery$ = new Subject<string>();

  //  Las clases del armazón, en un solo binding. Aparte del cajón móvil
  //  (`sidebar-open`), marcan si el topbar actúa como barra de título del
  //  escritorio y en qué sistema: el SCSS reordena la rejilla, activa el
  //  arrastre y reserva el hueco de los semáforos según estas clases.
  @HostBinding('class')
  get layoutClass(): string {
    const classes: string[] = [];
    if (this.isSidebarOpen()) classes.push('sidebar-open');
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
  protected readonly SearchIcon = Search;
  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly BellIcon = Bell;
  protected readonly UserIcon = User;
  protected readonly SettingsIcon = Settings;
  protected readonly LogOutIcon = LogOut;
  protected readonly ChevronDownIcon = ChevronDown;
  protected readonly XIcon = X;
  protected readonly ChevronRightIcon = ChevronRight;
  protected readonly ArrowRightIcon = ArrowRight;
  protected readonly ArrowLeftIcon = ArrowLeft;
  protected readonly DashboardIcon = LayoutDashboard;
  protected readonly MyWorkIcon = HardHat;
  protected readonly ApprovalsIcon = CheckSquare;
  protected readonly DocumentsIcon = FolderArchive;
  protected readonly PackageIcon = Package;
  protected readonly SalesIcon = ShoppingCart;
  protected readonly InvoicesIcon = Receipt;
  protected readonly InventoryIcon = Package;
  protected readonly ContactsIcon = ContactsIcon;
  protected readonly MastersIcon = Database;
  protected readonly DataImportsIcon = UploadCloud;
  protected readonly DataExportsIcon = DownloadCloud;
  protected readonly AccountingIcon = BookCopy;
  protected readonly ReportsIcon = BarChartBig;
  protected readonly PurchasingIcon = Truck;
  protected readonly FileTextIcon = FileText;
  protected readonly BuildingIcon = Building;
  protected readonly CreditCardIcon = CreditCard;
  protected readonly CalendarIcon = Calendar;
  protected readonly UserIcon2 = UserIcon2;
  protected readonly BoxIcon = Box;
  protected readonly FileSearchIcon = FileSearch;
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

  toggleUserMenu(): void {
    this.isUserMenuOpen.update((isOpen) => !isOpen);
    this.closeNotificationMenu();
    this.closeQuickCreateModal();
  }

  toggleNotificationMenu(): void {
    this.isNotificationMenuOpen.update((isOpen) => !isOpen);
    this.closeUserMenu();
    this.closeQuickCreateModal();
  }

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
    this.notifications.showInfo('feedback.coming_soon');
    this.closeUserMenu();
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

  toggleCopilot(): void {
    this.isCopilotOpen.update((open) => !open);
    this.closeUserMenu();
  }

  closeCopilot(): void {
    this.isCopilotOpen.set(false);
  }

  /** The keyboard-shortcuts help window. */
  readonly isShortcutsOpen = signal(false);

  openShortcuts(): void {
    this.isShortcutsOpen.set(true);
    this.closeUserMenu();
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

  /** Put the cursor in the top-bar search box and select what is there, ready to type over. */
  private focusSearch(): void {
    const input = (this.elementRef.nativeElement as HTMLElement).querySelector(
      '.global-search input',
    ) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }

  closeUserMenu(): void {
    this.isUserMenuOpen.set(false);
    //  El acordeón de Feedback no debe quedar abierto la próxima vez que se
    //  despliegue el menú de usuario.
    this.isFeedbackOpen.set(false);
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
    '.global-search, .user-menu, .notification-menu, .quick-create-menu,' +
    'app-theme-toggle, .window-controls';

  goBack(): void {
    this.location.back();
  }

  goForward(): void {
    this.location.forward();
  }

  // ✅ Nuevo método para cerrar notificaciones (usado por clickOutside)
  closeNotificationMenu(): void {
    this.isNotificationMenuOpen.set(false);
  }

  /** The notice opens what it is about; the panel closes behind it. */
  openNotification(notification: Notification): void {
    this.closeNotificationMenu();
    this.notificationCenter.open(notification);
  }

  navigateToSearch(query: string): void {
    if (query && query.trim().length > 0) {
      // §2/§12 P0-2: la ruta real es /global-search (sin prefijo /app).
      this.router.navigate(['/global-search'], {
        queryParams: { q: query.trim() },
      });
      this.closeSearch();
    }
  }

  onSearchInput(query: string): void {
    this.searchQuery$.next(query);
  }

  onSearchFocus(): void {
    if (this.searchResults().length > 0) {
      this.isSearchOpen.set(true);
    }
  }

  closeSearch(): void {
    this.isSearchOpen.set(false);
  }

  getIconForType(type: string): LucideIconData {
    if (!type) {
      return this.FileSearchIcon;
    }

    const lowerCaseType = type.toLowerCase();
    const iconMap: Record<string, LucideIconData> = {
      customers: this.UserIcon2,
      products: this.BoxIcon,
      invoices: this.InvoicesIcon,
      documents: this.FileTextIcon,
      companies: this.BuildingIcon,
      payments: this.CreditCardIcon,
      events: this.CalendarIcon,
      sales: this.SalesIcon,
      dashboard: this.DashboardIcon,
      inventory: this.PackageIcon,
      contacts: this.ContactsIcon,
      users: this.UserIcon2,
      settings: this.SettingsIcon,
      reports: this.ReportsIcon,
      purchases: this.PurchasingIcon,
    };

    return iconMap[lowerCaseType] || this.FileSearchIcon;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const searchElement =
      this.elementRef.nativeElement.querySelector('.global-search');
    if (searchElement && !searchElement.contains(event.target as Node)) {
      this.closeSearch();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    // Escape closes the open header menu and gives the focus back to its button (QA B-02: the
    // bell's panel stayed open). Only when one is open: Escape belongs to dialogs otherwise.
    if (event.key === 'Escape' && (this.isNotificationMenuOpen() || this.isUserMenuOpen())) {
      const notificationsWereOpen = this.isNotificationMenuOpen();
      this.closeNotificationMenu();
      this.closeUserMenu();
      if (notificationsWereOpen) this.notificationButton()?.nativeElement.focus();
      event.preventDefault();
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
    // The same rule as the menu: a shortcut to a screen the user may not open, or that no
    // manifest declares, does nothing rather than landing on a 403 or a 404.
    const target = match?.route ? resolveRoute(match.route) : null;
    if (!match?.route || !target || !canAccess(this.authService, target.entry.access)) {
      return;
    }

    event.preventDefault();
    this.closeQuickCreateModal();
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
