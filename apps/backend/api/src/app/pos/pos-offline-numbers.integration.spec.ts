import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../common/database/testing/integration-db';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { PosSale, PosSaleStatus } from './entities/pos-sale.entity';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';
import { PosIssuedFiscalNumbers } from './issued-fiscal-numbers.source';

/**
 * The till's offline comprobantes against the migrated schema (migration PosOfflineNumbers): a
 * number is held by one terminal, spent by exactly one sale, counted as drawn by the range checks
 * while held, and the sale it pays for keeps the moment it was rung.
 */
describeWithDb('POS offline comprobantes, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  /** A company with no policy of its own, in a market with a pre-printed receipt; nothing here draws a number. */
  const service = (contingencies: unknown = {}) =>
    new PosOfflineNumbersService(
      db.uow,
      { forCountry: () => ({ tillReceiptType: () => 'B02' }) } as never,
      contingencies as never,
      { policyOf: async () => ({ signingEnabled: false, paperReserve: 20 }), countryOf: async () => 'DO' } as never,
      { supports: () => false } as never,
      {} as never,
    );

  const hold = (fiscalNumber: string, sequence: number, terminalId = 'QA-OFF', expiresOn: string | null = '2027-12-31') =>
    db.admin.manager.insert(PosOfflineNumber, {
      organizationId,
      terminalId,
      fiscalNumber,
      fiscalDocumentType: 'B02',
      fiscalSequence: sequence,
      fiscalSeries: 'B02',
      expiresOn,
    });

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'pos-offline');
    await hold('B0200000501', 501);
    await hold('B0200000502', 502);
    await hold('B0200000503', 503, 'QA-OTHER');
    await hold('B0200000504', 504, 'QA-OFF', '2026-01-31');
  });

  afterAll(async () => {
    await db.admin.query(`DELETE FROM pos_offline_numbers WHERE organization_id = $1`, [organizationId]);
    await purgeFiscalRecords(db.admin, [[`DELETE FROM pos_sales WHERE organization_id = $1`, [organizationId]]]);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('refuses the same number held twice in a company', () =>
    db.asTenant(organizationId, async () => {
      await expect(hold('B0200000501', 501, 'QA-OTHER')).rejects.toThrow(/UQ_pos_offline_numbers_org_number/);
    }));

  it('counts a held number as drawn from its range, so no range is registered over it', () =>
    db.asTenant(organizationId, async () => {
      const source = new PosIssuedFiscalNumbers({ register: () => undefined } as never);
      const count = await source.countWithin(db.admin.manager, { organizationId, documentType: 'B02', series: 'B02', from: 500, to: 510 } as never);
      expect(count).toBe(4);
    }));

  it('spends a number once, on this terminal’s sale, keeping the moment the sale was rung', () =>
    db.asTenant(organizationId, async () => {
      const rungAt = new Date('2026-12-11T14:05:00Z');
      await db.uow.transaction(async (manager) => {
        const row = await service().claim(manager, organizationId, 'QA-OFF', 'B0200000501', '2026-12-11');
        const sale = await manager.save(
          PosSale,
          manager.create(PosSale, {
            organizationId,
            terminalId: 'QA-OFF',
            items: [],
            subtotal: 9,
            tax: 1.62,
            total: 10.62,
            payments: [],
            changeDue: 0,
            status: PosSaleStatus.PAID,
            fiscalNumber: row.fiscalNumber,
            fiscalDocumentType: row.fiscalDocumentType,
            fiscalSequence: row.fiscalSequence ?? null,
            fiscalSeries: row.fiscalSeries ?? null,
            createdAt: rungAt,
            offlineSyncedAt: new Date(),
          }),
        );
        await service().markSpent(manager, row, sale.id);
      });

      const [stored] = await db.admin.query(
        `SELECT s."createdAt" AS created_at, s.offline_synced_at, n.used_at FROM pos_sales s
           JOIN pos_offline_numbers n ON n.pos_sale_id = s.id WHERE s.organization_id = $1 AND s.fiscal_number = 'B0200000501'`,
        [organizationId],
      );
      expect(new Date(stored.created_at).toISOString()).toBe(rungAt.toISOString());
      expect(stored.offline_synced_at).not.toBeNull();
      expect(stored.used_at).not.toBeNull();

      await expect(
        db.uow.transaction((manager) => service().claim(manager, organizationId, 'QA-OFF', 'B0200000501', '2026-12-11')),
      ).rejects.toMatchObject({ messageKey: 'pos.offline_number_used' });
      const view = await service({
        paperIssuing: async () => ({ declarationRequired: true, covered: false, coveredUntil: null, termDays: 15 }),
      }).held(organizationId, 'QA-OFF');
      expect(view.numbers.map((number) => number.fiscalNumber)).toEqual(['B0200000502', 'B0200000504']);
      expect(view.contingencyRequired).toBe(true);
      expect(view.contingencyCoveredUntil).toBeNull();
      // What the cashier's own record of a contingency is held to while the till is cut off.
      expect(view.contingencyTermDays).toBe(15);
      expect(view.targets).toEqual([{ documentType: 'B02', count: 20 }]);
      const covered = await service({
        paperIssuing: async () => ({ declarationRequired: true, covered: true, coveredUntil: new Date('2026-12-26T12:00:00Z'), termDays: 15 }),
      }).held(organizationId, 'QA-OFF');
      expect(covered.contingencyCoveredUntil).toBe('2026-12-26T12:00:00.000Z');
    }));

  it('refuses another terminal’s number, and one that had expired the day the sale was rung', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        db.uow.transaction((manager) => service().claim(manager, organizationId, 'QA-OFF', 'B0200000503', '2026-12-11')),
      ).rejects.toMatchObject({ messageKey: 'pos.offline_number_not_reserved' });
      await expect(
        db.uow.transaction((manager) => service().claim(manager, organizationId, 'QA-OFF', 'B0200000504', '2026-12-11')),
      ).rejects.toMatchObject({ messageKey: 'pos.offline_number_expired', params: { expiresOn: '2026-01-31' } });
    }));

  it('refuses a number marked used without the sale that used it', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        db.admin.query(`UPDATE pos_offline_numbers SET used_at = now() WHERE organization_id = $1 AND fiscal_number = 'B0200000502'`, [organizationId]),
      ).rejects.toThrow(/CHK_pos_offline_numbers_used/);
    }));

  afterAll(() => db?.close());
});
