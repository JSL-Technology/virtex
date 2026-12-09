






import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NumberSeriesModule } from './number-series/number-series.module';
import { CryptoUtil } from './utils/crypto.util';
import { AfterCommitService } from './after-commit/after-commit.service';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import { Organization } from '../organizations/entities/organization.entity';
import { TenantCountryResolver } from './tenancy/tenant-country.resolver';

@Global()
@Module({
  imports: [
    // `Organization` is registered here only so `TenantCountryResolver` can read it. The
    // resolver is global on purpose: "what country is this tenant in?" was being answered
    // separately — and twice with a hardcoded 'DO' — by payroll, HCM, sales and purchasing.
    TypeOrmModule.forFeature([Organization]),
    // The numbering of every document (ARQ-04): global, as every module numbers something.
    NumberSeriesModule,
  ],
  providers: [
    CryptoUtil,
    AfterCommitService,
    // What every other module schedules after a commit through: the contract, never the class.
    { provide: AfterCommit, useExisting: AfterCommitService },
    TenantCountryResolver,
  ],
  exports: [
    NumberSeriesModule,
    CryptoUtil,
    AfterCommitService,
    AfterCommit,
    TenantCountryResolver,
  ],
})
export class SharedModule {}