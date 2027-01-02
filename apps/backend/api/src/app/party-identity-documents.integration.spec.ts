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
  let argentine: string;
  let chilean: string;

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
    argentine = await createTestOrganization(db.admin, 'QA-l8b3b argentine', {
      country: 'AR',
    });
    countryOf.set(dominican, 'DO');
    countryOf.set(colombian, 'CO');
    chilean = await createTestOrganization(db.admin, 'QA-l8b3c chilean', {
      country: 'CL',
    });
    countryOf.set(chilean, 'CL');
    countryOf.set(argentine, 'AR');
  });
  afterAll(async () => {
    await deleteTestOrganizations(
      db?.admin,
      dominican,
      colombian,
      argentine,
      chilean,
    );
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
        appliesTo: 'both',
      });
    });

    it('is what its holder says it is when they say it', async () => {
      expect(await resolve('9001234568', 'NIT')).toEqual({
        ok: true,
        value: '9001234568',
        typeCode: 'NIT',
        countryCode: 'CO',
        appliesTo: 'both',
      });
      expect(await resolve('9001234568', 'CC')).toEqual({
        ok: true,
        value: '9001234568',
        typeCode: 'CC',
        countryCode: 'CO',
        appliesTo: 'individual',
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
      taxpayerKind: 'company',
    });
  });

  describe('the kind of party a customer is (L-8b2)', () => {
    const kindOf = async (id: string) =>
      (
        await db.admin.query(
          `SELECT taxpayer_kind AS kind FROM customers WHERE id = $1`,
          [id],
        )
      )[0].kind;
    const resolveKind = (dto: Record<string, unknown>) =>
      db.asTenant(colombian, () =>
        customers.resolveIdentityDocument(dto, colombian),
      );

    it('is asked of a document issued to both kinds, and is the one stated', async () => {
      await expect(
        resolveKind({ taxId: '900123456-8', identityDocumentTypeCode: 'NIT' }),
      ).rejects.toMatchObject({
        messageKey: 'contacts.customer_form.taxpayer_kind_required',
        params: { document: 'NIT' },
      });
      expect(
        await resolveKind({
          taxId: '900123456-8',
          identityDocumentTypeCode: 'NIT',
          taxpayerKind: 'individual',
        }),
      ).toMatchObject({
        identityDocumentTypeCode: 'NIT',
        taxpayerKind: 'individual',
      });
    });

    it('is the one a classification of one kind implies, and a contradiction of it is refused', async () => {
      expect(
        await resolveKind({
          taxId: '900123456-8',
          identityDocumentTypeCode: 'NIT',
          taxpayerType: 'GOVERNMENT',
        }),
      ).toMatchObject({ taxpayerKind: 'company' });
      await expect(
        resolveKind({
          taxId: '900123456-8',
          identityDocumentTypeCode: 'NIT',
          taxpayerType: 'INDIVIDUAL',
          taxpayerKind: 'company',
        }),
      ).rejects.toMatchObject({
        messageKey:
          'contacts.customer_form.taxpayer_kind_contradicts_classification',
      });
    });

    it("is the document's when it is issued to one kind, and stating another is refused", async () => {
      expect(
        await resolveKind({
          taxId: '1020304050',
          identityDocumentTypeCode: 'CC',
        }),
      ).toMatchObject({ taxpayerKind: 'individual' });
      await expect(
        resolveKind({
          taxId: '1020304050',
          identityDocumentTypeCode: 'CC',
          taxpayerKind: 'company',
        }),
      ).rejects.toMatchObject({
        messageKey: 'contacts.customer_form.taxpayer_kind_contradicts_document',
        params: { document: 'CC' },
      });
    });

    it('stays what the customer stated when an update does not say it, and follows the document when it changes', async () => {
      const [{ id }] = await db.admin.query(
        // With what the DIAN has an identified buyer state (L-8b3e): its responsibilities and the tax
        // it answers for. An update re-checks every answer, so a customer without them is refused.
        `INSERT INTO customers (organization_id, "companyName", email, "taxId", identity_document_type_code, identity_document_country, taxpayer_kind, fiscal_profile)
         VALUES ($1, 'Cliente con NIT', 'nit-l8b2@example.test', '9001234568', 'NIT', 'CO', 'company',
                 '{"responsabilidadesFiscales": "R-99-PN", "tributo": "ZZ"}') RETURNING id`,
        [colombian],
      );
      const update = (dto: Record<string, unknown>) =>
        db.asTenant(colombian, () =>
          customers.update(id, dto as never, colombian),
        );
      await update({ phone: '6015550000' });
      await update({ taxpayerType: 'WITHHOLDING_AGENT' });
      expect(await kindOf(id)).toBe('company');
      await expect(
        update({ taxpayerType: 'INDIVIDUAL' }),
      ).rejects.toMatchObject({
        messageKey:
          'contacts.customer_form.taxpayer_kind_contradicts_classification',
      });
      await update({ taxpayerKind: 'individual', taxpayerType: 'INDIVIDUAL' });
      expect(await kindOf(id)).toBe('individual');
      await update({
        taxId: '900123456-8',
        identityDocumentTypeCode: 'NIT',
        taxpayerKind: 'company',
        taxpayerType: null,
      });
      expect(await kindOf(id)).toBe('company');
    });
  });

  /**
   * What the company's authority has it state about a buyer (L-8b3b): AFIP's receiver VAT
   * condition, which decides whether a factura is an A or a B and which every comprobante carries
   * since RG 5616. The customer answers it once; it was never asked, and the numbering read every
   * buyer as «not registered».
   */
  describe('the fiscal data a buyer answers to its market', () => {
    const profileOf = async (id: string) =>
      (
        await db.admin.query(
          `SELECT fiscal_profile AS profile FROM customers WHERE id = $1`,
          [id],
        )
      )[0].profile;
    const importable = (organizationId: string, dto: Record<string, unknown>) =>
      db.asTenant(organizationId, () =>
        customers.assertImportable(
          { companyName: 'Comprador', country: 'AR', ...dto } as never,
          organizationId,
        ),
      );

    it('is asked of every Argentine buyer, by the codes AFIP publishes', async () => {
      await expect(importable(argentine, {})).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
        params: { authority: 'AFIP', fields: 'Condición frente al IVA' },
      });
      await expect(
        importable(argentine, { fiscalProfile: { condicionIva: '2' } }),
      ).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
      });
      await expect(
        importable(argentine, {
          fiscalProfile: { condicionIva: '5', regimen: 'X' },
        }),
      ).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
      });
      await expect(
        importable(argentine, { fiscalProfile: { condicionIva: '5' } }),
      ).resolves.toBeUndefined();
    });

    it('is nothing where the market asks nothing of a buyer, and an answer there is refused', async () => {
      await expect(importable(dominican, {})).resolves.toBeUndefined();
      await expect(
        importable(dominican, { fiscalProfile: { condicionIva: '5' } }),
      ).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
        params: { authority: 'DGII' },
      });
    });

    it('is replaced whole by an update that states it, and kept by one that does not', async () => {
      const [{ id }] = await db.admin.query(
        `INSERT INTO customers (organization_id, "companyName", email, fiscal_profile)
         VALUES ($1, 'Cliente argentino', 'ar-l8b3b@example.test', '{"condicionIva": "1"}') RETURNING id`,
        [argentine],
      );
      const update = (dto: Record<string, unknown>) =>
        db.asTenant(argentine, () =>
          customers.update(id, dto as never, argentine),
        );
      await update({ phone: '1145550000' });
      expect(await profileOf(id)).toEqual({ condicionIva: '1' });
      await update({ fiscalProfile: { condicionIva: ' 6 ' } });
      expect(await profileOf(id)).toEqual({ condicionIva: '6' });
      await expect(update({ fiscalProfile: {} })).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
      });
      expect(await profileOf(id)).toEqual({ condicionIva: '6' });
    });

    /**
     * The SII's giro is the receptor's of a factura, and every Chilean DTE names a RUT (L-8b3c): a
     * buyer that states one answers it, and one that states none — the «Consumidor final» — is
     * saved, and edited, without a giro it does not have.
     */
    it('asks the Chilean giro of a buyer that states a RUT, and of no one else', async () => {
      const chileanBuyer = (dto: Record<string, unknown>) =>
        db.asTenant(chilean, () =>
          customers.assertImportable(
            { companyName: 'Comprador', country: 'CL', ...dto } as never,
            chilean,
          ),
        );
      await expect(
        chileanBuyer({ taxId: '76086428-5', taxpayerKind: 'company' }),
      ).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
        params: { authority: 'SII', fields: 'Giro comercial' },
      });
      await expect(
        chileanBuyer({
          taxId: '76086428-5',
          taxpayerKind: 'company',
          fiscalProfile: { giro: 'Comercio al por mayor' },
        }),
      ).resolves.toBeUndefined();
      await expect(chileanBuyer({})).resolves.toBeUndefined();

      const [{ id }] = await db.admin.query(
        `INSERT INTO customers (organization_id, "companyName", email, is_final_consumer)
         VALUES ($1, 'Consumidor final', 'cl-l8b3c@example.test', true) RETURNING id`,
        [chilean],
      );
      const update = (dto: Record<string, unknown>) =>
        db.asTenant(chilean, () => customers.update(id, dto as never, chilean));
      await update({ companyName: 'Consumidor Final', fiscalProfile: {} });
      expect(await profileOf(id)).toEqual({});
      // Coming to state a RUT, it answers the giro with it, even where the update says nothing of it.
      await expect(
        update({ taxId: '76086428-5', taxpayerKind: 'company' }),
      ).rejects.toMatchObject({
        messageKey: 'customers.fiscal_profile_refused',
        params: { fields: 'Giro comercial' },
      });
      await update({
        taxId: '76086428-5',
        taxpayerKind: 'company',
        fiscalProfile: { giro: 'Comercio al por mayor' },
      });
      expect(await profileOf(id)).toEqual({ giro: 'Comercio al por mayor' });
    });
  });
});
