import { TestBed } from '@angular/core/testing';
import {
  TranslateLoader,
  TranslateService,
  provideTranslateService,
} from '@ngx-translate/core';
import { LocaleStore, RegionalLocaleEffect } from '@virtex/shared/ui-i18n';
import { PosTranslateLoader } from './translate-loader';

/** The country is known after the first catalogue is on screen: its words must reach the till too. */
describe('the country’s own words at the till', () => {
  it('says «RNC» once the session tells it is a Dominican company', async () => {
    TestBed.configureTestingModule({
      providers: [provideTranslateService({ loader: { provide: TranslateLoader, useClass: PosTranslateLoader } })],
    });
    const translate = TestBed.inject(TranslateService);
    const settle = async () => {
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const locale = TestBed.inject(LocaleStore);
    TestBed.inject(RegionalLocaleEffect);
    locale.setLanguage('es');
    translate.use('es');
    await settle();
    expect(translate.instant('pos.ticket.tax_id', { taxId: '199456785' })).not.toContain('RNC');

    locale.setTenantContext({
      language: 'es', locale: 'es-DO', countryCode: 'DO', timezone: 'America/Santo_Domingo', currency: 'DOP',
    } as never);
    await settle();
    expect(translate.instant('pos.ticket.tax_id', { taxId: '199456785' })).toBe('RNC: 199456785');
    expect(translate.instant('pos.contingency.missing_help')).toContain('Oficina Virtual de la DGII');
  });
});
