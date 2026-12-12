import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TenantFxPolicyPort } from '../../currencies/ports/tenant-fx-policy.port';
import { LedgerSettings } from './ledger-settings.entity';
import { LedgerFxPolicy, LedgerSettingsService } from './ledger-settings.service';

/**
 * How the company keeps its books (ARQ-03, ADR-0038). Global because the exchange-rate resolver,
 * which every module that converts an amount uses, reads the FX policy through
 * {@link TenantFxPolicyPort}.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([LedgerSettings])],
  providers: [LedgerSettingsService, { provide: TenantFxPolicyPort, useClass: LedgerFxPolicy }],
  exports: [LedgerSettingsService, TenantFxPolicyPort],
})
export class LedgerSettingsModule {}
