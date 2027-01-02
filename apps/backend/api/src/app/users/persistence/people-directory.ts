import { Injectable } from '@nestjs/common';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Who an address names, and what an email to them needs. Not a `User`: nothing may save it, and
 * nothing else of the person comes with it.
 */
export interface AddressedPerson {
  readonly id: string;
  readonly email: string;
  readonly firstName: string | null;
  readonly preferredLanguage: string | null;
}

/** Whose pending invitation a link is, and the name its screen greets them by. */
export interface InvitationHolder {
  readonly id: string;
  readonly firstName: string | null;
}

/** Whom a company has invited, as its list of invitations sent shows them. */
export interface Invitee {
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
}

/** Who invited a person, as their list of invitations received shows it. */
export interface Inviter {
  readonly firstName: string | null;
  readonly lastName: string | null;
}

/**
 * The reads of `users` that are not a company's own people nor the person's own row, in one place
 * (AUDIT-008, `UserRowSecurity1790201900000`).
 *
 * A company sees its home people and its members; a person, their own row. What lies outside both
 * is reached here, each act through one bounded function that returns only what it needs:
 *
 *   - before anyone is proven, the person an address names (a sign-in, a reset request);
 *   - an address is free, or whom it belongs to, for an invitation or a change of address;
 *   - the holder of an invitation link, and its redemption as them;
 *   - whom a company has invited, and who invited a person.
 */
@Injectable()
export class PeopleDirectory {
  constructor(private readonly db: TenantUnitOfWork) {}

  /**
   * Whom `address` names, exactly as stored (`user_mail_recipient`); null when nobody. One statement
   * for a registered address and an unknown one alike.
   */
  async addressedBy(address: string): Promise<AddressedPerson | null> {
    const [found] = (await this.db.query(
      `SELECT id, email, first_name AS "firstName", preferred_language AS "preferredLanguage" FROM public.user_mail_recipient($1)`,
      [address],
    )) as AddressedPerson[];
    return found ?? null;
  }

  /** Whose pending, unexpired invitation `tokenHash` is (`user_invitation_holder`); null when none. */
  async invitationHolder(tokenHash: string): Promise<InvitationHolder | null> {
    const [found] = (await this.db.query(`SELECT id, first_name AS "firstName" FROM public.user_invitation_holder($1)`, [
      tokenHash,
    ])) as InvitationHolder[];
    return found ?? null;
  }

  /**
   * The claimed person's invitation, spent (`user_invitation_redeem`): the account ACTIVE, its
   * address verified, the token cleared. False when the link is no longer theirs to spend: used,
   * expired, or someone else's. Only inside a unit of work that acts for the person it names.
   */
  async redeemInvitation(tokenHash: string): Promise<boolean> {
    const [result] = (await this.db.query(`SELECT public.user_invitation_redeem($1) AS redeemed`, [tokenHash])) as Array<{
      redeemed: boolean;
    }>;
    return result?.redeemed === true;
  }

  /**
   * Whom the claimed company has invited and not yet heard from, by invitation
   * (`invitation_invitees`). Only inside the company's unit of work.
   */
  async inviteesOf(invitations: readonly string[]): Promise<Map<string, Invitee>> {
    if (invitations.length === 0) return new Map();
    const rows = (await this.db.query(
      `SELECT invitation, email, first_name AS "firstName", last_name AS "lastName" FROM public.invitation_invitees($1::uuid[])`,
      [[...new Set(invitations)]],
    )) as Array<Invitee & { invitation: string }>;
    return new Map(rows.map(({ invitation, ...invitee }) => [invitation, invitee]));
  }

  /**
   * Who invited the claimed person, for the invitations they have not answered
   * (`invitation_inviters`). Only inside the person's unit of work.
   */
  async invitersOf(invitations: readonly string[]): Promise<Map<string, Inviter>> {
    if (invitations.length === 0) return new Map();
    const rows = (await this.db.query(
      `SELECT invitation, first_name AS "firstName", last_name AS "lastName" FROM public.invitation_inviters($1::uuid[])`,
      [[...new Set(invitations)]],
    )) as Array<Inviter & { invitation: string }>;
    return new Map(rows.map(({ invitation, ...inviter }) => [invitation, inviter]));
  }
}
