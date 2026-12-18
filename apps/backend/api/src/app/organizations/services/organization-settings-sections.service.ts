import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BadRequestError, NotFoundError } from '../../i18n/localized.exception';
import {
  DomainSettingsRegistry,
  DomainSettingsStore,
  ExpectedAccountType,
} from '../../contracts/settings/domain-settings.contract';
import {
  AccountDeterminationRegistry,
  AccountRoleSetting,
  PostingAccount,
  ROLE_OF_ACCOUNT_SETTING,
} from '../../contracts/accounting/account-determination.contract';
import { LedgerPostingRegistry } from '../../contracts/ledger-posting/ledger-posting.contract';
import { OrgSettingsService } from './org-settings.service';
import { SETTINGS_SECTIONS, SettingsSectionId, isSettingsSection } from './settings-sections';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** An account as a settings screen shows it: enough to name it, never its balance. */
export interface SettingsAccountRef {
  id: string;
  code: string;
  name: Record<string, string> | string;
  type: string;
}

export interface SettingsSectionView {
  section: SettingsSectionId;
  accounts: Record<string, SettingsAccountRef | null>;
  /** The type each account field expects, so the picker can offer only those (null: any). */
  expectedTypes: Record<string, string | null>;
  fields: Record<string, unknown>;
  /** Currencies only: the books' currency, and whether it can still change. */
  baseCurrency?: { code: string; locked: boolean };
  /** For each account field, the account its chart role points at — what «default» is. */
  defaultAccounts: Record<string, SettingsAccountRef | null>;
  /** For each policy field, the value a new company starts with. */
  defaultFields: Record<string, unknown>;
}

export interface SettingsSectionPatch {
  accounts?: Record<string, string | null>;
  fields?: Record<string, unknown>;
  baseCurrency?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read and change one section of «Configuración» (QA M-09; ARQ-03, ADR-0038).
 *
 * The screen groups fields by what a person looks for; each field is stored by the domain that
 * owns it. This service holds no field of its own: it asks the {@link DomainSettingsRegistry} which
 * store owns each field, checks every value with that store's rule, checks an account against the
 * chart through the account-determination contract, and writes every store of the patch in ONE
 * transaction — so a section saves entirely or not at all, however many domains it spans.
 */
@Injectable()
export class OrganizationSettingsSectionsService implements OnApplicationBootstrap {
  constructor(
    private readonly registry: DomainSettingsRegistry,
    private readonly accounts: AccountDeterminationRegistry,
    private readonly ledger: LedgerPostingRegistry,
    private readonly settings: OrgSettingsService,
    private readonly db: TenantUnitOfWork,
  ) {}

  /**
   * Every field a section names has an owner, and an account field is owned as an account: a
   * section pointing at a field no loaded module declares fails the boot, not a person's save.
   */
  onApplicationBootstrap(): void {
    for (const [section, definition] of Object.entries(SETTINGS_SECTIONS)) {
      for (const field of definition.accounts) {
        if (!(field in this.registry.requireStoreOf(field).accounts)) {
          throw new Error(`Settings section "${section}" shows "${field}" as an account, and its owner does not.`);
        }
      }
      for (const field of definition.fields) {
        if (!(field in this.registry.requireStoreOf(field).fields)) {
          throw new Error(`Settings section "${section}" shows "${field}" as a policy, and its owner does not.`);
        }
      }
    }
  }

  async get(sectionId: string, organizationId: string): Promise<SettingsSectionView> {
    return this.view(this.section(sectionId), organizationId, this.db.manager);
  }

