import type { FiscalFieldSpec, PartyTaxRegime } from '../../contracts';

/**
 * The «Régimen Simplificado de Tributación» (RST): Decreto 265-19, in force from fiscal year 2019,
 * with Norma General 04-22 and the DGII's Guía del Contribuyente 16 (all archived in
 * `docs/fiscal/do-republica-dominicana/`, RST-01 to RST-11).
 *
 * What it changes in the documents of whoever is under it, and of whoever trades with them:
 *
 * - Whoever is NOT under it withholds the whole ITBIS a taxpayer under it bills (art. 9, párrafo II),
 *   and deducts it when it is paid in the same period.
 * - Its purchases are recorded with NCF «para fines informativos»: no ITBIS in them is an advance
 *   (art. 9, lit. b), so all of it is cost.
 * - It withholds income tax from natural persons like anyone else (art. 9, párrafo III), but no
 *   ITBIS: the DGII's own table (Revista RST 2026) has ITBIS «N/A» for a buyer under the RST.
 * - It sends no 606, 607, 608 or 609 and files no IT-1, IR-1 or IR-2 nor pays advances
 *   (art. 10; DGII Consulta 21-2024): it files one annual return of its own, the RST.
 *
 * The DGII published two drafts to replace it (04-09-2026 and 18-09-2026, archived as drafts).
 * They are not in force and nothing here follows them.
 */
export const RST = 'RST';

export const RST_PARTY_REGIME: PartyTaxRegime = {
  code: RST,
  label: 'Régimen Simplificado de Tributación (RST)',
  labelKey: 'localization.do.party_tax_regime.rst',
  creditsPurchaseTax: false,
};

/** Under which of its three modalities a company is in the RST (Decreto 265-19, arts. 5 and 21). */
export type RstModality = 'INCOME' | 'PURCHASES' | 'AGRICULTURE';

const MODALITY_BY_ANSWER: Readonly<Record<string, RstModality>> = {
  RST_INGRESOS: 'INCOME',
  RST_COMPRAS: 'PURCHASES',
  RST_AGROPECUARIO: 'AGRICULTURE',
};

/** Under which regime the company itself pays its taxes, asked with its registration data. */
export const TAX_REGIME_FIELD: FiscalFieldSpec = {
  key: 'regimenTributario',
  label: 'Régimen de tributación',
  labelKey: 'fiscal.labels.do_tax_regime',
  // Absent is the ordinary regime: the one everybody is under unless the DGII granted another.
  required: false,
  type: 'select',
  hideCodes: true,
  options: [
    { code: 'ORDINARIO', label: 'Régimen ordinario', labelKey: 'fiscal.do.tax_regime.ordinary' },
    { code: 'RST_INGRESOS', label: 'RST por ingresos', labelKey: 'fiscal.do.tax_regime.rst_income' },
    { code: 'RST_COMPRAS', label: 'RST por compras', labelKey: 'fiscal.do.tax_regime.rst_purchases' },
    { code: 'RST_AGROPECUARIO', label: 'RST del sector agropecuario', labelKey: 'fiscal.do.tax_regime.rst_agriculture' },
  ],
  help: 'Solo si la DGII te autorizó en el Régimen Simplificado de Tributación (Decreto 265-19). Cambia qué se retiene, el ITBIS de tus compras y qué declaraciones presentas.',
  helpKey: 'fiscal.help.do_tax_regime',
};

/** The company's RST modality from its registration data; null under the ordinary regime. */
export function rstModalityOf(fiscalProfile: Readonly<Record<string, unknown>> | null | undefined): RstModality | null {
  const answer = fiscalProfile?.[TAX_REGIME_FIELD.key];
  return typeof answer === 'string' ? (MODALITY_BY_ANSWER[answer.trim()] ?? null) : null;
}
