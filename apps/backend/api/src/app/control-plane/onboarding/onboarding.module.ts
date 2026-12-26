import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../../auth/auth.module';
import { OrganizationsModule } from '../../organizations/organizations.module';
import { MailModule } from '../../mail/mail.module';
import { PaymentModule } from '../../payment/payment.module';
import { SaasModule } from '../../saas/saas.module';
import { Organization } from '../../organizations/entities/organization.entity';
import { ControlPlaneModule } from '../control-plane.module';
import { PendingRegistrationStore } from './persistence/pending-registration-store';
import { LegalAcceptance } from './entities/legal-acceptance.entity';
import { TenantOnboardingService } from './tenant-onboarding.service';
import { SignupController } from './signup.controller';
import { DevTenantSeeder } from './dev-tenant.seeder';
import { PendingRegistrationCleanupService } from './pending-registration-cleanup.service';
import { RegistrationPaymentListener } from './listeners/registration-payment.listener';
import { WelcomeEmailListener } from './listeners/welcome-email.listener';
import { RegistrationStrategyFactory } from './fiscal/registration-strategy.factory';
import { ProfileRegistrationStrategy } from './fiscal/profile-registration.strategy';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/**
 * Onboarding: signing a company up, from the form to a tenant that can post its first entry
 * (ARQ-07, ADR-0036).
 *
 * A control-plane process — the customer, their tenant, its founder, its subscription — and so
 * here, beside the control plane it writes to. It depends on Identity (`AuthModule`) for exactly
 * what is Identity's, through `SignupIdentityService`, and Identity depends on nothing here: the
 * authentication module no longer imports the control plane, Subscriptions, Payments or
 * Localization to sign anybody up. Nor does this module import Localization: it asks the fiscal
 * region through `FiscalRegionDirectory` and provisions through `contracts/tenant-provisioning`.
 */
@Module({
  imports: [
    ConfigModule,
    AuthModule,
    OrganizationsModule,
    MailModule,
    // Binds `RegistrationPaymentPort` to the payment processor.
    PaymentModule,
    SaasModule,
    // The person who signs up is the owner of the organization their company creates (ADR-0005).
    ControlPlaneModule,
    // The tax-id check reads `organizations`; the signup's consent is this module's. The pending
    // signup itself is reached only through its functions (`PendingRegistrationStore`).
    TenantDataModule.forFeature([LegalAcceptance, Organization]),
  ],
  controllers: [SignupController],
  providers: [
    TenantOnboardingService,
    PendingRegistrationStore,
    RegistrationStrategyFactory,
    ProfileRegistrationStrategy,
    // Payment confirmed by the processor's webhook → the account is materialised.
    RegistrationPaymentListener,
    WelcomeEmailListener,
    // Enforces the retention limit on `pending_registrations`, whose `expires_at` was written
    // and never read — leaving the personal data of people who never became customers on record
    // indefinitely.
    PendingRegistrationCleanupService,
    DevTenantSeeder,
  ],
  exports: [TenantOnboardingService, DevTenantSeeder],
})
export class OnboardingModule {}
