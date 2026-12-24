// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { implemented } from '../kit/coverage';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Colombia: the days it works and when each return is due. */
export const calendar: MarketCalendar = {
  holidays,
  deadlines,
  coverage: implemented('Festivos y plazos por último dígito del NIT (Decreto 2229 de 2023): retención en la fuente, IVA y renta'),
};
