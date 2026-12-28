import { Injectable, inject } from '@angular/core';
import { InterpolatableTranslation, TranslateParser, TranslateService, TranslateStore } from '@ngx-translate/core';
import { hasPluralForms, normalizeKey, pluralKey } from '@virtex/shared/types';

/**
 * The one place a key is looked up, and therefore the one place it is normalised.
 *
 * ## Why this class exists
 *
 * Half of this product's lookups are not written out. They are composed from a value that came back
 * from the API:
 *
 *     {{ 'accounts_payable.status.' + bill.status | translate }}      <!-- 'PARTIALLY_PAID' -->
 *     {{ 'payroll.runs.type_label.' + run.runType | translate }}      <!-- 'CHRISTMAS_BONUS' -->
 *     {{ 'extensions.run_status.' + run.status | translate }}         <!-- 'execution_failed' -->
 *     {{ 'hcm.employees.form.frequency_label.' + pay.payFrequency }}  <!-- 'BIWEEKLY' -->
 *
 * Those values are spelled the way the database spells them, and not even consistently with each
 * other: a TypeORM enum is `SCREAMING_SNAKE`, the extension sandbox reports `snake_case`, a DTO
 * field arrives `camelCase`. The catalogue is `lower_snake` throughout. Sixty templates could each
 * remember to convert, and the one that forgot would put a literal
 * `accounts_payable.status.PARTIALLY_PAID` in a table cell — which is the precise failure the
 * naming convention exists to prevent, reintroduced by the call site.
 *
 * `TranslateStore.getTranslationValue` is the single funnel every lookup passes through — the pipe, the
 * directive, `instant`, `get`, `stream` and the fallback-language retry all reach it — so
 * normalising here covers every call site that exists and every one that will be written.
 *
 * Provided after `provideTranslateService(…)` so this subclass wins the `TranslateStore` token.
 */
@Injectable()
export class VirtexTranslateStore extends TranslateStore {
  /**
   * Keys repeat enormously — one grid redraw asks for the same status key on every row — and
   * normalising is a handful of regular expressions. The cache makes it a map read instead.
   */
  private readonly normalized = new Map<string, string>();
  private readonly parser = inject(TranslateParser);

  /**
   * Whether the loaded catalogue can render a key — the question, asked of the code path that
   * will answer it later.
   *
   * Before @ngx-translate 18 the lookup (`getValue`) was protected upstream, so the one caller that
   * needed it asked `instant(key) !== key` instead. That is the documented
   * `@ngx-translate` behaviour and it is wrong in this product, because
   * `VirtexMissingTranslationHandler` replaces it: a missing key comes back as `[[key]]` in
   * development and as a humanised last segment in production, neither of which equals the key. So
   * the check could not return false, and `resolveErrorKey` accepted the first candidate whether or
   * not the catalogue held it — which is how a cashier came to be shown the literal text
   * `[[errors.internal_error]]`.
   *
   * Exposed here rather than reimplemented at the call site so the lookup and the render walk the
   * same normalisation and the same fallback, and cannot disagree about what exists.
   */
  hasKey(language: string, key: string): boolean {
    return this.getTranslationValue(language, key) !== undefined;
  }

  /**
   * Whether the reader can be shown a key in words: in the language on screen, or in the one that
   * stands in for what it lacks. What an application asks before it takes a key the server named.
   */
  canWord(translate: Pick<TranslateService, 'getCurrentLang' | 'getFallbackLang'>, key: string): boolean {
    return [translate.getCurrentLang(), translate.getFallbackLang()].some((language) => !!language && this.hasKey(language, key));
  }

  override getTranslationValue(language: string, key: string): InterpolatableTranslation {
    let normal = this.normalized.get(key);
    if (normal === undefined) {
      normal = normalizeKey(key);
      this.normalized.set(key, normal);
    }
    if (hasPluralForms(normal, (candidate) => super.getTranslationValue(language, candidate) !== undefined)) return this.byCount(language, normal);
    const direct = super.getTranslationValue(language, normal);
    if (direct !== undefined) return direct;
    // A key that was already exactly right and is simply absent must not be looked up twice.
    return normal === key
      ? (undefined as unknown as InterpolatableTranslation)
      : super.getTranslationValue(language, key);
  }

  /**
   * A message with a form of its own for one: which of them is said depends on `count`, and only the
   * interpolation knows it. ngx-translate lets an entry be a function of the parameters, so the choice
   * is made there, by the rule the server follows (`pluralKey`), and no call site makes it.
   */
  private byCount(language: string, key: string): InterpolatableTranslation {
    const has = (candidate: string) => super.getTranslationValue(language, candidate) !== undefined;
    return (params) => {
      const text = super.getTranslationValue(language, pluralKey(key, params?.['count'], language, has));
      return this.parser.interpolate(text as string, params) ?? key;
    };
  }
}
