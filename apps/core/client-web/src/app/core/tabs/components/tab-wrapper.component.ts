import {
  Component, ChangeDetectionStrategy, ErrorHandler, ViewChild, ViewContainerRef, ElementRef,
  AfterViewInit, OnDestroy, ComponentRef, Injector, Type, EffectRef, inject, effect, signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, convertToParamMap, Params } from '@angular/router';
import { of } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { TabStateService } from '../tab-state.service';
import { TabRegistryService } from '../tab-registry.service';
import { TabEventBusService } from '../tab-event-bus.service';
import { TAB_CONTEXT, TabContext } from '../tab-context';
import { WindowReadsService } from '../../http/reads/window-reads.service';
import { WINDOW_SURFACE, type WindowSurface } from '../../http/reads/window-surface';
import { DialogService } from '../../services/dialog.service';
import { WindowReadsNoticeComponent } from './window-reads-notice.component';
import { TabModel, TabType, isTabAware } from '../tab.model';

interface WrapperParams {
  /** Única identidad que necesita: todo lo demás se deriva del WorkspaceStore. */
  tabId: string;
}

/**
 * Monta el componente perezoso de una pestaña (§5/§11).
 *
 * ## Por qué se conduce por `tabId` y no por parámetros congelados
 *
 * Antes recibía `load`, `inputs` y `context` ya resueltos al crear el panel. Eso
 * ataba el contenido al instante de apertura: la vista previa reutilizable —que
 * cambia de ruta SIN cambiar de panel— no tenía forma de recargarse, y el layout
 * de Dockview no se podía serializar (una función `load` no cabe en JSON).
 *
 * Ahora el wrapper solo guarda el `tabId`, lee su pestaña del store de forma
 * reactiva y **recarga el componente en el sitio** cuando cambia la ruta/entidad
 * (reutilización de la vista previa). Resuelve `load` del registro, así que sus
 * `params` son serializables y el layout puede persistirse.
 *
 * Como Dockview NO destruye el DOM de las pestañas inactivas, reenvía además los
 * hooks `TabAware` para pausar/reanudar trabajo costoso, y guarda/restaura scroll.
 */
@Component({
  selector: 'app-tab-wrapper',
  standalone: true,
  imports: [CommonModule, WindowReadsNoticeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // What this window could not read is known by its pieces — its lists, its empty states — and by
  // its frame through the same object (V-22).
  providers: [{ provide: WINDOW_SURFACE, useFactory: () => inject(TabWrapperComponent).surface }],
  template: `
    <div class="tab-scroll" #scroll>
      <app-window-reads-notice />
      @if (loading()) {
        <div class="tab-loading">
          <div class="tab-spinner"></div>
        </div>
      }
      @if (failed()) {
        <!--
          Un fallo al montar la página se ve y se puede reintentar. Antes el panel quedaba en blanco
          sin ninguna pista (QA C-01): la causa solo aparecía en la consola.
        -->
        <div class="tab-error" role="alert">
          <p class="tab-error__title">{{ failureTitle }}</p>
          <button type="button" class="tab-error__retry" (click)="retry()">{{ retryLabel }}</button>
        </div>
      }
      <ng-container #host></ng-container>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; width: 100%; }
    /* The window paints its own background: a page shorter than it left a white band below. */
    .tab-scroll { height: 100%; width: 100%; overflow: auto; position: relative; background: var(--surface-canvas); }
    .tab-loading {
      position: absolute; inset: 0; display: flex; align-items: center;
      justify-content: center; background: var(--bg-primary); z-index: 1;
    }
    .tab-spinner {
      width: 32px; height: 32px; border-radius: 50%;
      border: 3px solid var(--border-color);
      border-top-color: var(--accent-primary);
      animation: tab-spin 0.8s linear infinite;
    }
    @keyframes tab-spin { to { transform: rotate(360deg); } }
    .tab-error {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 12px; padding: 48px 16px; color: var(--text-secondary); text-align: center;
    }
    .tab-error__title { margin: 0; font-size: 0.95rem; }
    .tab-error__retry {
      padding: 6px 14px; border-radius: 6px; border: 1px solid var(--border-color);
      background: var(--bg-secondary); color: var(--text-primary); cursor: pointer;
    }
  `],
})
export class TabWrapperComponent implements AfterViewInit, OnDestroy {
  private tabState = inject(TabStateService);
  private registry = inject(TabRegistryService);
  private bus = inject(TabEventBusService);
  private parentInjector = inject(Injector);
  private readonly reads = inject(WindowReadsService);
  private readonly dialog = inject(DialogService);
  private readonly errorHandler = inject(ErrorHandler);

