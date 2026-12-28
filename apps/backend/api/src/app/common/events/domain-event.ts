import { OnEvent, type EventEmitter2 } from '@nestjs/event-emitter';
import type { EntityManager } from 'typeorm';
import type { AfterCommit } from '../../contracts/transactions/after-commit.contract';

/**
 * Something that happened, that one module announces and others react to without either importing
 * the other.
 *
 * ## Why an event is a declared thing and not a word
 *
 * It was a word: `emit('invoice.credit-note-created', { … })` in one module and
 * `@OnEvent('invoice.credit-note-created')` in another, with the shape of what travels written by hand
 * on each side. Nothing compared the two. A credit note was announced without saying whose company it
 * was, and no process started by one ever ran; a sign-in from the other side of the world was announced
 * under a name nobody listened to (FU-05). Declared once with what it carries, the compiler refuses
 * whoever announces it incomplete and whoever listens for something it does not say, and
 * `verify:single-source` refuses an event that nobody announces or nobody hears.
 *
 * ## The rule for who reacts
 *
 * A listener never fails whoever announced: the fact already happened, and what a listener throws is
 * logged and goes nowhere. Work whose failure must stop the announcer, or that the announcer needs the
 * answer of, is not an event: it is a port, or a registry in `contracts/`.
 *
 * It is not an outbox either: a process that dies between the fact and its listeners loses the
 * announcement. What must not be lost goes through the outbox (ADR-0009).
 */
export interface DomainEvent<P extends object> {
  readonly name: string;
  /** What it carries. Only the compiler reads it; both ways, so neither a wider nor a narrower one passes. */
  readonly payload?: (payload: P) => P;
}

/** Declares an event: its name, and what whoever hears it receives. */
export function domainEvent<P extends object>(name: string): DomainEvent<P> {
  return Object.freeze({ name });
}

/** Where events are announced: the application's bus, or a test's list. */
export type EventBus = Pick<EventEmitter2, 'emit'>;

/** Tells whoever listens. Once the fact is durable: inside a transaction, `announceAfterCommit`. */
export function announce<P extends object>(bus: EventBus, event: DomainEvent<P>, payload: NoInfer<P>): void {
  bus.emit(event.name, payload);
}

/**
 * Tells whoever listens once the transaction `manager` writes in has committed, and nobody if it rolls
 * back: a listener reads the fact from the database, on a connection of its own.
 */
export function announceAfterCommit<P extends object>(
  afterCommit: AfterCommit,
  manager: EntityManager,
  bus: EventBus,
  event: DomainEvent<P>,
  payload: NoInfer<P>,
): Promise<void> {
  return afterCommit.runAfterCommit(manager, event.name, async () => announce(bus, event, payload));
}

/** Runs the method each time the event is announced. The method takes what the event carries, or less. */
export function OnDomainEvent<P extends object>(event: DomainEvent<P>) {
  return <Method extends (payload: P) => unknown>(target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<Method>): void => {
    OnEvent(event.name)(target, key, descriptor);
  };
}
