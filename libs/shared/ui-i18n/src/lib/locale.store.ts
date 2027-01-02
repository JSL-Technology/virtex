import { Injectable, computed, effect, inject, signal, PLATFORM_ID } from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { calendarDateIn, setTenantTimeZone } from './calendar-date-in';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_DIRECTION,
  LanguageCode,
  LocaleContextContract,
  LocaleTag,
  NEUTRAL_LOCALE,
  isLanguageCode,
  matchLanguage,
  isLocaleTag,
  localizedNameIn,
  namesOf,
  resolveLocale,
  RegionalFormat,
  mergeRegionalFormats,
  normaliseRegionalFormat,
} from '@virtex/shared/types';

/**
 * The one place that knows what language and locale this session is in.
 *
 * ## Why this is a separate, dependency-free store
 *
 * The previous `LanguageService` injected `AuthService`, which meant the language could not be
 * read from anywhere `AuthService` itself needed — and `AuthService` needs it, to send a signed-out
 * user to the sign-in page in the language they were just reading. The cycle was avoided only
 * because nobody had tried. This store injects nothing but the platform, so everything can depend
 * on it and it depends on nothing; `LanguageService` sits on top and owns the *policy* (what to do
 * when a user signs in, when to persist a preference).
 *
 * ## Interface language is not formatting locale
 *
 * They are separate signals because they answer different questions and change for different
 * reasons. `language` is what the reader chose; `locale` is `language` combined with the tenant's
 * country. An English-speaking controller in a Dominican subsidiary reads `en` and formats as
 * `en-US`, while the amounts are DOP and the dates are the tenant's — see `FormatService`.
 */

/**
 * Where the choice is remembered between visits.
 *
 * One key. There used to be two — `LanguageService` wrote `ui_lang` and the auth footer wrote
 * `lang` — so the language switcher on the sign-in page appeared to work and was forgotten on
 * the next page load.
 */
export const LANGUAGE_STORAGE_KEY = 'vx-language';

/** Where this browser keeps the choice to see the company's data as its books keep it. */
export const BOOKS_VIEW_STORAGE_KEY = 'vx-books-view';

/** Storage keys this build no longer writes, cleared on first run so they cannot be read again. */
const LEGACY_STORAGE_KEYS = ['ui_lang', 'lang'];

@Injectable({ providedIn: 'root' })
export class LocaleStore {
  private readonly document = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  /** The catalogue the interface renders from. */
  private readonly _language = signal<LanguageCode>(DEFAULT_LANGUAGE);
  readonly language = this._language.asReadonly();

  /**
   * The tenant's locale context, as resolved by the server. Null until a session exists — a
   * signed-out visitor has no tenant, so there is nothing to know beyond their own language.
   */
  private readonly _tenantContext = signal<LocaleContextContract | null>(null);
  readonly tenantContext = this._tenantContext.asReadonly();

  /** Regional locale for dates, numbers and sorting: the language, placed in the tenant's country. */
  readonly locale = computed<LocaleTag>(() => {
    const language = this._language();
    const country = this._tenantContext()?.countryCode;
    return country ? resolveLocale(language, country) : NEUTRAL_LOCALE[language];
  });

  /**
   * The locale whose WORDING applies, or `null` when no patch fits this tenant.
   *
   * Separate from `locale` because a formatting fallback and a wording fallback are not the same
   * decision. `locale` must always answer something — an English reader's numbers have to be
   * grouped somehow, and `en-US` is a fine answer wherever they are. Wording cannot fall back that
   * way: the regional patches carry a country's FISCAL vocabulary, and the United States patch
   * says the tax identifier is an `EIN / TIN`.
   *
   * Which is what an English-speaking controller in a Dominican company was told. `en-DO` is not a
   * patch, `resolveLocale` fell through to `en-US`, and the customer form asked a Santo Domingo
   * business for its EIN. Reading the interface in English does not move the company to Delaware.
   *
   * So a patch applies only when its country IS the tenant's country. Where there is none, the
   * neutral catalogue stands: "Tax ID" is less specific than "RNC", and unlike "EIN" it is not
   * wrong.
   */
  readonly wordingLocale = computed<LocaleTag | null>(() => {
    const country = this._tenantContext()?.countryCode?.trim().toUpperCase();
    if (!country) return null;
    const candidate = `${this._language()}-${country}`;
    return isLocaleTag(candidate) ? candidate : null;
  });

  /**
   * The timezone accounting dates are rendered in.
   *
   * The tenant's, never the reader's. A journal entry posted on the first of the month in Santo
   * Domingo must not read as the last day of the previous month because the reader is in Los
   * Angeles — inside a closed period that is a reconciliation error, not a display preference.
   * Falls back to the browser's only when there is no tenant yet (the public pages), where no
   * accounting date is shown anyway.
   */
  readonly timezone = computed<string>(
    () => this._tenantContext()?.timezone ?? this.browserTimezone(),
  );

