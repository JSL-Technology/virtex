import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { UploadInterceptor } from '../../common/uploads/upload.interceptor';
import { UploadsModule } from '../../common/uploads/uploads.module';
import { TenantConnectionInterceptor } from './tenant-connection.interceptor';
import { patchDataAccessForTenancy } from './tenant-repository.patch';
import { TenantUnitOfWork } from './tenant-unit-of-work';
import { DataAccessObservability } from '../observability/data-access-observability';

/**
 * Applied when this file is evaluated, which is before Nest instantiates anything.
 *
 * It used to run in `onModuleInit`, and that is too late by exactly one step: TypeORM's repository
 * providers are constructed during module initialisation, and `Repository`'s constructor assigns
 * `this.manager` directly. An own property shadows a prototype accessor permanently, so every
 * repository created before the patch kept its default manager and quietly ignored the request's
 * connection — which showed up as `new row violates row-level security policy`, the correct answer
 * to a query that never carried the tenant.
 *
 * Importing this module is therefore what installs the patch, and `app.module.ts` imports it.
 */
patchDataAccessForTenancy();

/**
 * Binds every request to its tenant's connection.
 *
 * Registered as an `APP_INTERCEPTOR` for the same reason the permission guard, CSRF and the
 * entitlement check are `APP_GUARD`s: this repository has measured what happens to a control that
 * has to be remembered per endpoint — "4 of 50", "1 of 67", 47 of 76.
 *
 * ## The upload is read first, and the order is this array's
 *
 * Global interceptors run in the order they are registered, and within one module that is the
 * order of `providers`. `UploadInterceptor` comes first so a multipart body is read — within its
 * route's limits, after every guard — before a pooled connection is pinned to the request: a slow
 * upload would otherwise hold one of the pool's connections for as long as the sender cared to take.
 * `tenancy.module.spec.ts` fails if the two are ever swapped or split across modules.
 */
@Global()
@Module({
  // The interceptor inspects what it reads, with the inspector this module provides.
  imports: [UploadsModule],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: UploadInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TenantConnectionInterceptor },
    // The tenant's connection by name, for new code (ARQ-13): global, so any module injects it.
    TenantUnitOfWork,
    // The pool's occupancy on /metrics (AUDIT-002).
    DataAccessObservability,
  ],
  exports: [TenantUnitOfWork],
})
export class TenancyModule {}
