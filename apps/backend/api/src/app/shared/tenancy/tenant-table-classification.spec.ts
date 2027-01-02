import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CLASSIFIED_TABLE_NAMES,
  CROSS_TENANT_TABLES,
  GLOBAL_TABLES,
  INHERITED_TENANT_TABLES,
  MATERIALIZED_VIEWS,
  RETIRED_TENANT_TABLES,
  SCOPED_TABLES,
  ScopedTable,
  coverageGaps,
} from './tenant-table-classification';

/**
 * La clasificación es el control, así que tiene que ser internamente consistente.
 *
 * `verify:rls` la contrasta contra una base de datos real; esto comprueba lo que no necesita base:
 * que ninguna tabla esté en dos listas a la vez, que cada entrada diga POR QUÉ, y que la copia de
 * la lista de hijas que vive en la migración no se separe de la de aquí — que es la única razón
 * por la que se tolera que esté escrita dos veces.
 */
describe('la clasificación de tablas por inquilino', () => {
  it('no clasifica ninguna tabla en dos sitios a la vez', () => {
    const all = [
      ...SCOPED_TABLES.map((t) => t.table),
      ...INHERITED_TENANT_TABLES.map((t) => t.table),
      ...GLOBAL_TABLES.map((t) => t.table),
      ...CROSS_TENANT_TABLES.map((t) => t.table),
    ];
    const duplicates = all.filter((table, index) => all.indexOf(table) !== index);
    expect(duplicates).toEqual([]);
    expect(CLASSIFIED_TABLE_NAMES.size).toBe(all.length);
  });

  /**
   * Una entrada sin motivo es una lista que deja de leerse. El motivo es lo que convierte
   * «no está protegida» en una decisión que alguien firmó.
   */
  it('cada entrada dice por qué', () => {
    const silent = [...INHERITED_TENANT_TABLES, ...GLOBAL_TABLES, ...CROSS_TENANT_TABLES]
      .filter((entry) => !entry.why || entry.why.trim().length < 10)
      .map((entry) => entry.table);
    expect(silent).toEqual([]);
  });

  it('cada tabla con políticas propias las nombra, dice a quién deja ver cada fila y qué migración las instala', () => {
    const malformed = SCOPED_TABLES.filter(
      (entry) =>
        !entry.policies.length ||
        entry.policies.includes('tenant_isolation') ||
        entry.scope.trim().length < 10 ||
        ![entry.migration, ...(entry.extendedBy ?? [])].every((migration) => /^\d{13}-[A-Za-z0-9]+$/.test(migration)),
    ).map((entry) => entry.table);
    expect(malformed).toEqual([]);
  });

  /**
   * Las migraciones que nombra una tabla con políticas propias tienen que existir y crear esas
   * políticas con ese nombre: es la prueba escrita de dónde salió cada una. Una migración posterior
   * que añade una política la nombra en `extendedBy`, y las de `extendedBy` son posteriores.
   */
  it('la migración de cada tabla con políticas propias existe y crea esas políticas, o les da su nombre', () => {
    for (const entry of SCOPED_TABLES) {
      const migrations = [entry.migration, ...(entry.extendedBy ?? [])];
      expect([...migrations].sort()).toEqual(migrations);
      const source = migrations
        .map((migration) => readFileSync(join(__dirname, '..', '..', 'database', 'migrations', `${migration}.ts`), 'utf8'))
        .join('\n');
      // The whole name: `row_changes_capture` is not created by `CREATE POLICY row_changes_capture_reads_erasures`.
      const installed = entry.policies.filter((policy) =>
        new RegExp(`CREATE POLICY "?${policy}"?\\s|ALTER POLICY \\S+ ON \\S+ RENAME TO "?${policy}"?[\\s\`]`).test(source),
      );
      expect({ table: entry.table, policies: installed }).toEqual({ table: entry.table, policies: entry.policies });
    }
  });

  describe('coverageGaps con tablas de políticas propias', () => {
    const scoped: ScopedTable[] = [
      { table: 'two_party', policies: ['party_read', 'party_write'], scope: 'Las dos empresas de la operación.', migration: '1790000000000-Example' },
    ];
    const row = (overrides: Record<string, unknown>) => ({
      schema: 'public',
      table: 'two_party',
      protected: false,
      rls: true,
      forced: true,
      policies: ['party_read', 'party_write'],
      ...overrides,
    });

    it('la da por cubierta con RLS forzado y todas sus políticas', () => {
      expect(coverageGaps([row({})], scoped)).toEqual({ unclassified: [], undeclaredSchemas: [], scopedUnenforced: [] });
    });

    it('la denuncia si le falta una política, aunque tenga otras', () => {
      expect(coverageGaps([row({ policies: ['party_read'] })], scoped).scopedUnenforced).toEqual(['two_party (sin party_write)']);
    });

    it('la denuncia sin FORCE: el dueño de la tabla quedaría fuera de las políticas', () => {
      expect(coverageGaps([row({ forced: false })], scoped).scopedUnenforced).toEqual(['two_party (RLS sin FORCE)']);
    });

    it('la denuncia con RLS desactivado: las políticas existen y no se aplican', () => {
      expect(coverageGaps([row({ rls: false, forced: false })], scoped).scopedUnenforced).toEqual([
        'two_party (RLS desactivado; RLS sin FORCE)',
      ]);
    });

    it('sin declarar, una tabla sin tenant_isolation sigue sin clasificar aunque tenga políticas', () => {
      expect(coverageGaps([row({})], []).unclassified).toEqual(['two_party']);
    });

    it('la denuncia con una política que no declara, tenant_isolation incluida: abriría por OR lo que las suyas acotan', () => {
      expect(coverageGaps([row({ policies: ['party_read', 'party_write', 'tenant_isolation', 'opens_all'] })], scoped).scopedUnenforced).toEqual([
        'two_party (con tenant_isolation, opens_all, que no declara)',
      ]);
    });

    it('admite la política del dueño del esquema, y ninguna otra que no declare', () => {
      expect(coverageGaps([row({ policies: ['party_read', 'party_write', 'schema_owner'] })], scoped).scopedUnenforced).toEqual([]);
      expect(
        coverageGaps([row({ policies: ['party_read', 'party_write', 'schema_owner', 'previous_version_sessions'] })], scoped).scopedUnenforced,
      ).toEqual(['two_party (con previous_version_sessions, que no declara)']);
    });

    it('una tabla con políticas propias no lleva tenant_isolation aunque solo lea: su lectura de empresa tiene nombre propio', () => {
      expect(coverageGaps([row({ protected: true, policies: ['party_read', 'party_write', 'tenant_isolation'] })], scoped).scopedUnenforced).toEqual([
        'two_party (con tenant_isolation, que no declara)',
      ]);
    });
  });

  it('cada hija nombra su padre y la columna que los une', () => {
    const malformed = INHERITED_TENANT_TABLES.filter(
      (entry) => !entry.parent || !entry.foreignKey,
    ).map((entry) => entry.table);
    expect(malformed).toEqual([]);
  });

  it('cada vista materializada declara la columna de inquilino que hay que filtrar', () => {
    const malformed = MATERIALIZED_VIEWS.filter((v) => !v.view || !v.tenantColumn).map((v) => v.view);
    expect(malformed).toEqual([]);
  });

  /**
   * La migración `1789006700000` repite la lista de hijas que añade, porque corre bajo
   * `typeorm-ts-node` con su propio tsconfig y no puede importar de `app/`. Esa copia solo es
   * aceptable mientras algo compruebe que no envejece.
   */
  it('la copia de la migración no se separa de esta lista', () => {
    const migration = readFileSync(
      join(
        __dirname,
        '..',
        '..',
        'database',
        'migrations',
        '1789006700000-CompleteTenantIsolationCoverage.ts',
      ),
      'utf8',
    );

    const block = migration.slice(
      migration.indexOf('missingChildren'),
      migration.indexOf('];', migration.indexOf('missingChildren')),
    );

    const declaredInMigration = [...block.matchAll(/\['([a-z_]+)',\s*'([a-z_]+)'/g)].map(
      (match) => match[1],
    );

    expect(declaredInMigration.length).toBeGreaterThan(0);

    const retired = new Set(RETIRED_TENANT_TABLES.map((entry) => entry.table));
    for (const table of declaredInMigration.filter((name) => !retired.has(name))) {
      expect(CLASSIFIED_TABLE_NAMES.has(table)).toBe(true);
      const entry = INHERITED_TENANT_TABLES.find((t) => t.table === table);
      expect(entry).toBeDefined();
    }
  });
});