  /** This window, as the pieces mounted inside it know it. The id is Dockview's, known only later. */
  readonly surface: WindowSurface = surfaceOf(
    () => this.tabId,
    () => void this.reload(),
    () => Object.values(this.currentTab()?.routeParams ?? {}).map(String),
  );

  @ViewChild('host', { read: ViewContainerRef, static: true }) host!: ViewContainerRef;
  @ViewChild('scroll', { static: true }) scrollRef!: ElementRef<HTMLElement>;

  /** Inyectado por Dockview. */
  params!: WrapperParams;
  api: any;

  readonly loading = signal(true);
  readonly failed = signal(false);
  private readonly translate = inject(TranslateService, { optional: true });
  get failureTitle(): string {
    return this.t('tabs.mount_failed');
  }
  get retryLabel(): string {
    return this.t('common.retry');
  }

  private compRef?: ComponentRef<unknown>;
  private activeSub?: { dispose: () => void };
  private reloadRef?: EffectRef;
  /** Firma del contenido montado, para no recargar ante cambios irrelevantes. */
  private mountedSig = '';
  /** Waiting for the first activation of a tab that opened hidden. */
  private pendingMount?: { dispose: () => void };
  private destroyed = false;

  private get tabId(): string {
    return this.params?.tabId ?? this.api?.id ?? '';
  }

  async ngAfterViewInit(): Promise<void> {
    const tab = this.currentTab();
    if (!tab) {
      // Sin pestaña no hay nada que montar. Ocurre cuando el adaptador de Dockview no entrega los
      // `params` del panel (p. ej. una versión de `dockview-angular` desalineada con `dockview`,
      // QA C-01): se deja constancia y se enseña el error en vez de un panel vacío.
      console.error('[tab-wrapper] El panel no trae un tabId resoluble', { params: this.params, id: this.api?.id });
      this.loading.set(false);
      this.failed.set(true);
      return;
    }

    // Mounted on first sight, not at birth (QA A-04). A restored workspace created every page at
    // once, hidden ones included, so opening «Nueva factura» fired the requests of twelve other
    // screens and pushed the API into rate limiting. A hidden tab now waits until it is shown.
    if (this.api?.isVisible === false && typeof this.api.onDidVisibilityChange === 'function') {
      this.loading.set(true);
      await new Promise<void>((resolve) => {
        const sub = this.api.onDidVisibilityChange((e: { isVisible: boolean }) => {
          if (!e.isVisible) return;
          sub?.dispose?.();
          this.pendingMount = undefined;
          resolve();
        });
        this.pendingMount = sub;
      });
      if (this.destroyed) return;
    }

    const current = this.currentTab() ?? tab;
    await this.mount(current);
    this.mountedSig = this.signature(current);

    // Recarga reactiva: al reutilizar la vista previa, la MISMA pestaña cambia de
    // ruta/entidad. Se recarga el componente en su sitio (sin crear otro panel).
    // El trabajo se aplaza a un microtask para no escribir señales dentro del
    // efecto ni bloquear su ejecución síncrona.
    this.reloadRef = effect(() => {
      const t = this.currentTab();
      const sig = t ? this.signature(t) : '';
      if (!t || sig === this.mountedSig) return;
      this.mountedSig = sig;
      const target = t;
      queueMicrotask(() => void this.remount(target));
    }, { injector: this.parentInjector });

    // Promotor de edición (estilo VS Code): en cuanto se ESCRIBE algo dentro de una
    // vista previa, la pestaña se fija. Es lo que hace seguro reutilizar la preview
    // en formularios de edición: hojear reemplaza contenido, pero editar deja de ser
    // efímero antes de que el siguiente clic pueda pisar cambios sin guardar. Vive
    // aquí y no en cada página: 24 formularios no llaman a `markDirty`.
    const scroll = this.scrollRef?.nativeElement;
    if (scroll) {
      for (const ev of TabWrapperComponent.EDIT_EVENTS) {
        scroll.addEventListener(ev, this.promoteOnEdit, true);
      }
      for (const ev of TabWrapperComponent.INTERACTION_EVENTS) {
        scroll.addEventListener(ev, this.noteInteraction, true);
      }
    }

    // Reenvía hooks de activación/desactivación y pausa la detección de cambios de las inactivas.
    if (this.api?.onDidActiveChange) {
      this.activeSub = this.api.onDidActiveChange((e: { isActive: boolean }) => {
        if (e.isActive) {
          this.reattachCd();
          this.callHook('onTabActivated');
          this.restoreScroll();
        } else {
          this.saveScroll();
          this.callHook('onTabDeactivated');
          this.detachCd();
        }
      });
    }

    // Una pestaña abierta en segundo plano nace inactiva: su DOM existe pero no debe consumir
    // ciclos de render hasta que se mire.
    if (this.api && this.api.isActive === false) this.detachCd();
  }

