import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { VerificationType } from '../entities/verification-code.entity';

/**
 * Whose code: the person the connection acts for (their email or phone confirmation, the second
 * factor of their sign-in), or an address or phone that nobody holds yet (the sign-up).
 */
export type CodeOwner = { readonly person: string } | { readonly target: string };

/** A code still open to be tried: its hash, where it was sent, and what it carries. */
export interface OpenCode {
  readonly hash: string;
  readonly target: string | null;
  readonly payload: string | null;
}

/** One counted attempt at the owner's code of a kind. */
export type CodeAttempt =
  | { readonly state: 'missing' }
  | { readonly state: 'expired' }
  | { readonly state: 'exhausted' }
  | { readonly state: 'open'; readonly codes: readonly OpenCode[] };

/** What became of a typed code. `wrong-target`: the code was sent somewhere else. */
export type CodeRedemption = 'valid' | 'invalid' | 'wrong-target' | Exclude<CodeAttempt['state'], 'open'>;

interface AttemptRow {
  code_hash: string;
  code_target: string | null;
  code_payload: string | null;
  code_attempts: number;
  code_expires_at: Date;
}

/**
 * The one way the application reaches `verification_codes` (`VerificationCodeRowSecurity1790201400000`).
 *
 * The table has no policy for the application: every access goes through the database's functions,
 * which reach exactly one owner's codes of one kind. A person's codes are reached as that person, in
 * their unit of work, and the functions refuse if none is claimed. An attempt is counted by the
 * database in a single UPDATE, so the limit holds under any number of concurrent attempts: it used
 * to be counted in memory, and 30 concurrent guesses against a limit of 5 were all evaluated.
 *
 * The limit and the expiry are decided here, and only here; the three places that checked them
 * before each had their own copy.
 */
@Injectable()
export class VerificationCodeStore {
  /** Attempts a code allows, the one that matches included. */
  static readonly MAX_ATTEMPTS = 5;

  constructor(private readonly db: TenantUnitOfWork) {}

  /** Replaces the owner's code of this kind. Concurrent sends leave exactly one. */
  issue(
    kind: VerificationType,
    owner: CodeOwner,
    hash: string,
    details: { readonly expiresAt: Date; readonly target?: string | null; readonly payload?: string | null },
  ): Promise<void> {
    const target = 'target' in owner ? owner.target : (details.target ?? null);
    return this.as(owner, async () => {
      await this.db.query(`SELECT verification_code_issue($1, $2, $3, $4, $5, $6)`, [
        kind,
        'person' in owner,
        target,
        hash,
        details.payload ?? null,
        details.expiresAt,
      ]);
    });
  }

  /**
   * Counts one attempt at the owner's code of this kind and says whether it may still be tried. A
   * code that has expired or run out of attempts is removed here, so it is never tried again.
   */
  attempt(kind: VerificationType, owner: CodeOwner): Promise<CodeAttempt> {
    return this.as(owner, async () => {
      const rows: AttemptRow[] = await this.db.query(`SELECT * FROM verification_code_attempt($1, $2, $3)`, this.ownerParameters(kind, owner));
      if (rows.length === 0) return { state: 'missing' };
      const now = Date.now();
      const open = rows.filter(
        (row) => new Date(row.code_expires_at).getTime() >= now && row.code_attempts <= VerificationCodeStore.MAX_ATTEMPTS,
      );
      if (open.length > 0) {
        return {
          state: 'open',
          codes: open.map((row) => ({ hash: row.code_hash, target: row.code_target, payload: row.code_payload })),
        };
      }
      await this.discardWithin(kind, owner);
      return rows.every((row) => new Date(row.code_expires_at).getTime() < now) ? { state: 'expired' } : { state: 'exhausted' };
    });
  }

  /**
   * Checks a typed code: counts the attempt and, if it matches, spends it. With `sentTo`, only a code
   * sent to that address or phone counts.
   */
  redeem(kind: VerificationType, owner: CodeOwner, code: string, options: { readonly sentTo?: string } = {}): Promise<CodeRedemption> {
    return this.as(owner, async () => {
      const attempt = await this.attempt(kind, owner);
      if (attempt.state !== 'open') return attempt.state;
      const candidates =
        options.sentTo === undefined ? attempt.codes : attempt.codes.filter((open) => !open.target || open.target === options.sentTo);
      if (candidates.length === 0) return 'wrong-target';
      for (const candidate of candidates) {
        if (await argon2.verify(candidate.hash, code)) {
          await this.discardWithin(kind, owner);
          return 'valid';
        }
      }
      return 'invalid';
    });
  }

  /** Removes the owner's codes of this kind: once spent, or when they no longer serve. */
  discard(kind: VerificationType, owner: CodeOwner): Promise<void> {
    return this.as(owner, () => this.discardWithin(kind, owner));
  }

  /** Removes the codes that expired more than an hour ago, of anyone. How many. */
  async purgeExpired(): Promise<number> {
    const [{ removed }] = await this.db.query(`SELECT verification_codes_purge_expired() AS removed`);
    return Number(removed);
  }

  private async discardWithin(kind: VerificationType, owner: CodeOwner): Promise<void> {
    await this.db.query(`SELECT verification_code_discard($1, $2, $3)`, this.ownerParameters(kind, owner));
  }

  private ownerParameters(kind: VerificationType, owner: CodeOwner): [VerificationType, boolean, string | null] {
    return 'person' in owner ? [kind, true, null] : [kind, false, owner.target];
  }

  /** A person's codes, as that person; an unclaimed address's, in whatever unit is open. */
  private as<T>(owner: CodeOwner, work: () => Promise<T>): Promise<T> {
    return 'person' in owner ? this.db.withinPerson(owner.person, work) : work();
  }
}
