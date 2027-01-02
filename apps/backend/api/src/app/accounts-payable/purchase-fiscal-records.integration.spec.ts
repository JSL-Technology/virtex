import { VendorBill } from './entities/vendor-bill.entity';
import { VendorDebitNote } from './entities/vendor-debit-note.entity';
import { PurchaseFiscalRecordsProvider } from './purchase-fiscal-records.provider';
import { PurchaseFiscalRecordsRegistry } from '../contracts/fiscal-records/purchase-fiscal-records.registry';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { selfIssuedBills } from './testing/self-issued-bills';

/**
 * The rows behind the purchases returns (DGII 606 and 609), read from the migrated schema (audit
 * 2026-11-07, FAC-CMP-02). `purchase-fiscal-records.provider.spec.ts` maps hand-made entities;
 * this runs the provider's queries: which bills and supplier credit notes a month declares, and
 * how a note is paired with the bill it modifies. The record layout is `dr-reports.spec.ts`'s.
 */
describeWithDb('purchases fiscal records against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let provider: PurchaseFiscalRecordsProvider;
  const suppliers: { local?: string; foreign?: string } = {};
  const period = { from: '2026-10-01', to: '2026-10-31' };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'purchase-records');
    const org = organizationId;
    const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;
    // A Dominican RNC is the only number these suppliers hold; one with none holds no document.
    const supplier = (name: string, taxId: string | null, country: string | null) =>
      one(
        `INSERT INTO suppliers (organization_id, name, "taxId", country, identity_document_type_code, identity_document_country)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [org, name, taxId, country, taxId ? 'RNC' : null, taxId ? 'DO' : null],
      );
    const local = await supplier('QA Suplidor Local', '101010632', 'DO');
    const foreign = await supplier('QA Supplier Inc', null, 'US');
    Object.assign(suppliers, { local, foreign });
    const unknownCountry = await supplier('QA Suplidor Sin País', '130862346', null);
    // How the purchase was paid is the company's own payment method; what the authority calls that
    // method is the method's own (`payment_methods.fiscal_code`), not a column of every purchase.
    await db.admin.query(
      `INSERT INTO payment_methods (organization_id, code, name, kind, fiscal_code) VALUES ($1, 'TRANSFER', 'Transferencia', 'BANK_TRANSFER', '04')`,
      [org],
    );
    const bill = (vendor: string, document: string | null, status: string, date: string) =>
      one(
        `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, total_in_base_currency,
                                   version, status, services_amount, goods_amount, tax_amount, fiscal_attributes, payment_method_code, currency_code, supplier_name, supplier_tax_id, supplier_tax_id_type, supplier_tax_id_country, supplier_country)
         VALUES ($1, $2, $3, $4, $4, 1180, 1180, 1, $5, 0, 1000, 180, '{"purchaseCategory": "02"}'::jsonb, 'TRANSFER', 'DOP', (SELECT name FROM suppliers WHERE id = $2), (SELECT "taxId" FROM suppliers WHERE id = $2), (SELECT identity_document_type_code FROM suppliers WHERE id = $2), (SELECT identity_document_country FROM suppliers WHERE id = $2), (SELECT country FROM suppliers WHERE id = $2)) RETURNING id`,
        [org, vendor, document, date, status],
      );
    const localBill = await bill(local, 'B0100000501', 'OPEN', '2026-10-10');
    await bill(local, 'B0100000502', 'DRAFT', '2026-10-11');
    await bill(local, 'B0100000503', 'VOID', '2026-10-11');
    await bill(local, 'B0100000504', 'OPEN', '2026-09-30');
    await bill(local, null, 'OPEN', '2026-10-13');
    await bill(foreign, null, 'OPEN', '2026-10-12');
    await bill(unknownCountry, 'B0100000505', 'OPEN', '2026-10-14');
    // Received in August and September, paid in October. The one with a withholding is sent again
    // in October's 606 to report it («remisión por segunda vez»); the other was declared already.
    const paidInOctober = async (document: string, date: string, withheld: number) =>
      db.admin.query(
        `UPDATE vendor_bills SET status = 'PAID', paid_at = '2026-10-05', tax_withheld = $2 WHERE id = $1`,
        [await bill(local, document, 'OPEN', date), withheld],
      );
    await paidInOctober('B0100000506', '2026-08-20', 54);
    await paidInOctober('B0100000507', '2026-09-15', 0);
    const note = (number: string, document: string | null, status: string, date: string) =>
      db.admin.query(
        `INSERT INTO vendor_debit_note (organization_id, vendor_bill_id, reason, amount, date, status, number,
                                        supplier_fiscal_number, tax_amount)
         VALUES ($1, $2, 'Devolución parcial', 118, $3, $4, $5, $6, 18)`,
        [org, localBill, date, status, number, document],
      );
    await note('ND-2026-000001', 'B0400000077', 'POSTED', '2026-10-28');
    await note('ND-2026-000002', 'B0400000078', 'VOID', '2026-10-29');

    const registry = new PurchaseFiscalRecordsRegistry();
    provider = new PurchaseFiscalRecordsProvider(db.uow.getRepository(VendorBill), db.uow.getRepository(VendorDebitNote), registry, selfIssuedBills(db.uow));
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  afterAll(() => db?.close());

  it('606: the issued bills with a document number of the month, then the posted supplier credit note paired with its bill', () =>
    db.asTenant(organizationId, async () => {
      const documents = await provider.fiscalDocuments({ organizationId, ...period });
      // Not the draft, not the voided bill, not September's, not the unnumbered one, not the voided
      // note, not the earlier bill paid this month without a withholding. The earlier one paid this
      // month with a withholding comes first, on its own date.
      expect(documents.map((d) => [d.kind, d.fiscalNumber])).toEqual([
        ['bill', 'B0100000506'],
        ['bill', 'B0100000501'],
        ['bill', 'B0100000505'],
        ['credit_note', 'B0400000077'],
      ]);
      expect(documents[0]).toMatchObject({ date: '2026-08-20', paidOn: '2026-10-05', taxWithheld: 54 });
      expect(documents[1]).toMatchObject({
        supplierTaxId: '101010632',
        goodsAmount: 1000,
        taxAmount: 180,
        // What the market's authority asked about the purchase, by the keys that market declares.
        fiscalAttributes: { purchaseCategory: '02' },
        // Read from the method that settled it, not from a code stored on the purchase.
        paymentFiscalCode: '04',
      });
      expect(documents[3]).toMatchObject({
        modifiedFiscalNumber: 'B0100000501',
        supplierTaxId: '101010632',
        taxAmount: 18,
        // A note is classified as the purchase it corrects; how that purchase was paid is not what
        // the note says, so a return that codes that column codes it itself.
        fiscalAttributes: { purchaseCategory: '02' },
        paymentFiscalCode: null,
      });
    }));

  it('609: purchases from a supplier abroad only; a supplier with no country is taken as local', () =>
    db.asTenant(organizationId, async () => {
      const documents = await provider.foreignPurchases({ organizationId, ...period }, 'DO');
      expect(documents.map((d) => d.supplierName)).toEqual(['QA Supplier Inc']);
      expect(documents[0]).toMatchObject({ supplierCountry: 'US', total: 1180 });
    }));

  // Last: it rewrites the suppliers' records.
  it('606 and 609: the supplier as each bill froze them, whatever their record says now (L-8c)', () =>
    db.asTenant(organizationId, async () => {
      await db.admin.query(`UPDATE suppliers SET name = 'QA Suplidor Renombrado', "taxId" = '131190316' WHERE id = $1`, [suppliers.local]);
      await db.admin.query(`UPDATE suppliers SET name = 'QA Supplier Moved', country = 'DO' WHERE id = $1`, [suppliers.foreign]);

      const filed = await provider.fiscalDocuments({ organizationId, ...period });
      expect(filed[1]).toMatchObject({
        supplierName: 'QA Suplidor Local',
        supplierTaxId: '101010632',
        supplierTaxIdType: 'RNC',
        supplierTaxIdCountry: 'DO',
        supplierCountry: 'DO',
      });
      expect(filed[3]).toMatchObject({ supplierName: 'QA Suplidor Local', supplierTaxId: '101010632', supplierTaxIdType: 'RNC' });
      // Established abroad when the purchase was made: still a purchase from abroad.
      const abroad = await provider.foreignPurchases({ organizationId, ...period }, 'DO');
      expect(abroad.map((d) => [d.supplierName, d.supplierCountry])).toEqual([['QA Supplier Inc', 'US']]);
    }));
});
