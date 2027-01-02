import { Global, Module } from '@nestjs/common';
import { MfaPolicyPort } from '../ports/mfa-policy.port';
import { SecurityPolicy } from './security-policy.entity';
import { SecurityPolicyController } from './security-policy.controller';
import { SecurityPolicyService } from './security-policy.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/**
 * The company's sign-in policy (ARQ-03, ADR-0040). Global because `MfaEnrolmentGuard` is an
 * application guard and asks every request through {@link MfaPolicyPort}.
 */
@Global()
@Module({
  imports: [TenantDataModule.forFeature([SecurityPolicy])],
  controllers: [SecurityPolicyController],
  providers: [SecurityPolicyService, { provide: MfaPolicyPort, useExisting: SecurityPolicyService }],
  exports: [SecurityPolicyService, MfaPolicyPort],
})
export class SecurityPolicyModule {}
