import { Module } from '@nestjs/common';
import { SalesFigures } from './contracts/sales-figures';

/** What the company sold, for whoever reports on it. Owns no table: it reads the modules that sell. */
@Module({ providers: [SalesFigures], exports: [SalesFigures] })
export class SalesFiguresModule {}
