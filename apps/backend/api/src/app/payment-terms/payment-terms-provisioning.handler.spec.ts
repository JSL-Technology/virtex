import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { I18nService } from '../i18n/i18n.service';
import { PaymentTermsProvisioningHandler } from './payment-terms-provisioning.handler';
import { PaymentTermsService } from './payment-terms.service';
import { paymentTermsFor } from './contracts/payment-terms.testing';

/**
 * ARQ-11: a new company starts with the standard payment terms — due on receipt as its default,
 * and net 15, 30 and 60 — each whole, named in its books' language with the other two as
 * translations; provisioning again adds none and keeps what the company changed. Run against the
 * real tables: the deferred 100 % trigger and the unique code are part of what is checked.
 */
describeWithDb('PaymentTermsProvisioningHandler', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let handler: PaymentTermsProvisioningHandler;
  const orgs: string[] = [];

  const company = async (country: string, booksLanguage: string | null) => {
    const id = await createTestOrganization(db.admin, 'QA-arq11-provision');
    await db.admin.query(`UPDATE organizations SET country = $2, books_language = $3 WHERE id = $1`, [id, country, booksLanguage]);
    orgs.push(id);
    return id;
  };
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
    handler = new PaymentTermsProvisioningHandler(paymentTermsFor(db.uow) as PaymentTermsService, new I18nService(), db.uow);
  });
  afterAll(async () => {
    for (const id of orgs.slice(1)) await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [id]);
    await dropTestOrganization(db.admin, orgs[0]);
  });

  afterAll(() => db?.close());

  it('gives a new company the standard terms, receipt as its default, in its books language', async () => {
    const id = await company('US', 'en');
    await handler.onOrganizationCreated({ organizationId: id, country: 'DO' });
    const terms = await termsOf(id);
    expect(terms.map((t: { code: string; isDefault: boolean; parts: string[] }) => [t.code, t.isDefault, t.parts])).toEqual([
      ['NET00', true, ['100@0']],
      ['NET15', false, ['100@15']],
      ['NET30', false, ['100@30']],
      ['NET60', false, ['100@60']],
    ]);
    expect(terms[0]).toMatchObject({ name: 'Due on receipt', translations: { es: 'Contado', pt: 'À vista' } });
  });

  it("names them from the country when the books' language is not written yet", async () => {
    // The books are provisioned on the same event; this may run first.
    const id = await company('BR', null);
    await handler.onOrganizationCreated({ organizationId: id, country: 'DO' });
    expect((await termsOf(id))[2]).toMatchObject({ code: 'NET30', name: 'Líquido 30 dias', translations: { es: 'Neto 30 días', en: 'Net 30' } });
  });

  it('adds none the second time, and keeps the name and default the company chose', async () => {
    const id = await company('DO', 'es');
    await handler.provision(id);
    await db.admin.query(`UPDATE payment_terms SET is_default = false WHERE organization_id = $1`, [id]);
    await db.admin.query(`UPDATE payment_terms SET name = 'Treinta', is_default = true WHERE organization_id = $1 AND code = 'NET30'`, [id]);
    await db.admin.query(`DELETE FROM payment_terms WHERE organization_id = $1 AND code = 'NET60'`, [id]);

    await expect(handler.provision(id)).resolves.toBe(1); // only the one deleted comes back
    const terms = await termsOf(id);
    expect(terms).toHaveLength(4);
    expect(terms.filter((t: { isDefault: boolean }) => t.isDefault).map((t: { code: string }) => t.code)).toEqual(['NET30']);
    expect(terms.find((t: { code: string }) => t.code === 'NET30').name).toBe('Treinta');
  });

  it('never fails the company it was raised for: an unknown id creates nothing', async () => {
    await expect(handler.onOrganizationCreated({ organizationId: '00000000-0000-0000-0000-000000000000', country: 'DO' })).resolves.toBeUndefined();
  });
});
