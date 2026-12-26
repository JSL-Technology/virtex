import { EntityManager } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { FiscalDocumentRange } from './einvoicing/entities/fiscal-document-range.entity';
import { FiscalRangeService } from './einvoicing/services/fiscal-range.service';
import { PosOfflineNumber } from './pos/entities/pos-offline-number.entity';
import { PosOfflineNumbersService } from './pos/pos-offline-numbers.service';
import { setAsideLostNumbers } from './einvoicing/recovery/lost-fiscal-numbers';

/**
 * A database restored to before the disaster turns its fiscal counters back too (audit 2026-12-18,
 * R-14). Rehearsed as it happens: the company issues, the restore forgets the last documents, and
 * the company goes on issuing.
 */
describeWithDb('fiscal numbers after a restore, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  const ranges = new FiscalRangeService({} as never, {} as never);
  const recoveredTo = new Date('2026-12-23T14:00:00Z');
  /** Ten minutes of documents were lost. */
  const period = { recoveredTo, lostUntil: new Date('2026-12-23T14:10:00Z') };
  const DO = { countryCode: 'DO', today: '2026-12-23' };

  const register = (documentType: string, endsAt: number, current: number) =>
    db.admin.manager.insert(FiscalDocumentRange, {
      organizationId,
      countryCode: 'DO',
      documentType,
      series: '',
      startsAt: 1,
      endsAt,
      currentSequence: current,
      isActive: true,
      validUntil: '2027-12-31',
    });
  const draw = (documentType: string) =>
    db.uow.within(organizationId, () => db.uow.transaction((manager) => ranges.drawNext(manager, { organizationId, documentType, ...DO }))).then((drawn) => drawn.number);
  // The recovery is run by the schema owner, before the API starts (`tools/db/after-recovery.ts`), not
  // by the application: so it is here, as the administrator, on its own transaction.
  const setAside = () => db.admin.transaction((manager) => setAsideLostNumbers(manager, organizationId, period));
  const stretches = (manager: EntityManager = db.admin.manager) =>
    ranges.unusedStretches(manager, { organizationId, documentTypes: ['E31', 'E32', 'E34'], ...DO });

  beforeAll(async () => {
    db = await openAppRoleHarness();
  });
  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'recovery');
  });
  afterEach(async () => {
    await db.admin.query(`DELETE FROM pos_offline_numbers WHERE organization_id = $1`, [organizationId]);
    await deleteTestOrganizations(db.admin, organizationId);
  });
  afterAll(() => db?.close());

  it('never issues again a number the authority may already have', () =>
    db.asTenant(organizationId, async () => {
      await register('E31', 1000, 40);
      // Before the disaster the company issued 41, 42 and 43. The restore brought the counter back.
      await setAside();
      expect(await draw('E31')).toBeGreaterThan(43);
    }));

  it('moves past as many as the busiest stretch of that length ever took, twice over', () =>
    db.asTenant(organizationId, async () => {
      await register('E32', 1000, 200);
      // A till's reserves: 30 numbers at once one morning, and one here and there.
      const reserve = (sequence: number, at: string) => ({
        organizationId,
        terminalId: 'main',
        fiscalNumber: `E32${String(sequence).padStart(10, '0')}`,
        fiscalDocumentType: 'E32',
        fiscalSequence: sequence,
        fiscalSeries: '',
        reservedAt: new Date(at),
      });
      await db.admin.manager.insert(PosOfflineNumber, [
        ...Array.from({ length: 30 }, (_, i) => reserve(100 + i, '2026-12-01T12:01:00Z')),
        reserve(150, '2026-12-20T12:00:00Z'),
        // Older than what is looked at.
        ...Array.from({ length: 40 }, (_, i) => reserve(1 + i, '2026-01-10T12:01:00Z')),
      ]);

      const [result] = await setAside();

      expect(result).toEqual({
        documentType: 'E32',
        series: '',
        count: 65,
        firstNumber: 'E320000000201',
        lastNumber: 'E320000000265',
        left: 735,
      });
      expect(await draw('E32')).toBe(266);
    }));

  it('shows them apart, as numbers that can only be declared void', () =>
    db.asTenant(organizationId, async () => {
      await register('E31', 1000, 40);
      await setAside();
      expect(await stretches()).toEqual([
        expect.objectContaining({ from: 41, to: 45, origin: 'RECOVERED', inForce: true }),
        expect.objectContaining({ from: 46, to: 1000, origin: 'UNISSUED' }),
      ]);
      await db.uow.transaction(async (manager) => {
        const range = await ranges.lockContaining(manager, { organizationId, countryCode: 'DO', documentType: 'E31', series: '', number: 41 });
        await ranges.closeUnused(manager, range as FiscalDocumentRange, 41, 45);
      });
      expect((await stretches()).map((stretch) => stretch.origin)).toEqual(['UNISSUED']);
    }));

  it('keeps a number that was free from being issued: it may have been taken since', () =>
    db.asTenant(organizationId, async () => {
      await register('E34', 1000, 9);
      await db.uow.transaction((manager) =>
        ranges.releaseUnspent(manager, {
          organizationId,
          countryCode: 'DO',
          documentType: 'E34',
          series: '',
          sequence: 7,
          fiscalNumber: 'E340000000007',
          validUntil: '2027-12-31',
          submissionId: null,
        }),
      );
      await setAside();
      expect(await draw('E34')).toBe(15);
    }));

  it('leaves none of them for the version before, which does not know they may only be declared void', () =>
    db.asTenant(organizationId, async () => {
      await register('E34', 1000, 9);
      const release = (sequence: number, voidOnly: boolean) =>
        db.uow.within(organizationId, () => db.uow.transaction((manager) =>
          ranges.releaseUnspent(manager, {
            organizationId,
            countryCode: 'DO',
            documentType: 'E34',
            series: '',
            sequence,
            fiscalNumber: `E34${String(sequence).padStart(10, '0')}`,
            validUntil: '2027-12-31',
            submissionId: null,
            voidOnly,
          }),
        ));
      // How it picks the number to reuse (`takeReusable` before `void_only` existed).
      const previousVersion = async () =>
        (
          await db.admin.query(
            `SELECT "sequence" FROM "fiscal_reusable_numbers"
              WHERE "organization_id" = $1 AND "country_code" = 'DO' AND "document_type" = 'E34' AND "series" = ''
                AND "reused_at" IS NULL AND "sequence" BETWEEN 1 AND 1000 AND ("valid_until" IS NULL OR "valid_until" >= '2026-12-23')
              ORDER BY "sequence"`,
            [organizationId],
          )
        ).map((row: { sequence: string }) => Number(row.sequence));

      await release(5, true);
      await release(7, false);
      expect(await previousVersion()).toEqual([7]);
      await setAside();
      expect(await previousVersion()).toEqual([]);
    }));

  it('never goes past the end of the authorised range', () =>
    db.asTenant(organizationId, async () => {
      await register('E31', 42, 40);
      const [result] = await setAside();
      expect(result).toMatchObject({ count: 2, lastNumber: 'E310000000042', left: 0 });
      await expect(draw('E31')).rejects.toMatchObject({ messageKey: 'einvoicing.authorized_range_type_type_exhausted_range' });
    }));

  it('does nothing the second time it runs for the same restore', () =>
    db.asTenant(organizationId, async () => {
      await register('E31', 1000, 40);
      await setAside();
      expect(await setAside()).toEqual([]);
      expect(await draw('E31')).toBe(46);
    }));

  it('takes the sale of a till that signed it before the disaster, with its own number, once', () =>
    db.asTenant(organizationId, async () => {
      await register('E32', 1000, 40);
      await setAside();
      const till = new PosOfflineNumbersService(db.uow, {} as never, {} as never, {} as never, {} as never, ranges);
      const claim = (fiscalNumber: string) =>
        db.uow.within(organizationId, () => db.uow.transaction((manager) => till.claim(manager, organizationId, 'main', fiscalNumber, '2026-12-23')));

      await expect(claim('E320000000043')).resolves.toMatchObject({
        fiscalNumber: 'E320000000043',
        fiscalSequence: 43,
        terminalId: 'main',
        expiresOn: '2027-12-31',
      });
      // It is on a document now: nobody may declare it void.
      expect((await stretches()).filter((stretch) => stretch.origin === 'RECOVERED').map(({ from, to }) => [from, to])).toEqual([
        [41, 42],
        [44, 45],
      ]);
      // A number nobody set aside is still refused.
      await expect(claim('E320000000500')).rejects.toMatchObject({ messageKey: 'pos.offline_number_not_reserved' });
    }));

  it('refuses a disaster earlier than the restore', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        db.admin.transaction((manager) => setAsideLostNumbers(manager, organizationId, { recoveredTo: period.lostUntil, lostUntil: recoveredTo })),
      ).rejects.toThrow(RangeError);
    }));
});
