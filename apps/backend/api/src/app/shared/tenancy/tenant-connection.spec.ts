import type { QueryRunner } from 'typeorm';
import { connectionsDiscarded } from '../observability/data-access-metrics';
import {
  READ_BACK_UNIT_OF_WORK_SQL,
  RESET_UNIT_OF_WORK_SQL,
  STAMP_TENANT_SQL,
  UNIT_OF_WORK_SETTINGS,
  returnTenantConnection,
  stampParameters,
} from './tenant-connection';

/**
 * The claims a unit of work stamps on its connection, and the guarantee that none of them outlives
 * it (AUDIT-007, AUDIT-008). What PostgreSQL does with them is proven against a real database in
 * `tenant-unit-of-work.integration.spec.ts`; this pins the statements and the decisions taken in
 * code before any statement runs.
 */
describe('tenant connection claims', () => {
  const PERSON = '6f1c2a4e-8b3d-4c1a-9e2f-0a1b2c3d4e5f';

  it('stamps the company, the person, the impersonator, the origin and the API key for the session, never for one transaction', () => {
    expect(UNIT_OF_WORK_SETTINGS).toEqual([
      'app.current_organization',
      'app.current_user_id',
      'app.current_impersonator_id',
      'app.current_origin',
      'app.current_api_key_id',
    ]);
    expect(STAMP_TENANT_SQL).toBe(
      "SELECT set_config('app.current_organization', $1, false), set_config('app.current_user_id', $2, false), " +
        "set_config('app.current_impersonator_id', $3, false), set_config('app.current_origin', $4, false), " +
        "set_config('app.current_api_key_id', $5, false)",
    );
  });

  it('resets every claim it stamped, and reads every one of them back', () => {
    expect(RESET_UNIT_OF_WORK_SQL).toBe(
      'RESET app.current_organization; RESET app.current_user_id; RESET app.current_impersonator_id; RESET app.current_origin; ' +
        'RESET app.current_api_key_id',
    );
    for (const name of UNIT_OF_WORK_SETTINGS) {
      expect(READ_BACK_UNIT_OF_WORK_SQL).toContain(`NULLIF(current_setting('${name}', true), '') AS "${name}"`);
    }
  });

  it('stamps an absent claim as empty, so a connection carries exactly the claims of its unit of work', () => {
    expect(stampParameters({ organizationId: 'org-1' })).toEqual(['org-1', '', '', '', '']);
    expect(stampParameters({ organizationId: null, userId: PERSON, origin: 'request person' })).toEqual([
      '',
      PERSON,
      '',
      'request person',
      '',
    ]);
  });

  it('does not stamp a person id that is not a uuid: a policy casting it would fail every query', () => {
    expect(
      stampParameters({ organizationId: 'org-1', userId: 'api-key:42', impersonatorId: "x' OR 1=1", apiKeyId: 'key-42' }),
    ).toEqual(['org-1', '', '', '', '']);
  });

  it('stamps the API key a program sent the request with, after the origin', () => {
    const key = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
    expect(stampParameters({ organizationId: 'org-1', userId: PERSON, origin: 'request POST /v1/customers', apiKeyId: key })).toEqual([
      'org-1',
      PERSON,
      '',
      'request POST /v1/customers',
      key,
    ]);
  });

  it('bounds the origin: it is a label, not a payload', () => {
    const [, , , origin] = stampParameters({ organizationId: 'org-1', origin: `request GET /${'a'.repeat(500)}` });
    expect(origin).toHaveLength(200);
  });

  describe('returnTenantConnection', () => {
    function runnerReading(row: Record<string, string | null> | undefined) {
      const executed: string[] = [];
      let released = false;
      let destroyedWith: unknown;
      const runner = {
        isReleased: false,
        isTransactionActive: false,
        query: async (sql: string) => {
          executed.push(sql);
          return sql === READ_BACK_UNIT_OF_WORK_SQL ? (row ? [row] : []) : [];
        },
        release: async () => {
          released = true;
        },
        releasePostgresConnection: async (error: unknown) => {
          destroyedWith = error;
        },
      };
      return {
        runner: runner as unknown as QueryRunner,
        executed,
        released: () => released,
        destroyedWith: () => destroyedWith,
      };
    }

    const discarded = async () =>
      (await connectionsDiscarded.get()).values.find((v) => v.labels['reason'] === 'cleanup_failed')?.value ?? 0;

    it('pools the connection back when every claim reads back empty', async () => {
      const { runner, executed, released, destroyedWith } = runnerReading({});
      await returnTenantConnection(runner, { organizationId: 'org-1' });
      expect(executed).toEqual([RESET_UNIT_OF_WORK_SQL, READ_BACK_UNIT_OF_WORK_SQL]);
      expect(released()).toBe(true);
      expect(destroyedWith()).toBeUndefined();
    });

    it.each(UNIT_OF_WORK_SETTINGS)('destroys the connection when %s survives the reset', async (name) => {
      const before = await discarded();
      const { runner, released, destroyedWith } = runnerReading({ [name]: 'left-over' });
      await returnTenantConnection(runner, { organizationId: null });
      expect(released()).toBe(false);
      expect((destroyedWith() as Error).message).toContain(`${name} survived RESET`);
      expect(await discarded()).toBe(before + 1);
    });

    it('destroys the connection when the read-back answers nothing: unverified is not clean', async () => {
      const { runner, released, destroyedWith } = runnerReading(undefined);
      await returnTenantConnection(runner, { organizationId: 'org-1' });
      expect(released()).toBe(false);
      expect(destroyedWith()).toBeInstanceOf(Error);
    });
  });
});
