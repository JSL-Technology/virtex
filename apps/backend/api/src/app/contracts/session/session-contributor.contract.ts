import { Injectable, Logger } from '@nestjs/common';
import type { OrganizationContract } from '@virtex/shared/types';

/**
 * What a module may add to the company a session describes: the facts the client needs to decide
 * what to offer, each owned by the module that knows it.
 *
 * Deliberately a closed list of fields. A contributor adds facts beside the company; it cannot
 * rename it, change its id or rewrite what Identity serialised.
 */
export type SessionCompanyFacts = Partial<Pick<OrganizationContract, 'features' | 'products' | 'modules' | 'availability'>>;

/**
 * A module that tells the session something about the companies in it (ARQ-07).
 *
 * The session used to be stamped by `auth/plan-features.interceptor`, which imported Subscriptions
 * (`EntitlementsPort`), the control plane's product and placement readers and its product catalogue:
 * a commercial change — a new plan feature, a new product — was a change to the authentication
 * module and its security review. Now Identity only serialises the person; each owner contributes
 * its own facts through this contract, and Identity imports none of them.
 *
 * A contributor reads, and returns per company what it found. It never writes the response: the
 * registry does, so every contributor's answer lands the same way, on every copy of the company in
 * the body.
 */
export interface SessionContributor {
  /** Unique; names the contributor in a log line when it fails. */
  readonly contributorName: string;

  /**
   * The facts for each company, by id. `companyIds` is distinct and never empty. A company
   * missing from the answer gets nothing from this contributor.
   *
   * A contributor decides what a failed lookup for ONE company means (offer nothing gated, claim no
   * availability) and answers it; the registry only contains a contributor that fails as a whole.
   */
  contribute(companyIds: readonly string[], now: Date): Promise<ReadonlyMap<string, SessionCompanyFacts>>;
}

/**
 * Where the session's contributors meet, without Identity knowing any of them.
 *
 * The same mechanism as `ClosingBlockerRegistry`: each contributor registers itself in its
 * module's `onModuleInit`, which Nest runs for every module before the first request is accepted.
 * Stateless beyond the list, so it can live in the global `ContractsModule`.
 *
 * ## A failing contributor does not fail the session
 *
 * The session is what the application loads before anything else; refusing it because a plan
 * lookup failed would lock a person out of everything over a menu entry. The API decides every
 * request anyway, so the facts are advisory: a contributor that throws is logged, and its fields are
 * left absent, never invented.
 */
@Injectable()
export class SessionContributorRegistry {
  private readonly logger = new Logger(SessionContributorRegistry.name);
  private readonly contributors: SessionContributor[] = [];

  /** Idempotent: a module initialised twice (tests build containers repeatedly) registers once. */
  register(contributor: SessionContributor): void {
    if (this.contributors.some((c) => c.contributorName === contributor.contributorName)) return;
    this.contributors.push(contributor);
  }

  /** Only for tests: leaves the registry as it started. */
  reset(): void {
    this.contributors.length = 0;
  }

  get registeredNames(): readonly string[] {
    return this.contributors.map((c) => c.contributorName);
  }

  /**
   * Asks every contributor about the companies in `companies`, in parallel, and writes each
   * answer onto every object with that id: the same company serialised for several people gets the
   * same facts, from one lookup.
   */
  async compose(companies: readonly OrganizationContract[], now: Date = new Date()): Promise<void> {
    const ids = [...new Set(companies.map((company) => company.id).filter(Boolean))];
    if (ids.length === 0 || this.contributors.length === 0) return;

    const answers = await Promise.all(
      this.contributors.map(async (contributor) => {
        try {
          return await contributor.contribute(ids, now);
        } catch (error) {
          this.logger.warn(`Session contributor «${contributor.contributorName}» failed: ${(error as Error).message}`);
          return new Map<string, SessionCompanyFacts>();
        }
      }),
    );

    // In registration order, so two contributors never race for the same field between two loads.
    for (const answer of answers) {
      for (const company of companies) {
        const facts = answer.get(company.id);
        if (facts) Object.assign(company, facts);
      }
    }
  }
}
