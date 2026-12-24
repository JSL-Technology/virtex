import type { DataSource } from 'typeorm';
import { NoticesListener } from './notices.listener';

describe('delivering a notice', () => {
  const created = jest.fn(async () => undefined);
  let people: Array<{ id: string; language: string | null }>;
  const query = jest.fn(async () => people);
  const listener = new NoticesListener({ createLocalizedNotification: created } as never, { query } as unknown as DataSource);
  const NOTICE = { titleKey: 'qa.title', bodyKey: 'qa.body', params: { country: 'DO' }, link: '/platform/x', permission: 'platform:reference_data:manage' } as const;

  beforeEach(() => {
    created.mockClear();
    query.mockClear();
  });

  it('goes to each operator in their own language, about no company', async () => {
    people = [{ id: 'a', language: 'en-US' }, { id: 'b', language: null }];
    await listener.onPlatform({ ...NOTICE, actorUserId: 'c', byEmail: true });
    expect(query).toHaveBeenCalledWith(expect.any(String), ['platform:reference_data:manage', 'c']);
    const said = { titleKey: 'qa.title', bodyKey: 'qa.body', params: { country: 'DO' }, link: '/platform/x', organizationId: null, byEmail: true };
    expect(created.mock.calls).toEqual([['a', 'en', said], ['b', 'es', said]]);
  });

  it('does not tell a person what they did themselves', async () => {
    people = [{ id: 'a', language: 'es' }];
    await listener.onPerson({ ...NOTICE, userId: 'a', actorUserId: 'a', organizationId: null });
    expect(created).not.toHaveBeenCalled();
    await listener.onPerson({ ...NOTICE, userId: 'a', actorUserId: 'b', organizationId: null });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('never fails what caused it', async () => {
    query.mockRejectedValueOnce(new Error('no database'));
    await expect(listener.onPlatform(NOTICE)).resolves.toBeUndefined();
  });
});
