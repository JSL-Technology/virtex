import { Injectable, effect, inject } from '@angular/core';
import { DAY_MS } from '@virtex/shared/formats';
import { TabRouterService } from './tab-router.service';
import { TabStateService } from './tab-state.service';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import { WorkspaceSyncService } from './workspace-sync.service';
import { mergeWorkspaces, tabIdentity, uniqueById } from './workspace-merge';
import { TabModel, TabType } from './tab.model';

/** Versión del esquema de persistencia. Incrementar ante cambios incompatibles. */
const SCHEMA_VERSION = 3;
const STORAGE_PREFIX = 'erp_tab_session';
const LAYOUT_PREFIX = 'erp_tab_layout';
//  «Recordar pestañas» es una preferencia de la PERSONA, no de la empresa: quien no quiere que se
//  le restauren las pestañas no lo quiere en ninguna. Por eso esta clave no se acota por empresa.
const REMEMBER_KEY = 'erp_remember_tabs';

/**
 * El espacio de trabajo se guarda POR EMPRESA.
 *
 * `localStorage` lo comparten todas las pestañas del navegador y sobrevive al cierre. Con una
 * sola clave, abrir una segunda ventana en otra empresa sobrescribía el espacio de la primera, y
 * al volver a la primera aparecían las pestañas de la segunda: los mismos documentos, los libros
 * de otro. Acotar la clave por empresa es lo que hace que «dos empresas a la vez» signifique dos
 * espacios de trabajo y no dos vistas del mismo.
 *
 * Sin empresa —durante el arranque, o en una pantalla pública— se usa un sufijo neutro en vez de
 * no guardar: así el espacio de una sesión que aún no ha resuelto su empresa no se pierde.
 */
interface PersistedTab {
  id: string;
  type: TabType;
  title: string;
  /** The translation key the title came from, so a restored tab still follows the language. */
  titleKey?: string;
  icon: string;
  badge?: number;
  route: string;
  routeParams: Record<string, string>;
  queryParams?: Record<string, string>;
  isDirty: boolean;
  isCloseable: boolean;
  isPinned: boolean;
  isPreview?: boolean;
  entityKey?: string;
  createdAt: string;
  lastActivatedAt: string;
  scrollPosition?: number;
  viewState?: unknown;
  order?: number;
}

interface PersistedLayout {
  schemaVersion: number;
  layout: unknown; // Salida de dockviewApi.toJSON() (grupos, splits, flotantes, popout).
}

interface PersistedWorkspace {
  schemaVersion: number;
  activeTabId: string | null;
  tabs: PersistedTab[];
  /** Identities of tabs closed recently, with when — so a merge does not bring them back. */
  closed?: Array<{ key: string; at: number }>;
}

/** How long a closure is remembered, and how many: enough to outlive any stale copy elsewhere. */
const CLOSED_TTL_MS = 30 * DAY_MS;
const CLOSED_LIMIT = 200;

/**
 * Persistencia del workspace (TAB_ARCHITECTURE §8).
 *  - `localStorage` versionado (sin datos de negocio: solo metadatos + viewState/scroll
 *    serializables). Se eligió sobre `sessionStorage` para que «recordar pestañas» y la disposición
 *    de ventanas sobrevivan al CIERRE del navegador, no solo a un F5: la promesa de «layout
 *    persistente» era falsa mientras el estado moría con la sesión de la pestaña. El precio es que
 *    dos pestañas del navegador comparten un único snapshot (gana la última en guardar), aceptable
 *    para una disposición que no es dato crítico.
 *  - Preferencia "recordar pestañas" (por defecto activada).
 *  - Aviso beforeunload si hay pestañas dirty (§7.2 / §10).
 */
@Injectable({ providedIn: 'root' })
export class TabPersistenceService {
  private tabState = inject(TabStateService);
  private tabRouter = inject(TabRouterService);
  private tenancy = inject(ActiveOrganizationService);
  private remote = inject(WorkspaceSyncService);

  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private remoteTimer: ReturnType<typeof setTimeout> | null = null;
  private restored = false;
  /** Closed tabs by identity → when; see `ClosedTabs` in workspace-merge. */
  private closed = new Map<string, number>();
  private previousIdentities = new Set<string>();

  constructor() {
    // Guardado debounced ante cualquier cambio de pestañas / pestaña activa.
    effect(() => {
      const tabs = this.tabState.tabs();
      const activeId = this.tabState.activeTabId();
      if (!this.restored) return; // no sobreescribir antes de restaurar
      this.trackClosures(tabs);
      this.scheduleSave(tabs, activeId);
    });

    this.registerBeforeUnload();
  }

