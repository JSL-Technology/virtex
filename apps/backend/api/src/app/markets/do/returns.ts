// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketReturns } from '../contracts';
import { implemented, notImplemented } from '../kit/coverage';
import { DO_FILINGS } from './returns/index';

/** Dominican Republic: the periodic returns its authority requires, and what the product files. */
export const returns: MarketReturns = {
  generator: 'DGII',
  dueDay: 15,
  prepareWith: [],
  obligations: ['606', '607', '608', 'IT-1', '623'],
  filings: DO_FILINGS,
  coverage: [
    { capability: 'periodicReturns', ...implemented('Formatos 606, 607, 608 y 609; formato 623 (retenciones del Estado, anual por cierre fiscal); borrador del IT-1 y su Anexo A, casilla por casilla, para digitar en la Oficina Virtual') },
    { capability: 'periodicReturns', ...notImplemented('IR-17 e IR-3; en el IT-1, recargos e intereses (Ley 30-26) y las casillas de constructoras, comisionistas, importaciones y tarjetas (Norma 08-04)') },
  ],
};
