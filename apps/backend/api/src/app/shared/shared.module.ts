






import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DocumentSequence } from './document-sequences/entities/document-sequence.entity';
import { DocumentSequencesService } from './document-sequences/document-sequences.service';
import { CryptoUtil } from './utils/crypto.util';
import { AfterCommitService } from './after-commit/after-commit.service';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import { BusinessEvents } from '../contracts/business-events/business-events.publisher';
import { BusinessEventRelayService } from './business-events/business-event-relay.service';
import { OutboxBusinessEvents } from './business-events/outbox-business-events';
import { BusinessEventMessage } from './business-events/entities/business-event-message.entity';
import { BusinessEventReaction } from './business-events/entities/business-event-reaction.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { TenantCountryResolver } from './tenancy/tenant-country.resolver';

@Global()
@Module({
  imports: [
    // `Organization` is registered here only so `TenantCountryResolver` can read it. The
    // resolver is global on purpose: "what country is this tenant in?" was being answered
    // separately — and twice with a hardcoded 'DO' — by payroll, HCM, sales and purchasing.
    TypeOrmModule.forFeature([DocumentSequence, Organization, BusinessEventMessage, BusinessEventReaction])
  ],
  providers: [
    DocumentSequencesService,
    CryptoUtil,
    AfterCommitService,
    // What every other module schedules after a commit through: the contract, never the class.
    { provide: AfterCommit, useExisting: AfterCommitService },
    // Events that must not be lost go through the outbox; who publishes knows only the contract.
    BusinessEventRelayService,
    { provide: BusinessEvents, useClass: OutboxBusinessEvents },
    TenantCountryResolver,
  ],
  exports: [
    DocumentSequencesService,
    CryptoUtil,
    AfterCommitService,
    AfterCommit,
    BusinessEvents,
    TenantCountryResolver,
  ],
})
export class SharedModule {}