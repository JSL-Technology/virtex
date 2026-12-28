import { DataSource } from 'typeorm';
import { createTestMember, createTestOrganization, deleteTestPeople, describeWithDb, dropTestOrganization, openTestDataSource } from './common/database/testing/integration-db';
import { sealedColumnsOf, type SealedColumn } from './common/security/sealed-columns';
import { SealedValues } from './common/security/sealed-values';
import { environmentWith, type Variables } from './config/testing/environment';
import { useEnvironment } from './config/testing/use-environment';
import { EmployeeCompensation } from './hcm/entities/employee-compensation.entity';
import { Department } from './hcm/entities/department.entity';
import { Employee } from './hcm/entities/employee.entity';
import { HcmService } from './hcm/hcm.service';
import { ResealingService } from './shared/security/resealing.service';

/**
 * Changing the secret that seals the identity documents, the bank accounts and the second factors
 * (audit of 27-dic-2026, FU-40), against PostgreSQL. Followed to the letter, the guide left every
 * one of them unreadable; nothing wrote them again, so the old secret could never go either.
 */
const OLD: Variables = { ENCRYPTION_SECRET: 'a'.repeat(64), AUTH_SALT: 'c'.repeat(32) };
const CHANGING: Variables = { ...OLD, ENCRYPTION_SECRET: 'b'.repeat(64), ENCRYPTION_SECRET_PREVIOUS: 'a'.repeat(64) };
const SETTLED: Variables = { ...OLD, ENCRYPTION_SECRET: 'b'.repeat(64) };
const DOCUMENT = '00100000001';
const ACCOUNT = 'QA-7700123456';

const sealedWith = (variables: Variables) => new SealedValues(environmentWith(variables));

