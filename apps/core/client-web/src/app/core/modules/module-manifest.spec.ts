import { EDIT_PERMISSION_DATA } from './screen-access';
import { MODULES, ROUTE_INDEX, resolveRoute, movedTarget, buildModuleRoutes, buildMenu, railModules, ownerOf, platformModuleOf } from './module-registry';
import { PLATFORM_MODULES } from '@virtex/shared/types';
import { MOVED_ROUTES } from './moved-routes';
import { ACCESS_DATA, accessDenial } from './route-access';
import { isKnownIcon } from './module-icons';
import { AUTHENTICATED_ONLY, ModuleManifest, fullPath, requiredPermissionsFor } from './module-manifest';

/**
 * The manifests are the only place a route exists, and these are the properties that keep it so.
 *
 * The predecessor of this file, `sidebar-routes.spec.ts`, was well written and validated the wrong
 * table: it walked the menu against the ROUTER config, which had stopped being what decides what
 * renders. It passed green while 40 of 50 links opened an "under construction" card. A test that
 * checks the table nobody reads is worse than no test — it sustains the belief that the links work.
 *
 * So these assertions are about the derivation itself. If the menu is generated from the routes,
 * a dead link cannot exist; what remains worth proving is that the generation stays the only path.
 */
describe('manifiestos de módulo', () => {
  /** Lo que usa cualquiera que haya entrado: su bandeja, buscar, sus avisos, su inicio, los informes que puede ver y el rechazo. */
  const ABIERTAS_A_CUALQUIERA = ['/approvals', '/global-search', '/notifications', '/overview', '/reports', '/unauthorized'];

  it('declara todas las rutas del ERP', () => {
    // Guards the suite against silently checking nothing after a refactor.
    expect(ROUTE_INDEX.length).toBeGreaterThan(70);
  });

  it('cada ruta declara un permiso', () => {
    const sinPermiso = ROUTE_INDEX.filter((r) => !r.route.permission?.trim()).map((r) => r.path);
    expect(sinPermiso).toEqual([]);
  });

  it('no hay dos rutas con el mismo camino', () => {
    // Two manifests claiming one URL is the same class of bug as two routing tables, one scale
    // down: whichever wins, the other is dead code that reads as if it worked.
    const seen = new Map<string, string[]>();
    for (const { path, module } of ROUTE_INDEX) {
      seen.set(path, [...(seen.get(path) ?? []), module.id]);
    }
    const duplicadas = [...seen.entries()]
      .filter(([, owners]) => owners.length > 1)
      .map(([path, owners]) => `${path} ← ${owners.join(', ')}`);
    expect(duplicadas).toEqual([]);
  });

  it('toda entrada de menú resuelve a la ruta que la generó', () => {
    // The derivation makes this true by construction. It is asserted anyway because "by
    // construction" is a property of today's `buildMenu`, and this is what would break if someone
    // reintroduced a hand-written entry.
    const rotas: string[] = [];
    for (const module of MODULES) {
      for (const section of buildMenu(module)) {
        for (const entry of section.entries) {
          const match = resolveRoute(entry.path);
          if (!match) rotas.push(`${module.id}: ${entry.path}`);
        }
      }
    }
    expect(rotas).toEqual([]);
  });

  it('toda entrada de menú se alcanza desde algún módulo del riel', () => {
    // The hole this closes: a manifest marked `hidden` kept its routes resolvable and its menu
    // entries declared, and they then appeared in no menu at all. Six screens — almacenes, unidades
    // de medida, bancos, métodos y términos de pago, hojas de datos — were reachable only by typing
    // the URL. `hidden` is now for a module with nothing worth opening; a module that lives under
    // someone else's prefix says `panelOf` instead.
    const alcanzables = new Set(
      railModules().flatMap((m) => buildMenu(m).flatMap((s) => s.entries.map((e) => e.path))),
    );
    const huerfanas = MODULES.flatMap((m) =>
      buildMenu(m)
        .flatMap((s) => s.entries.map((e) => e.path))
        .filter((path) => !alcanzables.has(path))
        .map((path) => `${m.id}: ${path}`),
    );
    expect(huerfanas).toEqual([]);
  });

  it('ningún módulo del riel repite el nombre de otro', () => {
    // Two buttons both reading "Tesorería" is what a satellite in the rail looked like.
    const nombres = railModules().map((m) => m.titleKey);
    expect(nombres).toEqual([...new Set(nombres)]);
  });

  it('un satélite lleva a su dueño, no a un panel propio', () => {
    const almacenes = resolveRoute('/masters/warehouses');
    expect(almacenes?.entry.module.id).toBe('inventario-masters');
    expect(ownerOf(almacenes?.entry.module as ModuleManifest).id).toBe('inventario');
  });

  it('los grupos salen siempre en el mismo orden', () => {
    // The fixed shape is the whole argument for the module panel: whatever module you are in, what
    // needs your attention is at the top and the reference data is where it was next door. A module
    // with nothing in a group omits the heading; it never reorders the rest.
    const ORDEN = ['inbox', 'documents', 'masters', 'analysis', 'configuration'];
    for (const module of MODULES) {
      const grupos = buildMenu(module).map((s) => s.group);
      expect({ module: module.id, grupos }).toEqual({
        module: module.id,
        grupos: ORDEN.filter((g) => grupos.includes(g as (typeof grupos)[number])),
      });
    }
  });

  it('no ofrece dos veces el mismo enlace', () => {
    // Ported from `sidebar-links.spec.ts`, which scraped a hand-written menu as text and only
    // covered the finance group. A repeated entry is not cosmetic: it means two manifests both
    // claim to be the way in to one screen, and whichever the user learns, the other is a
    // different-looking door to the same room.
    // Over the rail's modules, which is what a user actually sees: a satellite's entries appear
    // both in its own `buildMenu` and merged into its owner's, and that is the mechanism working,
    // not a duplicate door.
    const conteo = new Map<string, number>();
    for (const module of railModules()) {
      for (const entry of buildMenu(module).flatMap((s) => s.entries)) {
        conteo.set(entry.path, (conteo.get(entry.path) ?? 0) + 1);
      }
    }
    const repetidos = [...conteo.entries()].filter(([, n]) => n > 1).map(([path]) => path);
    expect(repetidos).toEqual([]);
  });

  it('la ruta literal gana a la paramétrica', () => {
    // `/invoices/list` used to be a menu entry, no such route existed, `:id` swallowed it, and the
    // user landed on the detail of an invoice called "list". Specificity ordering is what stops a
    // near-miss from resolving to the wrong window instead of to nothing.
    const nueva = resolveRoute('/invoices/new');
    expect(nueva?.entry.path).toBe('/invoices/new');

    const detalle = resolveRoute('/invoices/abc-123');
    expect(detalle?.entry.path).toBe('/invoices/:id');
    expect(detalle?.params['id']).toBe('abc-123');
  });

  it('una URL que nadie declara no resuelve', () => {
    // The honest answer to an unknown URL is "nothing owns this", not a placeholder that looks
    // like a page under construction.
    expect(resolveRoute('/no/existe/esto')).toBeNull();
  });

  it('la tabla de rutas de Angular sale de los mismos manifiestos', () => {
    const generadas = buildModuleRoutes()
      .filter((r) => !r.redirectTo)
      .map((r) => `/${r.path}`)
      .sort();
    const declaradas = ROUTE_INDEX.map((r) => r.path).sort();
    expect(generadas).toEqual(declaradas);
  });

  /**
   * The guard judges the same requirement the menu does, with the same rule (`accessDenial`). It
   * used to receive the permission, the feature and the module as three loose fields, and every new
   * kind of requirement had to be copied to the guard and to the tabs by whoever remembered.
   */
  it('cada ruta de Angular lleva el requisito entero de su manifiesto', () => {
    for (const route of buildModuleRoutes().filter((r) => !r.redirectTo)) {
      const entry = resolveRoute(`/${route.path}`)?.entry;
      expect(route.data?.[ACCESS_DATA]).toEqual(entry?.access);
      expect(entry?.access).toMatchObject({
        permission: entry?.route.permission,
        ...(entry?.route.alsoNeeds ? { alsoNeeds: entry.route.alsoNeeds } : {}),
        ...(entry?.route.anyOf ? { anyOf: entry.route.anyOf } : {}),
        ...(entry?.route.feature ? { feature: entry.route.feature } : {}),
      });
    }
  });

  /**
   * «Solo haber entrado» es para lo que cualquiera puede usar. Una ventana que reúne varias clases
   * de registro no lo es: quien no puede ver ninguna recibe una pantalla vacía, y con ella un área
   * entera del riel (auditoría V-11). La lista es corta y cada entrada dice por qué está.
   */
  it('las ventanas abiertas a cualquiera son estas, y ninguna más', () => {
    const abiertas = ROUTE_INDEX.filter((entry) => entry.route.permission === AUTHENTICATED_ONLY && !entry.route.anyOf && !entry.route.alsoNeeds);
    expect(abiertas.map((entry) => entry.path).sort()).toEqual(ABIERTAS_A_CUALQUIERA);
  });

  it('una ruta solo-autenticada no exige ningún permiso', () => {
    // `authenticated` is not a permission anybody can be granted: judged as one, it locked every
    // role without `*` out of Home.
    expect(requiredPermissionsFor(AUTHENTICATED_ONLY)).toEqual([]);
    expect(requiredPermissionsFor('invoices:view')).toEqual(['invoices:view']);

    const soloAutenticadas = ROUTE_INDEX.filter(
      (entry) => entry.route.permission === AUTHENTICATED_ONLY,
    );
    expect(soloAutenticadas.length).toBeGreaterThan(0);
    const recienLlegado = { hasPermissions: () => false, hasModule: () => true, hasFeature: () => true };
    for (const entry of soloAutenticadas) {
      expect(accessDenial(recienLlegado, entry.access)).toBe(entry.route.anyOf ? 'permission' : null);
    }
  });

  /**
   * Cada pantalla pertenece a un módulo de plataforma, el de la API sobre la que trabaja: así el
   * cliente ofrece lo que el servidor sirve (`ProductAccessGuard`), con la misma lista.
   */
  it('cada manifiesto declara su módulo de plataforma, y cada ruta resuelve a uno que existe', () => {
    for (const module of MODULES) expect(PLATFORM_MODULES).toContain(module.platformModule);
    for (const entry of ROUTE_INDEX) {
      expect(PLATFORM_MODULES).toContain(platformModuleOf(entry.module, entry.route));
      expect(entry.access.module).toBe(platformModuleOf(entry.module, entry.route));
    }
  });

  it('toda pantalla de IA pertenece a inteligencia, esté en el manifiesto que esté', () => {
    // Su API vive en `ai/` (módulo `inteligencia`): una empresa sin un producto que corra sobre él
    // recibiría 403 al abrirla. Se reconoce por su función del plan o por su componente.
    const deIa = ROUTE_INDEX.filter((entry) => entry.route.feature?.startsWith('ai_') || entry.route.load.toString().includes('features/ai/'));
    expect(deIa.length).toBeGreaterThan(0);
    for (const entry of deIa) expect({ path: entry.path, module: entry.access.module }).toEqual({ path: entry.path, module: 'inteligencia' });
  });

  it('el menú lleva el módulo de cada ruta', () => {
    for (const module of railModules()) {
      for (const section of buildMenu(module)) {
        for (const entry of section.entries) expect(entry.module).toBe(resolveRoute(entry.path)?.entry.access.module);
      }
    }
  });

  /**
   * Una ventana de editar que se abre con un permiso de ver enseñaba el formulario entero, con su
   * «Guardar», a quien la API iba a rechazar (auditoría V-06). Con los dos permisos declarados, el
   * marco común la pone en solo lectura para quien solo consulta, sin que la página haga nada.
   */
  describe('quién puede cambiar lo que abre', () => {
    /** Contabilidad las corrige en su propia rama (documento 08): la lista solo puede acortarse. */
    const PENDIENTES = [
      '/accounting/budgets/:id',
      '/accounting/entry-templates/:id',
      '/accounting/journals/:id/edit',
      '/accounting/recurring-entries/:id',
    ];
    const deEditar = ROUTE_INDEX.filter((entry) => entry.route.kind === 'DRAFT');

    it('toda ventana de editar que se abre con un permiso de ver declara con cuál se cambia', () => {
      const sinDeclarar = deEditar
        .filter((entry) => /:view(_\w+)?$/.test(entry.route.permission) && !entry.route.editPermission)
        .map((entry) => entry.path)
        .sort();
      expect(deEditar.length).toBeGreaterThan(20);
      expect(sinDeclarar).toEqual(PENDIENTES);
    });

    it('ninguna alta se abre con un permiso de ver', () => {
      // «Nuevo libro» entraba por `/datasheets/:id`, que se abre para mirar, y al guardar la API rechazaba.
      const altas = ROUTE_INDEX.filter((entry) => entry.path.endsWith('/new'));
      expect(altas.length).toBeGreaterThan(25);
      expect(altas.filter((entry) => /:view(_\w+)?$/.test(entry.route.permission)).map((entry) => entry.path)).toEqual([]);
      expect(resolveRoute('/datasheets/new')?.entry.route.permission).toBe('datasheets:manage');
      expect(resolveRoute('/datasheets/7d0f')?.entry.route.permission).toBe('datasheets:view');
    });

    it('la ruta de Angular lo lleva hasta la página, que es quien lo pregunta', () => {
      const declaradas = ROUTE_INDEX.filter((entry) => entry.route.editPermission);
      expect(declaradas.length).toBeGreaterThan(10);
      const rutas = buildModuleRoutes();
      for (const entry of declaradas) {
        const ruta = rutas.find((route) => `/${route.path}` === entry.path);
        expect({ path: entry.path, edit: ruta?.data?.[EDIT_PERMISSION_DATA] }).toEqual({ path: entry.path, edit: entry.route.editPermission });
      }
    });
  });

  it('todo icono declarado existe', () => {
    const desconocidos = new Set<string>();
    for (const module of MODULES) {
      if (!isKnownIcon(module.icon)) desconocidos.add(module.icon);
      for (const route of module.routes) {
        if (route.icon && !isKnownIcon(route.icon)) desconocidos.add(route.icon);
      }
    }
    expect([...desconocidos]).toEqual([]);
  });

  it('los módulos del rail tienen al menos una entrada de menú', () => {
    for (const module of railModules()) {
      expect(buildMenu(module).length).toBeGreaterThan(0);
    }
  });

  it('fullPath compone el camino con la base del módulo', () => {
    const contabilidad = MODULES.find((m) => m.id === 'contabilidad');
    expect(contabilidad).toBeDefined();
    const periodos = contabilidad?.routes.find((r) => r.path === 'periods');
    expect(fullPath(contabilidad!, periodos!)).toBe('/accounting/periods');
  });

  /**
   * A moved screen keeps its old address working: bookmarks, links in e-mails already sent and
   * windows saved in a workspace all name it. Each entry must land somewhere real — a declared page
   * or a settings section — and must not shadow a page that still lives at the old address.
   */
  it('toda dirección movida lleva a una página que existe', () => {
    for (const moved of MOVED_ROUTES) {
      expect({ from: moved.from, sigueDeclarada: ROUTE_INDEX.some((r) => r.path === moved.from) }).toEqual({
        from: moved.from,
        sigueDeclarada: false,
      });
      const destino = moved.to.split('?')[0];
      const valido = destino.startsWith('/settings/') || resolveRoute(destino) !== null;
      expect({ to: moved.to, valido }).toEqual({ to: moved.to, valido: true });
    }
  });

  it('la dirección vieja abre la ventana de la nueva, con sus parámetros', () => {
    const libro = resolveRoute('/accounting/general-ledger/abc/edit');
    expect(libro?.entry.path).toBe('/accounting/ledgers/:id/edit');
    expect(libro?.params).toEqual({ id: 'abc' });
    expect(movedTarget('/masters/suppliers/7/edit')).toBe('/contacts/suppliers/7/edit');
  });

  it('el router redirige cada dirección movida sin guardia propia', () => {
    const redirecciones = buildModuleRoutes().filter((r) => r.redirectTo);
    expect(redirecciones.map((r) => `/${r.path}`).sort()).toEqual(MOVED_ROUTES.map((m) => m.from).sort());
    for (const r of redirecciones) expect(r.canActivate).toBeUndefined();
  });
});
