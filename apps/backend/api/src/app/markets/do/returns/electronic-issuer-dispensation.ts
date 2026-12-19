import type { ReturnDispensation, ReturnDispensationFacts } from '../../contracts';

/**
 * The 607 and the 608 are not asked of a company whose comprobantes are all electronic (audit
 * 2026-12-13, F-08).
 *
 * The DGII's own answers in its Comunidad de Ayuda (official solution, 2024, citing Norma General
 * 01-20 and Ley 32-23): an e-CF issuer «no tienen la obligación de remitir los formatos 607 y 608 ni
 * los Libros de Ventas, siempre que su facturación sea 100% electrónica» — the DGII already receives
 * every e-CF, and an unused e-NCF is annulled with the ANECF, not in the 608. Repeated in the DGII's
 * communication of 30 November 2026. The 606 (what the company buys) is still owed, and so is the
 * 607 of any month in which it issued a serie B comprobante.
 *
 * Decided from the period's comprobantes when the period is built: dispensed only if every one is
 * an e-NCF, or if there were none and the company issues electronically only. Without the period
 * (the calendar, before anything is built), from the company's emission mode alone. What it says
 * follows what the DGII holds: «ya los recibió» only when it accepted every e-CF; otherwise the
 * ones it has not are named (QA-13). The company may decline the dispensation in its settings
 * (`OrganizationSettings.returnDispensations`, R-19): the engine then does not ask this at all.
 */
export const ELECTRONIC_ISSUER_DISPENSATION_BASIS = 'DGII, Comunidad de Ayuda (solución oficial, 2024): Norma General 01-20 y Ley 32-23';

export function electronicIssuerDispensation(code: '607' | '608', facts: ReturnDispensationFacts): ReturnDispensation | null {
  const electronicOnly = facts.emissionMode === 'ELECTRONIC';
  const basis = ELECTRONIC_ISSUER_DISPENSATION_BASIS;
  if (!facts.sales || facts.sales.length === 0) {
    // Nothing issued to read, or no period built (the calendar): only the company's set-up speaks,
    // and it says nothing of what the DGII holds — the words do not claim it received anything.
    if (!electronicOnly) return null;
    return { messageKey: 'returns.do.dispensed_electronic_only', params: { code, basis }, basis };
  }
  const traditional = facts.sales.filter((sale) => !isElectronicNumber(sale.fiscalNumber));
  if (traditional.length > 0) return null;
  // The dispensation rests on the DGII receiving every e-CF. One it has not accepted yet — sent
  // without a verdict, in contingency, stopped by an error — is not «received»: still dispensed, the
  // DGII asks for no 607 for it, but the taxpayer is told which, and that they are owed to it (QA-13).
  const pending = facts.sales.filter((sale) => !sale.annulled && sale.authority !== 'ACCEPTED');
  if (pending.length > 0) {
    return {
      messageKey: 'returns.do.dispensed_electronic_issuer_pending',
      params: {
        code,
        basis,
        count: pending.length,
        documents: pending.slice(0, 10).map((sale) => sale.fiscalNumber).join(', ') + (pending.length > 10 ? '…' : ''),
      },
      basis,
    };
  }
  return { messageKey: 'returns.do.dispensed_electronic_issuer', params: { code, basis }, basis };
}

/** An e-NCF: the serie E, `E` and the two-digit type, then ten digits. */
function isElectronicNumber(fiscalNumber: string): boolean {
  return /^E\d{12}$/i.test(fiscalNumber.trim());
}
