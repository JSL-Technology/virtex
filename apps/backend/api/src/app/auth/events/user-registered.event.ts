import type { User } from '../../users/entities/user.entity/user.entity';
import { domainEvent } from '../../common/events/domain-event';

/** A company has just been registered, and is in the database. */
export interface UserRegisteredEvent {
  organizationId: string;
  organizationName: string;
  person: Pick<User, 'email' | 'firstName' | 'preferredLanguage'>;
  /**
   * Whether this signup created a NEW person, or an existing customer added a second company.
   *
   * The two deserve different mail: the first is a welcome, the second is `organization-added`.
   * Without this a returning customer registering their third company gets welcomed to a product
   * they have used for a year.
   */
  isNewIdentity: boolean;
}
export const USER_REGISTERED = domainEvent<UserRegisteredEvent>('user.registered');
