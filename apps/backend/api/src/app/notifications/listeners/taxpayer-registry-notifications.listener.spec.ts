import { DataSource } from 'typeorm';
import { CounterpartChange, CounterpartsChangedEvent, RegistryNeedsAttentionEvent } from '../../contracts/taxpayer-registry/taxpayer-registry.events';
import { NotificationsService } from '../notifications.service';
import { TaxpayerRegistryNotificationsListener } from './taxpayer-registry-notifications.listener';

/** The registry's notices reach whoever can act on them (ADR-0034): the platform's operators, or each company's own people. */
describe('TaxpayerRegistryNotificationsListener', () => {
  const query = jest.fn();
  const create = jest.fn();
  const runner = { connect: jest.fn(), query: jest.fn(async () => undefined), release: jest.fn(async () => undefined) };
  const listener = new TaxpayerRegistryNotificationsListener(
    { createLocalizedNotification: create } as unknown as NotificationsService,
    { query, createQueryRunner: () => runner, createEntityManager: () => ({}), manager: { findOne: async () => ({ country: 'DO', baseCurrency: 'DOP' }) } } as unknown as DataSource,
  );
  const attention = (over: Partial<RegistryNeedsAttentionEvent>): RegistryNeedsAttentionEvent => ({ countryCode: 'DO', authority: 'DGII', matter: 'review', versionId: 7, actorUserId: null, ...over });

  beforeEach(() => {
    jest.clearAllMocks();
    create.mockResolvedValue({});
  });

  it('asks for a decision whoever may take it, and tells whoever sends the files the rest, never the one who did it', async () => {
    query.mockResolvedValue([{ id: 'operator-1', language: 'en' }]);
    await listener.onRegistry(attention({ matter: 'review' }));
    await listener.onRegistry(attention({ matter: 'stale', ageDays: 9, actorUserId: 'someone' }));
    expect(query.mock.calls.map(([, parameters]) => parameters)).toEqual([
      ['platform:reference_data:approve', null],
      ['platform:reference_data:manage', 'someone'],
    ]);
    // Only a role of no company makes an operator.
    expect(query.mock.calls[0][0]).toContain('r.organization_id IS NULL');
    expect(create).toHaveBeenCalledWith('operator-1', 'en', expect.objectContaining({
      titleKey: 'notifications.taxpayer_registry.stale.title', params: { authority: 'DGII', version: 7, days: 9 }, link: '/masters/taxpayer-registry', organizationId: null,
    }));
  });

  describe('to a company', () => {
    const change = (n: number, to: CounterpartChange['to'] = 'SUSPENDED'): CounterpartChange => ({ subjectType: 'CUSTOMER', subjectId: `c${n}`, name: `QA-Cliente ${n}`, from: 'ACTIVE', to });
    const event = (changes: CounterpartChange[]): CounterpartsChangedEvent => ({
      organizationId: 'org-1', countryCode: 'DO', subjectType: 'CUSTOMER', permission: 'customers:view', link: '/contacts/customers', authority: 'DGII', publishedOn: '2026-12-19', changes,
    });
    beforeEach(() => query.mockResolvedValue([
      { id: 'seller-1', language: 'es', permissions: 'customers:view' },
      { id: 'clerk-1', language: 'es', permissions: 'bills:view' },
    ]));
    const noticeOf = async (changes: CounterpartChange[]) => {
      await listener.onCounterparts(event(changes));
      expect(create.mock.calls.map(([id]) => id)).toEqual(['seller-1']);
      return create.mock.calls[0][2];
    };

    it('one record, with what it was and what it is, in the reader’s language', async () => {
      expect(await noticeOf([change(1)])).toMatchObject({
        titleKey: 'notifications.taxpayer_registry.changed.customer.title_one', bodyKey: 'notifications.taxpayer_registry.changed.body_one',
        params: { name: 'QA-Cliente 1', fromKey: 'taxpayer_registry.status.active', toKey: 'taxpayer_registry.status.suspended' }, organizationId: 'org-1',
      });
    });
    it('one the registry no longer lists', async () => {
      expect((await noticeOf([change(1, null)])).params.toKey).toBe('taxpayer_registry.status.not_listed');
    });
    it('several in one notice, the first three by name', async () => {
      expect(await noticeOf([1, 2, 3, 4, 5].map((n) => change(n)))).toMatchObject({
        titleKey: 'notifications.taxpayer_registry.changed.customer.title_many', bodyKey: 'notifications.taxpayer_registry.changed.body_many',
        params: { count: 5, names: 'QA-Cliente 1, QA-Cliente 2, QA-Cliente 3', others: 2 },
      });
    });
    it('and no «0 more» when three is all there are', async () => {
      expect((await noticeOf([1, 2, 3].map((n) => change(n)))).bodyKey).toBe('notifications.taxpayer_registry.changed.body_few');
    });
  });

  it('a failure to notify is logged, never thrown: the version stands', async () => {
    query.mockRejectedValue(new Error('database is down'));
    await expect(listener.onRegistry(attention({}))).resolves.toBeUndefined();
  });
});
