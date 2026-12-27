import { RegionalLocaleEffect, VirtexTranslateStore, VirtexMissingTranslationHandler, readerLanguageInterceptor } from '@virtex/shared/ui-i18n';
import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection, isDevMode, provideAppInitializer, inject } from '@angular/core';
import { provideRouter, withInMemoryScrolling, withNavigationErrorHandler, TitleStrategy } from '@angular/router';
import { openNewVersion } from '@virtex/shared/ui-version';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideHighcharts } from 'highcharts-angular';
import { provideChartLanguage } from './core/i18n/chart-language';
import {
  MissingTranslationHandler,
  provideTranslateService,
  TranslateLoader,
  TranslateStore,
} from '@ngx-translate/core';
import { DEFAULT_LANGUAGE } from '@virtex/shared/types';
import { TranslatedTitleStrategy } from './core/i18n/page-title.strategy';
import { LazyTranslateLoader } from './core/i18n/translate-loader';
import { LanguageService } from './core/services/language';

// import { RECAPTCHA_V3_SITE_KEY, RecaptchaV3Module } from 'ng-recaptcha';
// import { environment } from '../environments/environment';

import { APP_ROUTES } from './app.routes';
import { RECAPTCHA_SETTINGS, RECAPTCHA_V3_SITE_KEY, RecaptchaSettings, RecaptchaV3Module } from 'ng-recaptcha-19';
import { environment } from '../environments/environment';
import { ThemeService } from './core/services/theme';
import { AuthService } from './core/services/auth';
import { stepUpInterceptor } from './core/interceptors/step-up.interceptor';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { provideServiceWorker } from '@angular/service-worker';
import { watchRecaptchaScript } from './core/auth/recaptcha-token';
import { API_URL } from './core/tokens/api-url.token';
import { idempotencyInterceptor } from './core/http/idempotency.interceptor';
import { activeOrganizationInterceptor } from './core/tenancy/active-organization.interceptor';
import { dataVersionInterceptor } from './core/data/data-version.interceptor';
import { noticesInterceptor } from './core/http/notices.interceptor';
import { readFailuresInterceptor } from './core/http/reads/read-failures.interceptor';
import { transientRetryInterceptor } from './core/http/reads/transient-retry.interceptor';
import { CAN_OPEN_SETTINGS } from './core/navigation/settings-access';
import { SettingsCatalogue } from './features/settings/shell/settings-catalogue.service';

const CORE_PROVIDERS = [
  // Resolve the session before the first route is evaluated, so the guards never see a "pending"
  // state and no screen is painted for the wrong audience. `provideAppInitializer` replaces the
  // deprecated APP_INITIALIZER multi-provider (Angular 19+); the returned observable is awaited.
  //
  // This is the ONLY place the session is fetched. `resolveSession()` memoises its result, so
  // every guard on every route afterwards reads that same answer without a request.
  // The active message catalogue is loaded before the first route is evaluated. `instant()` is
  // synchronous and returns the KEY when the table is empty, and both the title strategy and the
  // HTTP error handler call it — so without this the first screen after a cold start can show
  // `auth.titles.login` in the browser tab.
  provideAppInitializer(() => inject(LanguageService).preload()),
  provideAppInitializer(() => inject(AuthService).resolveSession()),
  /**
   * Start watching for a reCAPTCHA script that fails to load, before one is ever appended.
   *
   * It has to be here rather than at the sign-in form, because the timing leaves no choice: the
   * library appends the script about 0.1 s after the page loads and the fetch fails ~50 ms later,
   * seconds before anybody types a password. A listener attached at submit time attaches to an
   * element whose `error` fired long ago and will never fire again — which is why signing in with
   * Google unreachable spent the full eight-second ceiling before the request left the browser.
   */
  provideAppInitializer(() => { watchRecaptchaScript(); }),
  { provide: API_URL, useValue: environment.apiUrl || 'http://localhost:3000/api/v1' },
  provideBrowserGlobalErrorListeners(),
  provideZonelessChangeDetection(),
  // One title strategy: route titles are translation keys, composed with app_title.
  { provide: TitleStrategy, useClass: TranslatedTitleStrategy },
  provideRouter(
    APP_ROUTES,
    withInMemoryScrolling({ anchorScrolling: 'enabled', scrollPositionRestoration: 'top' }),
    withNavigationErrorHandler(openNewVersion),
  ),
  provideAnimations(),
];