  // ── API pública ──────────────────────────────────────────────────────────

  restoreState(): void {
    this.restored = true;
    if (!this.rememberEnabled()) {
      this.clearLayout();
      this.tabState.ensureDefaultTab();
      return;
    }

    // El servidor se consulta DESPUÉS de restaurar de local, no antes: esperar la respuesta para
    // dibujar añadiría un viaje de red al arranque de cada sesión y un armazón vacío mientras
    // llega. El nivel local es el rápido; el remoto trae lo que se abrió en otro equipo.
    void this.adoptRemote();

    try {
      const raw = localStorage.getItem(this.storageKey());
      if (!raw) {
        // Sin sesión de pestañas que emparejar, un layout suelto solo dejaría
        // paneles huérfanos: se descarta.
        this.clearLayout();
        this.tabState.ensureDefaultTab();
        return;
      }

      const data = JSON.parse(raw) as Partial<PersistedWorkspace>;
      if (data?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(data.tabs)) {
        // Esquema antiguo/incompatible → descartar para no romper la sesión.
        this.clearState();
        this.tabState.ensureDefaultTab();
        return;
      }

      this.absorbClosed(data.closed);
      // A workspace saved while the merge still duplicated a reused preview window heals here.
      const tabs = uniqueById(data.tabs.map((t) => this.deserialize(t)));
      if (tabs.length === 0) {
        this.clearLayout();
        this.tabState.ensureDefaultTab();
        return;
      }

      //  La URL con la que arrancó el navegador es intención explícita —alguien la escribió,
      //  la guardó en marcadores o pulsó F5 sobre la página que estaba mirando— y gana sobre la
      //  pestaña que estuviera activa cuando se guardó el espacio.
      //
      //  Hay que leerla ANTES de `setTabs`: el puente Router↔Workspace ya abrió su pestaña al
      //  terminar la navegación inicial, `setTabs` reemplaza la lista entera y se la lleva por
      //  delante. Sin esto, recargar en /accounting/chart-of-accounts devolvía al usuario a la
      //  pestaña anterior y reescribía la barra de direcciones, así que ninguna página del
      //  producto se podía enlazar ni recargar.
      const boot = this.tabRouter.bootRoute();

      this.tabState.setTabs(tabs);
      this.tabState.ensureDefaultTab();

      if (boot) {
        this.tabState.openFromLink(boot.path, boot.query);
      } else {
        // Enfoca la última pestaña activa (o la más reciente).
        const target =
          tabs.find((t) => t.id === data.activeTabId) ??
          [...tabs].sort(
            (a, b) => b.lastActivatedAt.getTime() - a.lastActivatedAt.getTime()
          )[0];
        if (target) this.tabState.activateTab(target.id);
      }

      if (tabs.some((t) => t.isDirty)) {
        // Aviso diferido para no competir con el render inicial.
        queueMicrotask(() =>
          console.info('[workspace] Se restauraron pestañas con cambios sin guardar.')
        );
      }
    } catch (e) {
      console.error('Failed to restore tab state', e);
      this.clearState();
      this.tabState.ensureDefaultTab();
    }
  }

  clearState(): void {
    localStorage.removeItem(this.storageKey());
    this.clearLayout();
  }

  // ── Layout de Dockview (splits / flotantes / popout) ─────────────────────

  /**
   * Guarda la disposición de ventanas de Dockview (no solo la lista de pestañas):
   * qué está dividido, flotando o sacado a otra ventana. Debounced y solo si el
   * usuario tiene activado «recordar pestañas». La invoca el contenedor cuando el
   * layout cambia.
   */
  saveLayout(layout: unknown): void {
    if (!this.restored || !this.rememberEnabled()) return;
    try {
      const payload: PersistedLayout = { schemaVersion: SCHEMA_VERSION, layout };
      localStorage.setItem(this.layoutKey(), JSON.stringify(payload));
    } catch (e) {
      console.error('Failed to save dockview layout', e);
    }
  }

  /** Devuelve el layout guardado si es del esquema actual; si no, null. */
  loadLayout(): unknown | null {
    if (!this.rememberEnabled()) return null;
    try {
      const raw = localStorage.getItem(this.layoutKey());
      if (!raw) return null;
      const data = JSON.parse(raw) as Partial<PersistedLayout>;
      if (data?.schemaVersion !== SCHEMA_VERSION || data.layout == null) {
        localStorage.removeItem(this.layoutKey());
        return null;
      }
      return data.layout;
    } catch {
      return null;
    }
  }

