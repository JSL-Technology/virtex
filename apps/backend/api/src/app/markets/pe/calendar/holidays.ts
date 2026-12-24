import { holidaysDataset } from '../../kit/calendar';

/**
 * The Peruvian holidays, set by law on fixed dates. A bill before Congress would move six of those of
 * 2027 to a Monday, so that year is not settled until it is decided.
 */
export const holidays = holidaysDataset({
  country: 'PE',
  authority: 'Presidencia del Consejo de Ministros',
  years: [
    { year: 2026, published: true, source: 'Decreto Legislativo 713 y leyes de feriados vigentes' },
    { year: 2027, published: false, source: 'Decreto Legislativo 713 y leyes de feriados vigentes; hay un proyecto que trasladaría seis' },
  ],
  days: [
    ['2026-01-01', 'Año Nuevo'],
    ['2026-04-02', 'Jueves Santo'],
    ['2026-04-03', 'Viernes Santo'],
    ['2026-05-01', 'Día del Trabajo'],
    ['2026-06-07', 'Batalla de Arica y Día de la Bandera'],
    ['2026-06-29', 'San Pedro y San Pablo'],
    ['2026-07-23', 'Día de la Fuerza Aérea del Perú'],
    ['2026-07-28', 'Fiestas Patrias'],
    ['2026-07-29', 'Fiestas Patrias'],
    ['2026-08-06', 'Batalla de Junín'],
    ['2026-08-30', 'Santa Rosa de Lima'],
    ['2026-10-08', 'Combate de Angamos'],
    ['2026-11-01', 'Día de Todos los Santos'],
    ['2026-12-08', 'Inmaculada Concepción'],
    ['2026-12-09', 'Batalla de Ayacucho'],
    ['2026-12-25', 'Navidad'],
    ['2027-01-01', 'Año Nuevo'],
    ['2027-03-25', 'Jueves Santo'],
    ['2027-03-26', 'Viernes Santo'],
    ['2027-05-01', 'Día del Trabajo'],
    ['2027-06-07', 'Batalla de Arica y Día de la Bandera'],
    ['2027-06-29', 'San Pedro y San Pablo'],
    ['2027-07-23', 'Día de la Fuerza Aérea del Perú'],
    ['2027-07-28', 'Fiestas Patrias'],
    ['2027-07-29', 'Fiestas Patrias'],
    ['2027-08-06', 'Batalla de Junín'],
    ['2027-08-30', 'Santa Rosa de Lima'],
    ['2027-10-08', 'Combate de Angamos'],
    ['2027-11-01', 'Día de Todos los Santos'],
    ['2027-12-08', 'Inmaculada Concepción'],
    ['2027-12-09', 'Batalla de Ayacucho'],
    ['2027-12-25', 'Navidad'],
  ],
  source: {
    title: 'Feriados nacionales del Perú',
    url: 'https://www.gob.pe/feriados',
    legalBasis: 'Decreto Legislativo 713, art. 6 y leyes que lo modifican',
    publishedOn: null,
  },
  watched: [{ code: 'gob-pe-feriados', url: 'https://www.gob.pe/feriados', title: 'Gob.pe: feriados' }],
});
