import { isPlace, placeName, regionNames } from './place-name.contract';

describe('Places, in the reader’s language', () => {
  it('names the country and keeps the city as it came', () => {
    expect(placeName({ city: 'Madrid', country: 'ES' }, regionNames('es'))).toBe('Madrid, España');
    expect(placeName({ city: 'Madrid', country: 'ES' }, regionNames('en'))).toBe('Madrid, Spain');
    expect(placeName({ city: 'Madrid', country: 'ES' }, regionNames('pt'))).toBe('Madrid, Espanha');
  });

  it('says whichever of the two is known, and nothing when neither is', () => {
    expect(placeName({ city: null, country: 'do' }, regionNames('es'))).toBe('República Dominicana');
    expect(placeName({ city: 'Madrid', country: null }, regionNames('es'))).toBe('Madrid');
    expect(placeName({ city: null, country: null }, regionNames('es'))).toBe('');
  });

  it('shows what is not a country code as it is', () => {
    expect(regionNames('es')('Dominicana')).toBe('Dominicana');
  });

  it('knows a place by its shape', () => {
    expect(isPlace({ city: 'Madrid', country: 'ES' })).toBe(true);
    expect(isPlace({ city: null, country: 'ES' })).toBe(true);
    expect(isPlace({ es: 'Bancos', en: 'Banks' })).toBe(false);
    expect(isPlace({ city: 'Madrid', country: 'ES', other: 1 })).toBe(false);
    expect(isPlace('Madrid')).toBe(false);
  });
});
