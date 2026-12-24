import { FindOperator, In } from 'typeorm';

/**
 * Who is looking, and how far they reach: from the authenticated principal, never from the request.
 *
 * What a screen that gathers several documents needs to filter them the way each one's own list
 * does: by permission and by branch. `loadViewer` (organizations' contract) builds it.
 */
export interface Viewer {
  readonly organizationId: string;
  readonly userId: string;
  readonly permissions: readonly string[];
  /** The person's branches; null means all of them. */
  readonly branches: readonly string[] | null;
}

/**
 * The branch filter for a `find`, for documents issued from a branch.
 *
 * A document with no branch is visible only to who has every branch, as in the lists
 * (`applyBranchScope`).
 */
export function withinBranches(viewer: Viewer): { branchId?: FindOperator<string> } {
  return viewer.branches ? { branchId: In([...viewer.branches]) } : {};
}
