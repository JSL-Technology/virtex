import { planFeatureLabelKey } from '@virtex/shared/types';
import { Injectable, signal, computed, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { TabModel, TabType, OpenTabConfig } from './tab.model';
import { Router } from '@angular/router';
import { TabRegistryService } from './tab-registry.service';
import { TabPreferencesService } from './tab-preferences.service';
import { DialogService } from '../services/dialog.service';
import { NotificationAction, NotificationService } from '../services/notification';
import { TabEventBusService, TabEvent } from './tab-event-bus.service';
import { uniqueById } from './workspace-merge';

/** Handler que una página puede registrar para guardar antes de cerrar (dirty). */
export type TabSaveHandler = () => Promise<boolean> | boolean;

/** Descriptor mínimo de una pestaña cerrada, para reabrirla (Ctrl/Cmd+Shift+T). */
export interface ClosedTab {
  /** Stable id for the entry, so the tab-search list can track and reopen a specific one. */
  id: string;
  route: string;
  queryParams?: Record<string, string>;
  title: string;
  icon: string;
  /** When it was closed, for the "x minutes ago" the tab-search panel shows. */
  closedAt: Date;
}

/** Ruta de la pestaña fija por defecto (página de inicio del workspace). */
const DEFAULT_TAB_ROUTE = '/overview';

/**
 * WorkspaceStore: única fuente de verdad del conjunto de pestañas abiertas y de
 * la pestaña activa (TAB_ARCHITECTURE §6). Expone API de mutación completa.
 */
@Injectable({ providedIn: 'root' })
export class TabStateService {
  private registry = inject(TabRegistryService);
  private router = inject(Router);
  private prefs = inject(TabPreferencesService);
  private dialog = inject(DialogService);
  private notify = inject(NotificationService);
  private bus = inject(TabEventBusService);
  private translate = inject(TranslateService);

  private tabsSignal = signal<TabModel[]>([]);
  private activeTabIdSignal = signal<string | null>(null);

  /** Pila de pestañas cerradas recientemente (para reabrir). Cap sencillo. Es una señal para que
   *  el panel de búsqueda de pestañas («Cerradas recientemente») se actualice al vuelo. */
  private readonly closedTabs = signal<ClosedTab[]>([]);
  private static readonly CLOSED_STACK_MAX = 15;

  /** Límite configurable de pestañas (§10). Lo elige el usuario; ver `TabPreferencesService`. */
  get maxTabs(): number {
    return this.prefs.maxTabs();
  }

  readonly tabs = this.tabsSignal.asReadonly();
  readonly activeTabId = this.activeTabIdSignal.asReadonly();
  /** Cerradas recientemente, de la más reciente a la más antigua. */
  readonly recentlyClosed = computed(() => [...this.closedTabs()].reverse());
  readonly activeTab = computed(
    () => this.tabsSignal().find((t) => t.id === this.activeTabIdSignal()) || null
  );

  /** Hay al menos una pestaña con cambios sin guardar. */
  readonly hasDirtyTabs = computed(() => this.tabsSignal().some((t) => t.isDirty));

  private closeHandlers = new Map<string, TabSaveHandler>();

  /** Pestaña en cuyo contenido fue la última pulsación; ver `noteContentInteraction`. */
  private contentInteractionTabId: string | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      const forget = () => (this.contentInteractionTabId = null);
      document.addEventListener('pointerdown', forget, true);
      document.addEventListener('keydown', forget, true);
    }

    // A tab titled from the catalogue follows the language. Its title was translated once, when it
    // opened, so switching to Spanish left «Customers» and «Inventory adjustments» in English.
    this.translate.onLangChange.subscribe(() => {
      for (const tab of this.tabsSignal()) {
        if (tab.titleKey) this.patch(tab.id, { title: this.translate.instant(tab.titleKey) });
      }
    });

    // §9: al eliminarse un registro en otra pestaña, cerrar su pestaña RECORD.
    this.bus.on(TabEvent.RECORD_DELETED).subscribe((e) => {
      if (!e.id) return;
      const key = `${e.entity}:${e.id}`;
      const tab = this.getTabByEntityKey(key);
      // El registro ya no existe: no tiene sentido ofrecer reabrir la pestaña.
      if (tab) this.removeTabSilently(tab.id, false);
    });
  }

  // ── Apertura / activación ────────────────────────────────────────────────

  /**
   * Opens the page, or focuses the tab that already shows it. False when it refused — no permission,
   * or no room for another tab — and the person stays where they were.
   */
  openTab(config: OpenTabConfig): boolean {
    const { definition, params } = this.registry.resolve(config.route);

    // §5.3 / §10: permisos y plan (espejo de permissionsGuard).
    const denial = this.registry.denial(definition);
    if (denial) {
      if (denial === 'plan' && definition.feature) {
        // A different answer from a missing permission, with a different remedy: the company's
        // plan, not the person's role (IA-02).
        this.notify.showWarning('core.tabs.not_in_plan', { feature: this.translate.instant(planFeatureLabelKey(definition.feature)) });
      } else if (denial === 'product') {
        // Neither the role nor the plan: no product the company works under runs on this module.
        this.notify.showWarning('core.tabs.not_in_products');
      } else {
        this.notify.showWarning('core.tabs.you_do_not_have_permission_open');
      }

      /**
       * Una entrada EN FRÍO acaba en la página que lo explica, no en el escritorio.
       *
       * Con ventanas abiertas, el aviso basta: quien hizo clic sigue donde estaba y no se le
       * arranca de su trabajo. Pero al abrir la aplicación en esa URL —un marcador, un enlace
       * compartido, un refresco— no hay ventanas, no hay nada que enseñar, y el usuario aterrizaba
       * en «/overview» sin una palabra sobre por qué: el aviso se emite antes de que exista el
       * anfitrión de avisos y se pierde. `/unauthorized` nombra la URL intentada y ofrece pedir
       * acceso, que es exactamente lo que hace falta saber.
       */
      if (this.tabsSignal().length === 0) {
        void this.router.navigate(['/unauthorized'], {
          queryParams: {
            url: config.route,
            ...(denial === 'plan' && definition.feature ? { feature: definition.feature } : {}),
            ...(denial === 'product' && definition.module ? { module: definition.module } : {}),
          },
        });
      }
      return false;
    }

    const entityKey = definition.entityKeyFn
      ? definition.entityKeyFn(params, config.queryParams)
      : undefined;

    // ¿Abrir como vista previa (efímera y reutilizable)? Explícito si viene en el
    // config; si no, según la preferencia del usuario y qué representa la ventana.
    const asPreview =
      definition.tabType !== TabType.PINNED &&
      definition.previewable !== false &&
      (config.preview ??
        (this.prefs.enablePreview() && this.isPreviewable(definition.tabType)));

    // Deduplicación de instancias.
    if (entityKey) {
      const existing = this.tabsSignal().find((t) => t.entityKey === entityKey);
      if (existing) {
        // Sincroniza queryParams si cambiaron (filtros/estado de vista).
        if (config.queryParams) this.patch(existing.id, { queryParams: config.queryParams });
        // Reabrir en modo permanente sobre una vista previa existente la fija
        // (doble clic / navegación explícita = «mantener abierta»).
        if (!asPreview && existing.isPreview) this.markPermanent(existing.id);
        if (config.activate !== false) this.activateTab(existing.id);
        return true;
      }
    }

    // `definition.title` es una CLAVE de i18n (`page_titles.invoices`), no texto: hay que
    // traducirla o la pestaña muestra la clave en crudo. `config.title` y `titleFn(...)` ya vienen
    // resueltos (p. ej. «Factura n.º 123»), así que no se tocan. Si i18n aún no cargó, `instant`
    // devuelve la clave y el pipe `translate` de la cabecera la resuelve al terminar de cargar.
    const titleKey = config.title || definition.titleFn ? undefined : (definition.title ?? 'tabs.new_tab');
    const title = config.title
      ?? (definition.titleFn ? definition.titleFn(params) : undefined)
      ?? this.translate.instant(titleKey as string);
    const icon = config.icon || definition.icon || 'File';
    const routeParams = { ...params, ...(config.routeParams ?? {}) };

    // Reutiliza la ÚNICA pestaña de vista previa si ya existe: reemplaza su
    // contenido en el sitio en vez de acumular otra pestaña al lado. Es lo que
    // hace que ir abriendo registros no deje un reguero de pestañas.
    if (asPreview) {
      // Never a window declared non-previewable, even one persisted as a preview by an older build:
      // reusing the relationship map's tab for the document opened FROM it replaced the map.
      const preview = this.tabsSignal().find(
        (t) => t.isPreview && t.isCloseable && this.registry.resolve(t.route).definition.previewable !== false,
      );
      // Abierta DESDE la propia vista previa (una fila de su lista): esa pestaña se usó, se fija y
      // la nueva ocupa otra al lado.
      if (preview && this.contentInteractionTabId === preview.id) this.markPermanent(preview.id);
      else if (preview) {
        this.reusePreview(preview.id, {
          type: definition.tabType,
          title,
          titleKey,
          icon,
          route: this.canonicalRoute(config.route),
          routeParams,
          queryParams: config.queryParams,
          entityKey,
        });
        if (config.activate !== false) this.activateTab(preview.id);
        return true;
      }
    }

    // §10: respetar el máximo de pestañas.
    if (!this.enforceMaxTabs()) return false;

    const now = new Date();
    const newTab: TabModel = {
      id: this.newId(),
      type: definition.tabType,
      title,
      titleKey,
      icon,
      route: this.canonicalRoute(config.route),
      routeParams,
      queryParams: config.queryParams,
      isDirty: false,
      isLoading: config.isLoading ?? true,
      isCloseable: definition.isCloseable !== false,
      isPinned: definition.tabType === TabType.PINNED,
      isPreview: asPreview,
      entityKey,
      createdAt: now,
      lastActivatedAt: now,
      order: this.tabsSignal().length,
    };

    this.tabsSignal.update((tabs) => this.sortPinned([...tabs, newTab]));
    if (config.activate !== false) this.activateTab(newTab.id);
    return true;
  }

  /**
   * Abre la página a la que apunta un ENLACE que llega de fuera: un marcador, un enlace compartido,
   * la barra de direcciones.
   *
   * Un enlace es intención explícita —alguien eligió ESA página—, así que abre una pestaña
   * permanente y no la vista previa: si no, el siguiente clic en el menú se llevaría por delante la
   * factura que un compañero acaba de enviar. Pero si la página ya está abierta (recargar con F5
   * sobre una vista previa es el caso de todos los días), solo se enfoca y conserva su estado: una
   * recarga no es una decisión de mantenerla abierta.
   */
  openFromLink(route: string, queryParams?: Record<string, string>): boolean {
    return this.openTab({
      route,
      queryParams,
      preview: this.findTabFor(route, queryParams) ? undefined : false,
    });
  }

  /** La pestaña que ya muestra esta ruta (por su clave de entidad, como deduplica `openTab`). */
  findTabFor(route: string, queryParams?: Record<string, string>): TabModel | null {
    const { definition, params } = this.registry.resolve(route);
    const key = definition.entityKeyFn ? definition.entityKeyFn(params, queryParams) : undefined;
    return key ? this.getTabByEntityKey(key) : null;
  }

  /**
   * ¿Esta apertura es candidata a vista previa reutilizable?
   *
   * Todo lo que se abre con un clic es vista previa, como en VS Code: módulos y submódulos del
   * menú, listas, bandejas, registros, informes y formularios —nuevos o de edición—. Recorrer el
   * menú mirando pantallas dejaba una pestaña por cada clic aunque no se hubiera tocado ninguna;
   * ahora todas comparten UNA pestaña en cursiva hasta que el usuario hace algo en ella:
   *  - escribir o cambiar un campo (el promotor de edición del `TabWrapper`; en un formulario,
   *    además, la ensucia, así que hojear nunca pisa cambios sin guardar),
   *  - abrir algo DESDE ella (una fila de la lista: ver `noteContentInteraction`),
   *  - doble clic en su cabecera o «Mantener abierta».
   *
   * Solo el inicio (`PINNED`) y las ventanas declaradas `previewable: false` (lienzos desde los que
   * se trabaja) son siempre permanentes; eso lo filtra `openTab` antes de llegar aquí.
   */
  private isPreviewable(type: TabType): boolean {
    return type !== TabType.PINNED;
  }

  /**
   * El usuario acaba de pulsar (o teclear) DENTRO del contenido de una pestaña.
   *
   * Si lo siguiente que ocurre es abrir otra ventana, esa ventana nace de esta: el usuario usó la
   * pestaña —eligió una fila de la lista—, así que deja de ser «nada hecho». Sin esto, abrir un
   * cliente desde la lista de clientes en vista previa reemplazaba la lista por el cliente y había
   * que volver a buscarla en el menú.
   *
   * Cualquier pulsación fuera del contenido (menú, cabecera de pestañas, paleta) la olvida: lo
   * hace el escuchador global del constructor, que en fase de captura corre antes que el del
   * `TabWrapper`.
   */
  noteContentInteraction(tabId: string): void {
    this.contentInteractionTabId = tabId;
  }

  /**
   * Reemplaza el contenido de la pestaña de vista previa manteniendo su
   * instancia (mismo `id` y posición). El `TabWrapper`, reactivo por `id`,
   * recarga el componente al detectar el cambio de ruta/entidad.
   */
  private reusePreview(
    tabId: string,
    next: {
      type: TabType;
      title: string;
      titleKey?: string;
      icon: string;
      route: string;
      routeParams: Record<string, string>;
      queryParams?: Record<string, string>;
      entityKey?: string;
    }
  ): void {
    this.patch(tabId, {
      ...next,
      isPreview: true,
      isDirty: false,
      isLoading: true,
      viewState: undefined,
      scrollPosition: 0,
      lastActivatedAt: new Date(),
    });
  }

  /** Convierte una vista previa en pestaña permanente (VS Code «Keep open»). */
  markPermanent(tabId: string): void {
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (!tab || !tab.isPreview) return;
    this.patch(tabId, { isPreview: false });
  }

  activateTab(tabId: string): void {
    if (!this.tabsSignal().some((t) => t.id === tabId)) return;
    this.tabsSignal.update((tabs) =>
      tabs.map((t) => (t.id === tabId ? { ...t, lastActivatedAt: new Date() } : t))
    );
    this.activeTabIdSignal.set(tabId);
  }

  // ── Cierre ────────────────────────────────────────────────────────────────

  /** Cierra una pestaña; si está dirty pide confirmación (Guardar/Descartar/Cancelar). */
  async closeTab(tabId: string): Promise<boolean> {
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (!tab) return false;
    if (!tab.isCloseable) return false;

    if (tab.isDirty) {
      const decision = await this.dialog.confirmClose({
        message: 'dialog.unsaved_changes.message_in_tab',
        messageParams: { tab: tab.title },
        // Sin handler de guardado registrado, no se ofrece «Guardar»: sería un botón que solo sabe
        // decir «guarda desde la vista». Solo Descartar / Cancelar.
        allowSave: this.closeHandlers.has(tabId),
      });
      if (decision === 'cancel') return false;
      if (decision === 'save') {
        const handler = this.closeHandlers.get(tabId);
        if (handler) {
          const ok = await handler();
          if (!ok) return false; // guardar falló → no cerrar
        } else {
          // Sin handler de guardado: avisar y conservar la pestaña.
          this.notify.showInfo('core.tabs.save_your_changes_from_view_itself');
          return false;
        }
      }
    }

    this.removeTabSilently(tabId);
    return true;
  }

  /**
   * Elimina la pestaña sin diálogos (uso interno / sincronización con Dockview).
   * `record` decide si se apunta en la pila de «reabrir cerrada»: los cierres que
   * hace el propio sistema (registro borrado, tope de pestañas) no deben ofrecerse
   * para reabrir, pero un cierre del usuario sí.
   */
  removeTabSilently(tabId: string, record = true): void {
    const before = this.tabsSignal();
    const index = before.findIndex((t) => t.id === tabId);
    if (index === -1) return;

    if (record) this.recordClosed(before[index]);
    this.closeHandlers.delete(tabId);
    const after = before.filter((t) => t.id !== tabId);
    this.tabsSignal.set(after);

    if (this.activeTabIdSignal() === tabId) {
      if (after.length > 0) {
        const neighbor = after[Math.min(index, after.length - 1)];
        this.activateTab(neighbor.id);
      } else {
        this.activeTabIdSignal.set(null);
      }
    }
  }

  closeOthers(tabId: string): void {
    this.closeMany((tab) => tab.id !== tabId, tabId);
  }

  /** Cierra las pestañas situadas a la derecha de `tabId`. */
  closeToRight(tabId: string): void {
    const index = this.tabsSignal().findIndex((t) => t.id === tabId);
    if (index === -1) return;
    const right = new Set(this.tabsSignal().slice(index + 1).map((t) => t.id));
    this.closeMany((tab) => right.has(tab.id), tabId);
  }

  closeAll(): void {
    this.closeMany(() => true);
  }

  /**
   * Closes the tabs asked for, except pinned ones and those with unsaved changes — and says which of
   * the latter stayed. «Close all» left them open without a word, which read as a button that does
   * not work (auditoría V-36). What it closes can be reopened, like a tab closed one by one.
   */
  private closeMany(asked: (tab: TabModel) => boolean, focus?: string): void {
    const targets = this.tabsSignal().filter((tab) => asked(tab) && !tab.isPinned && tab.isCloseable);
    const unsaved = targets.filter((tab) => tab.isDirty);
    const closing = new Set(targets.filter((tab) => !tab.isDirty).map((tab) => tab.id));
    for (const tab of targets) if (closing.has(tab.id)) this.recordClosed(tab);
    for (const id of closing) this.closeHandlers.delete(id);
    this.tabsSignal.update((tabs) => this.sortPinned(tabs.filter((tab) => !closing.has(tab.id))));

    const activeId = this.activeTabIdSignal();
    if (!this.tabsSignal().some((tab) => tab.id === activeId)) {
      const next = focus ?? unsaved[0]?.id ?? this.tabsSignal()[0]?.id;
      if (next) this.activateTab(next);
      else this.activeTabIdSignal.set(null);
    }
    if (unsaved.length > 0) {
      this.notify.showInfo(
        'core.tabs.kept_unsaved',
        { count: unsaved.length, tabs: unsaved.map((tab) => tab.title).join(', ') },
        this.goTo(unsaved[0]),
      );
    }
  }

  private goTo(tab: TabModel): NotificationAction {
    return { labelKey: 'core.tabs.go_to_unsaved', labelParams: { tab: tab.title }, handler: () => this.activateTab(tab.id) };
  }

  // ── Estado de pestaña ───────────────────────────────────────────────────

  markDirty(tabId: string, isDirty = true): void {
    // Editar una vista previa la fija: nadie quiere perder cambios al hojear.
    this.patch(tabId, isDirty ? { isDirty: true, isPreview: false } : { isDirty: false });
  }

  markClean(tabId: string): void {
    this.patch(tabId, { isDirty: false });
  }

  updateTitle(tabId: string, title: string): void {
    // The same title again is not a change: a page that refreshes itself (a running workflow every
    // 15 s) re-set it on each load, and every patch saved the whole workspace to the server.
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (tab && tab.title === title && !tab.titleKey) return;
    // A title set by the page is data (the document's own number), not a catalogue entry.
    this.patch(tabId, { title, titleKey: undefined });
  }

  /**
   * El borrador pasa a ser el registro que acaba de crear, en la MISMA ventana.
   *
   * Guardar un borrador nuevo no cambiaba nada del espacio de trabajo: la ventana seguía llamándose
   * «Nuevo empleado», su clave de entidad seguía siendo `rrhh:employee:new` y la barra de
   * direcciones seguía diciendo `/hcm/employees/new`. Tres consecuencias, todas reales:
   *
   *  - Recargar la página —o compartir el enlace— reabría un formulario VACÍO. Quien lo hiciera
   *    después de guardar tenía delante lo que parecía su registro sin guardar, y volvía a
   *    guardarlo. El duplicado no era un accidente del usuario: era lo que la pantalla pedía.
   *  - Crear un segundo empleado reutilizaba la misma clave de entidad, así que la ventana del
   *    primero se convertía en la del segundo sin avisar.
   *  - Y abrir el registro recién creado desde la lista abría una SEGUNDA ventana del mismo
   *    registro, porque la primera nunca dejó de anunciarse como «el formulario nuevo».
   *
   * Navegar a la ruta del registro no valía: eso deja la ventana del borrador abierta y añade otra
   * al lado. Lo que hace falta es que la ventana cambie de identidad —ruta, título, clave— sin
   * cambiar de sitio, que es exactamente lo que ya ocurre al reutilizar una vista previa.
   */
  replaceRoute(tabId: string, route: string, options: { title?: string } = {}): void {
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (!tab) return;

    const { definition, params } = this.registry.resolve(route);
    const entityKey = definition.entityKeyFn
      ? definition.entityKeyFn(params, tab.queryParams)
      : undefined;

    //  Ese registro ya tiene ventana: quedarían dos del mismo, que es el estado que la
    //  deduplicación de `openTab` existe para impedir. Gana la que ya estaba.
    const existing = entityKey
      ? this.tabsSignal().find((t) => t.entityKey === entityKey && t.id !== tabId)
      : undefined;
    if (existing) {
      this.removeTabSilently(tabId, false);
      this.activateTab(existing.id);
      return;
    }

    const titleKey = options.title || definition.titleFn ? undefined : definition.title;
    const title =
      options.title
      ?? (definition.titleFn ? definition.titleFn(params) : undefined)
      ?? (titleKey ? this.translate.instant(titleKey) : tab.title);

    this.patch(tabId, {
      route: this.canonicalRoute(route),
      routeParams: params,
      queryParams: tab.queryParams,
      entityKey,
      title,
      titleKey: titleKey ?? (options.title ? undefined : tab.titleKey),
      type: definition.tabType,
      icon: definition.icon ?? tab.icon,
      //  Se acaba de guardar: no hay nada pendiente.
      isDirty: false,
      //  Y deja de ser efímera. Un registro que el usuario acaba de crear no es algo que esté
      //  hojeando: el siguiente clic en la lista no puede llevárselo por delante.
      isPreview: false,
      viewState: undefined,
      scrollPosition: 0,
    });
  }

  setBadge(tabId: string, badge: number | undefined): void {
    this.patch(tabId, { badge });
  }

  setLoading(tabId: string, isLoading: boolean): void {
    this.patch(tabId, { isLoading });
  }

  updateViewState(tabId: string, viewState: unknown, scrollPosition?: number): void {
    this.patch(tabId, {
      viewState,
      ...(scrollPosition !== undefined ? { scrollPosition } : {}),
    });
  }

  setScroll(tabId: string, scrollPosition: number): void {
    this.patch(tabId, { scrollPosition });
  }

  registerSaveHandler(tabId: string, handler: TabSaveHandler): void {
    this.closeHandlers.set(tabId, handler);
  }

  // ── Pin / orden / duplicado ─────────────────────────────────────────────

  pinTab(tabId: string): void {
    this.patch(tabId, { isPinned: true });
    this.tabsSignal.update((tabs) => this.sortPinned(tabs));
  }

  unpinTab(tabId: string): void {
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (!tab || tab.type === TabType.PINNED) return; // la pestaña de inicio no se desfija
    this.patch(tabId, { isPinned: false });
    this.tabsSignal.update((tabs) => this.sortPinned(tabs));
  }

  /** Reordena según el orden de ids que reporta Dockview (drag & drop de la franja). */
  syncOrder(orderedIds: string[]): void {
    const current = this.tabsSignal();
    if (orderedIds.length !== current.length) return;
    const byId = new Map(current.map((t) => [t.id, t]));
    const reordered: TabModel[] = [];
    for (const id of orderedIds) {
      const t = byId.get(id);
      if (!t) return; // ids no coinciden → ignorar
      reordered.push(t);
    }
    this.tabsSignal.set(reordered.map((t, i) => ({ ...t, order: i })));
  }

  duplicateTab(tabId: string): void {
    const tab = this.tabsSignal().find((t) => t.id === tabId);
    if (!tab) return;
    if (!this.enforceMaxTabs()) return;
    const now = new Date();
    const copy: TabModel = {
      ...tab,
      id: this.newId(),
      // Una copia es una instancia independiente: sin dedupe, ni pin, ni preview.
      entityKey: undefined,
      isPinned: false,
      isPreview: false,
      isDirty: false,
      title: this.translate.instant('tabs.copy_of', { title: tab.title }),
      createdAt: now,
      lastActivatedAt: now,
      order: this.tabsSignal().length,
    };
    this.tabsSignal.update((tabs) => this.sortPinned([...tabs, copy]));
    this.activateTab(copy.id);
  }

  // ── Reglas de workspace ─────────────────────────────────────────────────

  /**
   * Makes room for one more tab by closing the one unused the longest, and says so: a tab that
   * disappears by itself and cannot be brought back looks like lost work (auditoría V-36).
   * False when there is none to close — every tab is pinned or has unsaved changes.
   */
  enforceMaxTabs(): boolean {
    if (this.tabsSignal().length > this.maxTabs) this.trimToLimit();
    const tabs = this.tabsSignal();
    if (tabs.length < this.maxTabs) return true;

    const byAge = [...tabs]
      .filter((t) => !t.isPinned && t.isCloseable)
      .sort((a, b) => a.lastActivatedAt.getTime() - b.lastActivatedAt.getTime());
    const oldest = byAge.find((t) => !t.isDirty);
    if (!oldest) {
      this.notify.showWarning('core.tabs.you_have_reached_maximum_max_tabs', { maxTabs: this.maxTabs }, byAge[0] && this.goTo(byAge[0]));
      return false;
    }

    this.removeTabSilently(oldest.id);
    if (!oldest.isPreview) {
      const { route, queryParams, title, icon } = oldest;
      this.notify.showInfo(
        'core.tabs.oldest_closed_for_limit',
        { tab: title, maxTabs: this.maxTabs },
        { labelKey: 'core.tabs.reopen', handler: () => this.openTab({ route, queryParams, title, icon, preview: false }) },
      );
    }
    return true;
  }

  /** Asegura que la pestaña de inicio (PINNED) exista; la deja al fondo (§8.4). */
  ensureDefaultTab(): void {
    const hasDefault = this.tabsSignal().some((t) => t.type === TabType.PINNED);
    if (!hasDefault) {
      this.openTab({ route: DEFAULT_TAB_ROUTE, activate: this.tabsSignal().length === 0 });
    }
  }

  /** Reinicio total del workspace (cambio de empresa/tenant §10). */
  reset(): void {
    this.closeHandlers.clear();
    this.tabsSignal.set([]);
    this.activeTabIdSignal.set(null);
    this.openTab({ route: DEFAULT_TAB_ROUTE });
  }

  // ── Consultas / restauración ────────────────────────────────────────────

  getTabByEntityKey(key: string): TabModel | null {
    return this.tabsSignal().find((t) => t.entityKey === key) || null;
  }

  /**
   * Replaces the whole list — on restore, from this browser or from the account's saved workspace.
   *
   * The list is normalised on the way in, because it may have been written by an older build or
   * merged from another device:
   *
   *  - The entity key is RE-DERIVED from the route. The route is what the tab shows; a stored key
   *    that disagreed with it (a tab showing a relationship map but claiming to be an invoice)
   *    made `openTab`'s de-duplication send every later attempt to open that invoice to the map.
   *  - Two tabs with the same id collapse into the most recently active (see `uniqueById`), and two
   *    claiming the same entity into the first: every lookup assumes one of each.
   *  - A window that may not be a preview stops being one, and at most one preview survives — the
   *    preview slot is, by definition, a single reusable tab.
   *
   * The tab limit is applied last: a workspace saved before the cap existed, or merged from another
   * device, could come back over the limit (QA A-04). The tabs kept are the ones the user would
   * miss: pinned, unsaved, and the most recently used.
   */
  setTabs(tabs: TabModel[]): void {
    const seen = new Set<string>();
    let previewKept = false;
    const normalised: TabModel[] = [];
    for (const tab of uniqueById(tabs)) {
      let entityKey = tab.entityKey;
      let previewable = true;
      try {
        const { definition, params } = this.registry.resolve(tab.route);
        if (definition.entityKeyFn) entityKey = definition.entityKeyFn(params, tab.queryParams);
        previewable = definition.previewable !== false;
      } catch {
        /* An unresolvable route keeps what it had; the wrapper shows its own error. */
      }
      if (entityKey && seen.has(entityKey)) continue;
      if (entityKey) seen.add(entityKey);
      const isPreview = tab.isPreview && previewable && !previewKept;
      if (isPreview) previewKept = true;
      normalised.push({ ...tab, entityKey, isPreview, title: this.catalogueTitle(tab) });
    }
    this.tabsSignal.set(this.sortPinned(normalised));
    this.trimToLimit();
  }

  /**
   * A restored tab titled from the catalogue speaks the language in use NOW, not the one it was
   * saved in. The title is stored already translated, and the language listener only fires on a
   * change: a tab opened in English on one device came back as «Journals» among Spanish tabs on
   * another. If the catalogue has not loaded yet `instant` answers the key itself, and the stored
   * title is kept until the language listener fires.
   */
  private catalogueTitle(tab: TabModel): string {
    if (!tab.titleKey) return tab.title;
    const translated = this.translate.instant(tab.titleKey);
    return translated && translated !== tab.titleKey ? translated : tab.title;
  }

  /** Lowers the tab count to the limit when the user picks a smaller one. */
  setMaxTabs(value: number): void {
    this.prefs.setMaxTabs(value);
    this.trimToLimit();
  }

  /** Closes the least recently used tabs that can go until the list fits the limit. */
  private trimToLimit(): void {
    const tabs = this.tabsSignal();
    const excess = tabs.length - this.maxTabs;
    if (excess <= 0) return;
    const activeId = this.activeTabIdSignal();
    const evictable = tabs
      .filter((t) => !t.isPinned && !t.isDirty && t.isCloseable && t.id !== activeId)
      .sort((a, b) => a.lastActivatedAt.getTime() - b.lastActivatedAt.getTime())
      .slice(0, excess);
    if (evictable.length === 0) return;
    const drop = new Set(evictable.map((t) => t.id));
    for (const tab of evictable) this.recordClosed(tab);
    for (const id of drop) this.closeHandlers.delete(id);
    this.tabsSignal.set(this.sortPinned(tabs.filter((t) => !drop.has(t.id))));
  }

  // ── Navegación por teclado / reabrir cerrada ────────────────────────────

  /** Activa la pestaña anterior/siguiente (Ctrl+Tab / Ctrl+Shift+Tab). */
  activateRelative(delta: number): void {
    const tabs = this.tabsSignal();
    if (tabs.length === 0) return;
    const activeId = this.activeTabIdSignal();
    const idx = tabs.findIndex((t) => t.id === activeId);
    const base = idx === -1 ? 0 : idx;
    const nextIdx = ((base + delta) % tabs.length + tabs.length) % tabs.length;
    this.activateTab(tabs[nextIdx].id);
  }

  /** Cierra la pestaña activa (Ctrl/Cmd+W). */
  closeActive(): void {
    const id = this.activeTabIdSignal();
    if (id) void this.closeTab(id);
  }

  readonly canReopenClosed = (): boolean => this.closedTabs().length > 0;

  /** Reabre la última pestaña cerrada, permanente (Ctrl/Cmd+Shift+T). */
  reopenLastClosed(): void {
    const list = this.closedTabs();
    const last = list[list.length - 1];
    if (!last) return;
    this.closedTabs.update((l) => l.slice(0, -1));
    this.reopen(last);
  }

  /** Reabre una pestaña cerrada concreta (desde la lista «Cerradas recientemente»). */
  reopenClosed(id: string): void {
    const item = this.closedTabs().find((t) => t.id === id);
    if (!item) return;
    this.closedTabs.update((l) => l.filter((t) => t.id !== id));
    this.reopen(item);
  }

  private reopen(item: ClosedTab): void {
    this.openTab({
      route: item.route,
      queryParams: item.queryParams,
      title: item.title,
      icon: item.icon,
      preview: false,
    });
  }

  private recordClosed(tab: TabModel): void {
    // El inicio (PINNED) no se cierra; y una vista previa efímera tampoco vale
    // la pena guardarla: reabrirla sería reproducir un descarte deliberado.
    if (tab.type === TabType.PINNED || tab.isPreview) return;
    const entry: ClosedTab = {
      id: `closed_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      route: tab.route,
      queryParams: tab.queryParams,
      title: tab.title,
      icon: tab.icon,
      closedAt: new Date(),
    };
    this.closedTabs.update((list) => {
      const next = [...list, entry];
      return next.length > TabStateService.CLOSED_STACK_MAX
        ? next.slice(next.length - TabStateService.CLOSED_STACK_MAX)
        : next;
    });
  }

  // ── helpers privados ────────────────────────────────────────────────────

  private patch(tabId: string, changes: Partial<TabModel>): void {
    this.tabsSignal.update((tabs) =>
      tabs.map((t) => (t.id === tabId ? { ...t, ...changes } : t))
    );
  }

  /** Mantiene las pestañas fijadas al inicio, preservando el orden relativo. */
  private sortPinned(tabs: TabModel[]): TabModel[] {
    const pinned = tabs.filter((t) => t.isPinned);
    const rest = tabs.filter((t) => !t.isPinned);
    return [...pinned, ...rest].map((t, i) => ({ ...t, order: i }));
  }

  private canonicalRoute(route: string): string {
    return route.split('#')[0];
  }

  private newId(): string {
    // `randomUUID` exists only in secure contexts; `getRandomValues` exists everywhere, so the
    // fallback stays cryptographically random instead of dropping to `Math.random`.
    if (typeof crypto.randomUUID === 'function') return `tab_${crypto.randomUUID()}`;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `tab_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
}
