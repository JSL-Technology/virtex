import type { PlatformPermission } from '../../security/platform-permissions';
import type { Permission } from '../../shared/permissions';

/** What a notice says, by catalogue key, and the screen it leads to. */
interface Notice {
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly link: string;
  /** Also by e-mail: what cannot wait until somebody opens the product. */
  readonly byEmail?: boolean;
  /** Who caused it, and so does not have to be told. */
  readonly actorUserId?: string | null;
}

/**
 * Something the platform's own team has to know or decide, told to whoever holds a platform right.
 * Emitted by the module it happened in, which owns the words; delivered by `notifications`.
 */
export const PLATFORM_NOTICE = 'notices.platform';

export interface PlatformNotice extends Notice {
  readonly permission: PlatformPermission;
}

/** Something a company has to know or decide, told to its members who hold a permission there. */
export const COMPANY_NOTICE = 'notices.company';

export interface CompanyNotice extends Notice {
  readonly organizationId: string;
  readonly permission: Permission;
}

/** The same to one person: whoever asked, whoever was asked. */
export const PERSONAL_NOTICE = 'notices.person';

export interface PersonalNotice extends Notice {
  readonly userId: string;
  /** The company it is about, or null when it is about the platform. */
  readonly organizationId: string | null;
}
