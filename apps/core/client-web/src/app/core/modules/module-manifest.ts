import { Type } from '@angular/core';
import type { PlatformModule, SaasFeatureKey, RequiredPermission } from '@virtex/shared/types';

/**
 * A module declares itself once.
 *
 * ## The problem this replaces
 *
 * A feature used to be declared in five hand-maintained places: its routes in `app.routes.ts`, its
 * windows in `tab-definitions.ts`, its menu entries in `sidebar-menu.ts`, its permission in each
 * route's `data.permissions`, and — for settings — a sixth copy in the modal's `SECTION_MAP`.
 * Nothing connected them, so they drifted, and the drift was not cosmetic: the window catalogue
 * knew 15 patterns while the menu offered 50 links, so 40 of those links opened an "under
 * construction" card over pages that were built and wired to working endpoints.
 *
 * `TAB_ARCHITECTURE.md` §5.2 already proposed the fix — each feature declaring its windows next to
 * its routes — and the code never adopted it. That is the lesson this file is built on: a rule
 * that has to be remembered is a rule that decays. So the manifest is not a convention. It is the
 * only place a route can be written, and everything else is derived from it:
 *
 *  - the Angular route table          (`buildRoutes`)
 *  - the window registry              (`resolveWindow`)
 *  - the module panel and its menu    (`buildMenu`)
 *  - the permission each window needs (`ModuleRoute.permission`, required by the type)
 *
 * A menu entry with no page stops being expressible, because the menu is generated from the
 * routes. A route with no permission stops compiling, because the field is not optional.
 */

/**
 * The gestures.
 *
 * Every interaction in the ERP is one of these, and each has one canonical frame in the shared layer
 * — `vx-list-shell`, `vx-document-shell`, `vx-draft-shell`, `vx-inbox-shell`, `vx-page-shell`,
 * `vx-notice-shell`. The
 * point is not taxonomy for its own sake: it is that a user who learns how a list behaves in Sales
 * has learned how it behaves in Purchasing, and a developer arriving in a year cannot invent a
 * second way to show a list, because `gesture-conformance.spec.ts` names the file that tried.
 *
 * ## What an `OVERVIEW` shares
 *
 * Not its content: a balance sheet is a hierarchy of accounts and a cash-flow statement a time
 * series. What it shares is everything around it — the title, its margins, where the period is
 * chosen, how it says that it is loading or that it could not be read. It had no frame until V-16
 * counted what that cost: seven screens with no margins at all, titles of 20, 24 and 30 pixels, and
 * a failed report that looked like an empty one. `vx-page-shell` draws that and imposes nothing on
 * the body.
 *
 * ## Why one of them has no frame
 *
 * `CANVAS` is a surface the user composes on: a spreadsheet, a graph. A header that stays and a body
 * that scrolls would be in the way, and saying so is more honest than a frame it does not fit.
 */
export enum WindowKind {
  /** Find a set of records: saved views, configurable columns, virtualised rows. */
  LIST = 'LIST',
  /** Read one record: header, body, side panel with comments and history. */
  DOCUMENT = 'DOCUMENT',
  /** Change a draft: inline editing, validation under the field. */
  DRAFT = 'DRAFT',
  /** A module's inbox: what needs attention here, ordered by what blocks. */
  INBOX = 'INBOX',
  /**
   * A dashboard, a report, or a task in steps such as an import. The frame is common; the body is
   * the page's own.
   */
  OVERVIEW = 'OVERVIEW',
  /** One message and what to do about it: no access, an agent asking for permission, a door elsewhere. */
  NOTICE = 'NOTICE',
  /**
   * A surface the user composes on: a spreadsheet, the workflow designer, the relationship map.
   *
   * Narrow on purpose. It is not the escape hatch for a screen that has not been thought about —
   * a list that "feels different" is still a list, and a wizard is an `OVERVIEW`. The conformance
   * test counts these screens by name.
   */
  CANVAS = 'CANVAS',
}

/**
 * Where a route appears in the module panel. The order of the groups is fixed across modules.
 *
 * `configuration` is the module's own setup — what Odoo files under each app's «Configuración»
 * menu: periods, ledgers, journals, tax codes, currencies, payment terms. It used to be scattered
 * between `masters` (ledgers, journals) and `documents` (periods), so the panel told the reader
 * that opening a period was the same kind of act as posting an entry.
 */
