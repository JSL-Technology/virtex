// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { NO_CALENDAR } from '../kit/calendar';

/** United States: the days it works and when each return is due. */
export const calendar: MarketCalendar = NO_CALENDAR;
