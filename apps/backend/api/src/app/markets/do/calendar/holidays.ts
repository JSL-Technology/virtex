import { holidaysDataset } from '../../kit/calendar';

/**
 * The Dominican holidays, as the Ministerio de Trabajo observes them: Ley 139-97 moves some of them to
 * the Monday before or after, so the day of the feast is not always the day nobody works.
 *
 * The 2026 list is also what the central bank's rates show: no rate was published on any of those
 * weekdays. On Holy Thursday the banks close and the DGII does not.
 */
export const holidays = holidaysDataset({
  country: 'DO',
  authority: 'Ministerio de Trabajo',
  years: [
    { year: 2026, published: true, source: 'Ministerio de Trabajo, comunicado del 05-11-2025' },
    { year: 2027, published: true, source: 'Ministerio de Trabajo, calendario publicado el 01-11-2026' },
  ],
  days: [
    ['2026-01-01', 'Año Nuevo'],
    ['2026-01-05', 'Día de los Santos Reyes'],
    ['2026-01-21', 'Nuestra Señora de la Altagracia'],
    ['2026-01-26', 'Día de Duarte'],
    ['2026-02-27', 'Independencia Nacional'],
    ['2026-04-02', 'Jueves Santo', 'BANK'],
    ['2026-04-03', 'Viernes Santo'],
    ['2026-05-04', 'Día del Trabajo'],
    ['2026-06-04', 'Corpus Christi'],
    ['2026-08-16', 'Día de la Restauración'],
    ['2026-09-24', 'Nuestra Señora de las Mercedes'],
    ['2026-11-09', 'Día de la Constitución'],
    ['2026-12-25', 'Navidad'],
    ['2027-01-01', 'Año Nuevo'],
    ['2027-01-04', 'Día de los Santos Reyes'],
    ['2027-01-21', 'Nuestra Señora de la Altagracia'],
    ['2027-01-25', 'Día de Duarte'],
    ['2027-02-27', 'Independencia Nacional'],
    ['2027-03-25', 'Jueves Santo', 'BANK'],
    ['2027-03-26', 'Viernes Santo'],
    ['2027-05-01', 'Día del Trabajo'],
    ['2027-05-27', 'Corpus Christi'],
    ['2027-08-16', 'Día de la Restauración'],
    ['2027-09-24', 'Nuestra Señora de las Mercedes'],
    ['2027-11-06', 'Día de la Constitución'],
    ['2027-12-25', 'Navidad'],
  ],
  source: {
    title: 'Ministerio de Trabajo: días feriados de 2026 y de 2027',
    url: 'https://mt.gob.do/',
    legalBasis: 'Ley 139-97; Código de Trabajo, art. 165',
    publishedOn: '2026-11-01',
  },
  watched: [{ code: 'mt-feriados', url: 'https://mt.gob.do/', title: 'Ministerio de Trabajo' }],
});
