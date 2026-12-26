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
    { capability: 'periodicReturns', ...implemented('Formatos 606, 607, 608 y 609; formato 623 (retenciones del Estado, anual por cierre fiscal); borradores del IT-1 y su Anexo A (casilla por casilla), del IR-17 (casillas 1 a 25 de la Versión 2026, confirmadas con la Guía técnica DGII de retenciones del Estado), del IR-3 (conciliación con el SUIR), del anticipo del ISR (art. 314, antes y después de la Ley 30-26), del IR-1 (borrador anual de personas físicas), de la declaración anual del Régimen Simplificado (RST, formularios RS1 a RS4 de abril de 2026; a quien está en él no se le pide lo que esa declaración sustituye) y del IR-2 (borrador anual de sociedades con la tasa del ejercicio, 27 % o 30 % transitorio, los anticipos y el crédito por ISR liquidado)') },
    { capability: 'periodicReturns', ...notImplemented('en el IR-2, los ajustes fiscales de la renta neta gravable (los determina la empresa: el borrador parte del resultado contable); en el IR-17, las retribuciones complementarias (casilla 28, anexos IR-9) y los convenios de doble tributación (casilla 26); recargos e intereses (Ley 30-26); en el IT-1, las casillas de constructoras y comisionistas (las importaciones, las retenciones por tarjeta y lo percibido por la DGA se escriben al prepararlo, porque solo constan en la DGA y en la Oficina Virtual); los anexos de la RST y sus límites de los ejercicios anteriores a 2026') },
  ],
};
