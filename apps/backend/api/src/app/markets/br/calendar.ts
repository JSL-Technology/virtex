// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketCalendar } from '../contracts';
import { implemented } from '../kit/coverage';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Brazil: the days it works and when each return is due. */
export const calendar: MarketCalendar = {
  holidays,
  deadlines,
  coverage: implemented('Feriados nacionais e bancários e prazos da Agenda Tributária da Receita Federal (DCTFWeb, EFD-Reinf, EFD-Contribuições, PGDAS-D, Darf, eSocial, FGTS, ECD e ECF)'),
};
