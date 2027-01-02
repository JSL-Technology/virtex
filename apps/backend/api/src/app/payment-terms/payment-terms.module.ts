import { Module } from '@nestjs/common';
import { PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import { PaymentTerm, PaymentTermInstallmentRow, PaymentTermMigrationException } from './entities/payment-term.entity';
import { PaymentTermsController } from './payment-terms.controller';
import { PaymentTermsService } from './payment-terms.service';
import { PaymentTermsProvisioning } from './provisioning/payment-terms.provisioning';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/** The payment-terms master and the `PaymentTerms` contract documents ask for due dates (ARQ-11). */
@Module({
  imports: [TenantDataModule.forFeature([PaymentTerm, PaymentTermInstallmentRow, PaymentTermMigrationException])],
  controllers: [PaymentTermsController],
  providers: [PaymentTermsService, PaymentTermsProvisioning, { provide: PaymentTerms, useExisting: PaymentTermsService }],
  exports: [PaymentTerms],
})
export class PaymentTermsModule {}
