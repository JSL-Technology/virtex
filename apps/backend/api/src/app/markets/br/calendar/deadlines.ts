import { deadlineRule as rule, deadlinesDataset, obligation } from '../../kit/calendar';

const AGENDA = 'Ato Declaratório Executivo CORAT nº 95/2026 (Agenda Tributária)';
/** A tax paid through the banks counts the days they close. */
const THROUGH_BANKS = { closedWith: 'BANK' } as const;
const BEFORE = { closedWith: 'BANK', shift: 'PREVIOUS' } as const;

/**
 * When each Brazilian federal return and payment is due, by the rules of the tax agenda. Some wait
 * for the next working day and some come before it, and the agenda says which: December of 2026,
 * where almost all of them fell on a day without banks, is what the suite checks the rules against.
 *
 * The states' ICMS and the cities' ISS are not here: each has its own calendar.
 */
export const deadlines = deadlinesDataset({
  country: 'BR',
  authority: 'Receita Federal do Brasil',
  obligations: [
    obligation('PGDAS-D', 'Simples Nacional: PGDAS-D e DAS', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('DEFIS', 'Simples Nacional: Defis', 'Receita Federal', 'ANNUAL', 'CHOICE'),
    obligation('DASN-SIMEI', 'MEI: DASN-SIMEI', 'Receita Federal', 'ANNUAL', 'CHOICE'),
    obligation('ESOCIAL', 'eSocial: fechamento da folha', 'Receita Federal', 'MONTHLY', 'EMPLOYERS'),
    obligation('EFD-REINF', 'EFD-Reinf', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('DCTFWEB', 'DCTFWeb', 'Receita Federal', 'MONTHLY'),
    obligation('DARF-PREVIDENCIARIO', 'Darf: contribuições previdenciárias, IRRF e CSRF', 'Receita Federal', 'MONTHLY'),
    obligation('FGTS', 'FGTS Digital', 'Ministério do Trabalho e Emprego', 'MONTHLY', 'EMPLOYERS'),
    obligation('PIS-COFINS-IPI', 'Darf: PIS/Pasep, Cofins e IPI', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('EFD-CONTRIBUICOES', 'EFD-Contribuições', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('IRPJ-CSLL-ESTIMATIVA', 'Darf: IRPJ e CSLL por estimativa mensal', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('IRPJ-CSLL-TRIMESTRAL', 'Darf: IRPJ e CSLL trimestrais, primeira quota', 'Receita Federal', 'QUARTERLY', 'CHOICE'),
    obligation('DIRBI', 'Dirbi: incentivos e benefícios tributários', 'Receita Federal', 'MONTHLY', 'CHOICE'),
    obligation('ECD', 'ECD: escrituração contábil digital', 'Receita Federal', 'ANNUAL', 'CHOICE'),
    obligation('ECF', 'ECF: escrituração contábil fiscal', 'Receita Federal', 'ANNUAL', 'CHOICE'),
  ],
  rules: [
    rule('PGDAS-D', 'DAY_OF_MONTH', 20, 1, `Resolução CGSN 140/2018, art. 40; ${AGENDA}`, THROUGH_BANKS),
    rule('DEFIS', 'DAY_OF_MONTH', 31, 3, 'Resolução CGSN 140/2018, art. 72', BEFORE),
    rule('DASN-SIMEI', 'DAY_OF_MONTH', 31, 5, 'Resolução CGSN 140/2018, art. 109', BEFORE),
    // Its manual has moved this one both ways over the years: the earlier day is on time in either.
    rule('ESOCIAL', 'DAY_OF_MONTH', 15, 1, 'Manual de Orientação do eSocial', BEFORE),
    rule('EFD-REINF', 'DAY_OF_MONTH', 15, 1, 'IN RFB 2.043/2021, art. 6º, § 2º, na redação da IN RFB 2.163/2023'),
    rule('DCTFWEB', 'LAST_BUSINESS_DAY', null, 1, `IN RFB 2.237/2024; ${AGENDA}`, THROUGH_BANKS),
    rule('DARF-PREVIDENCIARIO', 'DAY_OF_MONTH', 20, 1, `Lei 8.212/1991, art. 30; ${AGENDA}`, BEFORE),
    rule('FGTS', 'DAY_OF_MONTH', 20, 1, 'Lei 8.036/1990, art. 15, na redação da Lei 14.438/2022', BEFORE),
    rule('PIS-COFINS-IPI', 'DAY_OF_MONTH', 25, 1, `MP 2.158-35/2001, art. 18; ${AGENDA}`, BEFORE),
    rule('EFD-CONTRIBUICOES', 'BUSINESS_DAY', 10, 2, `IN RFB 1.252/2012, art. 7º; ${AGENDA}`),
    rule('IRPJ-CSLL-ESTIMATIVA', 'LAST_BUSINESS_DAY', null, 1, `Lei 9.430/1996, art. 6º; ${AGENDA}`, THROUGH_BANKS),
    rule('IRPJ-CSLL-TRIMESTRAL', 'LAST_BUSINESS_DAY', null, 1, `Lei 9.430/1996, art. 5º; ${AGENDA}`, THROUGH_BANKS),
    rule('DIRBI', 'DAY_OF_MONTH', 20, 2, `IN RFB 2.198/2024; ${AGENDA}`, { shift: 'NONE' }),
    rule('ECD', 'LAST_BUSINESS_DAY', null, 6, 'IN RFB 2.003/2021, art. 5º, na redação da IN RFB 2.142/2023', THROUGH_BANKS),
    rule('ECF', 'LAST_BUSINESS_DAY', null, 7, 'IN RFB 2.004/2021, art. 3º', THROUGH_BANKS),
  ],
  dates: [],
  source: {
    title: 'Receita Federal: Agenda Tributária, ADE CORAT nº 95/2026',
    url: 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/2026/Dezembro',
    legalBasis: 'Ato Declaratório Executivo CORAT nº 95/2026',
    publishedOn: null,
  },
  confirmedUntil: '2027-01-31',
  watched: [{ code: 'agenda-tributaria', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/{comingYear}/Janeiro', title: 'Receita Federal: Agenda Tributária', awaited: true }],
});
