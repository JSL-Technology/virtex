// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { implemented } from '../kit/coverage';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Dominican Republic: the days it works and when each return is due. */
export const calendar: MarketCalendar = {
  holidays,
  deadlines,
  coverage: implemented('Feriados y plazos de la DGII y de la TSS, con el día siguiente laborable cuando caen en feriado'),
};