  /**
   * Suelta la vista de la detección de cambios global mientras la pestaña está oculta.
   *
   * Dockview NO destruye el DOM de las pestañas inactivas, así que sin esto Angular seguía
   * comprobando 20 páginas en cada tic por una sola visible. Los timers, sockets y suscripciones
   * de la página siguen vivos —para eso está `TabAware`—; lo que se pausa es solo el repintado de
   * algo que nadie ve. Al reactivar se re-vincula y se fuerza un refresco.
   */
  private detachCd(): void {
    try { this.compRef?.changeDetectorRef.detach(); } catch { /* noop */ }
  }

  private reattachCd(): void {
    const cdr = this.compRef?.changeDetectorRef;
    if (!cdr) return;
    try {
      cdr.reattach();
      cdr.markForCheck();
    } catch { /* noop */ }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.pendingMount?.dispose?.();
    this.reads.clear(this.tabId);
    this.saveScroll();
    const scroll = this.scrollRef?.nativeElement;
    if (scroll) {
      for (const ev of TabWrapperComponent.EDIT_EVENTS) {
        scroll.removeEventListener(ev, this.promoteOnEdit, true);
      }
      for (const ev of TabWrapperComponent.INTERACTION_EVENTS) {
        scroll.removeEventListener(ev, this.noteInteraction, true);
      }
    }
    this.reloadRef?.destroy();
    this.activeSub?.dispose?.();
    this.compRef?.destroy();
  }

  /** Eventos que delatan una edición real (no un simple clic o desplazamiento). */
  private static readonly EDIT_EVENTS = ['beforeinput', 'change', 'paste'] as const;

  /**
   * Reacciona al primer signo de edición dentro del contenido de la pestaña.
   *
   * En un registro o un formulario (`RECORD` / `WIZARD`) editar significa «cambios sin guardar»:
   * se marca sucia —lo que además fija una vista previa—, así el aviso de cierre y el `beforeunload`
   * dejan de ser promesas vacías incluso para las 24 páginas que nunca llamaron a `markDirty`. En
   * una lista o un informe no hay nada que guardar (escribir en un filtro no es un cambio pendiente),
   * así que ahí una interacción solo FIJA la vista previa, sin ensuciarla.
   *
   * Los controles de VISTA (`[data-view-control]`: buscar dentro de un diagrama, elegir su
   * profundidad) no cuentan como edición.
   *
   * Una página que gestione su propio estado sucio con `TAB_CONTEXT.markDirty/markClean` sigue
   * mandando: esto solo actúa como red de seguridad y nunca vuelve a ensuciar tras un `markClean`
   * mientras el usuario no edite de nuevo.
   */
  private readonly promoteOnEdit = (event: Event): void => {
    // A control that only changes how the window is VIEWED — a search box over a diagram, a depth
    // selector — is not an edit: typing in it marked the relationship map «unsaved», and closing
    // the map then asked to discard changes that did not exist. Such controls opt out by sitting
    // inside `[data-view-control]`.
    if ((event.target as Element | null)?.closest?.('[data-view-control]')) return;
    const tab = this.currentTab();
    if (!tab) return;
    if (tab.type === TabType.RECORD || tab.type === TabType.WIZARD) {
      if (!tab.isDirty) this.tabState.markDirty(this.tabId);
    } else if (tab.isPreview) {
      this.tabState.markPermanent(this.tabId);
    }
  };

