/**
 * Whether an account takes a new entry on a date, decided once (audit 2026-12-21, C-04).
 *
 * The answer used to depend on the door: the entry form's route checked the account's effective
 * dates, the posting path checked whether it was blocked, and nobody checked whether it was active —
 * so an account closed by an accountant went on receiving entries. The server decides with this
 * function wherever an entry is composed, and the client disables with it what the server would
 * refuse, so the form and the answer cannot disagree.
 */
export interface PostableAccountState {
  /** False for a heading: an account that only groups others. */
  isPostable?: boolean;
  isActive?: boolean;
  isBlockedForPosting?: boolean;
  /** First and last day the account is valid, `YYYY-MM-DD`. */
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export type AccountPostingRefusal = 'heading' | 'inactive' | 'blocked' | 'not_yet_effective' | 'expired';

/**
 * Why the account does not take an entry dated `date` (`YYYY-MM-DD`), or null when it does. With no
 * date — an entry to be written later, each time on its own day — only what the account itself refuses.
 */
export function accountPostingRefusal(account: PostableAccountState, date: string | null): AccountPostingRefusal | null {
  if (account.isPostable === false) return 'heading';
  if (account.isActive === false) return 'inactive';
  if (account.isBlockedForPosting === true) return 'blocked';
  if (date === null) return null;
  const day = date.slice(0, 10);
  if (account.effectiveFrom && day < account.effectiveFrom.slice(0, 10)) return 'not_yet_effective';
  if (account.effectiveTo && day > account.effectiveTo.slice(0, 10)) return 'expired';
  return null;
}
