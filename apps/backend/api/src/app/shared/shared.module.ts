






import { Global, Module } from '@nestjs/common';
import { NumberSeriesModule } from './number-series/number-series.module';
import { CryptoUtil } from './utils/crypto.util';
import { AfterCommitService } from './after-commit/after-commit.service';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';

@Global()
@Module({
  imports: [
    // The numbering of every document (ARQ-04): global, as every module numbers something.
    NumberSeriesModule,
  ],
  providers: [
    CryptoUtil,
    AfterCommitService,
    // What every other module schedules after a commit through: the contract, never the class.
    { provide: AfterCommit, useExisting: AfterCommitService },
  ],
  exports: [
    NumberSeriesModule,
    CryptoUtil,
    AfterCommitService,
    AfterCommit,
  ],
})
export class SharedModule {}