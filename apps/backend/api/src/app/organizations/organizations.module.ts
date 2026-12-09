import { OrganizationClockModule } from './organization-clock';
import { BrandingController } from './branding.controller';
import { RegionalFormatController } from './regional-format.controller';
import { StorageModule } from '../storage/storage.module';
import { MailSettingsController } from './mail-settings.controller';
import { MailModule } from '../mail/mail.module';
import { OrganizationSettingsController } from './organization-settings.controller';
import { OrganizationSettingsSectionsService } from './services/organization-settings-sections.service';
import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Organization } from './entities/organization.entity';
import { OrganizationSettings } from './entities/organization-settings.entity';
import { OrganizationSubsidiary } from './entities/organization-subsidiary.entity';
import { UserOrganization } from './entities/user-organization.entity';
import { MembershipService } from './services/membership.service';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
import { LocalizationProvisioningModule } from '../localization/localization-provisioning.module';
// SaasModule removed: it is @Global() so SaasService is available everywhere without an explicit import.
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { UserCacheModule } from '../auth/modules/user-cache.module';
import { OrgSettingsModule } from './org-settings.module';
import { Branch } from './entities/branch.entity';
import { UserBranchAccess } from './entities/user-branch-access.entity';
import { BranchesService } from './services/branches.service';
import { BranchesController } from './branches.controller';
import { OrgSettingsService } from './services/org-settings.service';
import { OrganizationLookupPort } from '../shared/tenancy/ports/active-tenant.ports';
import { ControlPlaneModule } from '../control-plane/control-plane.module';

@Module({
  imports: [
    // `OrganizationClock` for the whole application: the platform reads a company's date through it.
    OrganizationClockModule,
    TypeOrmModule.forFeature([
      Organization,
      OrganizationSettings,
      OrganizationSubsidiary,
      UserOrganization,
      Branch,
      UserBranchAccess,
    ]),
    OrgSettingsModule,
    // The company logo is a stored file, like an avatar.
    StorageModule,
    ChartOfAccountsModule,
    // LocalizationProvisioningModule (leaf) provides the two methods needed by
    // OrganizationsService: findRegionByCountryCode() and applyFiscalPackage().
    // No forwardRef needed — the leaf has no dependency back on OrganizationsModule.
    LocalizationProvisioningModule,
    // SaasModule is @Global(); SaasService resolves without an explicit import.
    // Revoking a membership has to invalidate the cached principal, or the removal only takes
    // effect when the entry expires fifteen minutes later.
    UserCacheModule,
    forwardRef(() => AuthModule),
    forwardRef(() => UsersModule),
    // The company's outgoing-mail identity sends a test message (QA M-09).
    MailModule,
    // A subsidiary is created in its group's tenant, and a company linked joins it (ADR-0005).
    ControlPlaneModule,
  ],
  // Settings by section (QA M-09). Declared first: its paths are more specific than `:id`.
  controllers: [OrganizationSettingsController, MailSettingsController, BranchesController, BrandingController, RegionalFormatController, OrganizationsController],
  providers: [
    OrganizationsService,
    MembershipService,
    BranchesService,
    OrganizationSettingsSectionsService,
    // El guard que resuelve la empresa activa vive en plataforma y no puede importar este módulo
    // por dentro. `useExisting` en vez de `useClass` para que sea LA misma instancia y no una
    // segunda con su propio repositorio.
    { provide: OrganizationLookupPort, useExisting: OrganizationsService },
  ],
  exports: [OrganizationsService, MembershipService, BranchesService, OrgSettingsModule, OrganizationLookupPort]
})
export class OrganizationsModule {}
