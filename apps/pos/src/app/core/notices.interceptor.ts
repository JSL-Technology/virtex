import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { NOTICES_HEADER, parseRequestNotices } from '@virtex/shared/types';
import { FormatService, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import { tap } from 'rxjs';
import { ToastService } from './toast.service';

/**
 * Shows what the server said about a request it carried out all the same: a buyer whose number the
 * authority has suspended, say. A sale rung offline hears it when it is handed over.
 */
export const noticesInterceptor: HttpInterceptorFn = (request, next) => {
  const toast = inject(ToastService);
  const format = inject(FormatService);
  const translate = inject(TranslateService);
  const catalogue = inject(VirtexTranslateStore);
  return next(request).pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse)) return;
      for (const { messageKey, messageParams } of parseRequestNotices(event.headers.get(NOTICES_HEADER))) {
        // The till carries the wording of what its own routes say, and no other.
        if (catalogue.canWord(translate, messageKey)) toast.warning(messageKey, format.localizeParams(messageParams));
      }
    }),
  );
};
