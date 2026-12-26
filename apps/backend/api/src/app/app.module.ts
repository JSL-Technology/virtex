
import { schemaSynchronization } from './database/schema-synchronization';
import { sessionStartupOptions } from './common/database/session-declarations';
import { ExclusiveJobsRegistrar } from './shared/scheduling/exclusive-job';
import { REQUEST_LOG_CONTEXT, RequestLogContext, requestIdFrom } from './shared/observability/request-id';
import { accessLogRedaction } from './shared/observability/access-log';

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import { FinancialAuditSubscriber } from './audit/financial-audit.subscriber';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule, ThrottlerModuleOptions } from '@nestjs/throttler';
import { PrincipalThrottlerGuard } from './shared/rate-limit/principal-throttler.guard';
import { ThrottlerStorageRedisService } from 'nestjs-throttler-storage-redis';
import { APP_GUARD } from '@nestjs/core';
import { PermissionsGuard } from './security/guards/permissions.guard';
import { ExtensionScopeGuard } from './extensions/guards/extension-scope.guard';
import { ActiveTenantGuard } from './shared/tenancy/active-tenant.guard';
import { TenantIsolationCheck } from './shared/tenancy/tenant-isolation.check';
import { ProductAccessGuard } from './saas/guards/product-access.guard';
import { CompanyPlacementGuard } from './control-plane/placement/company-placement.guard';
import { ControlPlaneModule } from './control-plane/control-plane.module';
import { OnboardingModule } from './control-plane/onboarding/onboarding.module';
import { TenantCountryModule } from './organizations/tenant-country.module';
import { JwtAuthGuard } from './auth/guards/jwt/jwt.guard';
import { PublicApiGuard } from './security/guards/public-api.guard';
import { IntegrationsModule } from './integrations/integrations.module';
import { isDevLikeEnvironment } from './config/environment';
import { CsrfGuard } from './auth/guards/csrf.guard';
import { MfaEnrolmentGuard } from './auth/guards/mfa-enrolment.guard';
import { GoogleRecaptchaModule } from '@nestlab/google-recaptcha';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { pemOf } from './shared/utils/pem-source';


import { CacheModule } from './cache/cache.module';


