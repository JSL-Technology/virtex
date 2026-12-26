import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Each domain owns its own settings (ARQ-03, ADR-0040).
 *
 * The company's configuration used to be one row of `organization_settings`, a table of Identity
 * that held forty default accounts, the purchasing tolerances, the budget control, the collection
 * reminders, the fiscal emission mode and the MFA requirement side by side. Every one of those
 * domains depended on Identity to read its own policy, and a migration of any of them touched the
 * same central table.
 *
 * Now each domain keeps a table of its own (`procurement_settings`, `budget_settings`…) and
 * describes it here as a {@link DomainSettingsStore}: which fields it holds, the rule each value
 * must satisfy, and how to read and write them. The «Configuración» screen groups fields by what a
 * person looks for, not by table; `organizations` resolves each field to the store that owns it
 * through the {@link DomainSettingsRegistry} and never learns the table.
 *
 * Nothing here holds data or writes: the stores do, inside their own module.
 */

/** The verdict of a field's rule: the value to store, or the catalogue key explaining a refusal. */
export type FieldVerdict<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly key: string; readonly params?: Record<string, unknown> };

/** How a policy value is accepted: one rule per field, run before anything is written. */
export interface SettingsFieldRule<T = unknown> {
  validate(value: unknown): FieldVerdict<T>;
}

/** The account type a default-account field must have; `null` when either side is legitimate. */
export type ExpectedAccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE' | null;

/** One domain's settings: its fields, their rules and their storage. */
export interface DomainSettingsStore {
  /** The module that owns the table — the folder name, as the boundary gate knows it. */
  readonly owner: string;
  /** Policy fields, each with the rule its value must satisfy. */
  readonly fields: Readonly<Record<string, SettingsFieldRule>>;
  /**
   * Fields that point at an account of the chart, and the type each must have. A store holds
   * either kind; the screen checks an account against the chart before handing it over.
   */
  readonly accounts: Readonly<Record<string, ExpectedAccountType>>;
  /** The values on file, every field of the store; a company with no row reads the defaults. */
  read(manager: EntityManager, organizationId: string): Promise<Record<string, unknown>>;
  /** What a new company starts with: the column defaults the schema declares. */
  defaults(): Record<string, unknown>;
  /**
   * Give the company its row, with those defaults, unless it has one; a row already on file is left
   * as it is. Provisioning calls it once for every store ({@link DomainSettingsRegistry.openAll}),
   * so a provisioned company has each domain's row: a reader that tells «not written» from «the
   * default» (the returns engine, reading the fiscal emission mode) reads the default, and the trail
   * of a person's first change records a change, not a creation.
   */
  open(manager: EntityManager, organizationId: string): Promise<void>;
  /** Write these fields (already validated) and leave the others as they are. */
  write(manager: EntityManager, organizationId: string, changes: Record<string, unknown>): Promise<void>;
}

@Injectable()
export class DomainSettingsRegistry {
  private readonly stores: DomainSettingsStore[] = [];
  private readonly byField = new Map<string, DomainSettingsStore>();

  /**
   * A field belongs to exactly one store: two owners of «the receivable account» would be the
   * god table again, with the disagreement moved to runtime.
   */
  register(store: DomainSettingsStore): void {
    for (const field of [...Object.keys(store.fields), ...Object.keys(store.accounts)]) {
      const current = this.byField.get(field);
      if (current && current !== store) {
        throw new Error(`Settings field "${field}" is owned by both ${current.owner} and ${store.owner}.`);
      }
      this.byField.set(field, store);
    }
    if (!this.stores.includes(store)) this.stores.push(store);
  }

  /** The store that owns `field`, or `null` when no loaded module declares it. */
  storeOf(field: string): DomainSettingsStore | null {
    return this.byField.get(field) ?? null;
  }

  /** The owning store, or a wiring error: a section naming a field nobody owns cannot be served. */
  requireStoreOf(field: string): DomainSettingsStore {
    const store = this.storeOf(field);
    if (!store) throw new Error(`No loaded module owns the settings field "${field}".`);
    return store;
  }

  all(): readonly DomainSettingsStore[] {
    return this.stores;
  }

  /**
   * Every store's row for the company, on `manager`: the provisioning step, idempotent. All or
   * none, whatever order the stores registered in: one that refuses leaves no other domain's row
   * behind — in a transaction of its own on `manager`'s connection, or within the caller's.
   */
  async openAll(manager: EntityManager, organizationId: string): Promise<void> {
    await manager.transaction(async (inside) => {
      for (const store of this.stores) await store.open(inside, organizationId);
    });
  }
}