  /** Pulsaciones que pueden abrir otra ventana desde el contenido (clic en una fila, Intro). */
  private static readonly INTERACTION_EVENTS = ['pointerdown', 'keydown'] as const;

  /** Si lo que se pulsa aquí abre otra ventana, esta vista previa se fija (ver `noteContentInteraction`). */
  private readonly noteInteraction = (): void => this.tabState.noteContentInteraction(this.tabId);

  // ── montaje ────────────────────────────────────────────────────────────

  private currentTab(): TabModel | undefined {
    return this.tabState.tabs().find((t) => t.id === this.tabId);
  }

  /** Ruta + entidad + query: lo que define «qué se muestra» dentro del panel. */
  private signature(t: TabModel): string {
    return `${t.route}|${t.entityKey ?? ''}|${JSON.stringify(t.queryParams ?? {})}`;
  }

  /**
   * Loads the screen again because something it needed did not come back. Mounting it again is the
   * only way that serves every screen — each reads its catalogues once, when it opens — and it
   * would lose what was typed, so with unsaved work it asks first.
   */
  async reload(): Promise<void> {
    if (this.currentTab()?.isDirty) {
      const accepted = await this.dialog.confirm({
        title: 'window_reads.reload_confirm_title',
        message: 'window_reads.reload_confirm_message',
        confirmText: 'window_reads.reload_confirm_action',
        variant: 'danger',
      });
      if (!accepted) return;
      this.tabState.markClean(this.tabId);
    }
    this.retry();
  }

  /** Reintenta el montaje tras un fallo (red caída al cargar el chunk, error transitorio). */
  retry(): void {
    const tab = this.currentTab();
    if (!tab) return;
    this.failed.set(false);
    void this.remount(tab);
  }

  private t(key: string): string {
    const value = this.translate?.instant(key);
    return typeof value === 'string' ? value : key;
  }

