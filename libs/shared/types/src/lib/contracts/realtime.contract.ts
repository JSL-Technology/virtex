import type { NoticeView } from './notice.contract';

/** Why an administrator ended somebody's sessions, for the window that closes to say it in its own words. */
export const FORCED_SIGN_OUT_CAUSES = ['closed_by_administrator', 'blocked_by_administrator'] as const;
export type ForcedSignOutCause = (typeof FORCED_SIGN_OUT_CAUSES)[number];

/** Somebody of the company opened their first window, or closed the last one. */
export interface MemberPresence {
  userId: string;
  isOnline: boolean;
}

/** Who of the company has a window open right now (`GET /users/presence`). */
export interface ConnectedMembers {
  connected: string[];
}

/** How a queued job goes. */
interface JobProgress {
  jobId?: string;
  status?: string;
  progress?: number;
  messageKey: string;
  messageParams?: Record<string, unknown>;
}

/**
 * What the server tells an open window without being asked, by name.
 *
 * The one statement of the channel: the gateway sends nothing that is not here, and a window can
 * listen to nothing else. Each end used to write the name and the shape by hand.
 */
export interface ServerMessages {
  /** An administrator ended this session; the window says why and leaves. */
  'force-logout': { cause: ForcedSignOutCause };
  /** A new notice for the bell. */
  new_notification: NoticeView;
  'user-status-update': MemberPresence;
  /** Accounting's own: sent while accounts are merged and a journal is imported. No window listens yet. */
  'job-status': JobProgress;
  'import-progress': { batchId: string; progress: number; processed: number; total: number };
  'import-complete': { batchId: string; status: 'SUCCESS' | 'FAILED'; messageKey?: string; createdEntriesCount?: number };
}
export type ServerMessage = keyof ServerMessages;
