import { Injectable, OnModuleInit } from '@nestjs/common';
import { PublishedDataRegistry } from '../contracts/published-data/published-data.contract';
import { payrollFigureDatasets } from './payroll-figures.dataset';

/** Puts the figures the law sets for a payroll among the facts the platform keeps. */
@Injectable()
export class PublishedPayrollFiguresProvider implements OnModuleInit {
  constructor(private readonly datasets: PublishedDataRegistry) {}

  onModuleInit(): void {
    for (const owner of payrollFigureDatasets()) this.datasets.register(owner);
  }
}
