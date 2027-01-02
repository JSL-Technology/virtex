/**
 * Whether TypeORM may synchronize the schema at boot (AUDIT-011).
 *
 * The validation schema (`DB_SYNCHRONIZE` in `env.validation.ts`) already refuses `true` outside
 * development/test, but only for a process that validates its environment through it. This is the
 * same rule at the place the option is used, so a module that builds its own TypeORM options
 * cannot enable it by reading the variable raw:
 *
 *   - the value is read strictly — only boolean `true` or the string `'true'` enable it. A raw
 *     `ConfigService.get<boolean>` returns the STRING `'false'`, which is truthy: the BI seeder
 *     synchronized the schema with `DB_SYNCHRONIZE=false` in its `.env`;
 *   - asked for outside `NODE_ENV=development|test`, it throws instead of returning false, so the
 *     mistake stops the process rather than being quietly ignored.
 */
export function schemaSynchronization(value: unknown, nodeEnv: string | undefined): boolean {
  const enabled = value === true || value === 'true';
  if (enabled && nodeEnv !== 'development' && nodeEnv !== 'test') {
    throw new Error(
      `DB_SYNCHRONIZE is enabled with NODE_ENV=${nodeEnv ?? '(unset)'}. Outside development/test the ` +
        'schema is changed by migrations only (npm run migration:run).',
    );
  }
  return enabled;
}
