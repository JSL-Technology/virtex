import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { ExternalEffectDisabledError } from '../../config/external-effects';
import { ReceivedDocumentVerifierRegistry } from '../../contracts/fiscal-records/received-document-verification.contract';
import { ReceivedFiscalDocument } from '../entities/received-fiscal-document.entity';
import { AuthorityServiceNotOfferedError, type ReceivedDocumentVerdict } from '../regimes/fiscal-regime.types';
import { ReceivedDocumentVerificationService } from './received-document-verification.service';

/**
 * The authority's word on a supplier's document, asked and kept against the migrated schema
 * (audit 2026-12-12, H-04).
 */
describeWithDb('received document verification, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let service: ReceivedDocumentVerificationService;
  const registry = new ReceivedDocumentVerifierRegistry();
  const ids: Record<string, string> = {};
  // The DGII's «Consulta de estado e-CF», as the adapter answers it.
  const verifyReceived = jest.fn(
    async (_org: string, _manager: unknown, _query: { documentNumber: string }): Promise<ReceivedDocumentVerdict> => ({
      status: 'ACCEPTED',
      total: 1180,
      raw: { codigo: 1, estado: 'Aceptado' },
    }),
  );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'received-verification');
    const received = async (kind: string, status: string, number: string) =>
      (
        await db.admin.query(
          `INSERT INTO received_fiscal_documents (organization_id, country_code, kind, issuer_tax_id, buyer_tax_id, document_number,
                                                  document_type, issue_date, total, status, payload)
           VALUES ($1, 'DO', $2, '130862346', '131246753', $3, '31', '2026-09-05', 1180, $4, '<ECF/>') RETURNING id`,
          [organizationId, kind, number, status],
        )
      )[0].id as string;
    ids.document = await received('FISCAL_DOCUMENT', 'RECEIVED', 'E310000000124');
    ids.approval = await received('COMMERCIAL_APPROVAL', 'ACCEPTED', 'E310000000009');
    service = new ReceivedDocumentVerificationService(
      db.uow.getRepository(ReceivedFiscalDocument),
      { forCountry: () => ({ verifyReceived }) } as never,
      registry,
      db.uow,
    );
    service.onModuleInit();
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  const reset = () =>
    db.admin.query(
      `UPDATE "received_fiscal_documents" SET "authority_status" = NULL, "authority_checked_at" = NULL, "authority_response" = NULL WHERE "id" = $1`,
      [ids.document],
    );
  const stored = async () =>
    (
      await db.admin.query(
        `SELECT authority_status, authority_checked_at, authority_response FROM received_fiscal_documents WHERE id = $1`,
        [ids.document],
      )
    )[0];

  beforeEach(async () => {
    verifyReceived.mockClear();
    await reset();
  });

  it('answers through the registry Purchasing asks', () =>
    db.asTenant(organizationId, async () => {
      await expect(registry.verify(organizationId, ids.document)).resolves.toMatchObject({ checked: true, status: 'ACCEPTED' });
    }));

  it('keeps an acceptance on the document, with the answer, and asks only once', () =>
    db.asTenant(organizationId, async () => {
      await service.verify(organizationId, ids.document);
      await service.verify(organizationId, ids.document);
      expect(verifyReceived).toHaveBeenCalledTimes(1);
      expect(verifyReceived.mock.calls[0][2]).toMatchObject({ issuerTaxId: '130862346', documentNumber: 'E310000000124' });
      expect(await stored()).toMatchObject({
        authority_status: 'ACCEPTED',
        authority_checked_at: expect.any(Date),
        authority_response: { codigo: 1 },
      });
    }));

  it('asks again while the authority does not hold the document', () =>
    db.asTenant(organizationId, async () => {
      verifyReceived.mockResolvedValueOnce({ status: 'NOT_FOUND', total: null, raw: { codigo: 0 } });
      await expect(service.verify(organizationId, ids.document)).resolves.toMatchObject({ status: 'NOT_FOUND' });
      await expect(service.verify(organizationId, ids.document)).resolves.toMatchObject({ status: 'ACCEPTED' });
      expect(verifyReceived).toHaveBeenCalledTimes(2);
    }));

  it('treats an acceptance of another total as not this document', () =>
    db.asTenant(organizationId, async () => {
      verifyReceived.mockResolvedValueOnce({ status: 'ACCEPTED', total: 118, raw: { codigo: 1, montoTotal: 118 } });
      await expect(service.verify(organizationId, ids.document)).resolves.toMatchObject({ status: 'REJECTED' });
      expect((await stored()).authority_status).toBe('REJECTED');
    }));

  it('says no question could be asked where the process may not call out, and lets a failure through', () =>
    db.asTenant(organizationId, async () => {
      verifyReceived.mockRejectedValueOnce(new ExternalEffectDisabledError('fiscal' as never));
      await expect(service.verify(organizationId, ids.document)).resolves.toEqual({
        checked: false,
        reason: 'external_effects_disabled',
      });
      verifyReceived.mockRejectedValueOnce(new Error('ECONNRESET'));
      await expect(service.verify(organizationId, ids.document)).rejects.toThrow('ECONNRESET');
      expect((await stored()).authority_status).toBeNull();
    }));

  it('says no question could be asked where the environment publishes no status query, and stores no answer (R-21)', () =>
    db.asTenant(organizationId, async () => {
      // The DGII's certification publishes no «Consulta de estado»: the adapter says so, sending nothing.
      verifyReceived.mockRejectedValueOnce(
        new AuthorityServiceNotOfferedError('einvoicing.do.ecf_validity_not_offered_in_environment', 'CerteCF'),
      );
      await expect(service.verify(organizationId, ids.document)).resolves.toEqual({
        checked: false,
        reason: 'not_offered_in_environment',
      });
      expect((await stored()).authority_status).toBeNull();
    }));

  it('refuses what is not a received purchase document', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.verify(organizationId, ids.approval)).rejects.toMatchObject({
        messageKey: 'accounts_payable.received_document_not_a_purchase',
      });
    }));

  afterAll(() => db?.close());
});
