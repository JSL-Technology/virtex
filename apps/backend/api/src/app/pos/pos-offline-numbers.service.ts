import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, FindOptionsWhere, In, IsNull } from 'typeorm';
import { PosShiftStatus, SigningDeviceStatus } from '@virtex/shared/types';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { PosShift } from './entities/pos-shift.entity';
import { PosSigningDevice } from './entities/pos-signing-device.entity';
import { FiscalAdapterFactory } from '../invoices/adapters/fiscal-adapter.factory';
import { organizationFiscalIdentity, unansweredDocumentFiscalFields } from '../organizations/contracts/fiscal-identity.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { FiscalContingencyService } from '../einvoicing/services/fiscal-contingency.service';
import { FiscalRangeService } from '../einvoicing/services/fiscal-range.service';
import { OfflineSigningKitService } from '../einvoicing/services/offline-signing-kit.service';
import type { ReserveOfflineNumbersDto } from './dto/process-sale.dto';
import { PosOfflinePolicyService } from './pos-offline-policy.service';
import { BadRequestError, ConflictError } from '../i18n/localized.exception';

/** One kind of number a terminal keeps, how many, and which device may sign documents under it. */
interface ReserveTarget {
  documentType: string;
  count: number;
  deviceId: string | null;
}

/** What a terminal keeps for its offline sales, and what the company must do before using them. */
export interface OfflineNumbersView {
  terminalId: string;
  numbers: Array<{
    fiscalNumber: string;
    documentType: string;
    expiresOn: string | null;
    /** It takes a document the till signs; the others are pre-printed. */
    electronic: boolean;
  }>;
  /**
   * How many of each type it should hold, by the company's policy: what the till tops itself up
   * to. An electronic type appears only for a device authorised to sign (R-05).
   */
  targets: Array<{ documentType: string; count: number }>;
  /**
   * The company issues electronically: a pre-printed comprobante is valid only under a contingency
   * declared in the Oficina Virtual (DGII, Instructivo de Contingencia de FE; Decreto 587-24, art.
   * 40.2), which the till must tell the cashier before it prints one.
   */
  contingencyRequired: boolean;
  /**
   * Until when the contingency declared now covers pre-printed sales (ISO 8601), or null when none
   * does. The till refuses to print an offline receipt past it unless the cashier records that the
   * contingency was declared since (audit 2026-12-12, H-05): it used to print first and learn at
   * sync, days later, that the receipts were no comprobantes.
   */
  contingencyCoveredUntil: string | null;
  /**
   * How many calendar days a contingency lasts, which the cashier's own record of one is held to as
   * well; null where none is needed.
   */
  contingencyTermDays: number | null;
}

/**
 * The comprobantes a till keeps for the sales it rings while it cannot reach the server.
 *
 * Two kinds. The pre-printed series (B02 in the Dominican Republic) any till may hand out, under a
 * contingency where the company issues electronically. And the electronic one, which takes the
 * company's signature: only for the device the company authorised to sign (`PosSigningDevicesService`),
 * and only for that device, whoever uses the terminal's name afterwards.
 *
 * Every number was drawn by the server from the company's own range while the till could ask: one
 * row per number, so two tills never print the same one and a range is never registered over a
 * number a till holds (`PosIssuedFiscalNumbers`). They stay the terminal's until a sale spends them,
 * it gives them back (`release`), or its device is given up for lost (`retire`).
 */
