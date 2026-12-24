import { Injectable, OnModuleInit } from '@nestjs/common';
import { CompanyDataRegistry } from '../../contracts/published-data/company-data.contract';
import { PublishedDataRegistry } from '../../contracts/published-data/published-data.contract';
import { companyTaxes } from './company-taxes';
import { taxRateDatasets } from './tax-rates.dataset';

/** Puts the national tax rates among the facts the platform keeps, and takes them to each company. */
@Injectable()
export class PublishedTaxRatesProvider implements OnModuleInit {
  constructor(
    private readonly datasets: PublishedDataRegistry,
    private readonly companies: CompanyDataRegistry,
  ) {}

  onModuleInit(): void {
    for (const owner of taxRateDatasets()) this.datasets.register(owner);
    this.companies.register(companyTaxes);
  }
}
