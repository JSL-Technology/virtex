import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { IdentityDocumentType } from './localization/entities/identity-document-type.entity';
import { IdentityDocumentService } from './localization/services/identity-document.service';
import { Supplier } from './suppliers/entities/supplier.entity';
import { SuppliersService } from './suppliers/suppliers.service';
import { CustomersService } from './customers/customers.service';
import { Customer } from './customers/entities/customer.entity';

/**
 * A party's identifier and the document it is travel together, from the form to the row (L-8a).
 *
 * Runs as the application (`virtex_app`, RLS on): the resolver reads the catalogue the boot seeds,
 * and each service writes its own master inside the company's unit of work.
 */
describeWithDb('party identity documents', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let documents: IdentityDocumentService;
  let customers: CustomersService;
  let suppliers: SuppliersService;
  let dominican: string;
  let colombian: string;

  /** The company's market, as `TenantCountryResolver` answers it. */
  const countryOf = new Map<string, string>();
  const tenantCountry = {
    resolve: async (organizationId: string) => countryOf.get(organizationId)!,
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    documents = new IdentityDocumentService(
      db.uow.getRepository(IdentityDocumentType),
    );
    await documents.onModuleInit();
    customers = new CustomersService(
      db.uow.getRepository(Customer),
      db.uow,
      {} as never,
      documents,
      tenantCountry as never,
      {} as never,
    );
    suppliers = new SuppliersService(
      db.uow.getRepository(Supplier),
      db.uow,
      {} as never,
      documents,
      tenantCountry as never,
      {} as never,
    );
    dominican = await createTestOrganization(db.admin, 'QA-l8a dominican', {
      country: 'DO',
    });
    colombian = await createTestOrganization(db.admin, 'QA-l8a colombian', {
      country: 'CO',
    });
    countryOf.set(dominican, 'DO');
    countryOf.set(colombian, 'CO');
  });
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, dominican, colombian);
    await db?.close();
  });

  const resolve = (value: string, typeCode?: string) =>
    documents.resolveParty({
      value,
      typeCode,
      documentCountry: 'CO',
      fallbackCountry: 'CO',
      appliesTo: 'both',
      usedFor: 'invoicing',
    });

  describe('a value with no type', () => {
    // 900123456 with its check digit 8 is a valid NIT; ten digits are also a valid cédula de
    // ciudadanía, which has no check digit. Keyed without its dash, it was stored as a CC.
    it('is not typed by catalogue order when two documents accept it', async () => {
      expect(await resolve('9001234568')).toEqual({
        ok: false,
        reason: 'type_ambiguous',
        country: 'CO',
        documentLabels: ['Cédula de ciudadanía', 'NIT'],
      });
    });

    it('is the one document that accepts it', async () => {
      expect(await resolve('900123456-8')).toEqual({
        ok: true,
        value: '9001234568',
        typeCode: 'NIT',
        countryCode: 'CO',
      });
    });

    it('is what its holder says it is when they say it', async () => {
      expect(await resolve('9001234568', 'NIT')).toEqual({
        ok: true,
        value: '9001234568',
        typeCode: 'NIT',
        countryCode: 'CO',
      });
      expect(await resolve('9001234568', 'CC')).toEqual({
        ok: true,
        value: '9001234568',
        typeCode: 'CC',
        countryCode: 'CO',
      });
    });
  });

  it('refuses a customer whose number two documents accept, naming them', async () => {
    await expect(
      db.asTenant(colombian, () =>
        customers.resolveIdentityDocument({ taxId: '9001234568' }, colombian),
      ),
    ).rejects.toMatchObject({
      messageKey: 'contacts.customer_form.document_type_ambiguous',
      params: { value: '9001234568', documents: 'Cédula de ciudadanía / NIT' },
    });
  });

  const stored = async (table: 'customers' | 'suppliers', id: string) =>
    (
      await db.admin.query(
        `SELECT "taxId" AS number, identity_document_type_code AS type, identity_document_country AS country FROM ${table} WHERE id = $1`,
        [id],
      )
    )[0];

  // `undefined` is "leave the column as it is" to `save`: clearing the number kept it, and dropped
  // the document it was.
  it("clears a customer's number with its document", async () => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO customers (organization_id, "companyName", email, "taxId", identity_document_type_code, identity_document_country)
       VALUES ($1, 'Cliente con RNC', 'rnc@example.test', '131246796', 'RNC', 'DO') RETURNING id`,
      [dominican],
    );
    await db.asTenant(dominican, () =>
      customers.update(id, { taxId: '' }, dominican),
    );
    expect(await stored('customers', id)).toEqual({
      number: null,
      type: null,
      country: null,
    });
  });

  // Leaving the number out of the result kept the '' the form sent, beside no document.
  it("clears a supplier's number with its document", async () => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO suppliers (organization_id, name, "taxId", identity_document_type_code, identity_document_country)
       VALUES ($1, 'Proveedor con RNC', '401506254', 'RNC', 'DO') RETURNING id`,
      [dominican],
    );
    await db.asTenant(dominican, () =>
      suppliers.update(id, { taxId: '' }, dominican),
    );
    expect(await stored('suppliers', id)).toEqual({
      number: null,
      type: null,
      country: null,
    });
  });

  it('stores a recognised number with the document and the country it is', async () => {
    const customer = await db.asTenant(dominican, () =>
      customers.resolveIdentityDocument({ taxId: '131-24679-6' }, dominican),
    );
    expect(customer).toEqual({
      taxId: '131246796',
      identityDocumentTypeCode: 'RNC',
      identityDocumentCountry: 'DO',
    });
  });
});