import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { JournalEntriesModule } from './journal-entries/journal-entries.module';
import { AccountingModule } from './accounting/accounting.module';
import { ConsolidationModule } from './consolidation/consolidation.module';
import { AnalyticalReportingModule } from './analytical-reporting/analytical-reporting.module';
import { CustomerServiceModule } from './customer-service/customer-service.module';
import { TreasuryModule } from './treasury/treasury.module';
import { IntercompanyModule } from './intercompany/intercompany.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { OrgSettingsModule } from './organizations/org-settings.module';
import { SecurityPolicyModule } from './auth/security-policy/security-policy.module';
import { LedgerSettingsModule } from './accounting/settings/ledger-settings.module';
import { SharedModule } from './shared/shared.module';
import { ContractsModule } from './contracts/contracts.module';
import { I18nModule } from './i18n/i18n.module';
import { ChartOfAccountsModule } from './chart-of-accounts/chart-of-accounts.module';
import { RolesModule } from './roles/roles.module';
import { InvoicesModule } from './invoices/invoices.module';
import { SalesModule } from './sales/sales.module';
import { ReportsModule } from './reports/reports.module';
import { EinvoicingModule } from './einvoicing/einvoicing.module';
import { EinvoicingAdminModule } from './einvoicing/einvoicing-admin.module';
import { InventoryModule } from './inventory/inventory.module';
import { CustomersModule } from './customers/customers.module';
import { CollectionsModule } from './collections/collections.module';
import { SuppliersModule } from './suppliers/suppliers.module';
import { PriceListsModule } from './price-lists/price-lists.module';
import { CurrenciesModule } from './currencies/currencies.module';
import { TaxesModule } from './taxes/taxes.module';
import { PaymentTermsModule } from './payment-terms/payment-terms.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { InboundMailModule } from './inbound-mail/inbound-mail.module';
import { AccountsPayableModule } from './accounts-payable/accounts-payable.module';
import { FixedAssetsModule } from './fixed-assets/fixed-assets.module';
import { BudgetsModule } from './budgets/budgets.module';
import { DimensionsModule } from './dimensions/dimensions.module';
import { MailModule } from './mail/mail.module';
import { WebsocketsModule } from './websockets/websockets.module';
import { SocketAuthenticationModule } from './auth/socket-authentication.module';
import { SsoAdminModule } from './auth/sso-admin.module';
import { AuditModule } from './audit/audit.module';
import { AuditAdjustmentsModule } from './audit-adjustments/audit-adjustments.module';
import { ComplianceModule } from './compliance/compliance.module';
import { QueuesModule } from './queues/queues.module';
import { HealthModule } from './health/health.module';
import { SearchModule } from './search/search.module';
import { MyWorkModule } from './my-work/my-work.module';
import { OverviewModule } from './overview/overview.module';
import { DocumentsModule } from './documents/documents.module';
import { RelationshipMapModule } from './relationship-map/relationship-map.module';
import { WorkflowEngineModule } from './workflow-engine/workflow-engine.module';
import { AiModule } from './ai/ai.module';
import { LocalizationModule } from './localization/localization.module';
import { FiscalRegionDirectoryModule } from './localization/fiscal-region-directory.module';
import { UnitsOfMeasureModule } from './units-of-measure/units-of-measure.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PushNotificationsModule } from './push-notifications/push-notifications.module';
import { BiModule } from './bi/bi.module';
import { PaymentModule } from './payment/payment.module';
import { GeoModule } from './geo/geo.module';
import { LegalModule } from './legal/legal.module';
import { CommonModule } from './common/common.module';
import { SaasModule } from './saas/saas.module';
import { ManufacturingModule } from './manufacturing/manufacturing.module';
import { SupplyChainModule } from './supply-chain/supply-chain.module';
import { ProjectsModule } from './projects/projects.module';
import { HcmModule } from './hcm/hcm.module';
import { PayrollModule } from './payroll/payroll.module';
import { ProcurementModule } from './procurement/procurement.module';
import { DatasheetsModule } from './datasheets/datasheets.module';
import { DataTransferModule } from './data-transfer/data-transfer.module';
import { envValidation } from './config/env.validation';
import { redisConnectionOptions } from './cache/redis.config';
import { ClusterGaugesModule } from './shared/observability/cluster-gauges';
import { SchedulerModule } from './shared/scheduler/scheduler.module';
import { IdempotencyModule } from './shared/idempotency/idempotency.module';
import { TenancyModule } from './shared/tenancy/tenancy.module';
import { ExtensionsModule } from './extensions/extensions.module';
import { PosModule } from './pos/pos.module';
import { InboxModule } from './shared/inbox/inbox.module';
import { JobsModule } from './shared/jobs/jobs.module';
import { LifecycleModule } from './shared/lifecycle/lifecycle.module';

