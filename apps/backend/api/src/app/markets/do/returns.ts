// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketReturns } from '../contracts';
import { implemented, notImplemented } from '../kit/coverage';
import { DO_FILINGS } from './returns/index';

/** Dominican Republic: the periodic returns its authority requires, and what the product files. */
export const returns: MarketReturns = {
  generator: 'DGII',
  dueDay: 15,
  prepareWith: [],
  obligations: ['606', '607', '608', 'IT-1', 'IR-17', 'IR-3', '623'],
  filings: DO_FILINGS,
  coverage: [
    { capability: 'periodicReturns', ...implemented('Formatos 606, 607, 608 y 609; formato 623 (retenciones del Estado, anual por cierre fiscal); borradores del IT-1 y su Anexo A (casilla por casilla), del IR-17 (por concepto y tasa) y del IR-3 (conciliación con el SUIR) y del anticipo del ISR (art. 314, antes y después de la Ley 30-26)') },
    { capability: 'periodicReturns', ...notImplemented('IR-2 (declaración anual de sociedades: la renta neta gravable exige los ajustes fiscales que la empresa determina; el producto da la tasa del ejercicio, 27 % o 30 % transitorio, y los anticipos); en el IR-17, la numeración de casillas no confirmada por la DGII y las retribuciones complementarias; recargos e intereses (Ley 30-26); en el IT-1, las casillas de constructoras, comisionistas, importaciones y tarjetas (Norma 08-04)') },
  ],
};
