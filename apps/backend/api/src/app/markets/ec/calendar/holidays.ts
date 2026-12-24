import { holidaysDataset } from '../../kit/calendar';

/**
 * The Ecuadorian national holidays, with the day each is observed: the law moves those that fall on a
 * weekend or in the middle of the week. The local ones of each canton are not here.
 */
export const holidays = holidaysDataset({
  country: 'EC',
  authority: 'Ministerio de Turismo',
  years: [
    { year: 2026, published: true, source: 'Calendario oficial de feriados 2026-2030' },
    { year: 2027, published: true, source: 'Calendario oficial de feriados 2026-2030' },
  ],
  days: [
    ['2026-01-01', 'Año Nuevo'],
    ['2026-02-16', 'Carnaval'],
    ['2026-02-17', 'Carnaval'],
    ['2026-04-03', 'Viernes Santo'],
    ['2026-05-01', 'Día del Trabajo'],
    ['2026-05-25', 'Batalla de Pichincha'],
    ['2026-08-10', 'Primer Grito de Independencia'],
    ['2026-10-09', 'Independencia de Guayaquil'],
    ['2026-11-02', 'Día de los Difuntos'],
    ['2026-11-03', 'Independencia de Cuenca'],
    ['2026-12-25', 'Navidad'],
    ['2027-01-01', 'Año Nuevo'],
    ['2027-02-08', 'Carnaval'],
    ['2027-02-09', 'Carnaval'],
    ['2027-03-26', 'Viernes Santo'],
    ['2027-04-30', 'Día del Trabajo'],
    ['2027-05-24', 'Batalla de Pichincha'],
    ['2027-08-09', 'Primer Grito de Independencia'],
    ['2027-10-08', 'Independencia de Guayaquil'],
    ['2027-11-01', 'Feriado de Difuntos y Cuenca'],
    ['2027-11-02', 'Feriado de Difuntos y Cuenca'],
    ['2027-12-25', 'Navidad'],
  ],
  source: {
    title: 'Calendario de feriados del Ecuador, 2026 a 2030',
    url: 'https://www.primicias.ec/sociedad/calendario-feriados-ecuador-del2026al2030-viceministerio-turismo-104184/',
    legalBasis: 'Ley Orgánica Reformatoria a la LOSEP y al Código del Trabajo (R.O. 906, 2016)',
    publishedOn: null,
  },
  watched: [],
});
