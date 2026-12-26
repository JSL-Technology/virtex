import { Injectable, Logger } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * What a provisioning step is told about the company it sets up.
 *
 * The country is the company's (`organizations.country`), upper-cased; the fiscal region is the
 * catalogue row it was registered under, which a step that needs the region's own data reads.
 */
export interface ProvisionedTenant {
  readonly id: string;
  readonly countryCode: string;
  readonly fiscalRegionId: string | null;
}

/**
 * When in a company's life a step runs.
 *
 * - `STRUCTURE`: in the transaction that creates the company row, before anything else writes in
 *   it — what the rest of its data is shaped by (the account-code structure).
 * - `FISCAL_PACKAGE`: when the company becomes able to operate — its taxes, its chart of accounts
 *   and its books. In the signup's or the subsidiary's transaction, so a company either can keep
 *   books or is not created.
 */
export enum TenantProvisioningPhase {
  STRUCTURE = 'structure',
  FISCAL_PACKAGE = 'fiscal-package',
}

/**
 * One module's share of setting up a new company (ARQ-01).
 *
 * `OrganizationsService` and the signup used to call the localization module's `applyFiscalPackage`,
 * which in turn called the chart of accounts and the accounting provisioner, and initialised the
 * account segments themselves: Identity imported Configuration and Accounting, and Configuration
 * imported Accounting — three of the module cycles the boundary gate measured. Now each owner
 * registers what it sets up, and Identity runs the phase without knowing who answers.
 */
export interface TenantProvisioningStep {
  /** Unique; names the step in a log line and in the error when it fails. */
  readonly stepName: string;
  readonly phase: TenantProvisioningPhase;
  /**
   * Position within the phase, ascending. Steps depend on each other's rows — the books are derived
   * from the chart's account roles — so the order is declared, never left to module load order.
   */
  readonly order: number;
  /** Runs on the caller's transaction. Idempotent: the payment webhook and the redirect both reach a signup. */
  provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void>;
}

/** The step orders, in one place, so a new step finds its slot without reading every module. */
export const TENANT_PROVISIONING_ORDER = {
  /** `STRUCTURE`: the account-code structure of the country (chart of accounts). */
  ACCOUNT_STRUCTURE: 100,
  /** `FISCAL_PACKAGE`: the country's consumption taxes (localization). */
  COUNTRY_TAXES: 100,
  /** `FISCAL_PACKAGE`: the country's chart of accounts (chart of accounts). */
  CHART_OF_ACCOUNTS: 200,
  /** `FISCAL_PACKAGE`: settings, ledger, journals, series and periods, from the chart's roles (accounting). */
  BOOKKEEPING: 300,
  /** `FISCAL_PACKAGE`: every domain's settings row, with its defaults, after the books' own (identity). */
  DOMAIN_SETTINGS: 350,
  /** `FISCAL_PACKAGE`: the standard payment terms, named in the books' language (finance). */
  PAYMENT_TERMS: 400,
} as const;

/**
 * Where the provisioning steps meet.
 *
 * The same mechanism as the other registries in `contracts/`: each step registers in its module's
 * `onModuleInit`. Unlike the session's contributors, a step that fails FAILS the phase: a company
 * with half its books is the failure this whole sequence exists to prevent, so the error reaches
 * the caller's transaction and rolls the company back with it.
 */
@Injectable()
export class TenantProvisioningRegistry {
  private readonly logger = new Logger(TenantProvisioningRegistry.name);
  private readonly steps: TenantProvisioningStep[] = [];

  /** Idempotent by name: a module initialised twice (tests build containers repeatedly) registers once. */
  register(step: TenantProvisioningStep): void {
    if (this.steps.some((s) => s.stepName === step.stepName)) return;
    this.steps.push(step);
  }

  /** Only for tests: leaves the registry as it started. */
  reset(): void {
    this.steps.length = 0;
  }

  /** The steps of a phase, in the order they run. */
  stepsOf(phase: TenantProvisioningPhase): readonly TenantProvisioningStep[] {
    return this.steps
      .filter((step) => step.phase === phase)
      .sort((a, b) => a.order - b.order || a.stepName.localeCompare(b.stepName));
  }

  /**
   * Runs every step of `phase` for `tenant`, in order, on `manager`.
   *
   * Fails closed when no step is registered for the phase: that is an application assembled
   * without the modules that set a company up, and the company it would create could not keep
   * books. Better refused at the first signup than discovered at the first invoice.
   */
  async provision(phase: TenantProvisioningPhase, tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    const steps = this.stepsOf(phase);
    if (steps.length === 0) {
      throw new Error(`No tenant provisioning step is registered for the "${phase}" phase.`);
    }
    for (const step of steps) {
      try {
        await step.provision(tenant, manager);
      } catch (error) {
        this.logger.error(
          `Tenant provisioning step «${step.stepName}» (${phase}) failed for ${tenant.id}: ${(error as Error).message}`,
        );
        throw error;
      }
    }
  }
}

/**
 * The fiscal region a country is registered under, for the company row (`fiscal_region_id`).
 *
 * Identity resolves it when it creates a company; the catalogue belongs to localization
 * (Configuration), which binds this port, so Identity does not import it.
 */
export abstract class FiscalRegionDirectory {
  /** The `fiscal_regions` id for an ISO country code, or `null` when the country has none. */
  abstract regionIdFor(countryCode: string): Promise<string | null>;

  /**
   * The country a region is registered for, or `null` when no such region exists: the region a
   * company was registered under is what its fiscal package is applied for.
   */
  abstract countryOf(fiscalRegionId: string, manager?: EntityManager): Promise<string | null>;
}
