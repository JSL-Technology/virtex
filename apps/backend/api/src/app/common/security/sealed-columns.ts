import type { DataSource, ValueTransformer } from 'typeorm';
import { processSealedValues, type SealedUse } from './sealed-values';

/**
 * A column that is sealed on its way to the database and opened on its way back: the entity has it
 * in the clear, and nothing else does. For `text` columns: what is stored is longer than what it says.
 *
 * To look something up by it, or to keep it unique, store its fingerprint beside it ({@link FingerprintOf}).
 *
 * A value that has no sealed form was stored before the column was sealed, and is what it says.
 */
export const sealedColumn: ValueTransformer = {
  to: (value: string | null | undefined): string | null => (value ? processSealedValues().seal('personal-data', String(value)) : null),
  from: (value: string | null | undefined): string | null => {
    if (!value) return null;
    const sealed = processSealedValues();
    return sealed.isSealed('personal-data', value) ? sealed.open('personal-data', value) : value;
  },
};

type EntityClass = abstract new (...args: never[]) => unknown;
const keptSealed = new Map<object, Map<string, SealedUse>>();
const fingerprintOf = new Map<object, Map<string, string>>();

function note<T>(where: Map<object, Map<string, T>>, prototype: object, property: string, what: T): void {
  const ofEntity = where.get(prototype.constructor) ?? new Map<string, T>();
  ofEntity.set(property, what);
  where.set(prototype.constructor, ofEntity);
}

/** The entity has it sealed, and the service that needs it opens it: it does not travel in the clear with the rest. */
export const KeptSealed =
  (use: SealedUse): PropertyDecorator =>
  (prototype, property) =>
    note(keptSealed, prototype, String(property), use);

/** The fingerprint of another column of the same entity, which follows its key. */
export const FingerprintOf =
  (sealed: string): PropertyDecorator =>
  (prototype, property) =>
    note(fingerprintOf, prototype, sealed, String(property));

/** A column that holds something sealed, named as the database does. */
export interface SealedColumn {
  readonly table: string;
  readonly column: string;
  readonly use: SealedUse;
  readonly fingerprint: string | null;
  /** The column that says whose the row is; null for what belongs to a person and not to a company. */
  readonly company: string | null;
}

/** Every column of the database that holds something sealed, from what each entity says of itself. */
export function sealedColumnsOf(dataSource: DataSource): SealedColumn[] {
  return dataSource.entityMetadatas.flatMap((entity) => {
    const target = entity.target as EntityClass;
    const nameOf = (property: string) => entity.columns.find((column) => column.propertyName === property)?.databaseName ?? null;
    return entity.columns.flatMap((column) => {
      const use = column.transformer === sealedColumn ? 'personal-data' : keptSealed.get(target)?.get(column.propertyName);
      if (!use) return [];
      const fingerprint = fingerprintOf.get(target)?.get(column.propertyName);
      return [
        {
          table: entity.tableName,
          column: column.databaseName,
          use,
          fingerprint: fingerprint ? nameOf(fingerprint) : null,
          company: nameOf('organizationId'),
        },
      ];
    });
  });
}
