import { DataSource } from 'typeorm';
import { InvoiceFiscalValidity } from '@virtex/shared/types';
import { Invoice } from './entities/invoice.entity';
import { InvoicesService } from './invoices.service';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openTestDataSource,
  purgeFiscalRecords,
} from '../common/database/testing/integration-db';

/**
 * QA-20 (QA 2026-12-19): the authority rejected E310000000004, and the register and the document's
 * header still read «Por cobrar», like any other sale on the books. A document the authority rejected
 * or never received is not valid. Each listed invoice now says why the authority holds nothing valid
 * for it, and the register can be filtered on that, so a filter on a stored status (Por cobrar,
 * Pagada) returns the rows its badge names.
 *
 * Run against the migrated schema: the cause is SQL (`unreceivedCauseSql`), and so is the filter.
 */
describeWithDb('the invoice register and documents without fiscal validity (QA-20)', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  let organizationId: string;
  let customerId: string;
  let service: InvoicesService;
  const ids: Record<string, string> = {};

  const invoice = async (name: string, status: string, fiscalNumber: string | null) => {
    const id = await newId(ds);
    await ds.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-18', '2026-12-18', 10000, 1800, 11800, 11800, 1, $4, $5, $6, 'DOP')`,
      [id, organizationId, `QA20-${name}`, customerId, status, fiscalNumber],
    );
    ids[name] = id;
    return id;
  };
  const submission = (invoiceId: string, fiscalNumber: string, status: string, over: { refusal?: object; review?: boolean } = {}) =>
    ds.query(
      `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status,
                                       refusal, review_required_at)
       VALUES ($1, $2, 'DO', 'e-CF', $3, '31', $4, $5::jsonb, $6)`,
      [organizationId, invoiceId, fiscalNumber, status, over.refusal ? JSON.stringify(over.refusal) : null, over.review ? new Date() : null],
    );
  const listed = async (fiscalValidity?: InvoiceFiscalValidity, status?: string) => {
    const page = await service.findAll(organizationId, { fiscalValidity, status: status as never, limit: 200 });
    return new Map(page.items.map((item) => [item.invoiceNumber.replace('QA20-', ''), item.fiscalCause]));
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'inv-qa20');
    [{ id: customerId }] = await ds.query(
      `INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`,
      [organizationId],
    );
    service = Object.create(InvoicesService.prototype) as InvoicesService;
    Object.assign(service, { invoicesRepository: ds.getRepository(Invoice), dataSource: ds });

    // E31 #4 of the QA run: the authority rejected it; it is still owed and still on the books.
    await submission(await invoice('rejected', 'Pending', 'E310000000004'), 'E310000000004', 'REJECTED');
    await submission(await invoice('accepted', 'Pending', 'E310000000001'), 'E310000000001', 'ACCEPTED');
    // Its regime's own rules refused to build it and the outbox handed it to a person (QA-05).
    const refusal = { issues: [{ field: 'buyer', messageKey: 'einvoicing.do.buyer_required' }] };
    await submission(await invoice('never', 'Pending', 'E450000000001'), 'E450000000001', 'ERROR', { refusal, review: true });
    // An error the outbox still retries: the document may yet reach the authority.
    await submission(await invoice('retrying', 'Pending', 'E310000000007'), 'E310000000007', 'ERROR');
    // Rejected, then annulled: it already left every book the authority reads.
    await submission(await invoice('annulled', 'Void', 'E310000000008'), 'E310000000008', 'REJECTED');
    // A note the authority rejected is no more valid than an invoice it rejected.
    await submission(await invoice('note', 'Credit Note', 'E340000000002'), 'E340000000002', 'REJECTED');
    await submission(await invoice('paid-rejected', 'Paid', 'E320000000009'), 'E320000000009', 'REJECTED');
    // Issued on paper during a contingency: valid, whatever the authority said of the e-CF replacing it (R-03).
    const [contingency] = await ds.query(
      `INSERT INTO fiscal_contingencies (organization_id, country_code, scope, reason, started_at, ended_at)
       VALUES ($1, 'DO', 'TOTAL', 'QA', '2026-12-17T12:00:00Z', '2026-12-19T12:00:00Z') RETURNING id`,
      [organizationId],
    );
    await submission(await invoice('paper', 'Pending', 'B0100000004'), 'E310000000010', 'REJECTED');
    await ds.query(
      `UPDATE fiscal_submissions SET replaces_fiscal_number = 'B0100000004', replaces_issued_on = '2026-12-18', contingency_id = $2 WHERE invoice_id = $1`,
      [ids.paper, contingency.id],
    );
    // Never sent to an authority at all.
    await invoice('manual', 'Pending', null);
  });

  afterAll(async () => {
    await purgeFiscalRecords(ds, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await ds.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(ds, organizationId);
  });

  it('says, of each listed invoice, why the authority holds nothing valid for it', async () => {
    const all = await listed();
    expect(Object.fromEntries(all)).toEqual({
      rejected: 'REJECTED',
      accepted: null,
      never: 'NEVER_DELIVERED',
      retrying: null,
      annulled: 'REJECTED',
      note: 'REJECTED',
      'paid-rejected': 'REJECTED',
      paper: null,
      manual: null,
    });
  });

  it('lists only the live documents without fiscal validity, and leaves them out of a filter on a stored status', async () => {
    expect([...(await listed(InvoiceFiscalValidity.NONE)).keys()].sort()).toEqual(['never', 'note', 'paid-rejected', 'rejected']);
    // «Por cobrar» no longer returns the rejected E31 the QA run found there.
    expect([...(await listed(InvoiceFiscalValidity.VALID, 'Pending')).keys()].sort()).toEqual(['accepted', 'manual', 'paper', 'retrying']);
    // An annulled document stays where its status puts it.
    expect([...(await listed(InvoiceFiscalValidity.VALID, 'Void')).keys()]).toEqual(['annulled']);
  });

  // V-14: the page called a printed B01 «e-NCF». Which kind it is comes from the market's catalogue.
  it('tells the document page whether its type is electronic', async () => {
    const person = await newId(ds);
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
    await expect(service.findForPage(ids['paper'], organizationId, person)).resolves.toMatchObject({ fiscalNumber: 'B0100000004', electronic: false });
    await expect(service.findForPage(ids['accepted'], organizationId, person)).resolves.toMatchObject({ fiscalNumber: 'E310000000001', electronic: true });
  });

  it('sends a paper invoice whose replacement was rejected to a credit note, not to an annulment nobody may make (R-03)', async () => {
    const blockerOf = async (name: string) =>
      (service as unknown as { cancellationBlocker: (...args: unknown[]) => Promise<string | null> }).cancellationBlocker(
        await ds.getRepository(Invoice).findOneByOrFail({ id: ids[name] }),
        { kind: 'REPORT', reasonCatalogue: 'INVOICE_CANCELLATION' },
        organizationId,
        ds.manager,
      );
    expect(await blockerOf('paper')).toBe('invoices.cancellation_credit_note_only');
    expect(await blockerOf('rejected')).toBe('invoices.cancellation_rejected_use_annulment');
  });
});
