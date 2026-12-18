import { DynamicModule, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { EntityClassOrSchema } from '@nestjs/typeorm/dist/interfaces/entity-class-or-schema.type';
import { TenantUnitOfWork, tenantRepositoryToken } from './tenant-unit-of-work';

/**
 * A module's entities, and a `TenantRepository` for each (ADR-0039).
 *
 * The replacement for `TypeOrmModule.forFeature` in application modules. It still registers the
 * entities with TypeORM (`autoLoadEntities` finds them through it), and provides, under
 * `tenantRepositoryToken(entity)`, the repository `@InjectTenantRepository(entity)` asks for — the
 * one `TenantUnitOfWork.getRepository` builds, which resolves the unit of work on every call.
 */
@Module({})
export class TenantDataModule {
  static forFeature(entities: EntityClassOrSchema[]): DynamicModule {
    const typeorm = TypeOrmModule.forFeature(entities);
    const providers = entities.map((entity) => ({
      provide: tenantRepositoryToken(entity),
      useFactory: (unitOfWork: TenantUnitOfWork) => unitOfWork.getRepository(entity),
      inject: [TenantUnitOfWork],
    }));
    return {
      module: TenantDataModule,
      imports: [typeorm],
      providers,
      exports: [typeorm, ...providers.map((p) => p.provide)],
    };
  }
}