export type MenuGroup = 'inbox' | 'documents' | 'masters' | 'analysis' | 'configuration';

export interface ModuleRoute {
  /**
   * Path relative to the module's `basePath`, without a leading slash.
   * `':id'` segments are matched as parameters and handed to the window as inputs.
   */
  path: string;

  kind: WindowKind;

  /**
   * The permission required to open this window.
   *
   * Not optional, and that is the entire point. Ninety-eight backend handlers reached production
   * without one — not because anyone judged them open, but because an optional field is a field
   * that gets skipped. The backend remains the authority; this mirrors it so the UI does not offer
   * a door the server will slam.
   */
  permission: WindowPermission;

  /**
   * What else a person must hold for the window to be able to read anything at all.
   *
   * Collections is a list of what customers owe: its every route asks for `collections:view` and for
   * `accounts_receivable:view`. Declaring only the first offered the entry to someone the server
   * refused on opening it. For a window that is only partly useful without another module's reading,
   * this is not the place: the page asks for that part, and draws it, when the person holds it.
   */
  alsoNeeds?: readonly RequiredPermission[];

  /**
   * At least one of these, for a window that gathers several kinds of record and shows each person
   * the kinds they may read.
   *
   * Data quality lists repeated customers, suppliers and products. It was declared open to anybody
   * signed in, so somebody who could read none of the three was offered an empty screen — and the
   * Analysis area with it. Any one of the three is a reason to open it; none of them is not.
   */
  anyOf?: readonly RequiredPermission[];

  /**
   * The permission that changes what this window shows, when it is not the one that opens it.
   *
   * Opening a purchase order takes `procurement:view`; changing it takes `procurement:manage`. With
   * both declared here, once per screen, the shared frame knows what to do for each person: whoever
   * may only look gets the document read-only, with no «Guardar» and its fields locked, and the page
   * asks `injectScreenAccess().canEdit` for anything of its own. It is the same pair the settings
   * sections declare (`viewPermission`, `editPermission`).
   *
   * Absent means that whoever opens the window may change it. A draft that opens with a reading
   * permission has to declare it: `module-manifest.spec.ts` fails otherwise.
   */
  editPermission?: RequiredPermission;

  /**
   * The plan capability the window needs, when it is one a plan sells as a step up — AI,
   * consolidation, single sign-on. Without it the window is not offered, and opened by its address
   * it says it is not in the plan rather than failing with the API's 403 (IA-01, IA-02). What every
   * plan includes declares none. The API still decides (`@CheckFeature`).
   */
  feature?: SaasFeatureKey;

  /**
   * The platform module this window belongs to, when it is not its manifest's: an AI screen inside
   * Sales or Analysis belongs to `inteligencia`. The window is offered only when the company's
   * products in service run on it (`OrganizationContract.modules`). The API decides with the same
   * reading (`ProductAccessGuard`).
   */
  platformModule?: PlatformModule;

  /** Lazily loaded component. The same loader serves the router and the window host. */
  load: () => Promise<Type<unknown>>;

  /** Translation key for the static title. */
  titleKey?: string;

  /** Title computed from route params and loaded data, e.g. `Factura #00128`. */
  titleFn?: (params: Record<string, string>, data?: unknown) => string;

  /** Lucide icon name. Falls back to the module's icon. */
  icon?: string;

  /**
   * Identity of the thing this window shows, so opening the same record twice focuses the window
   * that already has it instead of stacking duplicates.
   *
   * It must be a PURE function of the route — same URL, same key, every time. Fourteen of the
   * `…/new` routes built theirs as `` `ventas:customer:new:${crypto.randomUUID()}` ``, which is a
   * different key on every call, so the deduplication above could never match and the window was
   * the one thing in the workspace a URL could not address. Typing a customer's name, stepping
   * over to Invoices and coming back opened a SECOND "New customer" window, empty, in front of the
   * one holding the typed text: to the person at the keyboard their work had simply vanished.
   *
   * A draft has one window per kind, like every other route. Wanting two at once is what
   * "Duplicate window" is for, and that copy deliberately carries no entity key at all.
   */
  entityKeyFn?: (params: Record<string, string>, query?: Record<string, string>) => string;

