import { IsNull, QueryFailedError } from 'typeorm';
import { PendingRegistration } from '../entities/pending-registration.entity';
import { RegistrationCompensationService } from './registration-compensation.service';

/**
 * Undoing a charge cannot be taken back. What these pin is WHEN it is undone: only for a signup that
 * will never have an account, never because of a database that failed, and until it is really done.
 */
describe('RegistrationCompensationService', () => {
  /** The signup's row, and what the two conditional updates do to it; `undefined` once purged. */
  let row: Partial<PendingRegistration> | undefined;
  const repository = {
    update: jest.fn(async (where: { status?: string; chargeUndoneAt?: unknown }, change: Partial<PendingRegistration>) => {
      const matches = row && (where.status === undefined || row.status === where.status) && (!where.chargeUndoneAt || !row.chargeUndoneAt);
      if (matches) Object.assign(row as object, change);
      return { affected: matches ? 1 : 0 };
    }),
    findOneBy: jest.fn(async () => row ?? null),
  };
  const payment = { voidOrphanedSubscription: jest.fn() };
  const mail = { sendRegistrationFailedEmail: jest.fn() };
  const service = new RegistrationCompensationService(repository as never, payment as never, mail as never);
  const failure = new Error('no such plan');

  beforeEach(() => {
    jest.clearAllMocks();
    row = { id: 'pending-1', email: 'qa@example.com', firstName: 'QA', status: 'pending' as never, chargeUndoneAt: null };
    payment.voidOrphanedSubscription.mockResolvedValue(true);
    mail.sendRegistrationFailedEmail.mockResolvedValue(undefined);
  });

  it('records the failure, undoes the charge, records that, and tells the customer', async () => {
    payment.voidOrphanedSubscription.mockImplementation(async () => {
      // Recorded before the provider is asked: a process that dies here leaves what is missing on the row.
      expect(row).toMatchObject({ status: 'failed', failureReason: 'no such plan', orphanedSubscriptionId: 'sub_1', chargeUndoneAt: null });
      expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();
      return true;
    });

    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(true);

    expect(payment.voidOrphanedSubscription).toHaveBeenCalledWith('sub_1', expect.stringContaining('pending-1'));
    expect(row?.chargeUndoneAt).toBeInstanceOf(Date);
    expect(mail.sendRegistrationFailedEmail).toHaveBeenCalledWith('qa@example.com', 'QA', 'pending-1');
  });

  it('is done once: asked again, it undoes nothing and tells nobody', async () => {
    await service.compensate('pending-1', 'sub_1', failure);

    await expect(service.compensate('pending-1', 'sub_1', new Error('already failed'))).resolves.toBe(true);

    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(1);
    expect(mail.sendRegistrationFailedEmail).toHaveBeenCalledTimes(1);
    expect(row?.failureReason).toBe('no such plan');
  });

  it('undoes nothing when another call created the account', async () => {
    row = { ...row, status: 'completed' as never };

    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(true);

    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
    expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();
    expect(row.status).toBe('completed');
  });

  it('takes up a charge an earlier attempt left held, and only then says it was refunded', async () => {
    payment.voidOrphanedSubscription.mockResolvedValueOnce(false);
    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(false);
    expect(row).toMatchObject({ status: 'failed', chargeUndoneAt: null });
    expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();

    await expect(service.compensate('pending-1', 'sub_1', new Error('already failed'))).resolves.toBe(true);

    expect(row?.chargeUndoneAt).toBeInstanceOf(Date);
    expect(mail.sendRegistrationFailedEmail).toHaveBeenCalledTimes(1);
  });

  it('tells the customer once when two calls undo the charge at the same time', async () => {
    await Promise.all([service.compensate('pending-1', 'sub_1', failure), service.compensate('pending-1', 'sub_1', failure)]);

    expect(mail.sendRegistrationFailedEmail).toHaveBeenCalledTimes(1);
    expect(repository.update).toHaveBeenCalledWith({ id: 'pending-1', chargeUndoneAt: IsNull() }, { chargeUndoneAt: expect.any(Date) });
  });

  it('undoes the charge of a signup that is no longer there, until it is done, and has nobody to tell', async () => {
    row = undefined;
    payment.voidOrphanedSubscription.mockResolvedValueOnce(false);

    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(false);
    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(true);

    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(2);
    expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();
  });

  it('undoes nothing when the failure cannot be recorded: the next attempt may create the account', async () => {
    repository.update.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(false);

    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
  });

  it('leaves the signup pending when it is the database that failed', async () => {
    const deadlock = new QueryFailedError('INSERT …', [], Object.assign(new Error('deadlock detected'), { code: '40P01' }));

    await expect(service.compensate('pending-1', 'sub_1', deadlock)).resolves.toBe(false);

    expect(row?.status).toBe('pending');
    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
  });

  it('is settled even if the customer could not be told', async () => {
    mail.sendRegistrationFailedEmail.mockRejectedValue(new Error('no mail server'));

    await expect(service.compensate('pending-1', 'sub_1', failure)).resolves.toBe(true);
  });

  it('has nothing to undo when the checkout created no subscription', async () => {
    await expect(service.compensate('pending-1', null, failure)).resolves.toBe(true);

    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: 'failed' });
  });
});
