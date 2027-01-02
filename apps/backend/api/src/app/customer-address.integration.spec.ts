import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { IdentityDocumentType } from './localization/entities/identity-document-type.entity';
import { IdentityDocumentService } from './localization/services/identity-document.service';
import { CustomersService } from './customers/customers.service';
import { Customer } from './customers/entities/customer.entity';

/**
 * A customer's address follows the model of the customer's own country, from the form to the row
 * (F-53a): a Brazilian customer's município by the IBGE's code, in the state the address names,
 * with the number and the bairro the NF-e's `enderDest` states apart. At `413dfd21` the country
 * was any text and the rest went in as typed, so a document guessed the country from the text
 * (`buyer-snapshot.ts:80`, `isoCountry`) and wrote the division as it was keyed.
 *
 * Runs as the application (`virtex_app`, RLS on), inside the company's unit of work.
 */
describeWithDb('customer address', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let customers: CustomersService;
  let brazilian: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const documents = new IdentityDocumentService(
      db.uow.getRepository(IdentityDocumentType),
    );
    await documents.onModuleInit();
    customers = new CustomersService(
      db.uow.getRepository(Customer),
      db.uow,
      {} as never,
      documents,
      { resolve: async () => 'BR' } as never,
      {} as never,
    );
    brazilian = await createTestOrganization(
      db.admin,
      'QA-f53a cliente brasileño',
      { country: 'BR' },
    );
  });
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, brazilian);
    await db?.close();
  });

  const customer = async (country: string | null) =>
    (
      await db.admin.query(
        `INSERT INTO customers (organization_id, "companyName", country) VALUES ($1, 'QA-f53a cliente', $2) RETURNING id`,
        [brazilian, country],
      )
    )[0].id as string;
  const addressOf = async (id: string) =>
    (
      await db.admin.query(
        `SELECT country, address, address_number AS "number", address_complement AS "complement", address_district AS "district",
                city, locality_code AS "localityCode", "stateOrProvince" AS state, "postalCode"
           FROM customers WHERE id = $1`,
        [id],
      )
    )[0];
  const update = (id: string, dto: Record<string, unknown>) =>
    db.asTenant(brazilian, () => customers.update(id, dto as never, brazilian));

  it('stores a Brazilian customer’s address with its parts and the município by its IBGE code', async () => {
    const id = await customer('BR');
    await update(id, {
      address: 'Avenida Paulista',
      addressNumber: '1578',
      addressComplement: 'Andar 4',
      addressDistrict: 'Bela Vista',
      localityCode: '3550308',
      postalCode: '01310-200',
    });
    expect(await addressOf(id)).toEqual({
      country: 'BR',
      address: 'Avenida Paulista',
      number: '1578',
      complement: 'Andar 4',
      district: 'Bela Vista',
      city: 'São Paulo',
      localityCode: '3550308',
      state: 'SP',
      postalCode: '01310-200',
    });
  });

  it('refuses a município of another state, naming it, and keeps the row as it was', async () => {
    const id = await customer('BR');
    await update(id, { stateOrProvince: 'sp' });
    await expect(update(id, { localityCode: '3304557' })).rejects.toMatchObject(
      {
        messageKey: 'addresses.refused',
        params: {
          lines: [{ messageKey: 'fiscal.labels.municipality' }],
          problems: [
            { line: 'localityCode', reason: 'locality_outside_division' },
          ],
        },
      },
    );
    expect(await addressOf(id)).toMatchObject({
      state: 'SP',
      localityCode: null,
      city: null,
    });
  });

  it('judges the address again under the country it moves to', async () => {
    const id = await customer('BR');
    await update(id, {
      addressDistrict: 'Bela Vista',
      localityCode: '3550308',
    });
    // A Dominican address has no bairro and no IBGE code, and São Paulo's SP is no Dominican
    // province: moving the customer is refused until the address is written as the Dominican
    // Republic writes one.
    await expect(update(id, { country: 'do' })).rejects.toMatchObject({
      params: {
        problems: [
          { line: 'district', reason: 'not_in_market' },
          { line: 'state', reason: 'unknown_division' },
          { line: 'localityCode', reason: 'not_in_market' },
        ],
      },
    });
    await update(id, {
      country: 'do',
      addressDistrict: null,
      localityCode: null,
      city: 'Santo Domingo',
      stateOrProvince: '01',
    });
    expect(await addressOf(id)).toMatchObject({
      country: 'DO',
      district: null,
      localityCode: null,
      city: 'Santo Domingo',
      state: '01',
    });
  });

  it('keeps a customer’s country only as the code it is, and a part of no market in no row', async () => {
    const id = await customer('BR');
    await expect(update(id, { country: 'Brasil' })).rejects.toMatchObject({
      messageKey: 'addresses.refused',
      params: {
        lines: [{ messageKey: 'addresses.lines.country' }],
        problems: [{ line: 'country', reason: 'unknown_country' }],
      },
    });
    // Below the service, the table refuses it too.
    await expect(
      db.admin.query(`UPDATE customers SET country = 'Brasil' WHERE id = $1`, [
        id,
      ]),
    ).rejects.toMatchObject({
      driverError: { constraint: 'CHK_customers_country_iso' },
    });
    await expect(
      db.admin.query(
        `UPDATE customers SET country = 'DO', address_district = 'Piantini' WHERE id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({
      driverError: { constraint: 'CHK_customers_address_market' },
    });
  });

  it('asks nothing of a customer’s address that the company’s own must state', async () => {
    const id = await customer('BR');
    await update(id, { address: 'Rua Augusta' });
    expect(await addressOf(id)).toMatchObject({
      address: 'Rua Augusta',
      number: null,
      district: null,
      localityCode: null,
    });
  });
});
