import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  AppRoleHarness,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../../common/database/testing/integration-db';
import { createTestTaxpayer } from '../../../common/database/testing/test-taxpayer';
import { IssuedFiscalNumbersRegistry } from '../../../contracts/fiscal-records/issued-fiscal-numbers.registry';
import { InvoiceIssuedFiscalNumbers } from '../../../invoices/issued-fiscal-numbers.source';
import { FiscalDocumentEvent, FiscalDocumentEventKind } from '../../entities/fiscal-document-event.entity';
import { FiscalSubmissionStatus } from '../../entities/fiscal-submission.entity';
import { FiscalDocumentRange } from '../../entities/fiscal-document-range.entity';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { DgiiAuthService } from './dgii-auth.service';
import { DgiiReceptionResult, DgiiTransportService } from './dgii-transport.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import { DgiiEventTransmission } from './dgii-event-transmission';
import { DgiiRangeVoidService } from './dgii-range-void.service';
import { EcfSignerService } from './ecf-signer.service';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import { UnusedNumbersService } from '../../services/unused-numbers.service';
import { UnprocessableEntityError } from '../../../i18n/localized.exception';
import { authorisationFile } from '../cl/authorised-folios.testing';
import { siiRut } from '../cl/sii-rut';
import { assignTestTaxId } from '../../../common/database/testing/test-taxpayer';

/**
 * Declaring to the DGII the numbers of a range that will never be used, against a real PostgreSQL.
 *
 * Nothing tested this, and it was wrong in the way that matters most: the stretch was checked
 * against the number LAST issued as if it were the next one, so the DGII was told that an e-NCF
 * already on a customer's invoice did not exist — and the cursor then skipped one number nobody
 * declared. What is pinned here is what an annulment must never do: name an issued number, leave a
 * declared one drawable, move the cursor back, or let an invoice be numbered from the stretch while
 * the DGII is being asked — and, since R-18, hold the range's lock while it is: the numbers are
 * closed first, in a short transaction, and the DGII is told after, until it takes the declaration.
 *
 * The exchange with the DGII is a test double — nothing leaves this process. The ranges, their
 * lock and the message rows are the real ones.
 */
