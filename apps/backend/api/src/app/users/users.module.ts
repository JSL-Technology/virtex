import { Module, forwardRef } from '@nestjs/common';
import { User } from './entities/user.entity/user.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { UsersService } from './users.service';
import { UserProfilePort } from './ports/user-profile.port';
import { UsersController } from './users.controller';
import { UserWorkspace } from './workspace/user-workspace.entity';
import { UserWorkspaceController } from './workspace/user-workspace.controller';
import { UserWorkspaceService } from './workspace/user-workspace.service';
import { UserNavigationFavorite } from './favorites/user-navigation-favorite.entity';
import { UserNavigationFavoritesController } from './favorites/user-navigation-favorites.controller';
import { UserNavigationFavoritesService } from './favorites/user-navigation-favorites.service';
import { MailModule } from '../mail/mail.module';
import { RolesModule } from '../roles/roles.module';
import { UserSubscriber } from './subscribers/user.subscriber';
import { UserCacheModule } from '../auth/modules/user-cache.module';
import { StorageModule } from '../storage/storage.module';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { PasswordService } from '../auth/services/password.service';
import { OrganizationsModule } from '../organizations/organizations.module';
import { OrganizationInvitation } from '../organizations/entities/organization-invitation.entity';
import { OrganizationInvitationsService } from './invitations/organization-invitations.service';
import { OrganizationInvitationsController } from './invitations/organization-invitations.controller';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';
import { CredentialStore } from './persistence/credential-store';
import { PeopleDirectory } from './persistence/people-directory';
// SessionInvalidatorPort and PasswordVerifierPort are provided by AuthModule (imported below).

@Module({
  imports: [
    TenantDataModule.forFeature([User, Organization, UserWorkspace, UserNavigationFavorite, OrganizationInvitation]),
    RolesModule,
    MailModule,
    UserCacheModule,
    StorageModule,
    forwardRef(() => AuthModule),
    AuditModule,
    forwardRef(() => OrganizationsModule),
  ],

  controllers: [UsersController, UserWorkspaceController, UserNavigationFavoritesController, OrganizationInvitationsController],
  providers: [
    UserWorkspaceService,
    UserNavigationFavoritesService,
    UsersService,
    OrganizationInvitationsService,
    { provide: UserProfilePort, useExisting: UsersService },
    UserSubscriber,
    PasswordService,
    CredentialStore,
    PeopleDirectory,
  ],
  exports: [UsersService, UserProfilePort, TenantDataModule, CredentialStore, PeopleDirectory],
})
export class UsersModule {}
