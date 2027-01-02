import { Module } from '@nestjs/common';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

/** Legal pages' server side and the not-yet-served-market waitlist (QA C-08, A-13). */
@Module({
  controllers: [LegalController],
  providers: [LegalService],
})
export class LegalModule {}
