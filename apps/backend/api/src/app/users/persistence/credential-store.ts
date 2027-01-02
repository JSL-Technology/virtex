import { Injectable } from '@nestjs/common';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import type { AddressedPerson } from './people-directory';

/** What a password sign-in compares, before anything is proven. */
export interface SignInCredential {
  readonly passwordHash: string | null;
  readonly lockoutUntil: Date | null;
}

/**
 * Whom an address names, and what its sign-in compares — not their row, nor their credentials row.
 * Their id, address, first name and language (what the lockout email needs) and nothing else: their
 * status, second factor, token version, roles and companies are read only once the password is
 * proven, as the person (`UsersService.findUserByIdForAuth`).
 */
export type SignInCandidate = AddressedPerson & { readonly credential: SignInCredential | null };

/** The failed-attempt budget a caller spends: its size and how long the lockout lasts. */
export interface AttemptBudget {
  readonly maxAttempts: number;
  readonly lockoutSeconds: number;
}

/**
 * The writes to a person's credentials (`user_security`) that are not their own request, in one
 * place (AUDIT-008, `UserSecurityRowSecurity1790201800000`).
 *
 * A person's row is theirs: their principal is read as them, and what a signed-in person does to
 * their own credentials is a request of theirs. Before anyone is authenticated — a sign-in that has
 * not proven its password, a link from an email — each act is one bounded function, which reads
 * and writes only what that act needs. Once something has proven who the person is (a reset link,
 * a redeemed invitation, a first factor), what follows is done as them.
 *
 * Every hash handed in here is the SHA-256 of a 256-bit random token, as hex: the functions refuse
 * anything else.
 */
@Injectable()
export class CredentialStore {
  constructor(private readonly db: TenantUnitOfWork) {}

  /**
   * One failed authentication attempt of `userId` counted, and the lockout engaged once the budget
   * is spent, in one statement (`user_sign_in_failed`). `lockedNow` is true only for the attempt
   * that engaged it: the ones made while it was on are the same lockout continuing.
   */
  async countFailedAttempt(userId: string, budget: AttemptBudget): Promise<{ lockedNow: boolean; lockedUntil: Date | null }> {
    const [counted] = (await this.db.query(`SELECT * FROM user_sign_in_failed($1, $2, $3)`, [
      userId,
      budget.maxAttempts,
      budget.lockoutSeconds,
    ])) as Array<{ attempts: number; locked_until: Date | null; already_locked: boolean }>;
    if (!counted) return { lockedNow: false, lockedUntil: null };
    const lockedUntil = counted.locked_until ? new Date(counted.locked_until) : null;
    return { lockedNow: !counted.already_locked && !!lockedUntil && lockedUntil > new Date(), lockedUntil };
  }

  /**
   * The hash of an unlock link written for `userId`, valid `ttlSeconds` — only while the account is
   * locked (`user_unlock_link_issue`). When the lockout ends; null when it is not on, and nothing
   * was written.
   */
  async issueUnlockLink(userId: string, tokenHash: string, ttlSeconds: number): Promise<Date | null> {
    const [{ ends }] = (await this.db.query(`SELECT user_unlock_link_issue($1, $2, $3) AS ends`, [userId, tokenHash, ttlSeconds])) as Array<{
      ends: Date | null;
    }>;
    return ends ? new Date(ends) : null;
  }

  /** The lockout, the budget and the link cleared for the unexpired unlock link whose hash this is; whose. */
  async redeemUnlockLink(tokenHash: string): Promise<string | null> {
    const [{ unlocked }] = (await this.db.query(`SELECT user_unlock_link_redeem($1) AS unlocked`, [tokenHash])) as Array<{
      unlocked: string | null;
    }>;
    return unlocked;
  }

  /**
   * The hash of a reset link written for `userId`, valid `ttlSeconds` (`user_password_reset_issue`).
   * In a company's request, only for a person whose home that company is: the database refuses
   * the others. False when the person has no credentials row.
   */
  async issuePasswordReset(userId: string, tokenHash: string, ttlSeconds: number): Promise<boolean> {
    const [{ issued }] = (await this.db.query(`SELECT user_password_reset_issue($1, $2, $3) AS issued`, [userId, tokenHash, ttlSeconds])) as Array<{
      issued: boolean;
    }>;
    return issued;
  }

  /** Whose unexpired reset link this is (`user_password_reset_holder`). */
  async passwordResetHolder(tokenHash: string): Promise<string | null> {
    const [{ holder }] = (await this.db.query(`SELECT user_password_reset_holder($1) AS holder`, [tokenHash])) as Array<{
      holder: string | null;
    }>;
    return holder;
  }

  /**
   * As `userId`, whom the link proved: the new hash written and the link spent in one statement,
   * and every token of theirs invalidated. False when the link was spent meanwhile, or lapsed: of
   * two resets with one link, exactly one writes.
   */
  async resetPassword(userId: string, tokenHash: string, passwordHash: string): Promise<boolean> {
    const [, written] = (await this.db.withinPerson(userId, () =>
      this.db.query(
        `UPDATE "user_security"
            SET "password_hash" = $2, "password_reset_token" = NULL, "password_reset_expires" = NULL,
                "token_version" = "token_version" + 1
          WHERE "user_id" = $1 AND "password_reset_token" = $3 AND "password_reset_expires" > now()`,
        [userId, passwordHash, tokenHash],
      ),
    )) as [unknown, number];
    return written === 1;
  }

  /**
   * As `userId`, who just proved the password `currentHash` verifies: the same password under the
   * current parameters. Only if the stored hash is still that one, so a concurrent change of
   * password is never overwritten by the hash of the old one.
   */
  async upgradePasswordHash(userId: string, currentHash: string, upgradedHash: string): Promise<boolean> {
    const [, written] = (await this.db.withinPerson(userId, () =>
      this.db.query(`UPDATE "user_security" SET "password_hash" = $2 WHERE "user_id" = $1 AND "password_hash" = $3`, [
        userId,
        upgradedHash,
        currentHash,
      ]),
    )) as [unknown, number];
    return written === 1;
  }

  /**
   * As `userId`, whose invitation was just redeemed: the password they chose. Their row exists:
   * the database creates it with the person (`users_open_credential`).
   */
  async setPassword(userId: string, passwordHash: string): Promise<void> {
    const [, written] = (await this.db.withinPerson(userId, () =>
      this.db.query(`UPDATE "user_security" SET "password_hash" = $2 WHERE "user_id" = $1`, [userId, passwordHash]),
    )) as [unknown, number];
    if (written !== 1) {
      throw new Error(`The credentials of ${userId} were not found: every person has a row (users_open_credential).`);
    }
  }
}