describeWithDb('changing the encryption secret, against PostgreSQL', () => {
  const now = useEnvironment(OLD);
  let ds: DataSource;
  let organizationId: string;
  let person: string;

  const employees = () => ds.getRepository(Employee);
  const hire = (name: string, document: string) =>
    employees().save(
      employees().create({
        organizationId,
        firstName: name,
        lastName: 'QA',
        email: `qa-${name}-${organizationId}@example.test`,
        identityDocument: document,
        identityDocumentHash: sealedWith(OLD).fingerprint(document),
        identityDocumentTypeCode: 'CEDULA',
        identityDocumentCountry: 'DO',
        bankAccountNumber: ACCOUNT,
      }),
    );
  const stored = async (id: string) => (await ds.query(`SELECT identity_document, identity_document_hash, bank_account_number FROM employees WHERE id = $1`, [id]))[0];
  const secondFactor = async () => (await ds.query(`SELECT two_factor_secret FROM user_security WHERE user_id = $1`, [person]))[0].two_factor_secret as string;
  const resealing = (variables: Variables) => new ResealingService(ds, sealedWith(variables));
  const columnNamed = (name: string): SealedColumn => {
    const found = sealedColumnsOf(ds).find(({ column }) => column === name);
    if (!found) throw new Error(`${name} is not a sealed column`);
    return found;
  };
  const resealMine = async (variables: Variables) => {
    const columns = sealedColumnsOf(ds).filter(({ table }) => table === 'employees');
    const done = [];
    for (const column of columns) done.push(await resealing(variables).reseal(column, organizationId));
    return done.reduce((sum, { resealed, failed }) => ({ resealed: sum.resealed + resealed, failed: sum.failed + failed }));
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'resealing');
    person = await createTestMember(ds, organizationId);
  });
  afterEach(() => ds.query(`DELETE FROM employees WHERE organization_id = $1`, [organizationId]));
  afterAll(async () => {
    await deleteTestPeople(ds, person);
    await dropTestOrganization(ds, organizationId);
  });

  it('reads everything the old secret sealed, seals it again, and lets the old one go', async () => {
    const ana = await hire('Ana', DOCUMENT);
    const before = await stored(ana.id);
    expect(JSON.stringify(before)).not.toContain(DOCUMENT);
    expect(JSON.stringify(before)).not.toContain(ACCOUNT);

    now(CHANGING);
    expect(await employees().findOneByOrFail({ id: ana.id })).toMatchObject({ identityDocument: DOCUMENT, bankAccountNumber: ACCOUNT });
    expect(await resealMine(CHANGING)).toEqual({ resealed: 2, failed: 0 });
    const after = await stored(ana.id);
    expect(after.identity_document).not.toBe(before.identity_document);
    expect(after.identity_document_hash).toBe(sealedWith(SETTLED).fingerprint(DOCUMENT));
    expect(await resealMine(CHANGING)).toEqual({ resealed: 0, failed: 0 });

    now(SETTLED);
    expect(await employees().findOneByOrFail({ id: ana.id })).toMatchObject({ identityDocument: DOCUMENT, bankAccountNumber: ACCOUNT });
  });

  it('gives a name to the key of what was sealed before keys had one, without the secret changing', async () => {
    const ana = await hire('Ana', DOCUMENT);
    const [, ...parts] = (await stored(ana.id)).identity_document.split('.');
    await ds.query(`UPDATE employees SET identity_document = $2 WHERE id = $1`, [ana.id, ['v1', ...parts].join('.')]);
    expect(await resealMine(OLD)).toEqual({ resealed: 1, failed: 0 });
    expect((await employees().findOneByOrFail({ id: ana.id })).identityDocument).toBe(DOCUMENT);
  });

  it('seals what was stored in the clear before the column was', async () => {
    const ana = await hire('Ana', DOCUMENT);
    await ds.query(`UPDATE employees SET bank_account_number = $2 WHERE id = $1`, [ana.id, ACCOUNT]);
    expect(await resealMine(OLD)).toEqual({ resealed: 1, failed: 0 });
    expect((await stored(ana.id)).bank_account_number).not.toContain(ACCOUNT);
    expect((await employees().findOneByOrFail({ id: ana.id })).bankAccountNumber).toBe(ACCOUNT);
  });

  it('leaves as it is what no key opens, and goes on with the rest', async () => {
    const lost = await hire('Perdida', DOCUMENT);
    const foreign = sealedWith({ ...OLD, ENCRYPTION_SECRET: 'z'.repeat(64) }).seal('personal-data', DOCUMENT);
    await ds.query(`UPDATE employees SET identity_document = $2 WHERE id = $1`, [lost.id, foreign]);
    await hire('Ana', '00100000002');
    expect(await resealMine(CHANGING)).toEqual({ resealed: 3, failed: 1 });
    expect((await stored(lost.id)).identity_document).toBe(foreign);
  });

  it('never puts back a value somebody replaced in the meantime', async () => {
    const ana = await hire('Ana', DOCUMENT);
    const replacement = sealedWith(CHANGING).seal('personal-data', '00100000009');
    const query = ds.query.bind(ds);
    const spy = jest.spyOn(ds, 'query').mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/^UPDATE "employees"/.test(sql)) await query(`UPDATE employees SET identity_document = $2 WHERE id = $1`, [ana.id, replacement]);
      return query(sql, params);
    });
    try {
      expect(await resealing(CHANGING).reseal(columnNamed('identity_document'), organizationId)).toEqual({ resealed: 0, failed: 0 });
    } finally {
      spy.mockRestore();
    }
    expect((await stored(ana.id)).identity_document).toBe(replacement);
  });

  it('does not take the same person twice while their document is on the old key', async () => {
    const ana = await hire('Ana', DOCUMENT);
    now(CHANGING);
    const hcm = new HcmService(
      employees(),
      ds.getRepository(Department),
      ds.getRepository(EmployeeCompensation),
      { resolve: async () => ({ code: 'CEDULA', countryCode: 'DO', value: DOCUMENT }) } as never,
      { resolve: async () => 'DO', resolveOrNull: async () => 'DO' } as never,
      sealedWith(CHANGING),
    );
    const again = employees().create({ organizationId, firstName: 'Ana', lastName: 'Otra', email: 'qa-otra@example.test', identityDocument: DOCUMENT });
    const save = (hcm as unknown as { saveEmployee: (employee: Employee) => Promise<Employee> }).saveEmployee.bind(hcm);
    await expect(save(again)).rejects.toMatchObject({ messageKey: 'hcm.employee_with_national_id_email_already' });
    // Herself, to correct something else, is not somebody else with her document.
    await expect(save(Object.assign(await employees().findOneByOrFail({ id: ana.id }), { jobTitle: 'Cajera' }))).resolves.toMatchObject({ jobTitle: 'Cajera' });
  });

  it('seals again what belongs to a person and not to a company, only while the secret is being changed', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    await ds.query(`INSERT INTO user_security (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [person]);
    await ds.query(`UPDATE user_security SET two_factor_secret = $2 WHERE user_id = $1`, [person, sealedWith(OLD).seal('account-secret', secret)]);
    const before = await secondFactor();
    const column = columnNamed('two_factor_secret');
    expect(await resealing(OLD).reseal(column, null)).toEqual({ resealed: 0, failed: 0 });
    expect(await secondFactor()).toBe(before);

    await resealing(CHANGING).reseal(column, null);
    expect(sealedWith(SETTLED).open('account-secret', await secondFactor())).toBe(secret);
  });

  it('knows every column that holds something sealed, and whose each one is', async () => {
    const columns = sealedColumnsOf(ds);
    expect(columns.map(({ table, column, use, company }) => `${table}.${column} ${use} ${company ?? '—'}`).sort()).toEqual([
      'employees.bank_account_number personal-data organization_id',
      'employees.identity_document personal-data organization_id',
      'fiscal_regime_settings.credential_ciphertext account-secret organization_id',
      'identity_providers.client_secret_encrypted account-secret organization_id',
      'refresh_tokens.encrypted_ip account-secret —',
      'supplier_bank_accounts.account_number personal-data organization_id',
      'user_security.pending_two_factor_secret account-secret —',
      'user_security.two_factor_secret account-secret —',
      'webhook_endpoints.previous_secret personal-data organization_id',
      'webhook_endpoints.secret personal-data organization_id',
    ]);
    // What the database keeps apart by company can only be written from inside one.
    const apart: Array<{ relname: string }> = await ds.query(`SELECT relname FROM pg_class WHERE relrowsecurity AND relname = ANY($1)`, [columns.map(({ table }) => table)]);
    expect(new Set(apart.map(({ relname }) => relname))).toEqual(new Set(columns.filter(({ company }) => company).map(({ table }) => table)));
    expect(columns.filter(({ fingerprint }) => fingerprint).map(({ fingerprint }) => fingerprint)).toEqual(['identity_document_hash']);
  });

  it('is not sealed by hand anywhere: nothing with «encrypted» or «secret» in its name is left out', async () => {
    const known = new Set(sealedColumnsOf(ds).map(({ table, column }) => `${table}.${column}`));
    const named: Array<{ name: string }> = await ds.query(
      `SELECT table_name || '.' || column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('text', 'character varying')
          AND column_name ~ '(encrypted|ciphertext|_secret$|^secret$)' AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')`,
    );
    // The certificate vault has a key ring of its own, and its own nightly pass.
    const vault = new Set(['signing_certificates.encrypted_pfx', 'signing_certificates.encrypted_password', 'fiscal_document_ranges.encrypted_secret']);
    expect(named.map(({ name }) => name).filter((name) => !known.has(name) && !vault.has(name))).toEqual([]);
  });
});
