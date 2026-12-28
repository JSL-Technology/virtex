import { inject } from '@angular/core';
import { Routes, UrlSegment, UrlMatchResult } from '@angular/router';
import { LanguageService } from './core/services/language';
import { authGuard } from './core/guards/auth-guard';
import { publicGuard } from './core/guards/public.guard';
import { permissionsGuard } from './core/guards/permissions-guard';
import { settingsModalRedirectGuard } from './core/guards/settings-modal-redirect.guard';
import { MainLayout } from './layout/main/main.layout';
import { RouteRedirectorComponent } from './core/components/route-redirector/route-redirector';
import { languageInitGuard } from './core/guards/language-init.guard';
import { languageRedirectGuard } from './core/guards/language-redirect.guard';
import { CountryGuard } from './core/guards/country.guard';
import { countryCodeOf } from '@virtex/shared/formats';
import { isLanguageCode } from '@virtex/shared/types';
import { buildModuleRoutes, resolveRoute } from './core/modules/module-registry';
import { organizationRouteGuard } from './core/tenancy/organization-route.guard';
import { companyAvailabilityGuard } from './core/tenancy/company-availability.guard';

// Only match country codes so route segments like 'login' or 'auth' never bleed into :country
/** The public legal pages, each at `/{lang}/{page}` (QA C-08). */
export const LEGAL_PAGES = ['terms', 'privacy', 'security', 'contact'] as const;

export function countryCodeMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments.length > 0 && countryCodeOf(segments[0].path)) {
    return { consumed: [segments[0]], posParams: { country: segments[0] } };
  }
  return null;
}

// Only match the first segment when it is a SUPPORTED language code (es/en).
// This is critical: the authenticated shell below is a `path: ''` route whose `**`
// child swallows any URL, so the public language routes must (a) come before it AND
// (b) match ONLY real language prefixes — otherwise clean authenticated URLs like
// `/dashboard` would be captured here as `:lang`, and (worse) the unauthenticated
// redirect target `/{lang}/auth/login` would fall into the shell's `**`, whose
// authGuard would redirect to `/{lang}/auth/login` again → infinite redirect loop.
export function langCodeMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments.length > 0 && isLanguageCode(segments[0].path.toLowerCase())) {
    return { consumed: [segments[0]], posParams: { lang: segments[0] } };
  }
  return null;
}

/**
 * Rutas autenticadas escritas sin el prefijo de empresa.
 *
 * El backend envía por correo enlaces como `/dashboard` o `/settings/billing`, y hay marcadores
 * y enlaces compartidos de antes de que la empresa estuviera en la URL. Esta rama los reenvía a
 * la misma página dentro de la empresa del usuario.
 *
 * Solo acepta lo que el manifiesto DECLARA —más `/settings/*`, que se reabre en la modal—, y por
 * eso es un matcher y no un `path: ''`: un comodín en la raíz se tragaría también
 * `/auth/reset-password`, que es una de las cinco formas rotas que `app.routes.links.spec.ts`
 * existe para mantener rotas. Un enlace de restablecimiento que aterriza en una página real
 * habiendo perdido su token por el camino es peor que uno que falla.
 */
export function unprefixedAuthenticatedMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments.length === 0) return null;
  const path = `/${segments.map((s) => s.path).join('/')}`;
  if (segments[0].path === 'settings') return { consumed: [] };
  return resolveRoute(path) ? { consumed: [] } : null;
}

