
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PlanFeaturesInterceptor } from './plan-features.interceptor';
import { StoredPictureLinksInterceptor } from './stored-picture-links.interceptor';
import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { JwtModule, JwtModuleOptions } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GoogleRecaptchaGuard } from '@nestlab/google-recaptcha';
import { AuthController } from './auth.controller';
import { AuthRegistrationController } from './auth-registration.controller';
import { AuthSocialController } from './auth-social.controller';
import { AuthStepUpController } from './auth-step-up.controller';
import { AuthMfaController } from './auth-mfa.controller';
import { AuthWebAuthnController } from './auth-webauthn.controller';
import { AuthDesktopController } from './auth-desktop.controller';
import { DesktopAuthService } from './services/desktop-auth.service';
import { AuthSessionController } from './auth-session.controller';
import { AuthService } from './auth.service';
import { SessionSwitchPort } from './ports/session-switch.port';
import { SessionInvalidatorPort } from './ports/session-invalidator.port';
import { PasswordVerifierPort } from './ports/password-verifier.port';
import { AuthFacade } from './auth.facade';
import { RegistrationService } from './services/registration.service';
import { DevSeederService } from './services/dev-seeder.service';
import { PendingRegistrationCleanupService } from './services/pending-registration-cleanup.service';
import { RegistrationCompensationService } from './services/registration-compensation.service';
import { PendingRegistration } from './entities/pending-registration.entity';
import { LegalAcceptance } from './entities/legal-acceptance.entity';
import { AccountUnlockService } from './services/account-unlock.service';
import { UserOrganization } from '../organizations/entities/user-organization.entity';
import { RegistrationPaymentListener } from './listeners/registration-payment.listener';
import { TwoFactorAuthService } from './services/two-factor-auth.service';
import { PasswordRecoveryService } from './services/password-recovery.service';
import { WebAuthnService } from './services/webauthn.service';
import { ImpersonationService } from './services/impersonation.service';
import { JwtStrategy } from './strategies/jwt.strategy/jwt.strategy';
import { CookieService } from './services/cookie.service';
import { SmsAbuseGuardService } from './services/sms-abuse.guard.service';
import { SessionService } from './services/session.service';
import { SecurityAnalysisService } from './services/security-analysis.service';
import { TokenService } from './services/token.service';
import { SessionRegistryService } from './services/session-registry.service';
import { UserIdentityService } from './services/user-identity.service';
import { PrincipalResolverPort } from '../shared/tenancy/ports/active-tenant.ports';
import { ActiveCompanyResolver } from '../shared/tenancy/active-company';
import { OauthStateService } from './services/oauth-state.service';
import { OidcProviderService } from './services/oidc-provider.service';
import { EnterpriseSsoService } from './services/enterprise-sso.service';
import { SecretEncryptionService } from './services/secret-encryption.service';
import { RefreshToken } from './entities/refresh-token.entity';
import { VerificationCode } from './entities/verification-code.entity';
import { IdentityProvider } from './entities/identity-provider.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationDomain } from '../organizations/entities/organization-domain.entity';
import { User } from '../users/entities/user.entity/user.entity';
import { UserSecurity } from '../users/entities/user-security.entity';
import { Passkey } from '../users/entities/passkey.entity';
import { Role } from '../roles/entities/role.entity';
import { MailModule } from '../mail/mail.module';
import { LocalizationModule } from '../localization/localization.module';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { GeoModule } from '../geo/geo.module';
import { UsersModule } from '../users/users.module';
import { TwilioSmsProvider } from './services/sms.provider';
import { AbstractSmsProvider } from './services/abstract-sms.provider';
import { SocialAuthService } from './services/social-auth.service';
import { MfaOrchestratorService } from './services/mfa-orchestrator.service';
import { UserCacheModule } from './modules/user-cache.module';
import { PaymentModule } from '../payment/payment.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { PasswordService } from './services/password.service';
import { AuthSubscriber } from './events/auth.events';
import { RegistrationStrategyFactory } from './strategies/registration/registration-strategy.factory';
import { ProfileRegistrationStrategy } from './strategies/registration/profile-registration.strategy';
import { AuthAuditListener } from './listeners/auth-audit.listener';
import { WelcomeEmailListener } from './listeners/welcome-email.listener';
import { CsrfGuard } from './guards/csrf.guard';
import { StepUpGuard } from './guards/step-up.guard';
import { IsOrganizationOwnerPolicy } from './policies/is-organization-owner.policy';
import { KeyManagementModule } from './services/key-management.module';

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    ConfigModule,
    AuditModule,
    OrganizationsModule,
    GeoModule,
    KeyManagementModule,
    forwardRef(() => UsersModule),
    UserCacheModule,
    TypeOrmModule.forFeature([
      RefreshToken,
      Organization,
      VerificationCode,
      User,
      UserSecurity,
      Passkey,
      IdentityProvider,
      OrganizationDomain,
      Role,
      PendingRegistration,
      LegalAcceptance,
      // The ownership policy resolves authority by membership, like the rest of the platform.
      UserOrganization,
    ]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): JwtModuleOptions => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: {
          // Cast because `jsonwebtoken` types `expiresIn` as the template-literal `StringValue`
          // ('1h', '30m', …) rather than plain `string`, and a config value is always a string.
          // `getOrThrow` is deliberate: a JWT module signing with `undefined` as its secret is a
          // failure that must stop the boot, not one that surfaces on the first login.
          expiresIn: config.get<string>('JWT_EXPIRATION_TIME', '1h') as `${number}h`,
        },
      }),
    }),
    // reCAPTCHA is configured ONCE, in AppModule.
    //
    // It used to be registered here as well. `GoogleRecaptchaModule` is global by default, so the
    // application declared the same global module twice with two different `skipIf` expressions —
    // one comparing a boolean, one comparing a lowercased string — and which of them governed a
    // given request depended on provider resolution order. This copy also validated its own
    // options at boot and threw `Google recaptcha options must be contains "secretKey" xor
    // "enterprise"` whenever RECAPTCHA_DISABLED was set, so the documented way to turn reCAPTCHA
    // off stopped the entire application from starting.
    MailModule,
    LocalizationModule,
    forwardRef(() => PaymentModule),
    // The person who signs up is the owner of the organization their company creates (ADR-0005).
    ControlPlaneModule,
  ],
  controllers: [
    // The authentication surface is split across cohesive controllers, each mounted on
    // `@Controller('auth')`. See the docblock on AuthController for the rationale.
    AuthController,
    AuthRegistrationController,
    AuthSocialController,
    AuthStepUpController,
    AuthMfaController,
    AuthWebAuthnController,
    AuthDesktopController,
    AuthSessionController,
  ],
  providers: [
    AuthService,
    { provide: SessionSwitchPort, useExisting: AuthService },
    // Every serialised user's company carries what its plan includes (IA-01, IA-02).
    { provide: APP_INTERCEPTOR, useClass: PlanFeaturesInterceptor },
    // Every serialised person's photo and company's logo, linked from its storage key when read.
    { provide: APP_INTERCEPTOR, useClass: StoredPictureLinksInterceptor },
    AuthFacade,
    { provide: SessionInvalidatorPort, useExisting: SessionService },
    { provide: PasswordVerifierPort, useExisting: PasswordService },
    RegistrationService,
    RegistrationCompensationService,
    DevSeederService,
    // Enforces the retention limit on `pending_registrations`, whose `expires_at` was written
    // and never read — leaving the personal data of people who never became customers on record
    // indefinitely.
    PendingRegistrationCleanupService,
    RegistrationPaymentListener,
    TwoFactorAuthService,
    PasswordRecoveryService,
    // Lifts a sign-in lockout from a link e-mailed to the owner (QA C-09).
    AccountUnlockService,
    WebAuthnService,
    DesktopAuthService,
    ImpersonationService,
    JwtStrategy,
    SmsAbuseGuardService,
    CookieService,
    SessionService,
    SecurityAnalysisService,
    TokenService,
    // C-2 / A-3: session revocation registry and the single identity-resolution service.
    SessionRegistryService,
    UserIdentityService,
    // El guard de empresa activa vive en plataforma y no puede importar este servicio por
    // dentro; `useExisting` le da LA misma instancia a través del puerto.
    { provide: PrincipalResolverPort, useExisting: UserIdentityService },
    // La regla de en qué empresa actúa una petición. Se registra aquí porque es donde se encuentran
    // sus dos puertos (la búsqueda de empresas llega con `OrganizationsModule`); la usan
    // `ActiveTenantGuard`, en cada petición protegida, y el arranque y la renovación de la sesión,
    // que describen al cliente quién es en la empresa de su ventana.
    ActiveCompanyResolver,
    GoogleRecaptchaGuard,
    OauthStateService,
    OidcProviderService,
    EnterpriseSsoService,
    SecretEncryptionService,
    SocialAuthService,
    MfaOrchestratorService,
    PasswordService,
    AuthSubscriber,
    RegistrationStrategyFactory,
    ProfileRegistrationStrategy,
    AuthAuditListener,
    WelcomeEmailListener,
    CsrfGuard,
    StepUpGuard,
    // M-05 FIX: register the ABAC policy so PermissionsGuard can resolve it via DI
    // (moduleRef.get). Previously it was never provided, so it failed-secure as "not found".
    IsOrganizationOwnerPolicy,
    // KeyManagementService is now provided by the @Global KeyManagementModule so a single
    // instance is shared with the WebSocket gateway (same RS256 key for sign + verify).
    {
      provide: AbstractSmsProvider,
      useClass: TwilioSmsProvider
    }
  ],
  exports: [
    AuthService,
    SecretEncryptionService,
    SessionSwitchPort,
    SessionInvalidatorPort,
    PasswordVerifierPort,
    AuthFacade,
    TwoFactorAuthService,
    PasswordRecoveryService,
    PasswordService,
    WebAuthnService,
    ImpersonationService,
    PassportModule,
    JwtModule,
    JwtStrategy,
    CookieService,
    SocialAuthService,
    MfaOrchestratorService,
    UserCacheModule,
    SessionService,
    SessionRegistryService,
    UserIdentityService,
    PrincipalResolverPort,
    ActiveCompanyResolver,
    TokenService,
    CsrfGuard,
    StepUpGuard,
    IsOrganizationOwnerPolicy,
    KeyManagementModule,
    DevSeederService,
  ],
})
export class AuthModule {}
