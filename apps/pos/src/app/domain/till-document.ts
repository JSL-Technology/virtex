import {
  ECF_CONTINGENCY_LEGEND_KEY,
  ECF_OFFLINE_FORMAT,
  ECF_QR_VERSION,
  EcfBuildError,
  EcfOfflineProfile,
  EcfSigningKey,
  signTillEcf,
} from '@virtex/shared/ecf';
import { fiscalQrDataUri } from '@virtex/shared/fiscal-qr';
import { netTenders } from '@virtex/shared/money';
import { OfflineSigningKit, WebCrypto, WebCryptoKey, internalNumberOf, openSigningKey } from '@virtex/shared/offline-signing';
import type { FiscalStamp, PosPayment } from '../core/pos-api.service';
import type { PricedLine } from './cart';
import { DocumentRefused } from './document-refused';

/**
 * The electronic documents a till issues by itself, for a while, with the key its company lent it
 * (R-05). Loaded apart from the rest of the till and only by a device that was handed a kit, while
 * it still has a connection to load it with.
 *
 * The till knows no authority's format: a kit names the one it was made for, and a till that does
 * not know that name — an older one, or a market added since — signs nothing.
 */

/** A sale to be documented, as the till rang it. */
export interface DocumentedSale {
  /** The sale's own id, which its document is numbered from. */
  saleId: string;
  fiscalNumber: string;
  /** `YYYY-MM-DD`. */
  numberExpiresOn: string | null;
  issuedAt: Date;
  buyerTaxId: string | null;
  buyerName: string | null;
  /** As they were charged: each with its own discount and its share of the ticket's. */
  lines: readonly PricedLine[];
  payments: readonly PosPayment[];
  changeDue: number;
}

export interface TillDocument {
  /** The signed document, to be handed over untouched. */
  payload: string;
  /** What the ticket prints of it; its legend as a catalogue key, worded by whoever prints. */
  stamp: Omit<FiscalStamp, 'contingencyLegend'> & { contingencyLegendKey: string | null };
}

/** Issues documents until its authorisation runs out. */
export interface DocumentIssuer {
  readonly authorization: Pick<OfflineSigningKit, 'leaseId' | 'issuedAt' | 'expiresAt' | 'documentTypes'>;
  /** Rejects with {@link DocumentRefused} for a sale the authority would not take. */
  issue(sale: DocumentedSale): Promise<TillDocument>;
}

type Format = (kit: OfflineSigningKit, key: DocumentKey) => (sale: DocumentedSale) => Promise<TillDocument>;

interface DocumentKey {
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
  digest(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}

const FORMATS: Readonly<Record<string, Format>> = { [ECF_OFFLINE_FORMAT]: dominicanEcf };

/**
 * Opens a kit on the device it was sealed for. Null when this till does not know the kit's format;
 * rejects when the kit was made for another device or altered on the way.
 */
export async function openDocumentIssuer(crypto: WebCrypto, kit: OfflineSigningKit, devicePrivateKey: WebCryptoKey): Promise<DocumentIssuer | null> {
  const format = Object.hasOwn(FORMATS, kit.format) ? FORMATS[kit.format] : null;
  if (!format) return null;
  const key = await openSigningKey(crypto, kit, devicePrivateKey);
  const { leaseId, issuedAt, expiresAt, documentTypes } = kit;
  return {
    authorization: { leaseId, issuedAt, expiresAt, documentTypes },
    issue: format(kit, {
      sign: async (data) => new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data)),
      digest: async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    }),
  };
}

/** The Dominican e-CF: consumo (32) and crédito fiscal (31). */
function dominicanEcf(kit: OfflineSigningKit, key: DocumentKey) {
  const profile = kit.profile as EcfOfflineProfile;
  const signer: EcfSigningKey = { certificate: kit.certificate.der, ...key };
  return async (sale: DocumentedSale): Promise<TillDocument> => {
    try {
      const signed = await signTillEcf(
        profile,
        {
          internalNumber: internalNumberOf(sale.saleId),
          fiscalNumber: sale.fiscalNumber,
          numberExpiresOn: sale.numberExpiresOn,
          issuedAt: sale.issuedAt,
          buyerTaxId: sale.buyerTaxId,
          buyerName: sale.buyerName,
          lines: sale.lines.map(({ line, discount, tax }) => ({
            name: line.name,
            quantity: line.quantity,
            price: line.price,
            discount,
            taxRate: line.taxRate,
            tax,
            isService: line.kind === 'SERVICE',
          })),
          settlement: netTenders(sale.payments, sale.changeDue),
        },
        signer,
      );
      return {
        payload: signed.xml,
        stamp: {
          documentType: sale.fiscalNumber.slice(0, 3),
          status: 'CONTINGENCY',
          securityCode: signed.securityCode,
          signedAt: signed.signedAt,
          verificationUrl: signed.verificationUrl,
          // The same symbol, at the size and level the server draws a till ticket's. One that cannot
          // be drawn does not undo the sale: the security code is still on the ticket.
          qrDataUri: await fiscalQrDataUri(signed.verificationUrl, { width: 264, errorCorrectionLevel: 'Q', version: ECF_QR_VERSION }).catch(() => null),
          contingencyLegendKey: ECF_CONTINGENCY_LEGEND_KEY,
        },
      };
    } catch (error) {
      if (error instanceof EcfBuildError) throw new DocumentRefused(error.messageKey, error.params);
      throw error;
    }
  };
}