export const APP_ROUTES: Routes = [
  // 1. Root Redirector: Handles '/' specifically
  {
    path: '',
    pathMatch: 'full',
    component: RouteRedirectorComponent,
    canActivate: [languageRedirectGuard]
  },

  // 1b. Post-checkout landing (clean URL, NO :lang prefix).
  // Stripe redirects here after a signup payment with ?session_id=... The backend
  // builds this success_url server-side from FRONTEND_URL, so it cannot know the
  // user's language. Keeping it at the root (like /payment/*) guarantees the route
  // matches and the session_id survives — otherwise the :lang route captures "auth",
  // the rest fails to match, and the ** fallback redirects to /login, dropping the
  // session_id so the account is never confirmed/created.
  {
    path: 'auth/checkout-complete',
    title: 'auth.titles.confirming_payment',
    loadComponent: () =>
      import('./features/auth/checkout-complete/checkout-complete.page').then(
        (m) => m.CheckoutCompletePage
      ),
  },

  // 1c. Desktop passkey sign-in handoff (clean URL, NO :lang prefix). The desktop app opens this in
  // the system browser; the signed-in browser authorises the desktop. Kept at the root so the URL
  // the Electron main process allow-lists (`/desktop-auth`) matches exactly, and outside the
  // authenticated shell so an unauthenticated visitor is sent to sign in and brought back.
  {
    path: 'desktop-auth',
    title: 'auth.desktop.title',
    loadComponent: () =>
      import('./features/auth/desktop-auth/desktop-auth.page').then((m) => m.DesktopAuthPage),
  },

  // 2. Former payment outcome pages. No provider was ever sent to them — a checkout returns to
  // `/settings/billing`, a signup to its own confirmation — so they answered nothing; an old link
  // lands where billing actually lives. Declared before the authenticated shell so its `**` child
  // never captures them.
  { path: 'payment/success', redirectTo: 'settings/billing', pathMatch: 'full' },
  { path: 'payment/cancel', redirectTo: 'settings/billing', pathMatch: 'full' },

  // 2b. Legal pages without a language (`/terms`, `/privacy`, `/security`, `/contact`).
  // They were linked from every public footer and fell through to the sign-in page (QA C-08).
  // Each now redirects to the same page under the reader's language, the one shape every public
  // page has. Declared before the authenticated shell so its wildcard never sees them.
  ...LEGAL_PAGES.map((page) => ({
    path: page,
    pathMatch: 'full' as const,
    redirectTo: () => `/${inject(LanguageService).currentLanguage()}/${page}`,
  })),

  // 3. Public language-prefixed routes (e.g. /es/auth/login).
  // MUST come before the authenticated `path: ''` shell below — see langCodeMatcher.
  {
    matcher: langCodeMatcher,
    canActivate: [languageInitGuard],
    children: [
      // Terms, Privacy, Security and Contact, in the reader's language (QA C-08). Public, and
      // reachable signed in too: a customer reviewing the terms they accepted is signed in.
      ...LEGAL_PAGES.map((page) => ({
        path: page,
        title: `legal.${page}.title`,
        data: { legalPage: page },
        loadComponent: () => import('./features/legal/legal.page').then((m) => m.LegalPage),
      })),
      // Country-specific public routes (e.g., /es/do/auth/register)
      // matcher ensures only 2-letter codes match — prevents 'login', 'auth', etc. from being treated as a country
      {
        matcher: countryCodeMatcher,
        canActivate: [CountryGuard],
        children: [
          {
            path: 'auth',
            loadChildren: () => import('./features/auth/auth.routes').then((m) => m.REGISTER_ROUTES),
          }
        ]
      },
      // H11 FIX: Added canActivateChild: [publicGuard] so authenticated users are redirected
      // away from auth pages regardless of which sub-path they land on.
      {
        path: 'auth',
        canActivateChild: [publicGuard],
        children: [
            // Pantallas que conservan su propio armazón (no comparten la lámina
            // persistente): la confirmación de pago y la selección de plan.
            {
                path: 'checkout-complete',
                title: 'auth.titles.confirming_payment',
                // Also reached signed in: a person adding another company returns here from Stripe.
                data: { allowSignedIn: true },
                loadComponent: () =>
                import('./features/auth/checkout-complete/checkout-complete.page').then(
                    (m) => m.CheckoutCompletePage
                ),
            },
            // A plan is chosen before signing in in the signup's own plan step. The separate page
            // that used to live here called an endpoint that needs a signed-in administrator, so
            // its one button could only fail.
            { path: 'plan-selection', redirectTo: 'register', pathMatch: 'full' },
            // Armazón persistente: acceso, recuperación y restablecimiento
            // comparten lienzo y lámina; al navegar solo cambia el contenido
            // interior, con una transición suave.
            {
                path: '',
                loadComponent: () =>
                import('./features/auth/components/auth-shell/auth-shell.component').then(
                    (m) => m.AuthShellComponent
                ),
                children: [
                    {
                        path: 'login',
                        title: 'auth.titles.login',
                        loadComponent: () => import('./features/auth/login/login.page').then((m) => m.LoginPage),
                    },
                    {
                        // Signup starts by ASKING the country (QA C-06, A-13). Every link
                        // without one — the sign-in page's "Sign up", an abandoned checkout, a
                        // URL naming a market the product does not serve or whose configuration
                        // could not be loaded — lands here instead of on a country somebody
                        // assumed, or silently back on the sign-in page.
                        path: 'choose-country',
                        title: 'auth.titles.choose_country',
                        data: { authWidth: 'wide' },
                        loadComponent: () =>
                        import('./features/auth/country-picker/country-picker.page').then((m) => m.CountryPickerPage),
                    },
                    {
                        // `/{lang}/auth/register` without a country: the URL people type and
                        // older emails carry. A string redirect keeps the query string, so an
                        // emailed magic link's token survives the hop.
                        path: 'register',
                        pathMatch: 'full',
                        redirectTo: 'choose-country',
                    },
                    {
                        // The lockout email's link (QA C-09). Reachable signed in too: the
                        // person may be signed in on another device while this one is locked.
                        path: 'unlock',
                        title: 'auth.titles.unlock',
                        data: { allowSignedIn: true },
                        loadComponent: () =>
                        import('./features/auth/unlock/unlock.page').then((m) => m.UnlockAccountPage),
                    },
                    {
                        path: 'forgot-password',
                        // Its own document title (QA M-14): the tab read just «Virtex».
                        title: 'auth.titles.forgot_password',
                        loadComponent: () =>
                        import('./features/auth/forgot-password/forgot-password/forgot-password.page').then(
                            (m) => m.ForgotPasswordPage
                        ),
                    },
                    {
                        path: 'reset-password',
                        title: 'auth.titles.reset_password',
                        loadComponent: () =>
                        import('./features/auth/reset-password/reset-password.page/reset-password.page').then(
                            (m) => m.ResetPasswordPage
                        ),
                    },
                    {
                        path: 'set-password',
                        title: 'auth.titles.set_password',
                        loadComponent: () =>
                        import('./features/auth/set-password/set-password.page').then((m) => m.SetPasswordPage),
                    },
                    {
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'login',
                    },
                ],
            },
        ]
      },
    ]
  },

  // 4. Authenticated routes, generated from the module manifests.
  //
  // This block used to list roughly ninety routes by hand while `tab-definitions.ts` listed 15
  // windows and `sidebar-menu.ts` listed 50 links, with nothing keeping the three in step. The
  // result was not cosmetic: 40 of those links opened an "under construction" card over pages that
  // were built and wired to working endpoints.
  //
  // Now there is one declaration — the manifest — and both the router and the window host read it.
  // Adding a page is adding a route to its module; the menu entry and the window follow, because
  // they are derived rather than repeated.
  /**
   * Where a refused navigation lands.
   *
   * Declared at the TOP level, outside `MainLayout`, with no guard of its own, and **before** the
   * shell — deliberately on all three counts. `permissionsGuard` sends a user here when they may
   * not open a route, so this page must be reachable by definition: inside the shell it would be
   * filtered by the very guard that redirected to it, and the router would bounce between the two
   * forever.
   *
   * The order is the part that was missing. The shell is `path: ''` with a `**` child, and a
   * catch-all child matches anything the parent's empty path matches — so while this route sat
   * below the shell it was never reached at all. The guard redirected here correctly, the URL
   * read `/unauthorized?url=…`, and what rendered was the workspace with the user's home screen
   * on it. A refused navigation therefore looked like a navigation that had simply gone nowhere.
   */
  {
    path: 'unauthorized',
    loadComponent: () =>
      import('./features/unauthorized/unauthorized.page').then((m) => m.UnauthorizedPage),
    title: 'unauthorized.title',
  },

  /**
   * Where a window goes when its company cannot be served: moving to another cell, suspended,
   * closed, or living in another cell (`companyAvailabilityGuard`, and the company interceptor when
   * the API starts refusing it mid-session).
   *
   * At the top level and before the shell, like `unauthorized`, and for the same reasons: inside
   * `MainLayout` the workspace would ask for the company's data, every request would be refused,
   * and each refusal would bring the window back here. It is guarded by `authGuard` only: what it
   * offers — the person's other companies, signing out — needs a session, and no company.
   */
  {
    path: 'unavailable',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/company-unavailable/company-unavailable.page').then((m) => m.CompanyUnavailablePage),
    title: 'organizations.unavailable_page.title',
  },

  //  La empresa va en la ruta: `/e/{empresa}/accounting/journal-entries`.
  //
  //  Vivía solo en el token, y cambiarla emitía tokens nuevos. Como el token lo comparten todas
  //  las pestañas del navegador, cambiar de empresa en una cambiaba en silencio la empresa en la
  //  que escribían las demás: una pestaña mostrando los libros de A y posteando en los de B. En un
  //  ERP eso no es una molestia de interfaz, es un asiento en el libro equivocado.
  //
  //  El manifiesto NO conoce este prefijo: sigue declarando `/accounting/journal-entries`, porque
  //  la empresa no es parte de la identidad de la página. Lo añade `ActiveOrganizationService`,
  //  que es el único sitio del cliente que sabe construir una URL.
  {
    path: 'e/:org',
    component: MainLayout,
    canActivate: [authGuard, organizationRouteGuard],
    //  Después de `organizationRouteGuard`, que hace que la sesión describa la empresa de la ruta:
    //  una empresa que no se puede atender no abre ninguna página, sino la que explica por qué.
    canActivateChild: [companyAvailabilityGuard],
    children: [
      //  A redirect carries no guard (Angular refuses `redirectTo` with `canActivate`): the page it
      //  lands on is guarded on arrival.
      ...buildModuleRoutes().map((route) =>
        route.redirectTo ? route : { ...route, canActivate: [permissionsGuard] },
      ),
      // Direct navigation to /settings/* is intercepted and reopened in the modal outlet.
      {
        path: 'settings',
        canActivate: [settingsModalRedirectGuard],
        component: RouteRedirectorComponent,
        children: [{ path: '**', component: RouteRedirectorComponent }],
      },
      // Workspace catch-all: any authenticated route without a page of its own matches here so the
      // Router↔Workspace bridge opens its tab (Dockview paints the content, not a router-outlet).
      // MUST stay the last child of MainLayout.
      {
        path: '**',
        loadComponent: () =>
          import('./core/components/workspace-blank/workspace-blank').then(
            (m) => m.WorkspaceBlankComponent
          ),
      }
    ]
  },

  //  Rutas autenticadas SIN prefijo de empresa: marcadores de antes de este cambio, enlaces
  //  compartidos, y el `/overview` al que redirigen varios sitios. `organizationRouteGuard` las
  //  reenvía a la misma página dentro de la empresa del principal, de modo que nada de lo que la
  //  gente tenga guardado se rompe. Va DESPUÉS de `e/:org` para no capturarlo.
  {
    matcher: unprefixedAuthenticatedMatcher,
    canActivate: [authGuard, organizationRouteGuard],
    //  `organizationRedirect` declara la intención: esto redirige, no se traga. La prueba de
    //  enlaces distingue las dos cosas, y además le pregunta al matcher si de verdad aceptaría
    //  la URL, en vez de creerse la marca.
    data: { organizationRedirect: true },
    children: [{ path: '**', component: RouteRedirectorComponent }],
  },

  // 5. Fallback
  {
    path: '**',
    canActivate: [languageRedirectGuard],
    component: RouteRedirectorComponent,
  },
];
