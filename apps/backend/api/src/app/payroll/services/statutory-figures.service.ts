import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StatutoryContribution } from '../entities/statutory-contribution.entity';
import { IncomeTaxBracket } from '../entities/income-tax-bracket.entity';
import { StatutoryReference } from '../entities/statutory-reference.entity';
import { computesPayroll, payrollEngineFor } from '../../markets';

/**
 * The statutory figures as a company reads them: every version, with its dates and its legal basis.
 *
 * They are the same for every company of a country and are published by the platform's team
 * (`payroll-figures.dataset.ts`, ADR-0035): there is no way to write them from here, and the
 * application's database role may not. A run already calculated keeps its own snapshot.
 */
@Injectable()
export class StatutoryFiguresService {
  constructor(
    @InjectRepository(StatutoryContribution)
    private readonly contributions: Repository<StatutoryContribution>,
    @InjectRepository(StatutoryReference)
    private readonly references: Repository<StatutoryReference>,
    @InjectRepository(IncomeTaxBracket)
    private readonly brackets: Repository<IncomeTaxBracket>,
  ) {}

  listContributions(countryCode: string): Promise<StatutoryContribution[]> {
    return this.contributions.find({
      where: { countryCode: countryCode.toUpperCase() },
      order: { code: 'ASC', effectiveFrom: 'DESC' },
    });
  }

  /**
   * The contributions a country's law levies, for the parameters screen to offer (audit
   * 2026-11-07, JUR-01: the screen listed AFP/SFS/SRL/INFOTEP for every country). Empty for a
   * country whose payroll rules are not modelled.
   */
  listConcepts(countryCode: string): Array<{ code: string; labelKey: string; bucket: string }> {
    const country = countryCode.toUpperCase();
    if (!computesPayroll(country)) return [];
    return (payrollEngineFor(country)?.contributionConcepts ?? []).map(({ code, labelKey, bucket }) => ({
      code,
      labelKey,
      bucket,
    }));
  }

  listReferences(countryCode: string): Promise<StatutoryReference[]> {
    return this.references.find({
      where: { countryCode: countryCode.toUpperCase() },
      order: { key: 'ASC', effectiveFrom: 'DESC' },
    });
  }

  listBrackets(countryCode: string): Promise<IncomeTaxBracket[]> {
    return this.brackets.find({
      where: { countryCode: countryCode.toUpperCase() },
      order: { effectiveFrom: 'DESC', lowerAnnual: 'ASC' },
    });
  }
}