  /**
   * Today's calendar date (`YYYY-MM-DD`) as the company's books read it: in the tenant's timezone.
   *
   * Forms used to default their dates from `new Date().toISOString()` (UTC) or from the browser's
   * clock, so after 20:00 in Santo Domingo a bank account's opening balance, a stock adjustment or a
   * receipt was dated tomorrow, while the invoice keyed a minute earlier was dated today — and the
   * cash position "as of today" left the opening balance out (QA R3-M02, R3-A07). Every form asks
   * here instead.
   */
  today(at: Date = new Date()): string {
    return calendarDateIn(this.timezone(), at);
  }

  /** The tenant's functional currency, used for amounts that carry no code of their own. */
  readonly currency = computed<string | null>(() => this._tenantContext()?.currency ?? null);

  /**
   * The statutory language of the ledger. Independent of who is reading it: the company's, which
   * every company states (L-9d). With no company there are no books, and the reader's language is
   * the only one there is, so the books view offers no choice.
   */
  readonly booksLanguage = computed<LanguageCode>(() => {
    const tenant = this._tenantContext();
    return tenant ? tenant.booksLanguage : this._language();
  });

  private readonly _booksView = signal(false);
  /**
   * Whether the company's DATA — its account names, the narratives the system wrote on its
   * entries — is shown as the books keep it, in the books language, instead of in the reader's.
   * The interface stays in the reader's language either way: this is for seeing exactly what an
   * auditor or a filing reads, without switching the whole product to another language.
   */
  readonly booksView = this._booksView.asReadonly();

  /** The language the company's data is shown in: the reader's, unless they asked for the books'. */
  readonly dataLanguage = computed<LanguageCode>(() => (this._booksView() ? this.booksLanguage() : this._language()));

  /** Whether the books are kept in a language other than the reader's — only then is there a choice. */
  readonly booksLanguageDiffers = computed(() => this.booksLanguage() !== this._language());

  readonly direction = computed<'ltr' | 'rtl'>(() => LANGUAGE_DIRECTION[this._language()]);

  /**
   * A level just saved from this session, applied before the next session refresh brings it back.
   * `undefined` is «nothing saved here»: the session's value stands.
   */
  private readonly _companyFormat = signal<RegionalFormat | null | undefined>(undefined);
  private readonly _personalFormat = signal<RegionalFormat | null | undefined>(undefined);

  /** How the company writes dates and numbers for everyone, where it decided. */
  readonly companyFormat = computed<RegionalFormat>(() =>
    normaliseRegionalFormat(this._companyFormat() !== undefined ? this._companyFormat() : this._tenantContext()?.companyFormat),
  );

  /** What this person chose for themselves, over the company's. */
  readonly personalFormat = computed<RegionalFormat>(() =>
    normaliseRegionalFormat(this._personalFormat() !== undefined ? this._personalFormat() : this._tenantContext()?.personalFormat),
  );

  /**
   * The format in force, field by field: the person's, then the company's. A field neither decided
   * is absent and the locale answers it — see `FormatService`.
   */
  readonly regionalFormat = computed<RegionalFormat>(() => mergeRegionalFormats(this.personalFormat(), this.companyFormat()));

  /** The day calendars start on: the person's, the company's, then the market's. */
  readonly firstDayOfWeek = computed<number>(
    () => this.regionalFormat().firstDayOfWeek ?? this._tenantContext()?.firstDayOfWeek ?? 0,
  );

  constructor() {
    this._language.set(this.readInitialLanguage());
    this._booksView.set(this.read(BOOKS_VIEW_STORAGE_KEY) === '1');

    // The document must always agree with the store. Doing it here, rather than at each place
    // that changes the language, is what makes it impossible for a switcher to change the text
    // and leave `<html lang>` behind — which is what the auth-footer switcher did, and is a
    // WCAG 2.2 SC 3.1.1 failure as well as a wrong announcement in a screen reader.
    effect(() => {
      const language = this._language();
      if (!this.isBrowser) return;
      this.document.documentElement.lang = language;
      this.document.documentElement.dir = LANGUAGE_DIRECTION[language];
      this.write(LANGUAGE_STORAGE_KEY, language);
      this.notifyDesktopShell(language);
    });
  }

