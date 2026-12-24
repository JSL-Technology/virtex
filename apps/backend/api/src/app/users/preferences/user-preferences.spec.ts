import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../../common/database/testing/integration-db';
import { BadRequestError } from '../../i18n/localized.exception';
import type { VersionedConflict, VersionedRead } from '../../shared/database/versioned-documents';
import { UserPreference } from './user-preference.entity';
import { MAX_PREFERENCE_BYTES, UserPreferencesService } from './user-preferences.service';

/** Auditoría V-17: how a person arranged a screen is theirs, in that company, on any machine. */
describeWithDb('user preferences', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let service: UserPreferencesService;
  let office: string;
  let other: string;
  let ana: string;
  let luis: string;
  const KEY = 'reports.indicators' as const;
  const board = (...ids: string[]) => ({ items: ids.map((id) => ({ id })) });
  const conflicted = (result: VersionedRead | VersionedConflict): result is VersionedConflict => 'conflict' in result;

  const person = async (): Promise<string> => {
    const [user]: { id: string }[] = await dataSource.query(
      `INSERT INTO users ("firstName", "lastName", email) VALUES ('QA', 'Preferencias', $1) RETURNING id`,
      [`qa-pref-${randomUUID()}@example.test`],
    );
    return user.id;
  };

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    service = new UserPreferencesService(dataSource.getRepository(UserPreference));
    office = await createTestOrganization(dataSource, 'QA-Preferencias');
    other = await createTestOrganization(dataSource, 'QA-Preferencias 2');
    [ana, luis] = [await person(), await person()];
  });

  afterAll(async () => {
    if (dataSource) await dataSource.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[ana, luis].filter(Boolean)]);
    await dataSource?.query(`DELETE FROM organizations WHERE id = $1`, [other]);
    await dropTestOrganization(dataSource, office);
  });

  beforeEach(() => dataSource.query(`DELETE FROM user_preferences WHERE user_id = ANY($1::uuid[])`, [[ana, luis]]));

  it('is nothing until the person changes something, and nothing again after going back', async () => {
    expect(await service.read(ana, office, KEY)).toBeNull();
    await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 0, payload: board('alerts') });
    expect(await service.read(ana, office, KEY)).toMatchObject({ schemaVersion: 1, revision: 1, payload: board('alerts') });
    await service.forget(ana, office, KEY);
    expect(await service.read(ana, office, KEY)).toBeNull();
  });

  it('belongs to one person in one company', async () => {
    await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 0, payload: board('alerts') });
    expect(await service.read(luis, office, KEY)).toBeNull();
    expect(await service.read(ana, other, KEY)).toBeNull();
  });

  it('refuses a write over a version the person had not seen, and says what there is', async () => {
    await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 0, payload: board('a') });
    const fromTheOffice = await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 1, payload: board('a', 'b') });
    expect(fromTheOffice).toMatchObject({ revision: 2 });

    const stale = await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 1, payload: board() });
    expect(conflicted(stale) && stale.current).toMatchObject({ revision: 2, payload: board('a', 'b') });
    expect((await service.read(ana, office, KEY))?.payload).toEqual(board('a', 'b'));
  });

  it('two first writes at once leave one, and tell the other', async () => {
    const results = await Promise.all(
      ['x', 'y'].map((id) => service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 0, payload: board(id) })),
    );
    expect(results.filter(conflicted)).toHaveLength(1);
  });

  it('starts again when what the writer had seen is gone', async () => {
    const result = await service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 7, payload: board('a') });
    expect(result).toMatchObject({ revision: 1 });
  });

  it('is not a place to keep anything else', async () => {
    await expect(
      service.write(ana, office, KEY, { schemaVersion: 1, baseRevision: 0, payload: { x: 'á'.repeat(MAX_PREFERENCE_BYTES) } }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});
