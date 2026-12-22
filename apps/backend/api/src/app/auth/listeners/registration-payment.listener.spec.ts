import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { RegistrationCompensationService } from '../services/registration-compensation.service';
import { RegistrationService } from '../services/registration.service';
import { RegistrationPaymentListener } from './registration-payment.listener';

/**
 * Through Nest's own event module, as the webhook reaches it: a listener called by hand would fail
 * where Nest, by default, logs the error and answers that everything went well.
 */
describe('RegistrationPaymentListener', () => {
  let module: TestingModule;
  let events: EventEmitter2;
  const registration = { completePendingRegistration: jest.fn() };
  const compensation = { compensate: jest.fn() };
  const paid: Parameters<RegistrationPaymentListener['handle']>[0] = {
    pendingRegistrationId: 'pending-1',
    subscription: { customerId: 'cus_1', subscriptionId: 'sub_1', status: 'active', currentPeriodEnd: null },
  };
  const announce = () => events.emitAsync('registration.payment_completed', paid);

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        RegistrationPaymentListener,
        { provide: RegistrationService, useValue: registration },
        { provide: RegistrationCompensationService, useValue: compensation },
      ],
    }).compile();
    await module.init();
    events = module.get(EventEmitter2);
  });

  beforeEach(() => jest.resetAllMocks());
  afterAll(() => module.close());

  it('completes the signup the payment is for', async () => {
    await announce();

    expect(registration.completePendingRegistration).toHaveBeenCalledWith('pending-1', paid.subscription);
    expect(compensation.compensate).not.toHaveBeenCalled();
  });

  it('fails while the signup is not settled, so the webhook does not take the event as processed', async () => {
    const failure = new Error('deadlock detected');
    registration.completePendingRegistration.mockRejectedValue(failure);
    compensation.compensate.mockResolvedValue(false);

    await expect(announce()).rejects.toThrow('deadlock detected');
    expect(compensation.compensate).toHaveBeenCalledWith('pending-1', 'sub_1', failure);
  });

  it('is done once it is, even if what settled it is that its charge was undone', async () => {
    registration.completePendingRegistration.mockRejectedValue(new Error('no such plan'));
    compensation.compensate.mockResolvedValue(true);

    await expect(announce()).resolves.toBeDefined();
  });
});
