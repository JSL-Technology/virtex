import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import {
  ACCOUNT_ROLE_SETTING,
  AccountDeterminationGateway,
  AccountDeterminationRegistry,
  PostingAccount,
  RolelessAccountSetting,
} from '../../contracts/accounting/account-determination.contract';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { AccountDefaults } from '../entities/account-defaults.entity';
import { Account } from '../entities/account.entity';

/**
 * The chart's answer to "which account is the receivable?" for every subledger (ARQ-02): the
 * settings column a person may have re-pointed, else the account the chart tags with the role.
 * The rule and its reasons are on `account-determination.contract.ts`.
 */
@Injectable()
export class AccountDeterminationService implements AccountDeterminationGateway, OnModuleInit {
  constructor(private readonly registry: AccountDeterminationRegistry) {}

  onModuleInit(): void {
    this.registry.provide(this);
  }

  async accountFor(manager: EntityManager, organizationId: string, role: AccountRole): Promise<string | null> {
    return (await this.accountsFor(manager, organizationId, [role]))[role];
  }

  accountsFor<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>> {
    return determineAccounts(manager, organizationId, roles);
  }

  async account(manager: EntityManager, organizationId: string, accountId: string): Promise<PostingAccount | null> {
    const account = await manager.findOne(Account, {
      where: { id: accountId, organizationId },
      select: ACCOUNT_FIELDS,
    });
    return account ? postingAccount(account) : null;
  }

  async configuredAccount(manager: EntityManager, organizationId: string, setting: RolelessAccountSetting): Promise<string | null> {
    const row = await manager.findOne(AccountDefaults, { where: { organizationId }, select: ['organizationId', setting] });
    return row?.[setting] ?? null;
  }

  async accounts(manager: EntityManager, organizationId: string, accountIds: readonly string[]): Promise<PostingAccount[]> {
    if (accountIds.length === 0) return [];
    const rows = await manager.find(Account, {
      where: { id: In([...new Set(accountIds)]), organizationId },
      select: ACCOUNT_FIELDS,
    });
    return rows.map(postingAccount);
  }

  async taggedAccounts<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>> {
    const out = {} as Record<R, string | null>;
    if (roles.length === 0) return out;
    const tagged = await manager.find(Account, {
      where: { organizationId, systemRole: In([...roles]) },
      select: ['id', 'systemRole'],
    });
    const byRole = new Map(tagged.map((account) => [account.systemRole, account.id]));
    for (const role of roles) out[role] = byRole.get(role) ?? null;
    return out;
  }
}

const ACCOUNT_FIELDS: (keyof Account)[] = ['id', 'code', 'name', 'isActive', 'isPostable', 'systemRole', 'type'];

function postingAccount(account: Account): PostingAccount {
  return {
    id: account.id,
    code: account.code,
    name: account.name,
    isActive: account.isActive,
    isPostable: account.isPostable,
    systemRole: account.systemRole,
    type: account.type as PostingAccount['type'],
  };
}

/**
 * The rule itself, for accounting's own services that hold no registry: the settings column a person
 * may have re-pointed, else the account the chart tags with the role, else `null`.
 */
export async function determineAccounts<R extends AccountRole>(
  manager: EntityManager,
  organizationId: string,
  roles: readonly R[],
): Promise<Record<R, string | null>> {
  const out = {} as Record<R, string | null>;
  if (roles.length === 0) return out;

  const columns = roles
    .map((role) => (ACCOUNT_ROLE_SETTING as Partial<Record<AccountRole, string>>)[role])
    .filter((column): column is string => column !== undefined);
  // The company's default accounts, from the chart's own table (ARQ-03): only the columns asked for.
  const settings: Partial<Record<string, string | null>> = columns.length
    ? (((await manager.findOne(AccountDefaults, {
        where: { organizationId },
        select: ['organizationId', ...columns] as (keyof AccountDefaults)[],
      })) ?? {}) as unknown as Partial<Record<string, string | null>>)
    : {};

  const unresolved: R[] = [];
  for (const role of roles) {
    const column = (ACCOUNT_ROLE_SETTING as Partial<Record<AccountRole, string>>)[role];
    const configured = column ? settings[column] : undefined;
    if (typeof configured === 'string' && configured.length > 0) out[role] = configured;
    else unresolved.push(role);
  }

  if (unresolved.length) {
    // One account per role per company (`UQ_accounts_org_system_role`), so this is a lookup, not a choice.
    const tagged = await manager.find(Account, {
      where: { organizationId, systemRole: In(unresolved) },
      select: ['id', 'systemRole'],
    });
    const byRole = new Map(tagged.map((account) => [account.systemRole, account.id]));
    for (const role of unresolved) out[role] = byRole.get(role) ?? null;
  }
  return out;
}