  async update(sectionId: string, organizationId: string, patch: SettingsSectionPatch): Promise<SettingsSectionView> {
    const section = this.section(sectionId);
    const definition = SETTINGS_SECTIONS[section];
    const accountFields = new Set<string>(definition.accounts);
    const policyFields = new Set<string>(definition.fields);

    return this.db.transaction(async (manager) => {
      const changes = new Map<DomainSettingsStore, Record<string, unknown>>();
      const stage = (field: string, value: unknown) => {
        const store = this.registry.requireStoreOf(field);
        changes.set(store, { ...(changes.get(store) ?? {}), [field]: value });
      };

      // Accounts: each must belong to this tenant, take postings, and be of the type its field needs.
      const requested = Object.entries(patch.accounts ?? {});
      for (const [field, id] of requested) {
        if (!accountFields.has(field)) throw new BadRequestError('organizations.settings.unknown_field', { field, section });
        if (id !== null && (typeof id !== 'string' || !UUID.test(id))) {
          throw new BadRequestError('organizations.settings.account_not_usable', { field });
        }
      }
      const ids = requested.map(([, id]) => id).filter((id): id is string => !!id);
      const found = new Map(
        (await this.accounts.accounts(manager, organizationId, ids))
          .filter((account) => account.isActive && account.isPostable)
          .map((account) => [account.id, account]),
      );
      for (const [field, id] of requested) {
        if (id === null) {
          stage(field, null);
          continue;
        }
        const account = found.get(id);
        if (!account) throw new BadRequestError('organizations.settings.account_not_usable', { field });
        const expected = this.expectedType(field);
        if (expected && account.type !== expected) {
          throw new BadRequestError('organizations.settings.account_wrong_type', {
            field,
            code: account.code,
            expected,
            actual: account.type,
          });
        }
        stage(field, id);
      }

      // Policies: each with the rule of the domain that owns it.
      for (const [field, value] of Object.entries(patch.fields ?? {})) {
        if (!policyFields.has(field)) throw new BadRequestError('organizations.settings.unknown_field', { field, section });
        const rule = this.registry.requireStoreOf(field).fields[field];
        if (!rule) throw new BadRequestError('organizations.settings.unknown_field', { field, section });
        const verdict = rule.validate(value);
        if (!verdict.ok) throw new BadRequestError(verdict.key, { field, ...(verdict.params ?? {}) });
        stage(field, verdict.value);
      }

      // The books' currency — the organization's own — only before there are books: every posted
      // amount is in it.
      if (patch.baseCurrency !== undefined) {
        if (section !== 'currencies') throw new BadRequestError('organizations.settings.unknown_field', { field: 'baseCurrency', section });
        const code = String(patch.baseCurrency).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(code)) throw new BadRequestError('organizations.settings.currency_code');
        const current = await this.settings.requireForOrg(organizationId, manager);
        if (code !== current.baseCurrency) {
          if (await this.ledger.hasEntries(manager, organizationId)) {
            throw new BadRequestError('organizations.settings.base_currency_locked');
          }
          await this.settings.update(organizationId, { baseCurrency: code }, manager);
        }
      }

      for (const [store, values] of changes) await store.write(manager, organizationId, values);
      return this.view(section, organizationId, manager);
    });
  }

  private async view(section: SettingsSectionId, organizationId: string, manager: EntityManager): Promise<SettingsSectionView> {
    const definition = SETTINGS_SECTIONS[section];
    const current = await this.current(manager, organizationId, [...definition.accounts, ...definition.fields]);

    const ids = definition.accounts.map((field) => current[field]).filter((id): id is string => typeof id === 'string');
    const found = new Map((await this.accounts.accounts(manager, organizationId, ids)).map((account) => [account.id, account]));

    const accounts: Record<string, SettingsAccountRef | null> = {};
    const expectedTypes: Record<string, string | null> = {};
    for (const field of definition.accounts) {
      const id = current[field];
      accounts[field] = typeof id === 'string' ? ref(found.get(id)) : null;
      expectedTypes[field] = this.expectedType(field);
    }
    const fields: Record<string, unknown> = {};
    const defaultFields: Record<string, unknown> = {};
    for (const field of definition.fields) {
      fields[field] = current[field] ?? null;
      defaultFields[field] = this.registry.requireStoreOf(field).defaults()[field] ?? null;
    }

    const settings = section === 'currencies' ? await this.settings.requireForOrg(organizationId, manager) : null;
    return {
      section,
      accounts,
      expectedTypes,
      fields,
      defaultAccounts: await this.defaultAccounts(manager, organizationId, definition.accounts),
      defaultFields,
      ...(settings
        ? { baseCurrency: { code: settings.baseCurrency, locked: await this.ledger.hasEntries(manager, organizationId) } }
        : {}),
    };
  }

  /** The values on file for these fields, one read per owning store. */
  private async current(manager: EntityManager, organizationId: string, fields: readonly string[]): Promise<Record<string, unknown>> {
    const stores = new Set(fields.map((field) => this.registry.requireStoreOf(field)));
    const out: Record<string, unknown> = {};
    for (const store of stores) Object.assign(out, await store.read(manager, organizationId));
    return out;
  }

  private expectedType(field: string): ExpectedAccountType {
    return this.registry.requireStoreOf(field).accounts[field] ?? null;
  }

  /** The account each field's chart role points at (null when the field has no role, or the chart lacks it). */
  private async defaultAccounts(
    manager: EntityManager,
    organizationId: string,
    fields: readonly string[],
  ): Promise<Record<string, SettingsAccountRef | null>> {
    const roleOf = (field: string) => ROLE_OF_ACCOUNT_SETTING[field as AccountRoleSetting];
    const roles = fields.map(roleOf).filter((role): role is NonNullable<typeof role> => Boolean(role));
    const tagged = await this.accounts.taggedAccounts(manager, organizationId, roles);
    const ids = Object.values(tagged).filter((id): id is string => !!id);
    const found = new Map((await this.accounts.accounts(manager, organizationId, ids)).map((account) => [account.id, account]));
    const out: Record<string, SettingsAccountRef | null> = {};
    for (const field of fields) {
      const role = roleOf(field);
      const id = role ? tagged[role] : null;
      out[field] = id ? ref(found.get(id)) : null;
    }
    return out;
  }

  private section(id: string): SettingsSectionId {
    if (!isSettingsSection(id)) throw new NotFoundError('organizations.settings.unknown_section', { section: id });
    return id;
  }
}

function ref(account: PostingAccount | undefined): SettingsAccountRef | null {
  return account ? { id: account.id, code: account.code, name: { ...account.name }, type: account.type } : null;
}
