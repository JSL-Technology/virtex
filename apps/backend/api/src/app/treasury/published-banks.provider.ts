import { Injectable, OnModuleInit } from '@nestjs/common';
import { CompanyDataRegistry } from '../contracts/published-data/company-data.contract';
import { PublishedDataRegistry } from '../contracts/published-data/published-data.contract';
import { BANK_LISTS } from './reference/banks.dataset';
import { companyBanks } from './reference/company-banks';

/** Puts the official lists of banks among the facts the platform keeps, and takes them to each company. */
@Injectable()
export class PublishedBanksProvider implements OnModuleInit {
  constructor(
    private readonly datasets: PublishedDataRegistry,
    private readonly companies: CompanyDataRegistry,
  ) {}

  onModuleInit(): void {
    for (const dataset of BANK_LISTS.values()) this.datasets.register({ dataset });
    this.companies.register(companyBanks);
  }
}
