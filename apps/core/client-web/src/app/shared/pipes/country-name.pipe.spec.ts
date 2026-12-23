import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { CountryNamePipe } from './country-name.pipe';

describe('a country reads by its name, not by its code (QA-23)', () => {
  const pipe = () => TestBed.runInInjectionContext(() => new CountryNamePipe());

  it('names it in the language of the screen, and follows a change of language', () => {
    const country = pipe();
    const store = TestBed.inject(LocaleStore);
    store.setLanguage('es');
    expect(country.transform('DO')).toBe('República Dominicana');
    expect(country.transform('us')).toBe('Estados Unidos');
    store.setLanguage('en');
    expect(country.transform('DO')).toBe('Dominican Republic');
  });

  it('shows nothing for no country, and what is stored when it is not a code', () => {
    expect(pipe().transform(null)).toBe('');
    expect(pipe().transform('')).toBe('');
    expect(pipe().transform('Dominican Republic')).toBe('Dominican Republic');
  });

  it('no template prints the code', () => {
    const APP = join(__dirname, '..', '..');
    const bare = /\.(country|countryCode)(\(\))?(?!\w)(?!\s*(\|\s*vxCountryName|\?|&&|===))/;
    const offenders = readdirSync(APP, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.html'))
      .flatMap((file) =>
        (readFileSync(join(APP, file), 'utf8').match(/\{\{[^]*?\}\}/g) ?? [])
          .map((text) => text.replace(/'[^']*'/g, "''"))
          .filter((text) => bare.test(text))
          .map((text) => `${file}: ${text}`),
      );
    expect(offenders).toEqual([]);
  });
});
