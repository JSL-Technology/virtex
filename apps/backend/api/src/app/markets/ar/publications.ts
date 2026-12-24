// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketPublications } from '../contracts';
import { deadlines } from './calendar/deadlines';
import { holidays } from './calendar/holidays';

/** Argentina: what its authorities publish and changes without the program changing. */
export const publications: MarketPublications = { datasets: [holidays, deadlines] };
