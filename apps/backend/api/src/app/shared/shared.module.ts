






import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentSequence } from './document-sequences/entities/document-sequence.entity';
import { DocumentSequencesService } from './document-sequences/document-sequences.service';
import { AfterCommitService } from './after-commit/after-commit.service';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import { Organization } from '../organizations/entities/organization.entity';
import { TenantCountryResolver } from './tenancy/tenant-country.resolver';
import { SealedValues } from '../common/security/sealed-values';
import { ResealingService } from './security/resealing.service';

@Global()
@Module({
  imports: [
    // `Organization` is registered here only so `TenantCountryResolver` can read it. The
    // resolver is global on purpose: "what country is this tenant in?" was being answered
    // separately — and twice with a hardcoded 'DO' — by payroll, HCM, sales and purchasing.
    TypeOrmModule.forFeature([DocumentSequence, Organization])
  ],
  providers: [
    DocumentSequencesService,
    SealedValues,
    ResealingService,
    AfterCommitService,
    // What every other module schedules after a commit through: the contract, never the class.
    { provide: AfterCommit, useExisting: AfterCommitService },
    TenantCountryResolver,
  ],
  exports: [
    DocumentSequencesService,
    SealedValues,
    AfterCommitService,
    AfterCommit,
    TenantCountryResolver,
  ],
})
export class SharedModule {}