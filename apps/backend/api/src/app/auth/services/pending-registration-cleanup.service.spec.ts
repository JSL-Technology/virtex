import { IsNull } from 'typeorm';
import { PendingRegistrationCleanupService } from './pending-registration-cleanup.service';

describe('PendingRegistrationCleanupService', () => {
  const repository = { delete: jest.fn(), count: jest.fn() };
  const service = new PendingRegistrationCleanupService(repository as never);

  beforeEach(() => {
    jest.resetAllMocks();
    repository.delete.mockResolvedValue({ affected: 0 });
    repository.count.mockResolvedValue(0);
  });

  it('deletes the signups nobody paid and the ones whose account exists, and never one that was charged for nothing', async () => {
    await service.purgeExpired();

    const deleted = repository.delete.mock.calls.map(([{ status }]) => status);
    expect(deleted).toEqual(['pending', 'completed']);
  });

  it('reports as work for an operator only the failed signups whose charge is still held', async () => {
    await service.purgeExpired();

    expect(repository.count).toHaveBeenCalledWith({ where: { status: 'failed', chargeUndoneAt: IsNull() } });
  });
});
