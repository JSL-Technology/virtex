import { InjectionToken, inject } from '@angular/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { IsoDate } from '@virtex/shared/formats';

/**
 * Today's calendar date as the company's books read it — in the TENANT's timezone, not the
 * reader's browser.
 *
 * The picker this component replaced asked `new Date()` for the local day, so «Today» and «Last
 * 7 days» moved at 20:00 for a reader in Madrid looking at a company in Santo Domingo, and a report
 * run in the evening left out the day it was asked for. Read through a token so a test can stand on
 * a fixed day without faking the clock under Angular and the CDK.
 */
export const VX_CALENDAR_TODAY = new InjectionToken<() => IsoDate>('VX_CALENDAR_TODAY', {
  providedIn: 'root',
  factory: () => {
    const store = inject(LocaleStore);
    return () => store.today();
  },
});