@Injectable()
export class PosOfflineNumbersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly numbering: FiscalAdapterFactory,
    private readonly contingencies: FiscalContingencyService,
    private readonly policies: PosOfflinePolicyService,
    private readonly kits: OfflineSigningKitService,
    private readonly ranges: FiscalRangeService,
  ) {}

  /** What the terminal holds, oldest first: the order the till spends them in. */
  async held(organizationId: string, terminalId: string, deviceId: string | null = null): Promise<OfflineNumbersView> {
    const { manager } = this.dataSource;
    const targets = await this.targets(manager, organizationId, terminalId, deviceId, null);
    const shift = await manager.findOne(PosShift, {
      where: { organizationId, terminalId, status: PosShiftStatus.OPEN },
      select: ['id', 'branchId'],
    });
    return this.viewOf(manager, organizationId, terminalId, deviceId, shift?.branchId ?? null, targets);
  }

  /**
   * Top the terminal up to what the company's policy says, drawn now from its ranges. Refused when
   * the terminal ends up with none: offline the till would have nothing valid to print. Refused too
   * while the company cannot issue the receipt at all — no identifier, or an answer every document
   * must declare and it has not given (audit 2026-12-13, F-06): the till would print a comprobante
   * the server must refuse when the sale arrives, after the customer took it home.
   *
   * Idempotent by nature: it fills up to a count, so a retried top-up draws nothing more.
   */
  async reserve(organizationId: string, actorUserId: string, dto: ReserveOfflineNumbersDto): Promise<OfflineNumbersView> {
    const { terminalId } = dto;
    const deviceId = dto.deviceId ?? null;
    return this.dataSource.transaction(async (manager) => {
      // The shift's row is what two requests of one terminal queue on, so neither counts what the
      // other is still drawing.
      const shift = await manager.findOne(PosShift, {
        where: { organizationId, terminalId, status: PosShiftStatus.OPEN },
        select: ['id', 'branchId'],
        lock: { mode: 'pessimistic_write' },
      });
      if (!shift) throw new BadRequestError('pos.no_open_shift');

      const organization = await organizationFiscalIdentity(manager, organizationId);
      const canIssue = Boolean(organization?.taxId?.trim()) && unansweredDocumentFiscalFields(organization!).length === 0;
      const targets = canIssue ? await this.targets(manager, organizationId, terminalId, deviceId, dto.count ?? null) : [];
      const today = await organizationToday(manager, organizationId);
      const adapter = this.numbering.forCountry(organization?.country);
      for (const target of targets) {
        const held = await manager
          .createQueryBuilder(PosOfflineNumber, 'number')
          .where({ organizationId, terminalId, posSaleId: IsNull(), retiredAt: IsNull(), fiscalDocumentType: target.documentType })
          .andWhere(target.deviceId ? 'number.deviceId = :deviceId' : 'number.deviceId IS NULL', { deviceId: target.deviceId })
          // One past its authorisation is no comprobante: it does not count as something to print.
          .andWhere('(number.expiresOn IS NULL OR number.expiresOn >= :today)', { today })
          .getCount();
        const drawn = await adapter.reserveTillReceiptNumbers({
          organizationId,
          documentType: target.documentType,
          count: target.count - held,
          today,
          manager,
        });
        if (drawn.length === 0) continue;
        await manager.insert(
          PosOfflineNumber,
          drawn.map((number) => ({
            organizationId,
            terminalId,
            branchId: shift.branchId ?? null,
            deviceId: target.deviceId,
            fiscalNumber: number.fiscalNumber as string,
            fiscalDocumentType: target.documentType,
            fiscalSequence: number.sequence,
            fiscalSeries: number.series,
            expiresOn: number.expiresAt,
            reservedBy: actorUserId,
          })),
        );
      }
      const view = await this.viewOf(manager, organizationId, terminalId, deviceId, shift.branchId ?? null, targets);
      if (view.numbers.length === 0) throw new BadRequestError('pos.offline_numbers_unavailable');
      return view;
    });
  }

  /**
   * What the terminal should keep: pre-printed numbers for every till, and electronic ones for the
   * device the company authorised, while its policy lets tills sign.
   *
   * @param paperCount what a till from before the policy existed asks for.
   */
  private async targets(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    deviceId: string | null,
    paperCount: number | null,
  ): Promise<ReserveTarget[]> {
    const [policy, country] = await Promise.all([this.policies.policyOf(manager, organizationId), this.policies.countryOf(manager, organizationId)]);
    const adapter = this.numbering.forCountry(country);
    const targets: Array<{ documentType: string | null; count: number; deviceId: string | null }> = [];
    if (deviceId && policy.signingEnabled && this.kits.supports(country)) {
      const authorized = await manager.exists(PosSigningDevice, {
        where: { id: deviceId, organizationId, terminalId, status: SigningDeviceStatus.AUTHORIZED },
      });
      if (authorized) {
        targets.push(
          { documentType: adapter.tillReceiptType('CONSUMER', 'ELECTRONIC'), count: policy.consumerReserve, deviceId },
          { documentType: adapter.tillReceiptType('TAXPAYER', 'ELECTRONIC'), count: policy.taxpayerReserve, deviceId },
        );
      }
    }
    targets.push({ documentType: adapter.tillReceiptType('CONSUMER', 'TRADITIONAL'), count: paperCount ?? policy.paperReserve, deviceId: null });
    return targets.filter((target): target is ReserveTarget => target.documentType !== null && target.count > 0);
  }

  /**
   * Numbers the till gives back: it has erased them and printed none of them. They return to the
   * company's range, whose next documents take them. A number that is not the terminal's, or that a
   * sale carries, is left as it is.
   *
   * It is the till that says so, never the server that supposes it: a till out of reach may have
   * used any number it holds.
   */
  async release(organizationId: string, terminalId: string, fiscalNumbers: readonly string[]): Promise<{ released: number }> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await this.lockUnspent(manager, { organizationId, terminalId, fiscalNumber: In([...fiscalNumbers]) });
      await this.giveUp(manager, organizationId, rows, false);
      if (rows.length > 0) await manager.delete(PosOfflineNumber, { organizationId, id: In(rows.map((row) => row.id)) });
      return { released: rows.length };
    });
  }

  /**
   * The unspent numbers of a device given up for lost, inside the caller's transaction: the company
   * may declare them void and no document ever takes them, because the device may have signed under
   * any of them. The rows stay, so a sale that turns up after all is recognised (`claim`).
   */
  async retire(manager: EntityManager, organizationId: string, deviceId: string): Promise<number> {
    const rows = await this.lockUnspent(manager, { organizationId, deviceId });
    await this.giveUp(manager, organizationId, rows, true);
    if (rows.length > 0) await manager.update(PosOfflineNumber, { organizationId, id: In(rows.map((row) => row.id)) }, { retiredAt: new Date() });
    return rows.length;
  }

  /** How many unspent electronic numbers each of these devices holds. */
  async heldByDevice(manager: EntityManager, organizationId: string, deviceIds: string[]): Promise<Map<string, number>> {
    if (deviceIds.length === 0) return new Map();
    const rows: Array<{ device_id: string; held: number }> = await manager.query(
      `SELECT "device_id", count(*)::int AS "held" FROM "pos_offline_numbers"
        WHERE "organization_id" = $1 AND "device_id" = ANY($2::uuid[]) AND "pos_sale_id" IS NULL AND "retired_at" IS NULL
        GROUP BY "device_id"`,
      [organizationId, deviceIds],
    );
    return new Map(rows.map((row) => [row.device_id, row.held]));
  }

  private lockUnspent(manager: EntityManager, where: FindOptionsWhere<PosOfflineNumber>): Promise<PosOfflineNumber[]> {
    return manager.find(PosOfflineNumber, {
      where: { ...where, posSaleId: IsNull(), retiredAt: IsNull() },
      order: { fiscalNumber: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async giveUp(manager: EntityManager, organizationId: string, rows: readonly PosOfflineNumber[], voidOnly: boolean): Promise<void> {
    const countryCode = await this.policies.countryOf(manager, organizationId);
    if (!countryCode) return;
    for (const row of rows) {
      if (row.fiscalSequence === null || row.fiscalSequence === undefined) continue;
      await this.ranges.releaseUnspent(manager, {
        organizationId,
        countryCode,
        documentType: row.fiscalDocumentType,
        series: row.fiscalSeries ?? null,
        sequence: row.fiscalSequence,
        fiscalNumber: row.fiscalNumber,
        validUntil: dateOf(row.expiresOn),
        submissionId: null,
        voidOnly,
      });
    }
  }

  /**
   * The reserved number a sale printed, locked for the sale's transaction: refused when it is not
   * this terminal's, is spent already, or had expired the day the sale was rung. `markSpent` records
   * the sale once it is saved (the row points at it).
   */
  async claim(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    fiscalNumber: string,
    issuedOn: string,
    deviceId: string | null = null,
  ): Promise<PosOfflineNumber> {
    const row =
      (await manager
        .createQueryBuilder(PosOfflineNumber, 'number')
        .where('number.organizationId = :organizationId', { organizationId })
        .andWhere('number.fiscalNumber = :fiscalNumber', { fiscalNumber })
        .setLock('pessimistic_write')
        .getOne()) ?? (await this.recovered(manager, organizationId, terminalId, fiscalNumber, deviceId));
    // An electronic number is good only on a document of the device that holds it, and a pre-printed
    // one on none that was signed.
    if (!row || row.terminalId !== terminalId || (row.deviceId ?? null) !== deviceId) {
      throw new BadRequestError('pos.offline_number_not_reserved', { fiscalNumber });
    }
    if (row.posSaleId) throw new ConflictError('pos.offline_number_used', { fiscalNumber });
    // Its device was given up for lost and here is its sale: the number is taken back, unless the
    // company already told its authority that no document carries it.
    if (row.retiredAt) {
      if (!(await this.ranges.reclaim(manager, organizationId, fiscalNumber))) {
        throw new ConflictError('pos.offline_number_voided', { fiscalNumber });
      }
      await manager.update(PosOfflineNumber, { id: row.id, organizationId }, { retiredAt: null });
      row.retiredAt = null;
    }
    const expiresOn = dateOf(row.expiresOn);
    if (expiresOn && issuedOn > expiresOn) {
      throw new BadRequestError('pos.offline_number_expired', { fiscalNumber, expiresOn });
    }
    return row;
  }

  /**
   * The reserve of a number the database forgot when it was restored to before the till drew it: the
   * sale is real, its customer has the receipt, and refusing it would hold the till's queue for good.
   */
  private async recovered(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    fiscalNumber: string,
    deviceId: string | null,
  ): Promise<PosOfflineNumber | null> {
    const number = await this.ranges.reclaimRecovered(manager, organizationId, fiscalNumber);
    if (!number) return null;
    return manager.save(
      manager.create(PosOfflineNumber, {
        organizationId,
        terminalId,
        deviceId,
        fiscalNumber,
        fiscalDocumentType: number.documentType,
        fiscalSequence: Number(number.sequence),
        fiscalSeries: number.series,
        expiresOn: number.validUntil,
      }),
    );
  }

  async markSpent(manager: EntityManager, row: PosOfflineNumber, saleId: string): Promise<void> {
    await manager.update(
      PosOfflineNumber,
      { id: row.id, organizationId: row.organizationId },
      { posSaleId: saleId, usedAt: new Date() },
    );
  }

  private async viewOf(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    deviceId: string | null,
    branchId: string | null,
    targets: readonly ReserveTarget[],
  ): Promise<OfflineNumbersView> {
    const common = { organizationId, terminalId, posSaleId: IsNull(), retiredAt: IsNull() };
    const rows = await manager.find(PosOfflineNumber, {
      // A device's electronic numbers are shown to it alone: another could only misuse them.
      where: deviceId ? [{ ...common, deviceId: IsNull() }, { ...common, deviceId }] : { ...common, deviceId: IsNull() },
      order: { fiscalDocumentType: 'ASC', fiscalSequence: 'ASC', fiscalNumber: 'ASC' },
    });
    const paper = await this.contingencies.paperIssuing(organizationId, branchId, undefined, manager);
    return {
      terminalId,
      numbers: rows.map((row) => ({
        fiscalNumber: row.fiscalNumber,
        documentType: row.fiscalDocumentType,
        expiresOn: dateOf(row.expiresOn),
        electronic: Boolean(row.deviceId),
      })),
      targets: targets.map(({ documentType, count }) => ({ documentType, count })),
      contingencyRequired: paper.declarationRequired,
      contingencyCoveredUntil: paper.declarationRequired && paper.coveredUntil ? paper.coveredUntil.toISOString() : null,
      contingencyTermDays: paper.termDays ?? null,
    };
  }
}

function dateOf(value: string | Date | null | undefined): string | null {
  return value ? String(value).slice(0, 10) : null;
}