@Module({
  imports: [
    // El registro de bandejas: cada módulo se apunta solo, y Reportes lee la lista sin
    // conocer a ninguno.
    InboxModule,
    // El panel de trabajos: lo que se encoló, en qué estado está y por qué falló.
    JobsModule,
    // Los ciclos de vida declarados: el servicio decide con ellos y la pantalla los dibuja,
    // en vez de escribir cada uno su copia de las mismas reglas.
    LifecycleModule,
    SchedulerModule,
    ClusterGaugesModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
      validationSchema: envValidation,
    }),

    // Global, and imported before anything that can throw: it registers the exception filter
    // that turns a message key into a sentence, and the middleware that decides which language
    // that sentence is in. A feature module that forgot to import it would answer untranslated.
    I18nModule,
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        return {
          pinoHttp: {
            // env-gating-allow: the log LEVEL and the pretty-printer. Not a security gate —
            // getting this wrong costs verbose logs, not a weaker control.
            level: config.get<string>('NODE_ENV') !== 'production' ? 'debug' : 'info',
            // env-gating-allow: as above, the development pretty-printer.
            transport: config.get<string>('NODE_ENV') !== 'production'
              ? { target: 'pino-pretty' }
              : undefined,
            // Fastify already gave the request its id (main.ts, `requestIdFrom`); the access log
            // uses that one, so a log line and the `x-request-id` the client got are the same.
            genReqId: (req) => (req as { id?: string }).id ?? requestIdFrom(req.headers),
            // Which tenant and user a request was for (OBS-02): the tenant interceptor records it
            // on the raw request, because the access line is written after the handler returns.
            customProps: (req) => {
              const context = (req as unknown as Record<symbol, RequestLogContext | undefined>)[REQUEST_LOG_CONTEXT];
              return context ? { organizationId: context.organizationId ?? null, userId: context.userId ?? null, ...(context.apiKeyId ? { apiKeyId: context.apiKeyId } : {}) } : {};
            },
            // Credentials and personal data stay out of the access log: headers and body fields by
            // path, and the query string — a signed link to a file, an OAuth code — by serializer.
            ...accessLogRedaction(),
          },
        };
      },
    }),


    CacheModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({

      inject: [ConfigService],
      useFactory: (config: ConfigService): TypeOrmModuleOptions => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.getOrThrow<string>('DB_USERNAME'),
        password: config.getOrThrow<string>('DB_PASSWORD'),
        database: config.getOrThrow<string>('DB_NAME'),
        autoLoadEntities: true,
        // Every change to a financial document writes an audit row in the transaction that made
        // it. Registered here rather than as a Nest provider because a subscriber has to be known
        // to the connection: the previous one was a provider nothing imported, so it never ran.
        subscribers: [FinancialAuditSubscriber],
        synchronize: schemaSynchronization(config.get('DB_SYNCHRONIZE'), config.get<string>('NODE_ENV')),
        logging: config.get<boolean>('DB_LOGGING', false),
        // Last line of defence for the pool. Every tenant request pins one connection for its life
        // (TenantConnectionInterceptor), so a connection handed back with a transaction still open
        // used to keep its row locks forever: every later `PUT /me/workspace` queued behind it,
        // the pool drained, and the API stopped answering every tenant. The interceptor now rolls
        // such a transaction back itself; these server-side limits make sure a leak that slips past
        // it is cut off in a minute instead of holding the whole service hostage.
        extra: {
          max: Number(config.get<number>('DB_POOL_SIZE', 20)),
          // Bounded wait for a connection (AUDIT-002): pg-pool waits for ever by default, and a
          // request that waits for ever while holding nothing to show for it is how a saturated pool
          // turns into an API that answers nobody. Past this the request is refused with a 503 and
          // gives back what it holds, so that a pool that ran out recovers by itself.
          connectionTimeoutMillis: Number(config.get<number>('DB_POOL_WAIT_MS', 30_000)),
          idle_in_transaction_session_timeout: Number(
            config.get<number>('DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', 60_000),
          ),
          statement_timeout: Number(config.get<number>('DB_STATEMENT_TIMEOUT_MS', 120_000)),
          // This version declares the person of each unit of work: an empty one is nobody's.
          options: sessionStartupOptions(),
        },
        // M-04 FIX: When TLS is enabled, validate the server certificate (rejectUnauthorized:true)
        // to prevent MITM of credentials/tokens/2FA secrets in transit. An optional CA bundle
        // (DB_SSL_CA) supports private/managed-CA deployments. rejectUnauthorized can only be
        // disabled via an explicit opt-out flag, never by default.
        ssl: config.get<boolean>('DB_SSL', false)
          ? {
              rejectUnauthorized: config.get<boolean>('DB_SSL_REJECT_UNAUTHORIZED', true),
              ...(config.get<string>('DB_SSL_CA')
                ? { ca: pemOf(config.get<string>('DB_SSL_CA') as string) }
                : {}),
            }
          : false,
      }),
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): ThrottlerModuleOptions => {
        // The project's allow-list, not `=== 'production'`. This decides whether a DISTRIBUTED
        // rate-limit store is mandatory, and the deny-list form let every deployment that was not
        // spelled exactly `production` fall through to an in-memory bucket — which means the login
        // limit of 5/minute becomes 5/minute PER REPLICA and resets on every deploy.
        //
        // It escaped `verify:env-gating` because the checker's patterns required `NODE_ENV` to sit
        // next to the operator, and a `ConfigService` read puts a `)` in between. The checker now
        // sees this shape too.
        const isDeployment = !isDevLikeEnvironment();
        const hasRedis = Boolean(config.get<string>('REDIS_URL') || config.get<string>('REDIS_HOST'));

        if (isDeployment && !hasRedis) {
          throw new Error('REDIS_URL or REDIS_HOST is required for distributed throttling outside development/test');
        }

        // Same connection description as the cache and the queues, so credentials and TLS are
        // configured once. Host-and-port only meant every managed Redis was out of reach.
        const storage = hasRedis
          ? new ThrottlerStorageRedisService(redisConnectionOptions(config))
          : undefined; // Development only: an in-memory bucket, correct for a single process.

        // The one rate-limit configuration of the application (AuthModule used to declare a
        // second, contradictory one). Validated by the environment schema: TTL in milliseconds.
        return {
          throttlers: [
            {
              ttl: Number(config.get('THROTTLE_TTL', 60_000)),
              limit: Number(config.get('THROTTLE_LIMIT', 600)),
            },
          ],
          storage,
        };
      },
    }),
    GoogleRecaptchaModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const disabled = config.get<boolean>('RECAPTCHA_DISABLED', false) === true;

        // The library validates its own options and rejects a missing `secretKey` outright
        // ("Google recaptcha options must be contains \"secretKey\" xor \"enterprise\""), even
        // when every check is skipped. The environment schema makes the key optional precisely
        // when RECAPTCHA_DISABLED is set, so the documented way to turn reCAPTCHA off stopped the
        // application from booting at all. A placeholder satisfies the validator; `skipIf` means
        // it is never sent anywhere.
        const secretKey = config.get<string>('RECAPTCHA_V3_SECRET_KEY');

        return {
          secretKey: secretKey || (disabled ? 'recaptcha-disabled' : ''),
          response: (req) => req.body.recaptchaToken,
          score: 0.7,
          // H-04 FIX: Skip only when RECAPTCHA_DISABLED=true — never couple to NODE_ENV.
          // Staging/preprod keep reCAPTCHA active unless the flag is explicitly set.
          skipIf: disabled,
        };
      },
    }),


    OrgSettingsModule,
    // The sign-in policy, owned by auth (ARQ-03).
    SecurityPolicyModule,
    // How the company keeps its books, and the FX policy the rate resolver reads (ARQ-03).
    LedgerSettingsModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    SharedModule,
    // Los contratos por los que dos módulos se hablan sin conocerse. Solo interfaces y registros
    // sin estado: ninguna entidad, ningún repositorio, ninguna escritura.
    ContractsModule,
    ChartOfAccountsModule,
    RolesModule,
    InvoicesModule,
    EinvoicingModule,
    EinvoicingAdminModule,
    // `SalesModule` and `ReportsModule` were never imported by AppModule or by any other module, so
    // their controllers were never registered: quote-to-invoice conversion and the accounts-
    // receivable aging report did not exist in the deployed application at all.
    //
    // `TreasuryModule` and `IntercompanyModule` were in exactly the same state, and the note above
    // did not save them. Every bank-account, cash-position and transfer route was absent from the
    // running application — and since a bank account could be created nowhere else, supplier
    // payments, customer collections and bank-statement import were all unreachable too, each
    // failing on a `bankAccountId` that could not exist. `module-graph.spec.ts` now asserts that
    // every module with a controller is reachable from here, so the class of bug is closed rather
    // than the three instances of it.
    SalesModule,
    ReportsModule,
    TreasuryModule,
    IntercompanyModule,
    AnalyticalReportingModule,
    CustomerServiceModule,
    InventoryModule,
    CustomersModule,
    CollectionsModule,
    SuppliersModule,
    PriceListsModule,
    CurrenciesModule,
    TaxesModule,
    PaymentTermsModule,
    JournalEntriesModule,
    DashboardModule,
    ReconciliationModule,
    InboundMailModule,
    AccountsPayableModule,
    FixedAssetsModule,
    BudgetsModule,
    DimensionsModule,
    MailModule,
    WebsocketsModule,
    SocketAuthenticationModule,
    SsoAdminModule,
    AuditModule,
    AuditAdjustmentsModule,
    ComplianceModule,
    AccountingModule,
    ConsolidationModule,
    QueuesModule,
    HealthModule, 
    SearchModule,
    MyWorkModule,
    OverviewModule,
    DocumentsModule,
    LocalizationModule,
    // Which fiscal region a country is registered under, for Identity (ARQ-01).
    FiscalRegionDirectoryModule,
    UnitsOfMeasureModule,
    NotificationsModule,
    PushNotificationsModule,
    BiModule,
    PaymentModule,
    GeoModule,
    // Public legal pages' editions, support address and the market waitlist (QA C-08, A-13).
    LegalModule,
    CommonModule,
    SaasModule,
    ManufacturingModule,
    SupplyChainModule,
    ProjectsModule,
    HcmModule,
    PayrollModule,
    ProcurementModule,
    DatasheetsModule,
    DataTransferModule,
    // Document numbering, editable from «Configuración › Secuencias» (QA M-09).
    IdempotencyModule,
    TenancyModule,
    // What each company may use, for the product guard (`ProductAccessGuard`).
    ControlPlaneModule,
    // Signing a company up (ARQ-07): the control plane's process, not authentication's.
    OnboardingModule,
    // A tenant's country, for every module (ARQ-01: Identity answers it, not platform).
    TenantCountryModule,
    ExtensionsModule,
    PosModule,
    RelationshipMapModule,
    WorkflowEngineModule,
    // API keys, webhooks and the public API's own routes (ADR-0017).
    IntegrationsModule,
    AiModule,
  ],
  providers: [
    // The connection scheduled jobs take their one-replica-at-a-time lock on (`@ExclusiveJob`).
    ExclusiveJobsRegistrar,
    {
      // The public API, authenticated by API key and closed to sessions; and every other route closed
      // to API keys. Before JwtAuthGuard, which has nothing to verify on a public API route.
      provide: APP_GUARD,
      useClass: PublicApiGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      // CSRF is enforced by default on every state-changing request. Declared per-endpoint it
      // reached 4 of the 50 controllers that mutate state; a control that has to be remembered
      // is a control that is missing. Routes that genuinely cannot use it opt out with
      // @SkipCsrf() and say why.
      //
      // Ordering matters: this runs after JwtAuthGuard, so `request.user` is populated and the
      // token's user binding can be verified rather than only its signature.
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
    //  Dice al arrancar si las políticas de aislamiento rigen de verdad o solo están instaladas.
    //  Una API conectada como dueña de las tablas las ignora, y esa configuración es
    //  indistinguible de la correcta desde dentro: todo funciona hasta que alguien ve datos de
    //  otra empresa.
    TenantIsolationCheck,
    {
      // Resuelve y AUTORIZA la empresa en la que actúa cada petición, cuando la nombra en la
      // cabecera `x-virtex-organization`. Es lo que permite dos empresas abiertas a la vez sin
      // que una pise a la otra: antes la empresa vivía solo en el token, que comparten todas las
      // pestañas del navegador.
      //
      // Ordenación: después de JwtAuthGuard, porque necesita `request.user`; y ANTES de
      // PermissionsGuard, porque recalcula los roles y permisos para la empresa pedida y es
      // PermissionsGuard quien los lee. Al revés, alguien actuaría en la empresa B con los
      // permisos que tiene en la A.
      provide: APP_GUARD,
      useClass: ActiveTenantGuard,
    },
    {
      // Rate limiting, keyed by the principal in the company it acts in (anonymous requests by
      // client address). After authentication and the active tenant, so the key can name them;
      // before authorisation, so a flood of forbidden requests is still counted.
      provide: APP_GUARD,
      useClass: PrincipalThrottlerGuard,
    },
    {
      // Whether the company the request acts in can be served here at all, read from the control
      // plane (M5): a suspended or closed tenant or customer answers 403, a tenant frozen to move to
      // another cell 503 with Retry-After, and a company another cell hosts 421. After
      // ActiveTenantGuard, which resolves the company; before PermissionsGuard, because a
      // permission in a company this cell cannot serve is not a question worth asking. The routes
      // about the person rather than the company opt out with @AllowUnavailableCompany(reason).
      provide: APP_GUARD,
      useExisting: CompanyPlacementGuard,
    },
    {
      // Authorisation, enforced by default. Declared per-endpoint it reached 47 of 76 controllers
      // and 246 of 379 route handlers: the remaining 102 were reachable by any authenticated
      // member of the tenant, among them creating a product, editing a supplier, reading the
      // finance dashboard and querying the analytical store. None of that was a decision; it is
      // what an opt-in control converges to, exactly as CSRF and entitlement did below.
      //
      // Runs after JwtAuthGuard so `request.user` carries the permissions to check. Denies when a
      // route declares nothing: the exemption is @AuthenticatedOnly(reason), which makes "no
      // permission needed" a sentence someone wrote rather than a line nobody did.
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    {
      // What an extension's UI may read, enforced on the request as it ARRIVED. The browser host
      // tags every request it makes for an extension; this refuses one that names an extension the
      // tenant has not enabled, or reaches outside the capabilities it was granted. Requests with
      // no tag are not extension traffic and pass untouched. After ActiveTenantGuard, so the
      // capabilities read are the ones granted by the tenant the request acts in.
      provide: APP_GUARD,
      useExisting: ExtensionScopeGuard,
    },
    {
      // The organization's MFA policy, enforced by default.
      //
      // Whether a person holds a second factor used to be their own choice and nothing else: a
      // tenant could not require it of its staff, which for a product holding payroll, treasury
      // and the ledger is the first thing any security questionnaire asks about.
      //
      // A member of a tenant that requires MFA and has not enrolled still gets a session —
      // enrolling needs one — but the token carries `mfaEnrolmentRequired` and this guard refuses
      // every route that is not on the enrolment path. The exemption is
      // @AllowWithoutMfaEnrolment(reason), on the same principle as the two guards above.
      //
      // After PermissionsGuard, so a route the caller could not reach anyway is refused for the
      // reason it is really refused for; before ProductAccessGuard, because "enrol first" is
      // a truer answer than "your subscription lapsed" to someone who cannot act at all.
      provide: APP_GUARD,
      useClass: MfaEnrolmentGuard,
    },
    {
      // Entitlement, enforced by default and product by product. Declared per-controller it reached
      // 1 of 67 controllers, so every module except invoices kept working indefinitely after a
      // subscription lapsed. Every route says which platform module it belongs to (`@InModule`,
      // required by `verify:product-scope`), and only a company working under a subscription in
      // service of a product that runs on that module gets through — read from the control plane.
      // Runs after JwtAuthGuard and ActiveTenantGuard so the company it acts in is on the request.
      // Routes a suspended customer must still reach opt out with @AllowInactiveSubscription().
      provide: APP_GUARD,
      useClass: ProductAccessGuard,
    },
  ],
})
export class AppModule {}