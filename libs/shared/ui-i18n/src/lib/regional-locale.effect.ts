import { DestroyRef, Injectable, effect, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateLoader, TranslateService } from '@ngx-translate/core';
import { Subject, catchError, of, switchMap, tap } from 'rxjs';
import { LocaleStore } from './locale.store';

/**
 * Rebuild the catalogue when the tenant's country becomes known.
 *
 * The regional patch is chosen by LOCALE, not by language, and the locale is only complete once the
 * session tells the client which country the tenant is in — before that a signed-out visitor is on
 * the language's neutral wording. So the first catalogue a reader gets is the neutral one, and the
 * moment the tenant resolves to `es-DO` the table has to be rebuilt to pick up the Dominican words.
 *
 * It costs an object spread, not a round trip: the language chunk is already fetched and cached. It
 * happens once per sign-in and once per company switch, which is the only other moment the
 * tenant's country changes.
 *
 * ## The table is replaced, never emptied
 *
 * `TranslateService.reloadLang` deletes the table first and fills it when the loader answers. That
 * answer comes a moment later even from the cache, and whatever was drawn meanwhile had no words:
 * the sign-in page came up with its keys for labels, one console warning each, and so did the whole
 * application on every company switch (QA-28). Here the new table is built aside and takes the old
 * one's place in one step, so there is no moment without words.
 *
 * Every application whose loader applies the patch starts this: the till's did, with nothing to run
 * it again, so a Dominican ticket read «Identificación fiscal» where the word is «RNC».
 */
@Injectable({ providedIn: 'root' })
export class RegionalLocaleEffect {
  private readonly translate = inject(TranslateService);
  private readonly loader = inject(TranslateLoader);
  private readonly locale = inject(LocaleStore);

  /** The country's wording each language's table was built with, so an unrelated change costs nothing. */
  private readonly applied = new Map<string, string | null>();
  private readonly rebuild = new Subject<{ language: string; wording: string | null }>();

  constructor() {
    this.rebuild
      .pipe(
        // The latest country is the one that counts: an earlier table still on its way is dropped.
        switchMap(({ language, wording }) =>
          this.loader.getTranslation(language).pipe(
            tap((table) => this.translate.setTranslation(language, table)),
            // The previous, complete table stays. The reader sees neutral wording rather than an
            // empty screen, which is the right way round.
            catchError(() => {
              this.applied.delete(language);
              console.warn(`[i18n] Could not apply the regional catalogue for ${wording ?? language}.`);
              return of(null);
            }),
          ),
        ),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe();

    effect(() => {
      const wording = this.locale.wordingLocale();
      const language = this.translate.getCurrentLang();
      if (!language || (this.applied.has(language) && this.applied.get(language) === wording)) return;
      this.applied.set(language, wording);
      this.rebuild.next({ language, wording });
    });
  }
}
