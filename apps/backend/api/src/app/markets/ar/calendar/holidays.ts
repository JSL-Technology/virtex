import { holidaysDataset } from '../../kit/calendar';

/**
 * The Argentine holidays of Ley 27.399. The movable ones go to the Monday before or after, and the
 * bridge days «con fines turísticos», which are not working days for a tax deadline, are set by the
 * executive each year. For 2027 it has not set them, nor where 20 November —a Saturday— goes
 * (Decreto 614/2025): what is here is what the law alone says, and it is marked as not published.
 */
export const holidays = holidaysDataset({
  country: 'AR',
  authority: 'Jefatura de Gabinete de Ministros',
  years: [
    { year: 2026, published: true, source: 'Ley 27.399; Jefatura de Gabinete, feriados nacionales 2026' },
    { year: 2027, published: false, source: 'Ley 27.399; falta la resolución con los días no laborables turísticos y el traslado del 20 de noviembre' },
  ],
  days: [
    ['2026-01-01', 'Año Nuevo'],
    ['2026-02-16', 'Carnaval'],
    ['2026-02-17', 'Carnaval'],
    ['2026-03-23', 'Día no laborable con fines turísticos'],
    ['2026-03-24', 'Día de la Memoria por la Verdad y la Justicia'],
    ['2026-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas'],
    ['2026-04-03', 'Viernes Santo'],
    ['2026-05-01', 'Día del Trabajador'],
    ['2026-05-25', 'Revolución de Mayo'],
    ['2026-06-15', 'Paso a la Inmortalidad del General Güemes'],
    ['2026-06-20', 'Paso a la Inmortalidad del General Belgrano'],
    ['2026-07-09', 'Día de la Independencia'],
    ['2026-07-10', 'Día no laborable con fines turísticos'],
    ['2026-08-17', 'Paso a la Inmortalidad del General San Martín'],
    ['2026-10-12', 'Día del Respeto a la Diversidad Cultural'],
    ['2026-11-23', 'Día de la Soberanía Nacional'],
    ['2026-12-07', 'Día no laborable con fines turísticos'],
    ['2026-12-08', 'Inmaculada Concepción de María'],
    ['2026-12-25', 'Navidad'],
    ['2027-01-01', 'Año Nuevo'],
    ['2027-02-08', 'Carnaval'],
    ['2027-02-09', 'Carnaval'],
    ['2027-03-24', 'Día de la Memoria por la Verdad y la Justicia'],
    ['2027-03-26', 'Viernes Santo'],
    ['2027-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas'],
    ['2027-05-01', 'Día del Trabajador'],
    ['2027-05-25', 'Revolución de Mayo'],
    ['2027-06-20', 'Paso a la Inmortalidad del General Belgrano'],
    ['2027-06-21', 'Paso a la Inmortalidad del General Güemes'],
    ['2027-07-09', 'Día de la Independencia'],
    ['2027-08-16', 'Paso a la Inmortalidad del General San Martín'],
    ['2027-10-11', 'Día del Respeto a la Diversidad Cultural'],
    ['2027-11-20', 'Día de la Soberanía Nacional'],
    ['2027-12-08', 'Inmaculada Concepción de María'],
    ['2027-12-25', 'Navidad'],
  ],
  source: {
    title: 'Feriados nacionales de la República Argentina',
    url: 'https://argentina.gob.ar/jefatura/feriados-nacionales-2026',
    legalBasis: 'Ley 27.399; Decreto 614/2025',
    publishedOn: null,
  },
  watched: [{ code: 'feriados', url: 'https://argentina.gob.ar/jefatura/feriados-nacionales-{comingYear}', title: 'Argentina: feriados nacionales', awaited: true }],
});
