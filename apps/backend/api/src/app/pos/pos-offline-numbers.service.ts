import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { PosShift, PosShiftStatus } from './entities/pos-shift.entity';
import { FiscalAdapterFactory } from '../invoices/adapters/fiscal-adapter.factory';
import { organizationFiscalIdentity, unansweredDocumentFiscalFields } from '../organizations/contracts/fiscal-identity.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { FiscalContingencyService } from '../einvoicing/services/fiscal-contingency.service';
import { marketFor } from '../markets';
import { BadRequestError, ConflictError } from '../i18n/localized.exception';

/** Thrown inside a savepoint to undo a draw that is not a pre-printed number. */
class NotPreprinted extends Error {}

/** What a terminal keeps for its offline sales, and what the company must do before using them. */
export interface OfflineNumbersView {
  terminalId: string;
  numbers: Array<{ fiscalNumber: string; documentType: string; expiresOn: string | null }>;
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
}

/**
 * The comprobantes a till keeps for the sales it rings while it cannot reach the server.
 *
 * A till cut off from the server cannot sign an e-CF: the certificate is the server's. The only
 * comprobante it can hand a customer then is the pre-printed series (B02 in the Dominican Republic),
 * and only a number the server drew for it from the company's own range while it could: drawn
 * here, one row per number, so two tills never print the same one and a range is never registered
 * over a number a till holds (`PosIssuedFiscalNumbers`).
 *
 * The numbers stay the terminal's until a sale spends them. A number is not given back: the range's
 * counter has moved past it, and a comprobante that never reaches a document is the company's to
 * report as unused to its authority, which is why a terminal holds a few, not a book.
 */
@Injectable()
export class PosOfflineNumbersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly numbering: FiscalAdapterFactory,
    private readonly contingencies: FiscalContingencyService,
  ) {}

  /** What the terminal holds, oldest first: the order the till spends them in. */
  async held(organizationId: string, terminalId: string): Promise<OfflineNumbersView> {
    const rows = await this.dataSource.manager.find(PosOfflineNumber, {
      where: { organizationId, terminalId, posSaleId: IsNull() },
      order: { fiscalSequence: 'ASC', fiscalNumber: 'ASC' },
    });
    const shift = await this.dataSource.manager.findOne(PosShift, {
      where: { organizationId, terminalId, status: PosShiftStatus.OPEN },
      select: ['id', 'branchId'],
    });
    return this.viewOf(organizationId, terminalId, shift?.branchId ?? null, rows);
  }

  /**
   * Top the terminal up to `count` numbers, drawn now from the company's pre-printed till range.
   * Refused when the company has none in force: offline the till would have nothing valid to print.
   * Refused too while the company cannot issue the receipt at all — no identifier, or an answer every
   * document must declare and it has not given (audit 2026-12-13, F-06): the till would print a
   * comprobante the server must refuse when the sale arrives, after the customer took it home.
   */
  async reserve(organizationId: string, actorUserId: string, terminalId: string, count: number): Promise<OfflineNumbersView> {
    const { rows, branchId } = await this.dataSource.transaction(async (manager) => {
      const shift = await manager.findOne(PosShift, {
        where: { organizationId, terminalId, status: PosShiftStatus.OPEN },
        select: ['id', 'branchId'],
      });
      if (!shift) throw new BadRequestError('pos.no_open_shift');

      const organization = await organizationFiscalIdentity(manager, organizationId);
      const country = organization?.country ?? null;
      const adapter = this.numbering.forCountry(country);
      const assign = adapter.assignTillReceiptNumber?.bind(adapter);
      if (!assign || !organization?.taxId?.trim() || !country || unansweredDocumentFiscalFields(organization).length > 0) {
        throw new BadRequestError('pos.offline_numbers_unavailable');
      }
      const electronic = new Set(
        marketFor(country).documents.types.filter((type) => type.isElectronic).map((type) => type.code),
      );

      const held = await manager.count(PosOfflineNumber, { where: { organizationId, terminalId, posSaleId: IsNull() } });
      const today = await organizationToday(manager, organizationId);
      for (let index = held; index < count; index++) {
        // Each draw in its own savepoint: an electronic number (the pre-printed range ran out and the
        // numbering fell back to the e-CF one) is rolled back, so its counter does not move for a
        // number the till could never sign, and the pre-printed ones drawn before it are kept.
        const drawn = await manager
          .transaction(async (inner) => {
            const assignment = await assign({ organizationId, today, manager: inner, preferTraditional: true, buyerTaxId: null });
            if (!assignment?.fiscalNumber || !assignment.documentType || electronic.has(assignment.documentType)) {
              throw new NotPreprinted();
            }
            return assignment;
          })
          .catch((error: unknown) => {
            if (error instanceof NotPreprinted) return null;
            throw error;
          });
        if (!drawn) {
          if (index === 0) throw new BadRequestError('pos.offline_numbers_unavailable');
          break;
        }
        await manager.insert(PosOfflineNumber, {
          organizationId,
          terminalId,
          branchId: shift.branchId ?? null,
          fiscalNumber: drawn.fiscalNumber as string,
          fiscalDocumentType: drawn.documentType as string,
          fiscalSequence: drawn.sequence,
          fiscalSeries: drawn.series,
          expiresOn: drawn.expiresAt,
          reservedBy: actorUserId,
        });
      }
      const rows = await manager.find(PosOfflineNumber, {
        where: { organizationId, terminalId, posSaleId: IsNull() },
        order: { fiscalSequence: 'ASC', fiscalNumber: 'ASC' },
      });
      return { rows, branchId: shift.branchId ?? null };
    });
    return this.viewOf(organizationId, terminalId, branchId, rows);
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
  ): Promise<PosOfflineNumber> {
    const row = await manager
      .createQueryBuilder(PosOfflineNumber, 'number')
      .where('number.organizationId = :organizationId', { organizationId })
      .andWhere('number.fiscalNumber = :fiscalNumber', { fiscalNumber })
      .setLock('pessimistic_write')
      .getOne();
    if (!row || row.terminalId !== terminalId) {
      throw new BadRequestError('pos.offline_number_not_reserved', { fiscalNumber });
    }
    if (row.posSaleId) throw new ConflictError('pos.offline_number_used', { fiscalNumber });
    const expiresOn = row.expiresOn ? String(row.expiresOn).slice(0, 10) : null;
    if (expiresOn && issuedOn > expiresOn) {
      throw new BadRequestError('pos.offline_number_expired', { fiscalNumber, expiresOn });
    }
    return row;
  }

  async markSpent(manager: EntityManager, row: PosOfflineNumber, saleId: string): Promise<void> {
    await manager.update(
      PosOfflineNumber,
      { id: row.id, organizationId: row.organizationId },
      { posSaleId: saleId, usedAt: new Date() },
    );
  }

  private async viewOf(
    organizationId: string,
    terminalId: string,
    branchId: string | null,
    rows: readonly PosOfflineNumber[],
  ): Promise<OfflineNumbersView> {
    const paper = await this.contingencies.paperIssuing(organizationId, branchId);
    return {
      terminalId,
      numbers: rows.map((row) => ({
        fiscalNumber: row.fiscalNumber,
        documentType: row.fiscalDocumentType,
        expiresOn: row.expiresOn ? String(row.expiresOn).slice(0, 10) : null,
      })),
      contingencyRequired: paper.declarationRequired,
      contingencyCoveredUntil: paper.declarationRequired && paper.coveredUntil ? paper.coveredUntil.toISOString() : null,
    };
  }
}
