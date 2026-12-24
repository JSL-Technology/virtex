import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { VirtexTranslateStore, errorParamsOf, resolveErrorKey, wordCitedParams } from '@virtex/shared/ui-i18n';

/** What a failed request is said with: a key the till can word, and what it is worded with. */
@Injectable({ providedIn: 'root' })
export class ErrorWordsService {
  private readonly translate = inject(TranslateService);
  private readonly catalogue = inject(VirtexTranslateStore);

  /** The server's own key when this till can word it, else the caller's. */
  key(error: unknown, fallback: string): string {
    const key = resolveErrorKey(
      error as HttpErrorResponse,
      // Asked of the catalogue, not of `instant`: that words a missing key too («[[key]]», or its last
      // segment in English), so every key seemed to exist and the caller's own sentence never showed.
      (candidate) => this.catalogue.canWord(this.translate, candidate),
    );
    return key === 'errors.unexpected' || /^errors\.http_(400|409|422)$/.test(key) ? fallback : key;
  }

  /**
   * The parameters a failure's key is worded with. What the server cites by key (the rules a
   * document breaks, say) arrives untranslated and is worded here in the till's language, so a
   * refusal names its reasons instead of showing a raw list (QA-05).
   */
  params(error: unknown): Record<string, unknown> {
    return this.cited(errorParamsOf(error as HttpErrorResponse));
  }

  /** The same for parameters kept from an earlier failure, worded now, in the till's language. */
  cited(params: Record<string, unknown>): Record<string, unknown> {
    return wordCitedParams(this.translate, params);
  }
}