  private async mount(tab: TabModel): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    const { definition } = this.registry.resolve(tab.route);
    try {
      const type = (await definition.load()) as Type<unknown>;
      const tabId = tab.id;
      const context: TabContext = {
        tabId,
        type: tab.type,
        route: tab.route,
        title: tab.title,
        icon: tab.icon,
        params: tab.routeParams ?? {},
        query: tab.queryParams ?? {},
        // The manifest's static `data`, e.g. `{ side: 'payables' }`. Reaches the page through the
        // `ActivatedRoute` below as well, which is where the pages that use it actually look.
        data: definition.data ?? {},
        // Acciones ligadas a ESTA pestaña: la página no necesita el `tabId` ni el store.
        setTitle: (title: string) => this.tabState.updateTitle(tabId, title),
        markDirty: (isDirty = true) => this.tabState.markDirty(tabId, isDirty),
        markClean: () => this.tabState.markClean(tabId),
        replaceRoute: (route, options) => this.tabState.replaceRoute(tabId, route, options),
        close: () => this.tabState.removeTabSilently(tabId, false),
        registerSaveHandler: (handler) => this.tabState.registerSaveHandler(tabId, handler),
        emit: (event) => this.bus.emit(event),
      };
      const injector = Injector.create({
        providers: [
          { provide: TAB_CONTEXT, useValue: context },
          // An `ActivatedRoute` that describes THIS TAB.
          //
          // Windows are mounted here, not by the router outlet, so a page that reads its record id
          // from `ActivatedRoute` — which is how nine of them read it — was injected the SHELL's
          // route, whose `paramMap` has no `:id`. The symptom was not an error but a screen that
          // never asked for anything: the invoice detail sat on "Loading" forever and the vendor
          // bill answered "The bill was not found", both without a single request leaving the
          // browser. Every document in the product could be created and none could be reopened.
          //
          // Params already travel to these components as inputs; this adds the other half of the
          // contract so a page written against the router works unchanged inside a tab. Only the
          // members those pages use are populated (`params`, `paramMap`, their query counterparts
          // and `snapshot`) — `relativeTo` navigation is not among them, and the one page that
          // uses it is mounted by the router, where it still gets the real thing.
          {
            provide: ActivatedRoute,
            useValue: tabActivatedRoute(context.params, context.query, context.data),
          },
        ],
        parent: this.parentInjector,
      });

      this.reads.clear(tabId);
      const leave = this.reads.enter(tabId);
      try {
        this.compRef = this.host.createComponent(type, { injector });
        this.applyInputs(type, { ...(tab.routeParams ?? {}), ...(tab.queryParams ?? {}) });
        // The first pass runs here and not on the next tick, so that what the page asks for in
        // `ngOnInit` is known to be this window's even when two windows open at once.
        this.firstPass(this.compRef);
      } finally {
        leave();
      }

      this.tabState.setLoading(tab.id, false);
      this.loading.set(false);
      queueMicrotask(() => this.restoreScroll());
    } catch (err) {
      console.error('[tab-wrapper] Error montando el componente de la pestaña', err);
      this.loading.set(false);
      this.failed.set(true);
    }
  }

  /** An error in the first render is reported like any other render's; it does not undo the mount. */
  private firstPass(ref: ComponentRef<unknown>): void {
    try {
      ref.changeDetectorRef.detectChanges();
    } catch (error) {
      this.errorHandler.handleError(error);
    }
    ref.changeDetectorRef.markForCheck();
  }

  /** Sustituye el componente montado por el de la nueva ruta (misma pestaña). */
  private async remount(tab: TabModel): Promise<void> {
    this.compRef?.destroy();
    this.compRef = undefined;
    this.host.clear();
    await this.mount(tab);
  }

  private applyInputs(type: Type<unknown>, inputs: Record<string, unknown>): void {
    if (!this.compRef) return;
    const declared = (type as any)?.ɵcmp?.inputs as Record<string, unknown> | undefined;
    const allowed = declared ? new Set(Object.keys(declared)) : null;
    for (const [key, value] of Object.entries(inputs)) {
      if (value === undefined) continue;
      if (allowed && !allowed.has(key)) continue;
      try {
        this.compRef.setInput(key, value);
      } catch {
        /* input no declarado: se ignora de forma segura */
      }
    }
  }

  private callHook(hook: 'onTabActivated' | 'onTabDeactivated'): void {
    const instance = this.compRef?.instance;
    if (isTabAware(instance)) instance[hook]?.();
  }

  private restoreScroll(): void {
    const top = this.currentTab()?.scrollPosition;
    if (this.scrollRef?.nativeElement && typeof top === 'number') {
      this.scrollRef.nativeElement.scrollTop = top;
    }
  }

  private saveScroll(): void {
    const el = this.scrollRef?.nativeElement;
    if (el && this.tabId) {
      this.tabState.setScroll(this.tabId, el.scrollTop);
    }
  }
}

function surfaceOf(id: () => string, reload: () => void, subject: () => readonly string[]): WindowSurface {
  return {
    get id() {
      return id();
    },
    reload,
    subject,
  };
}

/** An `ActivatedRoute`-shaped view of a tab's own parameters and data. See the provider above. */
function tabActivatedRoute(
  params: Params,
  query: Params,
  data: Record<string, unknown> = {},
): ActivatedRoute {
  const paramMap = convertToParamMap(params);
  const queryParamMap = convertToParamMap(query);

  return {
    params: of(params),
    queryParams: of(query),
    paramMap: of(paramMap),
    queryParamMap: of(queryParamMap),
    data: of(data),
    fragment: of(null),
    url: of([]),
    outlet: 'primary',
    snapshot: {
      params,
      queryParams: query,
      paramMap,
      queryParamMap,
      data,
      fragment: null,
      url: [],
      outlet: 'primary',
    },
  } as unknown as ActivatedRoute;
}
