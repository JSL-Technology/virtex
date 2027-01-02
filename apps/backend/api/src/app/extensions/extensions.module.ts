import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { Plugin } from './entities/plugin.entity';
import { PluginVersion } from './entities/plugin-version.entity';
import { TenantConsent } from './entities/tenant-consent.entity';
import { MeteringRecord } from './entities/metering-record.entity';
import { ExtensionsController } from './extensions.controller';
import { ExtensionsService } from './extensions.service';
import { SandboxService } from './services/sandbox.service';
import { PluginAdmissionService } from './services/plugin-admission.service';
import { MeteringService } from './services/metering.service';
import { BillingService } from './services/billing.service';
import { SigningKeyProvider } from './services/signing-key.provider';
import { ExtensionScopeGuard } from './guards/extension-scope.guard';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * The extensions ("virtual machine for extensions") capability, consolidated from the standalone
 * plugin-host microservice into the API. It gives tenants a marketplace of signed, admitted
 * extensions that run in an isolated-vm sandbox, gated by per-tenant consent and metered for
 * usage billing.
 */
@Module({
  imports: [
    TenantDataModule.forFeature([Plugin, PluginVersion, TenantConsent, MeteringRecord]),
    // `RequireStepUp` aplica `StepUpGuard`, que necesita `JwtService` de `AuthModule`. Import
    // directo, sin `forwardRef`: no hay ciclo (nada de lo que alcanza `AuthModule` importa este
    // módulo), y un `forwardRef` sin ciclo solo esconde el que aparezca mañana.
    AuthModule,
  ],
  controllers: [ExtensionsController],
  providers: [
    ExtensionsService,
    SandboxService,
    PluginAdmissionService,
    MeteringService,
    BillingService,
    SigningKeyProvider,
    ExtensionScopeGuard,
  ],
  // The scope guard is registered as an APP_GUARD by AppModule, which owns guard ORDER.
  exports: [ExtensionsService, SandboxService, ExtensionScopeGuard],
})
export class ExtensionsModule {}
