// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { implemented } from '../kit/coverage';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Mexico: the days it works and when each return is due. */
export const calendar: MarketCalendar = {
  holidays,
  deadlines,
  coverage: implemented('Días inhábiles del CFF y plazos de pagos provisionales por sexto dígito del RFC, DIOT, contabilidad electrónica, IMSS y anuales'),
};
