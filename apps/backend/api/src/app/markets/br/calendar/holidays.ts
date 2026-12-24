import { holidaysDataset } from '../../kit/calendar';

/**
 * The Brazilian national holidays, and the days only the banks close: Carnival, Corpus Christi and the
 * last working day of the year. A federal tax paid through a bank counts those too, which is why the
 * tax agenda of December 2026 closes the month on the 30th. The government's list of a year appears
 * in the last days of the one before.
 */
export const holidays = holidaysDataset({
  country: 'BR',
  authority: 'Ministério da Gestão e da Inovação em Serviços Públicos',
  years: [
    { year: 2026, published: true, source: 'Portaria MGI nº 11.460/2025' },
    { year: 2027, published: false, source: 'Leis 662/1949, 6.802/1980, 9.093/1995 e 14.759/2023; falta a portaria do ano' },
  ],
  days: [
    ['2026-01-01', 'Confraternização Universal'],
    ['2026-02-16', 'Carnaval', 'BANK'],
    ['2026-02-17', 'Carnaval', 'BANK'],
    ['2026-04-03', 'Paixão de Cristo'],
    ['2026-04-21', 'Tiradentes'],
    ['2026-05-01', 'Dia Mundial do Trabalho'],
    ['2026-06-04', 'Corpus Christi', 'BANK'],
    ['2026-09-07', 'Independência do Brasil'],
    ['2026-10-12', 'Nossa Senhora Aparecida'],
    ['2026-11-02', 'Finados'],
    ['2026-11-15', 'Proclamação da República'],
    ['2026-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
    ['2026-12-25', 'Natal'],
    ['2026-12-31', 'Último dia do ano, sem atendimento bancário', 'BANK'],
    ['2027-01-01', 'Confraternização Universal'],
    ['2027-02-08', 'Carnaval', 'BANK'],
    ['2027-02-09', 'Carnaval', 'BANK'],
    ['2027-03-26', 'Paixão de Cristo'],
    ['2027-04-21', 'Tiradentes'],
    ['2027-05-01', 'Dia Mundial do Trabalho'],
    ['2027-05-27', 'Corpus Christi', 'BANK'],
    ['2027-09-07', 'Independência do Brasil'],
    ['2027-10-12', 'Nossa Senhora Aparecida'],
    ['2027-11-02', 'Finados'],
    ['2027-11-15', 'Proclamação da República'],
    ['2027-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
    ['2027-12-25', 'Natal'],
    ['2027-12-31', 'Último dia do ano, sem atendimento bancário', 'BANK'],
  ],
  source: {
    title: 'Portaria MGI nº 11.460/2025: feriados nacionais e pontos facultativos de 2026',
    url: 'https://agenciagov.ebc.com.br/noticias/202512/confira-o-calendario-oficial-de-feriados-nacionais-e-pontos-facultativos-em-2026',
    legalBasis: 'Lei 662/1949; Lei 6.802/1980; Lei 14.759/2023; Resolução CMN 4.880/2020',
    publishedOn: '2025-12-30',
  },
  watched: [{ code: 'agencia-gov', url: 'https://agenciagov.ebc.com.br/noticias/{comingYear}01/confira-o-calendario-oficial-de-feriados-nacionais-e-pontos-facultativos-em-{comingYear}', title: 'Agência Gov: feriados nacionais do ano', awaited: true }],
});
