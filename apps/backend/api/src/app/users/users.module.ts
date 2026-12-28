import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity/user.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { UsersService } from './users.service';
import { UserProfilePort } from './ports/user-profile.port';
import { UsersController } from './users.controller';
import { UserWorkspace } from './workspace/user-workspace.entity';
import { UserWorkspaceController } from './workspace/user-workspace.controller';
import { UserWorkspaceService } from './workspace/user-workspace.service';
import { UserPreference } from './preferences/user-preference.entity';
import { UserPreferencesController } from './preferences/user-preferences.controller';
import { UserPreferencesService } from './preferences/user-preferences.service';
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
import { WebsocketsModule } from '../websockets/websockets.module';
import { OrganizationInvitation } from '../organizations/entities/organization-invitation.entity';
import { OrganizationInvitationsService } from './invitations/organization-invitations.service';
import { OrganizationInvitationsController } from './invitations/organization-invitations.controller';
// SessionInvalidatorPort and PasswordVerifierPort are provided by AuthModule (imported below).

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Organization, UserWorkspace, UserPreference, UserNavigationFavorite, OrganizationInvitation]),
    RolesModule,
    MailModule,
    UserCacheModule,
    StorageModule,
    WebsocketsModule,
    forwardRef(() => AuthModule),
    forwardRef(() => AuditModule),
    forwardRef(() => OrganizationsModule),
  ],

  controllers: [UsersController, UserWorkspaceController, UserPreferencesController, UserNavigationFavoritesController, OrganizationInvitationsController],
  providers: [
    UserWorkspaceService,
    UserPreferencesService,
    UserNavigationFavoritesService,
    UsersService,
    OrganizationInvitationsService,
    { provide: UserProfilePort, useExisting: UsersService },
    UserSubscriber,
    PasswordService,
  ],
  exports: [UsersService, UserProfilePort, TypeOrmModule],
})
export class UsersModule {}