  /** Present when this route is a destination in the module panel. Absent for detail/edit routes. */
  menu?: { group: MenuGroup; labelKey: string };

  /** Static data handed to the component, e.g. `{ side: 'payables' }`. */
  data?: Record<string, unknown>;

  /**
   * Whether the window offers a close affordance. Defaults to `true`. It is now INDEPENDENT of
   * `pinned`: a permanent home can still be closeable.
   */
  isCloseable?: boolean;

  /**
   * Whether this window may open as the reusable PREVIEW tab (the one that is replaced by the next
   * record you open while browsing). Defaults to the tab type's rule. Set `false` for a window
   * that is a place to work FROM: the relationship map opens documents in their own tabs, and as
   * a preview it was replaced by the very document opened from it — losing the map, and leaving
   * the preview slot pointing at the wrong window.
   */
  previewable?: boolean;

  /**
   * The permanent workspace home.
   *
   * A pinned window opens once, sits first, never opens as an ephemeral preview, and
   * `ensureDefaultTab` re-creates it on the next launch. It is a SEPARATE fact from `isCloseable`:
   * the home is pinned AND closeable — always there when you start, yet dismissable while you work.
   * Only the workspace overview sets it.
   */
  pinned?: boolean;
}

export interface ModuleManifest {
  /** Stable identifier. Used for the permission namespace and for workspace persistence. */
  id: string;

  titleKey: string;

  /** Lucide icon name shown in the module rail. */
  icon: string;

  /**
   * URL prefix owned by this module, without a leading slash. Empty for the cross-module shell
   * routes (home, notifications, search) that belong to no single domain.
   */
  basePath: string;

  /**
   * Order in the module rail. Explicit rather than alphabetical: the rail follows the shape of the
   * business — what you sell, what you buy, what you hold, what you owe — not the dictionary.
   */
  order: number;

  routes: ModuleRoute[];

  /**
   * The platform module of the API this manifest's screens work on, as the server places it
   * (`@InModule`, the module of the folder). Required: a module nobody placed is a module nobody
   * decided which products may open. A company sees these screens only when one of its products
   * in service runs on it; a route can name another (`ModuleRoute.platformModule`).
   */
  platformModule: PlatformModule;

  /** Hidden from the rail while the module has no page worth opening. Its routes still resolve. */
  hidden?: boolean;

  /**
   * Id of the module whose panel these routes belong to.
   *
   * A module owns a URL prefix, but ownership of a *screen* does not follow the URL. Warehouses and
   * units of measure live under `/masters/*` for historical reasons and belong to Inventory; banks
   * and payment terms live there too and belong to Treasury. Splitting them into a second manifest
   * was how they got an accurate `basePath` — and then `hidden` took them out of the rail without
   * putting them anywhere else, so six screens were reachable from no menu at all.
   *
   * A satellite therefore names its owner instead of hiding: it stays out of the rail, its entries
   * appear in the owner's panel, and a URL of its own resolves to the owner so the panel on screen
   * is the one the address belongs to. `hidden` now means only what it says — a module with nothing
   * worth opening yet.
   */
  panelOf?: string;
}

/** Full path of a route, as the router and the address bar see it. */
export function fullPath(module: ModuleManifest, route: ModuleRoute): string {
  const segments = [module.basePath, route.path].filter((s) => s.length > 0);
  return '/' + segments.join('/');
}

/**
 * The permission sentinel that means "any signed-in user".
 *
 * It is not a grantable permission: no role holds a permission literally called `authenticated`,
 * so handing it to a permission check denies it to everyone except a wildcard holder. The rule
 * lives here, exported, because it had to be applied in two places and was applied in one — the
 * tab registry translated it and the ROUTE table did not, so every route declared `authenticated`
 * refused every non-administrator, sending them to a redirect that had nowhere to land.
 */
export const AUTHENTICATED_ONLY = 'authenticated';

/** What a window may ask of whoever opens it: a permission, or only that they are signed in. */
export type WindowPermission = RequiredPermission | typeof AUTHENTICATED_ONLY;

/** The permissions a permission check should be given for what a route declares. */
export function requiredPermissionsFor(permission: WindowPermission, alsoNeeds: readonly RequiredPermission[] = []): RequiredPermission[] {
  return permission === AUTHENTICATED_ONLY ? [...alsoNeeds] : [permission, ...alsoNeeds];
}