  clearLayout(): void {
    localStorage.removeItem(this.layoutKey());
  }

  rememberEnabled(): boolean {
    return localStorage.getItem(REMEMBER_KEY) !== 'false';
  }

  setRemember(enabled: boolean): void {
    localStorage.setItem(REMEMBER_KEY, String(enabled));
    if (!enabled) {
      this.clearState();
      // También en el servidor: «no recuerdes mis pestañas» y dejarlas guardadas en la nube sería
      // desobedecer la única preferencia que la persona expresó sobre esto.
      void this.remote.forget();
    }
    else this.scheduleSave(this.tabState.tabs(), this.tabState.activeTabId());
  }

  // ── interno ────────────────────────────────────────────────────────────

  private scheduleSave(tabs: TabModel[], activeId: string | null): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveState(tabs, activeId), 300);
  }

  private saveState(tabs: TabModel[], activeId: string | null): void {
    try {
      // Si el usuario desactivó "recordar", solo persiste el Dashboard (§8.3).
      const toPersist = this.rememberEnabled()
        ? tabs
        : tabs.filter((t) => t.type === TabType.PINNED);

      const payload: PersistedWorkspace = {
        schemaVersion: SCHEMA_VERSION,
        activeTabId: activeId,
        tabs: toPersist.map((t) => this.serialize(t)),
        closed: this.closedList(),
      };
      localStorage.setItem(this.storageKey(), JSON.stringify(payload));
      this.scheduleRemoteSave(payload);
    } catch (e) {
      console.error('Failed to save tab state', e);
    }
  }

  private serialize(t: TabModel): PersistedTab {
    return {
      id: t.id,
      type: t.type,
      title: t.title,
      titleKey: t.titleKey,
      icon: t.icon,
      badge: t.badge,
      route: t.route,
      routeParams: t.routeParams,
      queryParams: t.queryParams,
      isDirty: t.isDirty,
      isCloseable: t.isCloseable,
      isPinned: t.isPinned,
      isPreview: t.isPreview,
      entityKey: t.entityKey,
      createdAt: t.createdAt.toISOString(),
      lastActivatedAt: t.lastActivatedAt.toISOString(),
      scrollPosition: t.scrollPosition,
      viewState: this.safeViewState(t.viewState),
      order: t.order,
    };
  }

  private deserialize(t: PersistedTab): TabModel {
    return {
      id: t.id,
      type: t.type,
      title: t.title,
      titleKey: t.titleKey,
      icon: t.icon,
      badge: t.badge,
      route: t.route,
      routeParams: t.routeParams ?? {},
      queryParams: t.queryParams,
      isDirty: !!t.isDirty,
      isLoading: true, // §8.1: se rehidrata sin datos; se cargan al activar
      isCloseable: t.isCloseable !== false,
      isPinned: !!t.isPinned,
      isPreview: !!t.isPreview,
      entityKey: t.entityKey,
      createdAt: new Date(t.createdAt),
      lastActivatedAt: new Date(t.lastActivatedAt),
      scrollPosition: t.scrollPosition,
      viewState: t.viewState,
      order: t.order,
    };
  }

  /** Garantiza que viewState sea serializable; descarta lo que no lo sea. */
  private safeViewState(viewState: unknown): unknown {
    if (viewState === undefined || viewState === null) return undefined;
    try {
      return JSON.parse(JSON.stringify(viewState));
    } catch {
      return undefined;
    }
  }

  private registerBeforeUnload(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('beforeunload', (event: BeforeUnloadEvent) => {
      if (this.tabState.hasDirtyTabs()) {
        event.preventDefault();
        // Navegadores modernos ignoran el texto pero requieren returnValue.
        event.returnValue = '';
        return '';
      }
      return undefined;
    });
  }
  /**
   * Trae el espacio de trabajo del servidor y lo une al que ya está en pantalla.
   *
   * Une en vez de elegir: las pestañas de los dos equipos son trabajo real de la misma persona.
   * `mergeWorkspaces` tiene las reglas y el porqué de cada una.
   *
   * El foco NO se toca. Adoptar la pestaña activa del otro equipo movería la vista de alguien que
   * está mirando otra cosa, y el foco es la única parte del espacio de trabajo que pertenece a
   * esta ventana y no a la persona.
   */
  private async adoptRemote(): Promise<void> {
    const remote = await this.remote.pull();
    if (!remote) return;

    const data = remote.payload as Partial<PersistedWorkspace> | null;
    // Las DOS versiones: la columna que guarda el servidor y la que viaja dentro de la carga.
    // Comprobar solo la de dentro dejaba pasar una carga que el servidor ya marcaba como de otra
    // versión, y comprobar solo la de fuera dejaría pasar una carga cuyo contenido no coincide con
    // lo que su propia cabecera dice. Un cliente de otra versión puede estar abierto a la vez
    // durante un despliegue, así que no se descarta lo que escribió —lo necesita él— pero tampoco
    // se restaura a medias.
    if (
      remote.schemaVersion !== SCHEMA_VERSION ||
      !data ||
      data.schemaVersion !== SCHEMA_VERSION ||
      !Array.isArray(data.tabs)
    ) {
      return;
    }

    this.absorbClosed(data.closed);
    const incoming = data.tabs.map((t) => this.deserialize(t));
    const merged = mergeWorkspaces(this.tabState.tabs(), incoming, this.closed);
    if (merged.length !== this.tabState.tabs().length) {
      this.tabState.setTabs(merged);
      this.tabState.ensureDefaultTab();
    }
  }

  /**
   * Manda el espacio de trabajo al servidor, con un retardo mayor que el del guardado local.
   *
   * Local son 300 ms porque escribir en `localStorage` no cuesta nada; esto son 3 segundos porque
   * cada envío es una petición, y abrir cinco pestañas seguidas no debería producir cinco.
   */
  private scheduleRemoteSave(payload: PersistedWorkspace): void {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => void this.pushRemote(payload), 3000);
  }

  private async pushRemote(payload: PersistedWorkspace): Promise<void> {
    const result = await this.remote.push(SCHEMA_VERSION, payload);
    if (!result || 'saved' in result) return;

    // Otro equipo escribió entremedias. Se une lo suyo con lo que hay en pantalla y se vuelve a
    // intentar UNA vez: si vuelve a chocar, el siguiente cambio lo reintentará con la revisión ya
    // actualizada, y reintentar en bucle aquí sería pelearse con el otro equipo.
    const theirs = result.conflict.payload as Partial<PersistedWorkspace> | null;
    if (!theirs || theirs.schemaVersion !== SCHEMA_VERSION || !Array.isArray(theirs.tabs)) return;

    this.absorbClosed(theirs.closed);
    const merged = mergeWorkspaces(
      this.tabState.tabs(),
      theirs.tabs.map((t) => this.deserialize(t)),
      this.closed,
    );
    this.tabState.setTabs(merged);
    await this.remote.push(SCHEMA_VERSION, {
      schemaVersion: SCHEMA_VERSION,
      activeTabId: this.tabState.activeTabId(),
      tabs: merged.map((t) => this.serialize(t)),
      closed: this.closedList(),
    });
  }

  /** Record tabs that disappeared since the last change, and forget closures of reopened ones. */
  private trackClosures(tabs: TabModel[]): void {
    const now = Date.now();
    const current = new Set(tabs.map(tabIdentity));
    for (const key of this.previousIdentities) {
      if (!current.has(key)) this.closed.set(key, now);
    }
    for (const key of current) this.closed.delete(key);
    this.previousIdentities = current;
  }

  private absorbClosed(list: PersistedWorkspace['closed']): void {
    const open = new Set(this.tabState.tabs().map(tabIdentity));
    for (const entry of list ?? []) {
      if (!entry || typeof entry.key !== 'string' || typeof entry.at !== 'number') continue;
      if (open.has(entry.key) && this.previousIdentities.has(entry.key)) continue;
      const known = this.closed.get(entry.key);
      if (known === undefined || entry.at > known) this.closed.set(entry.key, entry.at);
    }
  }

  private closedList(): Array<{ key: string; at: number }> {
    const cutoff = Date.now() - CLOSED_TTL_MS;
    return [...this.closed.entries()]
      .filter(([, at]) => at >= cutoff)
      .sort((a, b) => b[1] - a[1])
      .slice(0, CLOSED_LIMIT)
      .map(([key, at]) => ({ key, at }));
  }

  /** La clave del espacio de trabajo de la empresa activa. */
  private storageKey(): string {
    return `${STORAGE_PREFIX}:${this.tenancy.slug() ?? 'sin-empresa'}`;
  }

  /** La clave de la disposición de ventanas de la empresa activa. */
  private layoutKey(): string {
    return `${LAYOUT_PREFIX}:${this.tenancy.slug() ?? 'sin-empresa'}`;
  }

}
