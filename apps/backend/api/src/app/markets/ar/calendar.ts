// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { implemented } from '../kit/coverage';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Argentina: the days it works and when each return is due. */
export const calendar: MarketCalendar = {
  holidays,
  deadlines,
  coverage: implemented('Feriados y vencimientos de IVA, F.931, autónomos, monotributo, SICORE y Ganancias por terminación de CUIT (RG 4172)'),
};