describeWithDb('declaring unused numbers void (ANECF)', () => {
  jest.setTimeout(120_000);

  const TODAY = '2026-11-09';
  const ACCEPTED: DgiiReceptionResult = { trackId: 'trk-1', estado: 'Aceptado', mensajes: [], raw: { estado: 'Aceptado' } };
  const REJECTED: DgiiReceptionResult = { trackId: 'trk-2', estado: 'Rechazado', mensajes: ['Secuencia inválida'], raw: {} };

  let db: AppRoleHarness;
  let ranges: FiscalRangeService;
  let service: DgiiRangeVoidService;
  let organizationId: string;
  const voidAtDgii = jest.fn<Promise<DgiiReceptionResult>, [string, string, string]>();
  // Where the company works: the DGII publishes the annulment of ranges everywhere but certification.
  const offeredAtDgii = jest.fn<Promise<{ offered: boolean; environment: string }>, [string, string]>();

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const issued = new IssuedFiscalNumbersRegistry();
    new InvoiceIssuedFiscalNumbers(issued).onModuleInit();
    // A real vault: the Chilean range registered below carries the SII's authorisation, encrypted
    // at rest as every range's secret is.
    ranges = new FiscalRangeService(
      new CertificateVaultService({
        get: (key: string) => (key === 'SIGNING_CERT_ENCRYPTION_KEY' ? 'clave-de-pruebas-suficientemente-larga' : undefined),
      } as unknown as ConfigService),
      issued,
    );
    const transmission = new DgiiEventTransmission(
      db.uow.getRepository(FiscalDocumentEvent),
      // An active certificate of the DGII's regime: what it holds is the signer's business.
      { findOne: async () => ({ notAfter: new Date(Date.now() + 86_400_000) }) } as never,
      // By entity name: the class belongs to another module (verify:boundaries).
      db.uow.getRepository('Organization') as never,
      { load: () => ({ privateKeyPem: '', certificatePem: '' }) } as unknown as CertificateVaultService,
      { getToken: async () => 'token' } as unknown as DgiiAuthService,
      db.uow,
    );
    service = new DgiiRangeVoidService(
      db.uow.getRepository(FiscalDocumentEvent),
      transmission,
      // Signing is exercised where it belongs; here the message travels as built.
      { sign: (xml: string) => xml } as unknown as EcfSignerService,
      new DgiiEventXmlBuilder(),
      { voidSequenceRange: voidAtDgii, offers: offeredAtDgii } as unknown as DgiiTransportService,
      ranges,
      db.uow,
      new DgiiSchemaValidatorService(),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    voidAtDgii.mockReset();
    offeredAtDgii.mockReset();
    offeredAtDgii.mockResolvedValue({ offered: true, environment: 'TesteCF' });
    // An RNC of its own, valid and drawn for this test: one from the clock had no check digit, and two
    // workers in the same millisecond held the same one (`UQ_organizations_tax_id_country`).
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-ANECF'));
    // E31 1–100 in force, with number 1 already on a document.
    await db.uow.within(organizationId, () => db.uow.transaction((manager) =>
      ranges.register(manager, { organizationId, countryCode: 'DO', documentType: 'E31', startsAt: 1, endsAt: 100, validUntil: '2027-12-31', today: TODAY }),
    ));
    await draw();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await deleteTestOrganizations(db.admin, organizationId);
  });

  const draw = (documentType = 'E31') =>
    db.uow.within(organizationId, () => db.uow.transaction((manager) => ranges.drawNext(manager, { organizationId, countryCode: 'DO', documentType, today: TODAY })));
  const cursor = async () =>
    Number((await db.admin.getRepository(FiscalDocumentRange).findOneByOrFail({ organizationId, countryCode: 'DO', documentType: 'E31' })).currentSequence);
  const messages = () =>
    db.admin.getRepository(FiscalDocumentEvent).find({ where: { organizationId, kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID }, order: { createdAt: 'ASC' } });

  it('declares exactly the stretch asked for, as the DGII writes it, and closes it here first', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockImplementation(async () => {
        // Closed and committed before the DGII is asked.
        expect(await cursor()).toBe(10);
        return ACCEPTED;
      });

      const message = await service.voidRange(organizationId, { type: 'e31', from: 2, to: 10 });

      expect(message).toMatchObject({ status: FiscalSubmissionStatus.ACCEPTED, documentType: 'E31', sequenceFrom: '2', sequenceTo: '10', trackingId: 'trk-1' });
      expect(message.stretchClosedAt).toBeInstanceOf(Date);
      expect(message).toMatchObject({ attempts: 1, inFlightUntil: null, notice: null });
      const xml = voidAtDgii.mock.calls[0][2];
      // The issued number (1) is not in the declaration, and nine numbers are: 2 through 10.
      expect(xml).toContain('<SecuenciaeNCFDesde>E310000000002</SecuenciaeNCFDesde>');
      expect(xml).toContain('<SecuenciaeNCFHasta>E310000000010</SecuenciaeNCFHasta>');
      expect(xml).toContain('<TipoeCF>31</TipoeCF>');
      expect(xml).toContain('<CantidadeNCFAnulados>9</CantidadeNCFAnulados>');
      // The declared numbers are never drawn, and the first one after them is not skipped.
      expect((await draw()).number).toBe(11);
    }));

  it('refuses a stretch that names an issued number or leaves a gap, before anything is built', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.voidRange(organizationId, { type: 'E31', from: 1, to: 10 })).rejects.toMatchObject({
        messageKey: 'einvoicing.range_stretch_already_issued',
      });
      await expect(service.voidRange(organizationId, { type: 'E31', from: 5, to: 10 })).rejects.toMatchObject({
        messageKey: 'einvoicing.range_stretch_must_start_at_next',
      });
      await expect(service.voidRange(organizationId, { type: 'E31', from: 2, to: 101 })).rejects.toMatchObject({
        messageKey: 'einvoicing.range_stretch_beyond_end',
      });

      expect(voidAtDgii).not.toHaveBeenCalled();
      expect(await messages()).toHaveLength(0);
      expect(await cursor()).toBe(1);
    }));

  /**
   * R-18: from the closure on, the stretch is the company's decision. A refusal used to hand the
   * numbers back — after the range had been held, and every invoice of the type with it, for the
   * whole exchange. Now they stay closed, and the same stretch asked again is declared again, never
   * closed again.
   */
  it('keeps the numbers closed when the DGII refuses, and declares the same stretch again on request', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockResolvedValueOnce(REJECTED);

      const refused = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });

      expect(refused.status).toBe(FiscalSubmissionStatus.REJECTED);
      expect(refused.messages).toEqual(['Secuencia inválida']);
      expect(await cursor()).toBe(10);
      expect((await draw()).number).toBe(11);

      voidAtDgii.mockResolvedValueOnce(ACCEPTED);
      const again = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });

      expect(again).toMatchObject({ id: refused.id, status: FiscalSubmissionStatus.ACCEPTED, attempts: 2 });
      expect(voidAtDgii).toHaveBeenCalledTimes(2);
      expect(await messages()).toHaveLength(1);
      // Number 11 was drawn meanwhile: nothing moved back.
      expect((await draw()).number).toBe(12);
    }));

  it('keeps the numbers closed when the DGII cannot be reached, says so as its own notice, and the reconciler declares them', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockRejectedValueOnce(new ServiceUnavailableException('DGII no disponible'));

      const message = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });

      // An outage is retriable; a refusal is not.
      expect(message.status).toBe(FiscalSubmissionStatus.CONTINGENCY);
      expect(await cursor()).toBe(10);
      // This application's notice, never among the authority's words (QA-25); one transmission opened.
      expect(message.messages ?? []).toEqual([]);
      expect(message.notice).toMatchObject({ messageKey: 'einvoicing.events.authority_unreachable', occurrences: 1 });
      expect(message.attempts).toBe(1);

      voidAtDgii.mockResolvedValueOnce(ACCEPTED);
      expect(await service.redeclareUndeclaredVoids(organizationId)).toBe(1);
      const [declared] = await messages();
      expect(declared).toMatchObject({ status: FiscalSubmissionStatus.ACCEPTED, attempts: 2, notice: null, inFlightUntil: null });
      // Taken: nothing is left for the next pass.
      expect(await service.redeclareUndeclaredVoids(organizationId)).toBe(0);
      expect(voidAtDgii).toHaveBeenCalledTimes(2);
    }));

  /**
   * R-21: the DGII publishes no «Anulación de rangos» for certification. The numbers used to be
   * closed and the declaration sent to an address that does not exist, to fail as an outage and be
   * retried for ever; now nothing is closed, and the company is told why.
   */
  it('closes nothing and declares nothing in certification, where the DGII publishes no annulment of ranges', () =>
    db.asTenant(organizationId, async () => {
      offeredAtDgii.mockResolvedValue({ offered: false, environment: 'CerteCF' });

      const refusal = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 }).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(UnprocessableEntityError);
      expect(refusal).toMatchObject({ messageKey: 'einvoicing.do.range_void_not_offered_in_environment', params: { environment: 'CerteCF' } });

      expect(voidAtDgii).not.toHaveBeenCalled();
      expect(await messages()).toHaveLength(0);
      expect(await cursor()).toBe(1);
      expect((await draw()).number).toBe(2);
    }));

  it('stops, with that reason and without retrying, a declaration closed before the company moved to certification', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockRejectedValueOnce(new ServiceUnavailableException('DGII no disponible'));
      const closed = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });
      expect(closed.status).toBe(FiscalSubmissionStatus.CONTINGENCY);

      offeredAtDgii.mockResolvedValue({ offered: false, environment: 'CerteCF' });
      expect(await service.redeclareUndeclaredVoids(organizationId)).toBe(1);

      const [stopped] = await messages();
      expect(stopped).toMatchObject({ status: FiscalSubmissionStatus.ERROR, attempts: 1, inFlightUntil: null });
      expect(stopped.notice).toMatchObject({ messageKey: 'einvoicing.do.range_void_not_offered_in_environment', params: { environment: 'CerteCF' } });
      expect(voidAtDgii).toHaveBeenCalledTimes(1);
      // Not picked again by the next pass: it waits for a person, and the numbers stay closed.
      expect(await service.redeclareUndeclaredVoids(organizationId)).toBe(0);
      expect(await cursor()).toBe(10);
    }));

  it('declares nothing, and records nothing, when closing the numbers here fails', () =>
    db.asTenant(organizationId, async () => {
      jest.spyOn(ranges, 'closeThrough').mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 })).rejects.toThrow('connection lost');

      expect(voidAtDgii).not.toHaveBeenCalled();
      expect(await messages()).toHaveLength(0);
      expect(await cursor()).toBe(1);
    }));

  it('closes, without declaring twice, a stretch the DGII took before the closure came first', () =>
    db.asTenant(organizationId, async () => {
      // A declaration from before R-18: taken by the DGII, and its closure here never committed.
      await db.admin.getRepository(FiscalDocumentEvent).save({
        organizationId,
        countryCode: 'DO',
        regime: 'DGII e-CF',
        kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID,
        documentType: 'E31',
        sequenceFrom: '2',
        sequenceTo: '10',
        status: FiscalSubmissionStatus.ACCEPTED,
        attempts: 1,
      });

      const resumed = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });

      expect(resumed.status).toBe(FiscalSubmissionStatus.ACCEPTED);
      expect(voidAtDgii).not.toHaveBeenCalled();
      expect(await messages()).toHaveLength(1);
      expect((await draw()).number).toBe(11);
    }));

  // It set the cursor back to the stretch's end: the next invoice took a number already issued.
  it('never moves the cursor back when a declared stretch is asked for again after more numbers were drawn', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockResolvedValue(ACCEPTED);
      await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });
      expect((await draw()).number).toBe(11);
      expect((await draw()).number).toBe(12);

      const again = await service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });

      expect(again.status).toBe(FiscalSubmissionStatus.ACCEPTED);
      expect(voidAtDgii).toHaveBeenCalledTimes(1);
      expect(await cursor()).toBe(12);
      expect((await draw()).number).toBe(13);
    }));

  /**
   * R-18: the range's lock was held for the whole exchange, and every invoice of the type waited
   * behind it — with a pooled connection each — for as long as the DGII took to answer.
   */
  it('holds no lock while the DGII is asked: an invoice drawn meanwhile takes the first number past the stretch at once', () =>
    db.asTenant(organizationId, async () => {
      let answer: (result: DgiiReceptionResult) => void = () => undefined;
      let asked: () => void = () => undefined;
      const dgiiAsked = new Promise<void>((resolve) => (asked = resolve));
      voidAtDgii.mockImplementation(
        () =>
          new Promise<DgiiReceptionResult>((resolve) => {
            answer = resolve;
            asked();
          }),
      );

      const voiding = service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 });
      await dgiiAsked;
      const drawing = draw();
      const state = await Promise.race([
        drawing.then(() => 'numbered'),
        new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 2_000)),
      ]);
      expect(state).toBe('numbered');
      // Never from the stretch the DGII is being told about at this very moment.
      expect((await drawing).number).toBe(11);
      // Asked again while the first transmission is in flight: refused, not sent twice.
      await expect(service.voidRange(organizationId, { type: 'E31', from: 2, to: 10 })).rejects.toMatchObject({
        messageKey: 'einvoicing.do.range_void_in_flight',
      });
      expect(await service.redeclareUndeclaredVoids(organizationId)).toBe(0);

      answer(ACCEPTED);
      expect((await voiding).status).toBe(FiscalSubmissionStatus.ACCEPTED);
      expect(voidAtDgii).toHaveBeenCalledTimes(1);
    }));

  it('retires a range whose last numbers were declared void', () =>
    db.asTenant(organizationId, async () => {
      voidAtDgii.mockResolvedValue(ACCEPTED);
      await service.voidRange(organizationId, { type: 'E31', from: 2, to: 100 });

      expect(await db.admin.getRepository(FiscalDocumentRange).countBy({ organizationId, documentType: 'E31', isActive: true })).toBe(0);
      await expect(draw()).rejects.toMatchObject({ messageKey: 'einvoicing.no_active_authorized_range_document_type' });
    }));

  // QA-15: unused numbers are left where no document will take them, and only the range in force
  // could be declared; and nothing said which ones there were.
  describe('the numbers no document carries, wherever they were left (QA-15)', () => {
    let unused: UnusedNumbersService;
    let country: string;

    beforeEach(() => {
      country = 'DO';
      voidAtDgii.mockResolvedValue(ACCEPTED);
      unused = new UnusedNumbersService(
        { forCountry: (code: string) => (code === 'DO' ? { rangeVoids: service } : undefined) } as never,
        { resolve: async () => country } as never,
        ranges,
        db.uow,
      );
    });

    /** The document that carried it was withdrawn, or annulled after the DGII rejected it. */
    const giveBack = (sequence: number) =>
      db.uow.within(organizationId, () => db.uow.transaction((manager) =>
        ranges.releaseUnspent(manager, {
          organizationId, countryCode: 'DO', documentType: 'E31', series: null, sequence, validUntil: '2027-12-31', submissionId: null,
          fiscalNumber: `E31${String(sequence).padStart(10, '0')}`,
        }),
      ));
    const supersede = () =>
      db.uow.within(organizationId, () => db.uow.transaction((manager) =>
        ranges.register(manager, { organizationId, countryCode: 'DO', documentType: 'E31', startsAt: 101, endsAt: 200, validUntil: '2027-12-31', today: TODAY }),
      ));

    it('names each stretch, as the DGII writes its numbers', () =>
      db.asTenant(organizationId, async () => {
        for (let n = 0; n < 5; n += 1) await draw(); // 2 through 6
        for (const number of [2, 3, 5]) await giveBack(number);
        await supersede();

        const voidable = await unused.voidable(organizationId);

        expect(voidable?.limitation).toBeNull();
        expect(voidable?.stretches.map(({ from, to, count, origin, inForce }) => ({ from, to, count, origin, inForce }))).toEqual([
          { from: 2, to: 3, count: 2, origin: 'RELEASED', inForce: false },
          { from: 5, to: 5, count: 1, origin: 'RELEASED', inForce: false },
          { from: 7, to: 100, count: 94, origin: 'UNISSUED', inForce: false },
          { from: 101, to: 200, count: 100, origin: 'UNISSUED', inForce: true },
        ]);
        expect(voidable?.stretches[2]).toMatchObject({ documentType: 'E31', firstNumber: 'E310000000007', lastNumber: 'E310000000100', validUntil: '2027-12-31' });
      }));

    // A number given back, used and given back again kept its «used» mark from the first time: no
    // document took it, and it was missing from the list of those that could be declared void.
    it('counts a number given back again after it was reused', () =>
      db.asTenant(organizationId, async () => {
        const { number: taken } = await draw();
        await giveBack(taken);
        expect((await draw()).number).toBe(taken);
        await giveBack(taken);

        expect((await unused.voidable(organizationId))?.stretches[0]).toMatchObject({ from: taken, origin: 'RELEASED' });
        expect((await draw()).number).toBe(taken);
      }));

    it('declares the ones a superseded range kept, without touching the range in force', () =>
      db.asTenant(organizationId, async () => {
        await supersede();

        const message = await unused.declareVoid(organizationId, { type: 'E31', from: 2, to: 100 });

        expect(message.status).toBe(FiscalSubmissionStatus.ACCEPTED);
        expect(voidAtDgii.mock.calls[0][2]).toContain('<CantidadeNCFAnulados>99</CantidadeNCFAnulados>');
        expect((await unused.voidable(organizationId))?.stretches).toMatchObject([{ from: 101, to: 200 }]);
        expect((await draw()).number).toBe(101);
      }));

    it('declares the ones a document gave back, and never hands them out', () =>
      db.asTenant(organizationId, async () => {
        await draw(); // 2
        await draw(); // 3
        await giveBack(2);
        await giveBack(3);

        await unused.declareVoid(organizationId, { type: 'E31', from: 2, to: 3 });

        const xml = voidAtDgii.mock.calls[0][2];
        expect(xml).toContain('<SecuenciaeNCFDesde>E310000000002</SecuenciaeNCFDesde>');
        expect(xml).toContain('<SecuenciaeNCFHasta>E310000000003</SecuenciaeNCFHasta>');
        expect((await unused.voidable(organizationId))?.stretches).toMatchObject([{ from: 4, to: 100 }]);
        // They went first; now the next document takes the first one never issued.
        expect((await draw()).number).toBe(4);
      }));

    it('declares nothing while one number of the stretch is on a document', () =>
      db.asTenant(organizationId, async () => {
        await draw(); // 2
        await draw(); // 3
        await giveBack(2);
        const refused = { messageKey: 'einvoicing.range_stretch_already_issued' };

        // 3 is on a document; 1 too; and a stretch from the one given back into those never issued takes 3 with it.
        await expect(unused.declareVoid(organizationId, { type: 'E31', from: 2, to: 3 })).rejects.toMatchObject(refused);
        await expect(unused.declareVoid(organizationId, { type: 'E31', from: 1, to: 2 })).rejects.toMatchObject(refused);
        await expect(unused.declareVoid(organizationId, { type: 'E31', from: 2, to: 50 })).rejects.toMatchObject(refused);
        await expect(unused.declareVoid(organizationId, { type: 'E31', from: 201, to: 210 })).rejects.toMatchObject({
          messageKey: 'einvoicing.range_stretch_outside_ranges',
        });

        expect(voidAtDgii).not.toHaveBeenCalled();
        expect(await messages()).toHaveLength(0);
        // The one given back is still free: nothing was closed.
        expect((await draw()).number).toBe(2);
      }));

    it('a number is reused or voided, never both', () =>
      db.asTenant(organizationId, async () => {
        await draw(); // 2
        await giveBack(2);
        expect((await draw()).number).toBe(2);
        await expect(
          db.admin.query(`UPDATE "fiscal_reusable_numbers" SET "voided_at" = now() WHERE "organization_id" = $1`, [organizationId]),
        ).rejects.toThrow('CHK_fiscal_reusable_numbers_one_fate');
      }));

    it('says why nothing can be declared in certification, and leaves out the traditional types', () =>
      db.asTenant(organizationId, async () => {
        offeredAtDgii.mockResolvedValue({ offered: false, environment: 'CerteCF' });
        await db.uow.transaction((manager) =>
          ranges.register(manager, { organizationId, countryCode: 'DO', documentType: 'B01', startsAt: 1, endsAt: 100, validUntil: '2027-12-31', today: TODAY }),
        );

        const voidable = await unused.voidable(organizationId);

        expect(voidable?.limitation).toEqual({ messageKey: 'einvoicing.do.range_void_not_offered_in_environment', params: { environment: 'CerteCF' } });
        expect(voidable?.stretches.map((stretch) => stretch.documentType)).toEqual(['E31']);
      }));

    it('has nothing to say in a market whose authority takes no such declaration', () =>
      db.asTenant(organizationId, async () => {
        country = 'CL';
        await expect(unused.voidable(organizationId)).resolves.toBeNull();
        await expect(unused.declareVoid(organizationId, { type: '33', from: 1, to: 2 })).rejects.toMatchObject({
          messageKey: 'einvoicing.market_takes_no_number_voids',
        });
      }));
  });

  it('declares nothing for a traditional type: its range is simply retired', () =>
    db.asTenant(organizationId, async () => {
      await db.uow.transaction((manager) =>
        ranges.register(manager, { organizationId, countryCode: 'DO', documentType: 'B01', startsAt: 1, endsAt: 100, validUntil: '2027-12-31', today: TODAY }),
      );
      await expect(service.voidRange(organizationId, { type: 'B01', from: 1, to: 10 })).rejects.toMatchObject({
        messageKey: 'einvoicing.do.type_not_electronic_type_voiding_ranges',
      });
      expect(voidAtDgii).not.toHaveBeenCalled();
    }));

  it("refuses a company of another market: the message is the DGII regime's, and nothing is built in its name", () =>
    db.asTenant(organizationId, async () => {
      await db.admin.query(`UPDATE "organizations" SET "country" = 'CL' WHERE "id" = $1`, [organizationId]);
      const rut = await assignTestTaxId(db.admin, organizationId, { country: 'CL' });
      // With the authorisation the SII delivers with every Chilean range (F-47).
      const secret = authorisationFile({ rut: siiRut(rut) as string, documentType: '33', from: 1, to: 100 }).xml;
      await db.uow.transaction((manager) =>
        ranges.register(manager, { organizationId, countryCode: 'CL', documentType: '33', startsAt: 1, endsAt: 100, secret, today: TODAY }),
      );

      await expect(service.voidRange(organizationId, { type: '33', from: 1, to: 10 })).rejects.toMatchObject({
        messageKey: 'einvoicing.do.message_belongs_to_dgii_regime',
      });
      expect(voidAtDgii).not.toHaveBeenCalled();
      expect(await messages()).toHaveLength(0);
    }));
});
