import type { EntityManager } from 'typeorm';
import { type CompanyDataConsumer, type CompanyToUpdate, type CompanyUpdate, type GivenToCompany, oneAtATimeForCompany } from '../../contracts/published-data/company-data.contract';
import { countryToday } from '../../shared/fiscal-clock';
import { Tax, TaxType } from '../../taxes/entities/tax.entity';

interface StatutoryPeriod {
  code: string;
  name: string;
  rate: number;
  from: string;
  to: string | null;
}

/**
 * The national rates a company's own list of taxes mirrors.
 *
 * Each row of the company that came from the law carries the law's code (`taxes.statutory_code`),
 * and that is what says who keeps it: a rate the law changes closes the company's row on the day
 * before and opens the next one, whatever the company renamed it to. A row it created itself has no
 * code and is never touched, and a code it deleted is not created again.
 */
export const companyTaxes: CompanyDataConsumer = {
  subject: 'tax_rates',
  bringUpToDate: async (manager: EntityManager, company: CompanyToUpdate): Promise<CompanyUpdate> => {
    await oneAtATimeForCompany(manager, company.organizationId, 'tax_rates');
    const periods = await statutoryPeriods(manager, company.country);
    const own = await manager.find(Tax, { where: { organizationId: company.organizationId }, order: { effectiveFrom: 'ASC', createdAt: 'ASC' } });
    const today = countryToday(company.country);
    const toSave: Tax[] = [];

    for (const [code, ofCode] of byCode(periods)) {
      const mine = own.filter((tax) => tax.statutoryCode === code);
      if (mine.length === 0 && company.given?.[code]) continue;
      const latest = mine.at(-1);
      for (const period of ofCode) {
        const row = mine.find((tax) => tax.effectiveFrom === period.from) ?? mine.find((tax) => !tax.effectiveFrom && tax.rate === period.rate);
        if (row) {
          // The day it ends, and a rate that was published wrong: the law's, not the company's.
          if (row.rate === period.rate && (row.effectiveTo ?? null) === period.to) continue;
          toSave.push(Object.assign(row, { rate: period.rate, effectiveTo: period.to }));
        } else if (period.to === null || period.to >= today) {
          toSave.push(
            manager.create(Tax, {
              organizationId: company.organizationId,
              countryCode: company.country,
              statutoryCode: code,
              name: period.name,
              nameTranslations: {},
              rate: period.rate,
              type: TaxType.PERCENTAGE,
              effectiveFrom: period.from,
              effectiveTo: period.to,
              taxGroupId: latest?.taxGroupId,
            }),
          );
        }
      }
    }
    if (toSave.length > 0) await manager.save(toSave);
    const given: GivenToCompany = { ...company.given, ...Object.fromEntries(periods.map(({ code, name, rate, from }) => [code, { name, rate, from }])) };
    return { given, changed: toSave.length };
  },
};

function statutoryPeriods(manager: EntityManager, country: string): Promise<StatutoryPeriod[]> {
  return manager.query(
    `SELECT "tax_code" AS "code", "name", "rate"::float8 AS "rate", to_char("effective_from", 'YYYY-MM-DD') AS "from", to_char("effective_to", 'YYYY-MM-DD') AS "to"
       FROM "statutory_tax_rates" WHERE "country_code" = $1 ORDER BY "tax_code", "effective_from"`,
    [country],
  );
}

function byCode(periods: readonly StatutoryPeriod[]): Map<string, StatutoryPeriod[]> {
  const codes = new Map<string, StatutoryPeriod[]>();
  for (const period of periods) codes.set(period.code, [...(codes.get(period.code) ?? []), period]);
  return codes;
}
