/**
 * A paid signup ends once, whoever completes it and however many times (guide 16 §4.4).
 *
 * Stripe's webhook and the browser that comes back from the checkout complete the same signup in the
 * same second, and either can come again: Stripe delivers an event for days until it is acknowledged,
 * and the screen retries on its own. Undoing a charge cannot be taken back, so what is proven here is
 * that it only happens to a signup whose account does not exist and never will, and that then it does
 * happen, whatever fails on the way. The call that lost the race used to cancel, and refund, the
 * subscription of the account the other one had just created.
 *
 * Against the running application: its database, its event bus and its services, with the Stripe adapter
 * handling the webhook. The one double is Stripe itself, and the outgoing mail.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type Stripe from 'stripe';
import { DataSource, QueryFailedError } from 'typeorm';

import {
  PendingRegistration,
  PendingRegistrationStatus,
} from '../../../apps/backend/api/src/app/auth/entities/pending-registration.entity';
import { RegistrationCompensationService } from '../../../apps/backend/api/src/app/auth/services/registration-compensation.service';
import { RegistrationService } from '../../../apps/backend/api/src/app/auth/services/registration.service';
import { LocalizationService } from '../../../apps/backend/api/src/app/localization/services/localization.service';
import { Organization } from '../../../apps/backend/api/src/app/organizations/entities/organization.entity';
import { StripePaymentAdapter } from '../../../apps/backend/api/src/app/payment/adapters/stripe-payment.adapter';
import { BillingStateService } from '../../../apps/backend/api/src/app/payment/billing-state.service';
import { StripeOrphanedSubscriptions } from '../../../apps/backend/api/src/app/payment/stripe/orphaned-subscriptions';
import { SaasService } from '../../../apps/backend/api/src/app/saas/saas.service';

type Check = (label: string, ok: boolean, detail?: string) => void;

/** One paid signup, with everything its two callers know about it. */
interface Signup {
  readonly pendingId: string;
  readonly company: string;
  readonly subscriptionId: string;
  readonly deliver: (eventId?: string) => Promise<unknown>;
  readonly confirm: () => Promise<unknown>;
}

const settled = (results: PromiseSettledResult<unknown>[]) =>
  results.map((result) => (result.status === 'fulfilled' ? 'ok' : `failed: ${(result.reason as Error).message}`)).join(' | ');
const refused = async (work: Promise<unknown>): Promise<string> => work.then(() => 'accepted', (error: Error) => error.message);

