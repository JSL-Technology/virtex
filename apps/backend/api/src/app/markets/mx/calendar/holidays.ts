import { holidaysDataset } from '../../kit/calendar';

/**
 * The days a Mexican tax deadline does not count (Código Fiscal de la Federación, art. 12). They are
 * not the public holidays: Good Friday is a working day for this, and the list is the article's own.
 */
export const holidays = holidaysDataset({
  country: 'MX',
  authority: 'Cámara de Diputados',
  years: [
    { year: 2026, published: true, source: 'CFF, art. 12' },
    { year: 2027, published: true, source: 'CFF, art. 12' },
  ],
  days: [
    ['2026-01-01', 'Año Nuevo'],
    ['2026-02-02', 'Día de la Constitución'],
    ['2026-03-16', 'Natalicio de Benito Juárez'],
    ['2026-05-01', 'Día del Trabajo'],
    ['2026-05-05', 'Batalla de Puebla'],
    ['2026-09-16', 'Día de la Independencia'],
    ['2026-11-16', 'Día de la Revolución'],
    ['2026-12-25', 'Navidad'],
    ['2027-01-01', 'Año Nuevo'],
    ['2027-02-01', 'Día de la Constitución'],
    ['2027-03-15', 'Natalicio de Benito Juárez'],
    ['2027-05-01', 'Día del Trabajo'],
    ['2027-05-05', 'Batalla de Puebla'],
    ['2027-09-16', 'Día de la Independencia'],
    ['2027-11-15', 'Día de la Revolución'],
    ['2027-12-25', 'Navidad'],
  ],
  source: {
    title: 'Código Fiscal de la Federación, artículo 12',
    url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/CFF.pdf',
    legalBasis: 'CFF, art. 12, primer párrafo',
    publishedOn: '2021-11-12',
  },
  watched: [{ code: 'cff', url: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/CFF.pdf', title: 'Código Fiscal de la Federación' }],
});
