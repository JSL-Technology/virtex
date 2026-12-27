import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { LanguageCode, matchLanguage } from '@virtex/shared/types';
import { hasPermission } from '@virtex/shared/util-auth';
import {
  CompanyMember,
  CompanyRole,
  loadCompanyRoles,
  loadMembers,
  membersWithPermission,
  membersWithRole,
} from '../roles/contracts/member-access.contract';

export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  language: LanguageCode;
}

const DEFAULT_LANGUAGE = 'es' as LanguageCode;

/** How many people a picker is offered at once; it searches for the rest. */
const PICKER_LIMIT = 200;

/**
 * Who exists in the company, from the workflow's point of view: the people and roles a task can be
 * assigned to, and the language each person reads.
 *
 * Who is a member and what they hold here is `roles/contracts`' answer, the same one the session
 * gives; this only puts it in the engine's words. It used to ask the identity tables itself, and
 * counted a role held in ANOTHER company as a permission in this one (FU-31).
 */
@Injectable()
export class WorkflowDirectoryService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async users(organizationId: string, search?: string, ids?: readonly string[]): Promise<DirectoryUser[]> {
    const members = await loadMembers(this.dataSource, organizationId, { search, ids, limit: ids ? undefined : PICKER_LIMIT });
    return members.map(asDirectoryUser);
  }

  /** The company's own roles, with what each holds and how many people hold it. */
  roles(organizationId: string): Promise<CompanyRole[]> {
    return loadCompanyRoles(this.dataSource, organizationId);
  }

  /** Active members holding a role, for notifying everyone a role-assigned task waits on. */
  async usersInRole(organizationId: string, roleId: string): Promise<DirectoryUser[]> {
    return (await membersWithRole(this.dataSource, organizationId, roleId)).map(asDirectoryUser);
  }

  /** Display names for a set of user ids (inbox, timeline). Unknown ids are simply absent. */
  async names(organizationId: string, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
    const unique = [...new Set([...ids].filter((id): id is string => !!id))];
    const users = await this.users(organizationId, undefined, unique);
    return new Map(users.map((user) => [user.id, user.name]));
  }

  async userIdSet(organizationId: string, ids: Iterable<string>): Promise<Set<string>> {
    const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    return new Set((await this.users(organizationId, undefined, unique)).map((user) => user.id));
  }

  async userIdsWithPermission(organizationId: string, permission: string): Promise<string[]> {
    return (await membersWithPermission(this.dataSource, organizationId, permission)).map((member) => member.id);
  }

  /** A member's identity as the services see it: roles and effective permissions in this company. */
  async principal(
    organizationId: string,
    userId: string,
  ): Promise<{ id: string; name: string; roleIds: string[]; permissions: string[] } | null> {
    const [member] = await loadMembers(this.dataSource, organizationId, { ids: [userId] });
    if (!member) return null;
    return { id: member.id, name: asDirectoryUser(member).name, roleIds: member.roleIds, permissions: member.permissions };
  }
}

/** Whether a role may do something, on the matcher the request guard uses (`*`, `module:*`). */
export function roleHolds(role: Pick<CompanyRole, 'permissions'>, permission: string): boolean {
  return hasPermission(role.permissions, [permission]);
}

function asDirectoryUser(member: CompanyMember): DirectoryUser {
  return {
    id: member.id,
    name: `${member.firstName} ${member.lastName}`.trim() || member.email,
    email: member.email,
    language: matchLanguage(member.language) ?? DEFAULT_LANGUAGE,
  };
}

/**
 * Render `{{path}}` placeholders from a context. Values are stringified; objects become JSON;
 * unknown paths render empty. There is no expression language — a placeholder is a path, nothing
 * more — so a template can never execute anything.
 */
export function interpolate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g, (_, path: string) => {
    let current: unknown = context;
    for (const segment of path.split('.')) {
      if (current === null || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, segment)) {
        return '';
      }
      current = (current as Record<string, unknown>)[segment];
    }
    if (current === undefined || current === null) return '';
    return typeof current === 'object' ? JSON.stringify(current) : String(current);
  });
}
