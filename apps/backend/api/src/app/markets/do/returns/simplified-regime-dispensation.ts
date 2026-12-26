import type { ReturnDispensation, ReturnDispensationFacts } from '../../contracts';
import { rstModalityOf } from '../taxes/simplified-regime';

/**
 * What a taxpayer under the RST does not file, because the regime replaces it (audit 2026-12-18,
 * R-11): «los formatos informativos de envío de datos establecidos por la DGII para el régimen
 * ordinario» and the advances of the income tax (Decreto 265-19, art. 10), and the IT-1 and the
 * annual income-tax return, whose taxes its own annual return settles (arts. 15 to 21; DGII Consulta
 * 21-2024: no 606, 607 nor IT-1).
 *
 * The IR-17 and the IR-3 are not among them: it still withholds income tax (art. 9, párrafo III).
 */
export const SIMPLIFIED_REGIME_DISPENSATION_BASIS = 'Decreto 265-19, arts. 9, 10 y 22; DGII, Consulta 21-2024';

export function simplifiedRegimeDispensation(code: string, facts: ReturnDispensationFacts): ReturnDispensation | null {
  if (!rstModalityOf(facts.filer.fiscalProfile)) return null;
  const basis = SIMPLIFIED_REGIME_DISPENSATION_BASIS;
  return { messageKey: 'returns.do.dispensed_simplified_regime', params: { code, basis }, basis };
}
