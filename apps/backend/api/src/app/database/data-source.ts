import { DataSource, DataSourceOptions } from 'typeorm';
import { processEnvironment } from '../config/environment';
import { databaseConnection } from './connection';

/**
 * Standalone DataSource used by the TypeORM CLI (migration:run / :generate / :revert).
 *
 * It connects as the owner of the schema, with the same settings as the API (`connection.ts`), and
 * it must see EVERY entity the API registers. The API loads them with `autoLoadEntities`, which
 * picks up the ones libraries under `libs/` contribute; one this file did not know about would lose
 * its table in the next generated migration. The glob covers `libs/` for that reason.
 */

export const AppDataSource = new DataSource({
  ...databaseConnection(processEnvironment(), 'owner'),
  // Never true for the CLI: schema changes go through reviewed migrations, and a stray
  // `synchronize` run against a real database rewrites it without a diff anyone approved.
  synchronize: false,
  entities: [
    __dirname + '/../**/*.entity.{js,ts}',
    __dirname + '/../../../../../../libs/**/*.entity.{js,ts}',
  ],
  migrations: [__dirname + '/migrations/*.{js,ts}'],
  // One transaction PER migration, not one for the whole run (TypeORM's default is `'all'`).
  //
  // PostgreSQL refuses to use an enum value inside the transaction that added it —
  // `unsafe use of new value ...: New enum values must be committed before they can be used`. With
  // a single run-wide transaction, `InvoicingEnumValues1788490000000` adding `'QUOTE'` and
  // `InvoicingOverhaul1788500000001` inserting a quote sequence are the same transaction, and the
  // run aborts. Per-migration transactions also mean a failure leaves the migrations that already
  // succeeded recorded, instead of silently rolling back a run that reported partial progress.
  migrationsTransactionMode: 'each',
} as DataSourceOptions);