export async function checkPaidSignupEndsOnce(app: INestApplicationContext, planSlug: string, check: Check): Promise<void> {
  const ds = app.get(DataSource);
  const registration = app.get(RegistrationService);
  const signups = ds.getRepository(PendingRegistration);
  const region = await app.get(LocalizationService).findRegionByCountryCode('US');

  /** What was undone at Stripe, and who was told their signup failed. */
  const undone: string[] = [];
  const refunded: string[] = [];
  const told: string[] = [];
  let delivered: { event: object; subscription: { id: string } };
  let stripeAnswers = true;
  const answer = async <T>(result: () => T): Promise<T> => {
    if (!stripeAnswers) throw new Error('Stripe does not answer');
    return result();
  };
  // What an invoice says of its payments, in the type of the API version in use: never a cast.
  const paidBy = (intent: string): Pick<Stripe.InvoicePayment, 'id' | 'status' | 'payment'> => ({
    id: `inpay_${intent}`,
    status: 'paid',
    payment: { type: 'payment_intent', payment_intent: intent },
  });
  /** Stripe does each thing once: it refuses to cancel what is cancelled and to refund what is refunded. */
  const once = (done: string[], id: string, code: string) => {
    if (done.includes(id)) throw Object.assign(new Error(`${id}: ${code}`), { code });
    done.push(id);
  };
  const stripe = {
    webhooks: { constructEvent: () => delivered.event },
    subscriptions: {
      retrieve: async (id: string) => ({ ...delivered.subscription, status: undone.includes(id) ? 'canceled' : 'active' }),
      cancel: (id: string) => answer(() => once(undone, id, 'resource_missing')),
    },
    invoices: { list: ({ subscription }: Stripe.InvoiceListParams) => answer(() => ({ data: [{ payments: { data: [paidBy(`pi_of_${subscription}`)] } }] })) },
    refunds: { create: ({ payment_intent }: Stripe.RefundCreateParams) => answer(() => once(refunded, String(payment_intent), 'charge_already_refunded')) },
  };
  const billing = app.get(BillingStateService, { strict: false });
  const adapter = new StripePaymentAdapter(
    stripe as never,
    ds.getRepository(Organization),
    { get: () => 'whsec_probe' } as never,
    ds,
    app.get(SaasService),
    billing,
    app.get(EventEmitter2),
    new StripeOrphanedSubscriptions(stripe as never, ds, billing),
  );
  const compensation = app.get(RegistrationCompensationService, { strict: false });
  Reflect.set(compensation, 'paymentService', adapter);
  Reflect.set(compensation, 'mailService', { sendRegistrationFailedEmail: async (to: string) => void told.push(to) });

  const paidSignup = async (label: string, over: Partial<PendingRegistration> = {}): Promise<Signup> => {
    for (const seen of [undone, refunded, told]) seen.length = 0;
    const key = `${label}-${randomUUID().slice(0, 8)}`;
    const company = `QA-Signup ${key}`;
    const { id: pendingId } = await signups.save(
      signups.create({
        email: `paid-signup-${key}@example.test`,
        firstName: 'QA',
        lastName: 'Signup',
        passwordHash: '!qa',
        organizationName: company,
        fiscalRegionId: region?.id ?? null,
        countryCode: 'US',
        planSlug,
        status: PendingRegistrationStatus.PENDING,
        expiresAt: new Date(Date.now() + 3_600_000),
        ...over,
      }),
    );
    const subscriptionId = `sub_probe_${key}`;
    const customer = `cus_probe_${key}`;
    const subscription = { id: subscriptionId, customer, status: 'active', items: { data: [] } };
    return {
      pendingId,
      company,
      subscriptionId,
      deliver: (eventId = `evt_probe_${key}`) => {
        const session = { id: `cs_${key}`, customer, subscription: subscriptionId, metadata: { planSlug, pendingRegistrationId: pendingId } };
        delivered = { event: { id: eventId, type: 'checkout.session.completed', data: { object: session } }, subscription };
        return adapter.handleWebhook(Buffer.from('{}'), 'sig');
      },
      confirm: () => registration.completePendingRegistration(pendingId, { customerId: customer, subscriptionId, status: 'active', currentPeriodEnd: null }),
    };
  };
  const companies = async ({ company }: Signup): Promise<number> =>
    (await ds.query(`SELECT count(*)::int AS "n" FROM "organizations" WHERE "legal_name" = $1`, [company]))[0].n;
  const statusOf = async ({ pendingId }: Signup) => (await signups.findOneBy({ id: pendingId }))?.status ?? 'gone';
  /** Cancelled and refunded, each once, and nothing else. */
  const wasUndoneOnce = ({ subscriptionId }: Signup): boolean => undone.join() === subscriptionId && refunded.join() === `pi_of_${subscriptionId}`;
  const claimed = async (eventId: string): Promise<boolean> =>
    (await ds.query(`SELECT 1 FROM "payment_webhook_events" WHERE "id" = $1`, [eventId])).length === 1;

  // The browser twice, as its screen retries: the webhook's loss would be absorbed, the customer's is an
  // error on their screen. And three rounds: one race that happens to be won cleanly proves nothing.
  for (let round = 1; round <= 3; round += 1) {
    const signup = await paidSignup(`race-${round}`);
    const all = await Promise.allSettled([signup.confirm(), signup.deliver(), signup.confirm()]);
    const ok = all.every((result) => result.status === 'fulfilled') && (await companies(signup)) === 1 && !undone.length && !told.length;
    check(`paid signup: the webhook and the browser at once create one account and undo nothing (${round})`, ok, `${settled(all)}; undone ${undone.length}`);
  }

  const twice = await paidSignup('twice');
  const deliveries = await Promise.allSettled([twice.deliver('evt_probe_' + twice.pendingId), twice.deliver('evt_probe_' + twice.pendingId)]);
  check(
    'paid signup: one event delivered twice at once is one account',
    deliveries.every((result) => result.status === 'fulfilled') && (await companies(twice)) === 1 && !undone.length,
    settled(deliveries),
  );

  // Refused for good: the plan it paid for does not exist.
  const failed = await paidSignup('failed', { planSlug: 'qa-no-such-plan' });
  const failedEvent = `evt_probe_${failed.pendingId}`;
  await failed.deliver(failedEvent);
  check(
    'paid signup: one that cannot have an account has its charge undone, once, and Stripe is not asked to deliver again',
    (await statusOf(failed)) === 'failed' && wasUndoneOnce(failed) && told.length === 1 && (await claimed(failedEvent)),
    `${await statusOf(failed)}; cancelled ${undone.length}; refunded ${refunded.length}; told ${told.length}`,
  );
  await signups.update({ id: failed.pendingId }, { planSlug });
  const retry = await refused(failed.confirm());
  check(
    'paid signup: a failed one stays failed when the browser retries',
    retry !== 'accepted' && (await companies(failed)) === 0 && wasUndoneOnce(failed) && told.length === 1,
    retry,
  );

  // Refused for good while Stripe does not answer: the failure is known, and the money is still held.
  const held = await paidSignup('held', { planSlug: 'qa-no-such-plan' });
  const heldEvent = `evt_probe_${held.pendingId}`;
  stripeAnswers = false;
  const refusedWhileHeld = await refused(held.deliver(heldEvent));
  const notToldYet = (await statusOf(held)) === 'failed' && !(await claimed(heldEvent)) && !told.length;
  stripeAnswers = true;
  await held.deliver(heldEvent);
  check(
    'paid signup: a charge Stripe did not undo is undone when it delivers again, and only then is the customer told',
    refusedWhileHeld !== 'accepted' && notToldYet && wasUndoneOnce(held) && told.length === 1 && (await claimed(heldEvent)),
    `${refusedWhileHeld}; cancelled ${undone.length}; refunded ${refunded.length}; told ${told.length}`,
  );

  // The database fails while the account is being created; Nest swallowed that and Stripe was told all was well.
  const interrupted = await paidSignup('interrupted');
  const interruptedEvent = `evt_probe_${interrupted.pendingId}`;
  const service = registration as unknown as { materializePaidRegistration: unknown };
  service.materializePaidRegistration = () =>
    Promise.reject(new QueryFailedError('INSERT', [], Object.assign(new Error('deadlock detected'), { code: '40P01' })));
  const first = await refused(interrupted.deliver(interruptedEvent));
  const leftPending = (await statusOf(interrupted)) === 'pending' && !(await claimed(interruptedEvent)) && !undone.length;
  delete service.materializePaidRegistration;
  await interrupted.deliver(interruptedEvent);
  check(
    'paid signup: one the database interrupted is left for Stripe to deliver again, and completed then',
    first !== 'accepted' && leftPending && (await companies(interrupted)) === 1 && !undone.length && (await claimed(interruptedEvent)),
    first,
  );

  // `PendingRegistrationCleanupService` deletes a completed signup a day later; Stripe delivers for three.
  const late = await paidSignup('late');
  await late.confirm();
  await signups.delete({ id: late.pendingId });
  await late.deliver();
  check('paid signup: an event delivered days later does not cancel what the customer uses', !undone.length && !told.length, `undone ${undone.length}`);

  const expired = await paidSignup('expired');
  await signups.delete({ id: expired.pendingId });
  await expired.deliver();
  check('paid signup: a payment for a signup that expired is undone, because no account will come of it', wasUndoneOnce(expired));
}
