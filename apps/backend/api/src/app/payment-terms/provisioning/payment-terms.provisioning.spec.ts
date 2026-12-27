import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import {
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import type { LanguageCode } from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { paymentTermsServiceFor } from '../contracts/payment-terms.testing';
import { PaymentTermsProvisioning } from './payment-terms.provisioning';

/**
 * ARQ-11: a new company starts with the standard payment terms — due on receipt as its default,
 * and net 15, 30 and 60 — each whole, named in its books' language with the other two as
 * translations; provisioning again adds none and keeps what the company changed. Run as the
 * application role against the real tables: the deferred 100 % trigger, the unique code and the
 * isolation policies are part of what is checked.
 *
 * The terms are a step of the fiscal package, on the transaction that creates the company. They
 * were seeded by a listener of `organization.created`, which a signup emits while its transaction
 * is still open: the listener did not see the company and seeded nothing, silently
 * (`verify:public-api`: «se crea un cliente — payment_terms.days_without_term»).
 */
describeWithDb('the standard payment terms of a new company', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let registry: TenantProvisioningRegistry;
  const orgs: string[] = [];

  /** A company of `country`, keeping its books in its market's language unless it chose `booksLanguage`. */
  const company = async (country: string, booksLanguage?: LanguageCode) => {
    const id = await createTestOrganization(db.admin, 'QA-arq11-provision', { country, booksLanguage });
    orgs.push(id);
    return id;
  };
  /** The fiscal package of `id`, as `OrganizationsService.provisionFiscalPackage` runs it: one transaction, as the company. */
  const fiscalPackage = (id: string, countryCode = 'DO') =>
    db.uow.run(id, () =>
      db.uow.transaction((manager) =>
        registry.provision(TenantProvisioningPhase.FISCAL_PACKAGE, { id, countryCode }, manager),
      ),
    );
  const termsOf = (organizationId: string) =>
    db.admin.query(
      `SELECT p.code, p.name, p.name_translations AS translations, p.is_default AS "isDefault",
              array_agg(i.percentage::float || '@' || i.due_days ORDER BY i.sequence) AS parts
         FROM payment_terms p JOIN payment_term_installments i ON i.payment_term_id = p.id
        WHERE p.organization_id = $1 GROUP BY p.id ORDER BY p.code`,
      [organizationId],
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    // Only this step in the phase: the books, chart and taxes have suites of their own.
    registry = new TenantProvisioningRegistry();
    new PaymentTermsProvisioning(registry, paymentTermsServiceFor(db.uow), new I18nService()).onModuleInit();
  });
  afterAll(async () => {
    await deleteTestOrganizations(db.admin, ...orgs);
    await db?.close();
  });

  it('runs in the fiscal package, after the books', () => {
    expect(registry.stepsOf(TenantProvisioningPhase.FISCAL_PACKAGE).map((step) => [step.stepName, step.order])).toEqual([
      ['payment-terms.standard', TENANT_PROVISIONING_ORDER.PAYMENT_TERMS],
    ]);
    expect(TENANT_PROVISIONING_ORDER.PAYMENT_TERMS).toBeGreaterThan(TENANT_PROVISIONING_ORDER.BOOKKEEPING);
  });

  it('gives a new company the standard terms, receipt as its default, in its books language', async () => {
    const id = await company('US');
    await fiscalPackage(id, 'US');
    const terms = await termsOf(id);
    expect(terms.map((t: { code: string; isDefault: boolean; parts: string[] }) => [t.code, t.isDefault, t.parts])).toEqual([
      ['NET00', true, ['100@0']],
      ['NET15', false, ['100@15']],
      ['NET30', false, ['100@30']],
      ['NET60', false, ['100@60']],
    ]);
    expect(terms[0]).toMatchObject({ name: 'Due on receipt', translations: { es: 'Contado', pt: 'À vista' } });
  });

  // The language the company stated when it was created, which is its market's unless it chose
  // another. This step used to guess the country's while provisioning had not written the column,
  // and other steps guessed Spanish (L-9d).
  it("names them in its market's language when the company chose no other", async () => {
    const id = await company('BR');
    await fiscalPackage(id, 'BR');
    expect((await termsOf(id))[2]).toMatchObject({ code: 'NET30', name: 'Líquido 30 dias', translations: { es: 'Neto 30 días', en: 'Net 30' } });
  });

  it('names them in the language the company chose, when it is not its market\'s', async () => {
    const id = await company('DO', 'en');
    await fiscalPackage(id);
    expect((await termsOf(id))[2]).toMatchObject({ code: 'NET30', name: 'Net 30', translations: { es: 'Neto 30 días', pt: 'Líquido 30 dias' } });
  });

  it('adds none the second time, and keeps the name and default the company chose', async () => {
    const id = await company('DO');
    await fiscalPackage(id);
    await db.admin.query(`UPDATE payment_terms SET is_default = false WHERE organization_id = $1`, [id]);
    await db.admin.query(`UPDATE payment_terms SET name = 'Treinta', is_default = true WHERE organization_id = $1 AND code = 'NET30'`, [id]);
    await db.admin.query(`DELETE FROM payment_terms WHERE organization_id = $1 AND code = 'NET60'`, [id]);

    await fiscalPackage(id); // only the one deleted comes back
    const terms = await termsOf(id);
    expect(terms.map((t: { code: string }) => t.code)).toEqual(['NET00', 'NET15', 'NET30', 'NET60']);
    expect(terms.filter((t: { isDefault: boolean }) => t.isDefault).map((t: { code: string }) => t.code)).toEqual(['NET30']);
    expect(terms.find((t: { code: string }) => t.code === 'NET30').name).toBe('Treinta');
  });

  it('sees the company its own transaction created, before that transaction commits', async () => {
    // What a signup does: the company row and its fiscal package in one transaction. The listener
    // this replaces ran on another connection and could not see the row yet.
    const runner = db.admin.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let id = '';
    try {
      id = await createTestOrganization(runner, 'QA-arq11-provision-uncommitted');
      await runner.query(`SELECT set_config('app.current_organization', $1, true)`, [id]);
      await registry.provision(TenantProvisioningPhase.FISCAL_PACKAGE, { id, countryCode: 'DO' }, runner.manager);
      const [{ count }] = await runner.query(`SELECT count(*)::int AS count FROM payment_terms WHERE organization_id = $1`, [id]);
      expect(count).toBe(4);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
    expect(await termsOf(id)).toEqual([]);
  });

  // The organizations contract refuses an id that is no company (or that the transaction cannot
  // see); the provisioner no longer has a check of its own after it, which could never fire.
  it('fails the phase for an id that is no company, so the transaction that asked rolls back', async () => {
    await expect(fiscalPackage('00000000-0000-0000-0000-000000000000')).rejects.toMatchObject({
      messageKey: 'organizations.organization_with_id_not_found',
      params: { id: '00000000-0000-0000-0000-000000000000' },
    });
  });
});
