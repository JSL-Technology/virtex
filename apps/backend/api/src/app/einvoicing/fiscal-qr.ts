import * as QRCode from 'qrcode';

/**
 * The QR of a printed fiscal document (audit 2026-12-13, F-05).
 *
 * The DGII's «Descripción Técnica Servicios» says «se utilizará la versión 8 de código QR para la
 * representación impresa», for ConsultaTimbre and ConsultaTimbreFC alike. A version-8 symbol is 49
 * modules across and holds 192 bytes at error correction L, 152 at M, 108 at Q and 84 at H (a
 * little more where the encoder can pack digits). The four-parameter ConsultaTimbreFC (about 125
 * characters) fits at L and M. The seven-parameter ConsultaTimbre of an e-CF is 200–215 characters:
 * it fits version 8 only at level L and only at the short end (production host, amounts below a
 * million); a document in CerteCF or TesteCF, or with a seven-digit total, does not fit version 8
 * at any level. Forcing version 8 there would not encode, and the document would print without QR.
 *
 * So: version 8 at the level asked for, where the URL fits; else version 8 at the lowest level that
 * holds it; else the smallest version that holds it at the level asked for, which every reader
 * scans the same way. A URL never truncated or shortened: the portal resolves what it reads.
 */
export const DGII_QR_VERSION = 8;

export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export interface FiscalQrOptions {
  /** Pixels across. */
  width: number;
  /** The level wanted: Q on a thermal ticket, often smudged; M on a page. */
  errorCorrectionLevel: QrErrorCorrection;
}

/** The version and level the symbol is drawn at, for a URL. */
export function fiscalQrLayout(url: string, preferred: QrErrorCorrection): { version: number | undefined; errorCorrectionLevel: QrErrorCorrection } {
  for (const level of [preferred, 'L'] as const) {
    try {
      QRCode.create(url, { version: DGII_QR_VERSION, errorCorrectionLevel: level });
      return { version: DGII_QR_VERSION, errorCorrectionLevel: level };
    } catch {
      // Does not fit version 8 at this level.
    }
  }
  return { version: undefined, errorCorrectionLevel: preferred };
}

/** The QR as a data URI, so printing needs no network. */
export function fiscalQrDataUri(url: string, options: FiscalQrOptions): Promise<string> {
  const layout = fiscalQrLayout(url, options.errorCorrectionLevel);
  return QRCode.toDataURL(url, {
    margin: 0,
    width: options.width,
    errorCorrectionLevel: layout.errorCorrectionLevel,
    ...(layout.version ? { version: layout.version } : {}),
  });
}
