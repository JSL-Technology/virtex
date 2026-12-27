import type { EntityManager } from 'typeorm';
import { loadMembers } from '../roles/contracts/member-access.contract';

/** Shown where the decision would be: the reason is known before pressing, not after (auditoría V-06). */
export const OWN_REQUEST_KEY = 'approvals.blocked.own_request';

/**
 * Whether a person may not approve this document because it is their own.
 *
 * The approval exists so that a second person agrees to spend the money (QA M-08, A-11), so whoever
 * raised the document cannot be the one who approves it. A company of one has nobody else to ask, and
 * there the rule does not apply.
 *
 * The one place that decides it. Orders, requisitions, agreements and the approvals inbox each asked
 * the database on their own, and the document's screen asked nobody: it offered «Aprobar» to the
 * person the server was going to refuse.
 */
export async function isOwnToApprove(
  manager: Pick<EntityManager, 'query'>,
  organizationId: string,
  authorUserId: string | null | undefined,
  actorUserId: string,
): Promise<boolean> {
  if (!authorUserId || authorUserId !== actorUserId) return false;
  return !(await isAloneInCompany(manager, organizationId, actorUserId));
}

/**
 * Whether nobody else works in the company today. A suspended member does not count: they could not
 * approve it either, and the document would wait for ever.
 */
export async function isAloneInCompany(
  manager: Pick<EntityManager, 'query'>,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  return (await loadMembers(manager, organizationId, { except: userId, limit: 1 })).length === 0;
}

/** A document as one person sees it: with the reason they cannot approve it, when there is one. */
export type ForApproval<T> = T & { approvalBlockedKey: string | null };
