import { DataSource } from 'typeorm';
import { Organization } from '../../../organizations/entities/organization.entity';
import { newId } from '../../../common/database/testing/integration-db';

/**
 * Two companies and the people who tell a right answer from a wrong one: somebody who works in both,
 * somebody whose rights come from two roles, somebody suspended, somebody blocked.
 */
export class TwoCompanies {
  companyA!: string;
  companyB!: string;
  readonly people: Record<string, string> = {};
  readonly roles: Record<string, string> = {};

  constructor(private readonly ds: DataSource) {}

  async create(): Promise<this> {
    this.companyA = await this.company('Empresa A');
    this.companyB = await this.company('Empresa B');
    const { companyA, companyB } = this;
    await this.role('vendedor-A', companyA, 'invoices:view');
    await this.role('decide-A', companyA, 'workflow_engine:act');
    await this.role('personas-A', companyA, 'users:edit');
    await this.role('roles-A', companyA, 'roles:edit');
    await this.role('admin-B', companyB, '*');
    await this.role('plataforma', null, 'support:read');
    // Sells in A and administers B: in A they decide nothing.
    await this.person('ambas', 'ACTIVE', [{ organizationId: companyA }, { organizationId: companyB }], ['vendedor-A', 'admin-B']);
    await this.person('decide', 'ACTIVE', [{ organizationId: companyA }], ['decide-A', 'plataforma']);
    // Administrator by the sum of two roles, neither of them named so.
    await this.person('reparte', 'ACTIVE', [{ organizationId: companyA }], ['personas-A', 'roles-A']);
    await this.person(
      'suspendida',
      'ACTIVE',
      [{ organizationId: companyA, suspended: true }, { organizationId: companyB, suspended: true }],
      ['decide-A', 'personas-A', 'roles-A'],
    );
    await this.person('bloqueada', 'BLOCKED', [{ organizationId: companyA }], ['decide-A']);
    return this;
  }

  /** The labels of these people, sorted: what a test compares. */
  names(members: ReadonlyArray<{ id: string }>): string[] {
    const label = (id: string) => Object.keys(this.people).find((name) => this.people[name] === id) ?? id;
    return members.map((member) => label(member.id)).sort();
  }

  async remove(): Promise<void> {
    const ids = Object.values(this.people);
    await this.ds.query(`DELETE FROM user_roles WHERE user_id = ANY($1::uuid[])`, [ids]);
    await this.ds.query(`DELETE FROM user_organizations WHERE user_id = ANY($1::uuid[])`, [ids]);
    await this.ds.query(`DELETE FROM roles WHERE id = ANY($1::uuid[])`, [Object.values(this.roles)]);
    await this.ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    await this.ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [[this.companyA, this.companyB]]);
  }

  private async company(label: string): Promise<string> {
    const saved = await this.ds.getRepository(Organization).save({ legalName: `QA ${label} ${Date.now()}` } as Organization);
    return saved.id;
  }

  private async role(label: string, organizationId: string | null, permissions: string): Promise<void> {
    const [{ id }] = await this.ds.query(
      `INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, false) RETURNING id`,
      [`QA ${label} ${Date.now()}`, permissions, organizationId],
    );
    this.roles[label] = id;
  }

  private async person(
    label: string,
    status: string,
    memberships: Array<{ organizationId: string; suspended?: boolean }>,
    held: string[],
  ): Promise<void> {
    const id = await newId(this.ds);
    this.people[label] = id;
    await this.ds.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, $3, 'QA', $4)`, [
      id,
      `qa-${label}-${id}@virtex.test`,
      label,
      status,
    ]);
    for (const { organizationId, suspended } of memberships) {
      await this.ds.query(`INSERT INTO user_organizations (user_id, organization_id, suspended_at) VALUES ($1, $2, $3)`, [
        id,
        organizationId,
        suspended ? new Date() : null,
      ]);
    }
    for (const name of held) await this.ds.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [id, this.roles[name]]);
  }
}