  /**
   * Tell the Electron shell, when there is one, so the NATIVE menu changes language too.
   *
   * The menu is drawn by the operating system before any page exists, so it cannot go through
   * `TranslateService`; the main process keeps its own three-string catalogue and redraws on this
   * signal. Without it, switching language in the web client left "Go / Portal / Point of sale" in
   * whatever language the application had started in.
   */
  private notifyDesktopShell(language: LanguageCode): void {
    const shell = (globalThis as { virtexDesktop?: { setLanguage?: (l: string) => void } })
      .virtexDesktop;
    try {
      shell?.setLanguage?.(language);
    } catch {
      // Running outside the shell, or an older shell without the bridge. Neither is a problem
      // worth interrupting a language change for.
    }
  }

  /** See the company's data in the books language (true) or in the reader's (false). */
  setBooksView(on: boolean): void {
    this._booksView.set(on);
    this.write(BOOKS_VIEW_STORAGE_KEY, on ? '1' : '0');
  }

  /**
   * A name kept in several languages (`{ es: 'Bancos', en: 'Banks' }`), in the data language:
   * the reader's, or the books' in the books view; the books one where it has no translation.
   *
   * A master that keeps its name as text — the record, in the books language — and its other
   * languages beside it (a journal, a tax, a warehouse) passes both: `nameOf(journal.name,
   * journal.nameTranslations)`.
   */
  nameOf(
    name: Record<string, string> | string | null | undefined,
    translations?: Record<string, string> | null,
  ): string {
    const books = this.booksLanguage();
    if (translations && (typeof name === 'string' || name == null)) {
      const record: string | null = typeof name === 'string' ? name : null;
      return localizedNameIn(namesOf(record, translations, books), this.dataLanguage(), books);
    }
    return localizedNameIn(name, this.dataLanguage(), books);
  }

  /** Change the interface language. Returns false when the code is not one this build has. */
  setLanguage(language: string): boolean {
    const matched = matchLanguage(language);
    if (!matched) return false;
    this._language.set(matched);
    return true;
  }

  setTenantContext(context: LocaleContextContract | null): void {
    this._tenantContext.set(context);
    // A fresh session carries both levels as the server holds them; nothing local outranks it.
    this._companyFormat.set(undefined);
    this._personalFormat.set(undefined);
    // `tenantToday()` serves forms that default a date outside an injection context.
    setTenantTimeZone(context?.timezone ?? null);
  }

  /** Apply the company's format now, as just saved; the next session refresh confirms it. */
  setCompanyFormat(format: RegionalFormat | null): void {
    this._companyFormat.set(format ? normaliseRegionalFormat(format) : null);
  }

  /** Apply this person's format now, as just saved. */
  setPersonalFormat(format: RegionalFormat | null): void {
    this._personalFormat.set(format ? normaliseRegionalFormat(format) : null);
  }

  /**
   * The language to start in, before any session is known.
   *
   * Order: a previous explicit choice, then what the browser asks for, then the default. The
   * signed-in user's stored preference is deliberately NOT consulted here — it is applied by
   * `LanguageService` once the session resolves, because reading it here would require this store
   * to know about authentication and would reintroduce the dependency cycle this file exists to
   * avoid.
   */
  readInitialLanguage(): LanguageCode {
    if (!this.isBrowser) return DEFAULT_LANGUAGE;

    const stored = this.read(LANGUAGE_STORAGE_KEY);
    if (isLanguageCode(stored)) return stored;

    for (const tag of this.browserLanguages()) {
      const matched = matchLanguage(tag);
      if (matched) return matched;
    }
    return DEFAULT_LANGUAGE;
  }

  /** True when the visitor has made an explicit choice we are obliged to respect. */
  hasStoredChoice(): boolean {
    return isLanguageCode(this.read(LANGUAGE_STORAGE_KEY));
  }

  private browserLanguages(): readonly string[] {
    const navigatorRef = this.document.defaultView?.navigator;
    if (!navigatorRef) return [];
    // `languages` is the ordered preference list; `language` is only the first of it. Reading
    // both means a browser set to [fr, en, es] resolves to English rather than to the default.
    return navigatorRef.languages?.length ? navigatorRef.languages : [navigatorRef.language];
  }

  private browserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }

  /**
   * Storage that cannot break the application.
   *
   * Safari in private mode, and any browser configured to block site data, throw on access rather
   * than returning null. A language preference is never worth a blank page.
   */
  private read(key: string): string | null {
    if (!this.isBrowser) return null;
    try {
      return this.document.defaultView?.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private write(key: string, value: string): void {
    if (!this.isBrowser) return;
    try {
      const storage = this.document.defaultView?.localStorage;
      if (!storage) return;
      storage.setItem(key, value);
      for (const legacy of LEGACY_STORAGE_KEYS) storage.removeItem(legacy);
    } catch {
      /* Blocked storage. The choice holds for this tab and is re-asked next visit. */
    }
  }
}

