import { brandAccent } from './brand-accent';
import { contrastRatio, mix, parseColor, type Rgb } from './color';

/** Cada matiz contra cada superficie compilada lo prueba `npm run lint:contrast`; aquí, el reparto. */
describe('brandAccent', () => {
  const navy = parseColor('#0b1f4b') as Rgb;
  const darkCard: Rgb = { r: 36, g: 36, b: 36 };

  it('keeps the brand as the fill, and gives it letters that can be read', () => {
    const brand = brandAccent(navy, 'dark');
    expect(brand.solid).toEqual(navy);
    expect(contrastRatio(brand.onSolid, brand.solid)).toBeGreaterThanOrEqual(4.5);
  });

  it('makes the brand readable as text on a card, and on a row tinted with it', () => {
    const { text, tint } = brandAccent(navy, 'dark');
    expect(contrastRatio(navy, darkCard)).toBeLessThan(4.5);
    expect(contrastRatio(text, darkCard)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(text, mix(darkCard, navy, tint.hover))).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves alone a brand that already reads', () => {
    expect(brandAccent(navy, 'light').text).toEqual(navy);
  });
});