const CHARTS_PROVIDERS = [
  provideHighcharts({
    instance: () => import('highcharts/esm/highcharts').then(m => m.default),
    modules: () => ([
      import('highcharts/esm/highcharts-more'),
      import('highcharts/esm/modules/accessibility'),
      import('highcharts/esm/modules/exporting'),
    ]),
    options: {
      title: { style: {} },
      legend: { enabled: false },
      // An image the browser cannot draw was sent, figures included, to Highcharts' public server to
      // be drawn there. A company's figures do not leave for that: the image is made here or not at all.
      exporting: { fallbackToExportServer: false },
    },
  }),
  // Menus, loading text and the screen-reader description, in the reader's language (QA M-17).
  provideChartLanguage(),
];

const I18N_PROVIDERS = [
  provideTranslateService({
    loader: { provide: TranslateLoader, useClass: LazyTranslateLoader },
    // A key with no entry must not reach the screen as a dotted identifier. See the handler.
    missingTranslationHandler: {
      provide: MissingTranslationHandler,
      useClass: VirtexMissingTranslationHandler,
    },
    fallbackLang: DEFAULT_LANGUAGE,
  }),
  // Overrides the store `provideTranslateService` just registered, so every lookup — pipe,
  // directive, `instant`, `get`, the fallback-language retry — passes through one key
  // normalisation. Order matters: a later provider for the same token wins.
  // One instance, reachable under both tokens: `TranslateStore` is what `@ngx-translate` asks
  // for, and the concrete class is what a caller injects to ask `hasKey` — a public question the
  // upstream `protected getValue` cannot be asked directly.
  VirtexTranslateStore,
  { provide: TranslateStore, useExisting: VirtexTranslateStore },
  // Rebuilds the table with the tenant's country applied, once the session says what it is.
  provideAppInitializer(() => { inject(RegionalLocaleEffect); }),
];

const RECAPTCHA_PROVIDERS = [
  RecaptchaV3Module,
  { provide: RECAPTCHA_V3_SITE_KEY, useValue: environment.recaptcha.siteKey },
  {
    provide: RECAPTCHA_SETTINGS,
    // Cambia de 'useValue' a 'useFactory'
    useFactory: (themeService: ThemeService): RecaptchaSettings => {
      return {
        siteKey: environment.recaptcha.siteKey,
        size: 'invisible',
        badge: 'bottomleft', // Cambia esto si necesitas otro badge
        // Ahora el tema es dinámico basado en el servicio
        theme: themeService.appliedTheme(),
      };
    },
    deps: [ThemeService] // Declara la dependencia a inyectar
  }
];

export const appConfig: ApplicationConfig = {
  providers: [
    ...CORE_PROVIDERS,
    ...CHARTS_PROVIDERS,
    ...I18N_PROVIDERS,
    ...RECAPTCHA_PROVIDERS,
    // Settings answers which of its sections a person can open, for every link that leads to one.
    { provide: CAN_OPEN_SETTINGS, useFactory: () => { const catalogue = inject(SettingsCatalogue); return (section: string) => catalogue.canOpen(section); } },
    provideHttpClient(
      // `activeOrganizationInterceptor` va después del de autenticación y antes del de
      // idempotencia: necesita que la petición ya sea la definitiva para sellarla con la empresa,
      // y la clave de idempotencia se calcula sobre la petición con su empresa dentro —la misma
      // operación en dos empresas no es la misma operación—.
      withInterceptors([
        // Outermost: it notes against the window the outcome that counts, after the session was
        // renewed and a passing failure was repeated (V-22).
        readFailuresInterceptor,
        authInterceptor,
        // Inside authInterceptor, so a step-up challenge is answered before it can be mistaken
        // for an expired session.
        stepUpInterceptor,
        activeOrganizationInterceptor,
        readerLanguageInterceptor,
        idempotencyInterceptor,
        // Repeats a read that failed for a passing reason. Reads only: a write is never repeated.
        transientRetryInterceptor,
        // Innermost: it must see the response the write actually got, after a step-up retry.
        dataVersionInterceptor,
        // What the API said about a request that succeeded with a caveat (FINB-06). Innermost too,
        // so a retried request shows its notices once — those of the response that counted.
        noticesInterceptor,
      ]),
      withFetch(),
    ),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
