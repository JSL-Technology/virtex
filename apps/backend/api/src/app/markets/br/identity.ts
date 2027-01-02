// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { FiscalFieldOption, MarketIdentity, MarketIdentityDocument } from '../contracts';
import { numericOnly } from '../kit/check-digits';

/**
 * Brazil: the identity documents the market issues, and the arithmetic that checks them.
 */

// Brazil — CPF (natural person), Receita Federal. 11 digits, two check digits.
/**
 * A Brazilian natural person files under a CPF, not a CNPJ. An ERP sold to Brazilian sole traders
 * has to accept one, and NF-e carries whichever the issuer holds.
 */
export function isValidBrazilianCpf(value: string): boolean {
  const digits = numericOnly(value);
  if (digits === null || digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  const checkDigit = (body: string): string => {
    const start = body.length + 1;
    let sum = 0;
    for (let i = 0; i < body.length; i++) sum += Number(body[i]) * (start - i);
    const remainder = (sum * 10) % 11;
    return String(remainder === 10 ? 0 : remainder);
  };

  return checkDigit(digits.slice(0, 9)) === digits[9] && checkDigit(digits.slice(0, 10)) === digits[10];
}

// Brazil — CNPJ, Receita Federal. 14 digits, two check digits.
export function isValidBrazilianCnpj(value: string): boolean {
  const digits = numericOnly(value);
  if (digits === null || digits.length !== 14) return false;
  // All-identical digits pass the arithmetic but are never issued.
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const checkDigit = (body: string): string => {
    const weights =
      body.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < body.length; i++) sum += Number(body[i]) * weights[i];
    const remainder = sum % 11;
    return String(remainder < 2 ? 0 : 11 - remainder);
  };

  const first = checkDigit(digits.slice(0, 12));
  const second = checkDigit(digits.slice(0, 13));
  return first === digits[12] && second === digits[13];
}

const DOCUMENTS: readonly MarketIdentityDocument[] = [
  {
    code: 'CPF', labelKey: 'identity_document.br.cpf', labelVerbatim: 'CPF',
    example: '123.456.789-09', pattern: '^\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}$', checksum: 'br_cpf',
    canonicalForm: 'digits', appliesTo: 'individual', requirement: 'required',
    usedFor: ['payroll', 'invoicing', 'registration'], isDefault: true,
    issuingAuthority: 'Receita Federal', sortOrder: 10, regimeCodes: { nfe: 'CPF' },
  },
  {
    code: 'CNPJ', labelKey: 'identity_document.br.cnpj', labelVerbatim: 'CNPJ',
    example: '11.222.333/0001-81',
    pattern: '^\\d{2}\\.?\\d{3}\\.?\\d{3}/?\\d{4}-?\\d{2}$', checksum: 'br_cnpj',
    canonicalForm: 'digits', appliesTo: 'company', requirement: 'required',
    usedFor: ['invoicing', 'registration'], isDefault: true,
    issuingAuthority: 'Receita Federal', sortOrder: 20, regimeCodes: { nfe: 'CNPJ' },
  },
];

/** Receita Federal — Código de Regime Tributário, mandatory on every NF-e. */
const TAX_REGIMES: readonly FiscalFieldOption[] = [
  { code: '1', label: 'Simples Nacional' },
  { code: '2', label: 'Simples Nacional — excesso de sublimite de receita bruta' },
  { code: '3', label: 'Regime Normal' },
  { code: '4', label: 'Simples Nacional — Microempreendedor Individual (MEI)' },
];

/**
 * `indIEDest`: the recipient's standing before the ICMS, in the wording of the Manual de Orientação
 * do Contribuinte (NF-e 4.00, field E16a), which every NF-e states of its destinatário.
 */
const RECIPIENT_IE_STANDINGS: readonly FiscalFieldOption[] = [
  { code: '1', label: 'Contribuinte ICMS (informar a IE do destinatário)' },
  { code: '2', label: 'Contribuinte isento de Inscrição no cadastro de Contribuintes' },
  { code: '9', label: 'Não Contribuinte, que pode ou não possuir Inscrição Estadual no Cadastro de Contribuintes do ICMS' },
];

export const identity: MarketIdentity = {
  documents: DOCUMENTS,
  checksums: {
    br_cpf: isValidBrazilianCpf,
    br_cnpj: isValidBrazilianCnpj,
  },
  structuralChecks: [],
  fiscalFields: [
    {
      key: 'regimeTributario',
      label: 'Regime tributário (CRT)',
      required: true,
      type: 'select',
      options: TAX_REGIMES,
      help: 'Obrigatório em toda NF-e.',
      helpKey: 'fiscal.help.br_tax_regime',
    },
    {
      key: 'inscricaoEstadual',
      label: 'Inscrição Estadual',
      labelKey: 'fiscal.labels.br_state_registration',
      required: true,
      type: 'text',
      // `TIe`: two to fourteen digits, written with the separators its state prints, or ISENTO.
      pattern: '^(?:ISENTO|(?:[.\\-/]*[0-9]){2,14}[.\\-/]*)$',
      example: '123.456.789.110',
      help: 'Informe ISENTO se não for contribuinte de ICMS.',
      helpKey: 'fiscal.help.br_state_registration',
    },
    {
      key: 'cnae',
      label: 'CNAE principal',
      required: false,
      type: 'text',
      pattern: '^\\d{7}$',
      example: '6201501',
    },
  ],
  /**
   * What the NF-e states of its destinatário beyond its CNPJ or CPF (L-8b3d): its standing before
   * the ICMS (`indIEDest`) and, as a contribuinte, its Inscrição Estadual (`IE`). The builder took a
   * CNPJ for a contribuinte and a CPF for a não contribuinte, and never sent an IE: a company that
   * does not pay ICMS was declared one, and a contribuinte's NF-e went without the IE the SEFAZ
   * requires of it. Both are the buyer's facts, answered on the customer and frozen on the document.
   */
  buyerFiscalFields: [
    {
      key: 'indicadorIE',
      label: 'Indicador da IE do destinatário',
      labelKey: 'fiscal.labels.br_recipient_ie_indicator',
      required: true,
      // Every NF-e names a CNPJ or a CPF: a buyer without one is issued none, and is asked nothing.
      requiredOf: 'identified',
      type: 'select',
      options: RECIPIENT_IE_STANDINGS,
      help: 'A SEFAZ exige em toda NF-e a situação do destinatário perante o ICMS.',
      helpKey: 'fiscal.help.br_recipient_ie_indicator',
    },
    {
      key: 'inscricaoEstadual',
      label: 'Inscrição Estadual',
      labelKey: 'fiscal.labels.br_state_registration',
      required: false,
      // MOC E17: informed by a contribuinte (1), never by an isento (2), as it holds one by a não
      // contribuinte (9).
      dependsOn: { key: 'indicadorIE', requiredFor: ['1'], refusedFor: ['2'] },
      type: 'text',
      // Two to fourteen digits (`TIeDestNaoIsento`), written with the separators its state prints.
      pattern: '^(?:[.\\-/]*[0-9]){2,14}[.\\-/]*$',
      example: '110.042.490.114',
      help: 'Obrigatória para o contribuinte de ICMS; não se informa para o contribuinte isento.',
      helpKey: 'fiscal.help.br_recipient_state_registration',
    },
  ],
  supranationalRegimeCodes: {},
};
