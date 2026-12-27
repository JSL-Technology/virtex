import { Injectable } from '@nestjs/common';
import { internalNumberOf } from '@virtex/shared/offline-signing';
import { DataSource, EntityManager } from 'typeorm';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import type { SealedFiscalDocument } from '../einvoicing/regimes/fiscal-regime.types';
import { OfflineSigningKitService } from '../einvoicing/services/offline-signing-kit.service';
import { BadRequestError } from '../i18n/localized.exception';
import type { TillSignedDocumentDto } from './dto/process-sale.dto';
import type { PosSale } from './entities/pos-sale.entity';
import { PosSigningDeviceStatus } from './entities/pos-signing-device.entity';
import { PosSigningLease } from './entities/pos-signing-lease.entity';
import type { TenderMethod } from '@virtex/shared/types';
import { tenderBreakdown } from './pos-sale-fiscal-document';

/** How far a till's clock may be from the server's before a moment it states is not believed. */
export const OFFLINE_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** A purchase recorded twice: rung without connection after its online request had been carried out. */
export interface DuplicatedSale {
  /** The sale the customer has the document of. */
  offline: { id: string; fiscalNumber: string | null };
  /** The one nobody received, to be credited. */
  online: { id: string; fiscalNumber: string | null; total: number; createdAt: string };
}

/**
 * The electronic documents tills signed by themselves, as they reach the server (R-05).
 *
 * The customer has the document already, so the question is never whether to issue it. It is whether
 * it is what it claims: signed under an authorisation this company gave, and saying exactly what the
 * sale beside it says.
 */
@Injectable()
export class PosOfflineDocumentsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly kits: OfflineSigningKitService,
    private readonly audit: ChangeAuditPort,
  ) {}

  /** The authorisation a document was signed under, valid at the moment it was. */
  async leaseOf(
    manager: EntityManager,
    organizationId: string,
    terminalId: string,
    document: Pick<TillSignedDocumentDto, 'leaseId'>,
    issuedAt: Date,
  ): Promise<PosSigningLease> {
    const lease = await manager.findOne(PosSigningLease, {
      where: { id: document.leaseId, organizationId },
      relations: { device: true },
    });
    if (!lease || lease.device?.terminalId !== terminalId) throw new BadRequestError('pos.offline_document.authorization_unknown');
    const at = issuedAt.getTime();
    if (at < lease.issuedAt.getTime() - OFFLINE_CLOCK_SKEW_MS || at > lease.expiresAt.getTime() + OFFLINE_CLOCK_SKEW_MS) {
      throw new BadRequestError('pos.offline_document.outside_authorization');
    }
    return lease;
  }

  /**
   * The document, sealed as the till sealed it, once proved to be this sale's; and what it declared.
   *
   * One signed after its device was revoked is taken all the same: the device could not know, its
   * authorisation had not run out, and the customer and the authority are owed the document. It is
   * left on record, for whoever revoked it to look into.
   */
  async accept(
    manager: EntityManager,
    lease: PosSigningLease,
    sale: PosSale,
    payload: string,
    countryCode: string,
    actorUserId: string,
  ): Promise<{ sealed: SealedFiscalDocument; fiscalAttributes: Record<string, string> }> {
    const accepted = this.kits.accept(countryCode, {
      payload,
      sale: {
        internalNumber: internalNumberOf(sale.id),
        fiscalNumber: sale.fiscalNumber ?? '',
        numberExpiresOn: sale.fiscalNumberExpiresAt ?? null,
        issuedAt: sale.createdAt,
        buyerTaxId: sale.customerTaxId,
        buyerName: sale.customerName,
        lines: sale.items.map((line) => ({
          name: line.productName,
          quantity: line.quantity,
          price: line.price,
          discount: line.discountAmount ?? 0,
          taxRate: line.taxRate,
          tax: line.lineTax,
          isService: line.isService === true,
        })),
        settlement: Object.entries(tenderBreakdown(sale)).map(([method, amount]) => ({ method: method as TenderMethod, amount: amount as number })),
      },
      issuer: lease.issuer,
      certificateThumbprint: lease.certificateThumbprint,
    });
    const { device } = lease;
    if (device?.status === PosSigningDeviceStatus.REVOKED && device.revokedAt && sale.createdAt > device.revokedAt) {
      await this.audit.recordChangesWithin(manager, [
        {
          userId: actorUserId,
          organizationId: lease.organizationId,
          entity: 'pos_signing_devices',
          entityId: device.id,
          action: 'UPDATE',
          before: null,
          after: { event: 'document-signed-after-revocation', name: device.terminalId, document: sale.fiscalNumber, issuedAt: sale.createdAt.toISOString() },
        },
      ]);
    }
    return accepted;
  }

  /** The purchases of a terminal recorded twice whose online sale still stands, with nothing returned. */
  async duplicates(organizationId: string, terminalId: string): Promise<DuplicatedSale[]> {
    const rows: Array<{ id: string; number: string | null; onlineId: string; onlineNumber: string | null; total: string; at: Date }> =
      await this.dataSource.query(
        `SELECT s."id", s."fiscal_number" AS "number", o."id" AS "onlineId", o."fiscal_number" AS "onlineNumber", o."total", o."createdAt" AS "at"
           FROM "pos_sales" s
           JOIN "pos_sales" o ON o."organization_id" = s."organization_id" AND o."idempotency_key" = s."offline_attempt_key"
          WHERE s."organization_id" = $1 AND s."terminalId" = $2 AND s."offline_attempt_key" IS NOT NULL
            AND s."status" = 'PAID' AND o."status" = 'PAID'
            AND NOT EXISTS (SELECT 1 FROM "pos_sale_returns" r WHERE r."pos_sale_id" = o."id" AND r."organization_id" = o."organization_id")
          ORDER BY o."createdAt"`,
        [organizationId, terminalId],
      );
    return rows.map((row) => ({
      offline: { id: row.id, fiscalNumber: row.number },
      online: { id: row.onlineId, fiscalNumber: row.onlineNumber, total: Number(row.total), createdAt: new Date(row.at).toISOString() },
    }));
  }
}
