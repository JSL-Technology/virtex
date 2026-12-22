import * as QRCode from 'qrcode';

/**
 * The QR of a printed fiscal document (audit 2026-12-13, F-05), at the version the market's
 * authority prescribes (`MarketEInvoicing.printedQrVersion`). Drawn here for the server and for a
 * till that issues without it (R-05), so a ticket carries the same symbol whoever printed it.
 *
 * A prescribed version is a fixed size: version 8 is 49 modules across and holds 192 bytes at error
 * correction L, 152 at M, 108 at Q and 84 at H. A verification URL longer than that cannot be
 * encoded at that version at any level — forcing it would print no QR at all — so the symbol is
 * drawn at the prescribed version at the level asked for where the URL fits; else at the prescribed
 * version at the lowest level that holds it; else at the smallest version that holds it at the level
 * asked for, which every reader scans the same way. The URL is never truncated or shortened: the
 * portal resolves what it reads.
 */
export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export interface FiscalQrOptions {
  /** Pixels across. */
  width: number;
  /** The level wanted: Q on a thermal ticket, often smudged; M on a page. */
  errorCorrectionLevel: QrErrorCorrection;
  /** The version the authority prescribes; omitted, the smallest that holds the URL. */
  version?: number;
}

/** Whether a URL can be encoded at a version and level. The encoder answers by refusing. */
function fits(url: string, version: number, errorCorrectionLevel: QrErrorCorrection): boolean {
  try {
    QRCode.create(url, { version, errorCorrectionLevel });
    return true;
  } catch {
    return false;
  }
}

/** The version and level the symbol is drawn at, for a URL. */
export function fiscalQrLayout(
  url: string,
  preferred: QrErrorCorrection,
  version?: number,
): { version: number | undefined; errorCorrectionLevel: QrErrorCorrection } {
  if (version) {
    for (const level of [preferred, 'L'] as const) {
      if (fits(url, version, level)) return { version, errorCorrectionLevel: level };
    }
  }
  return { version: undefined, errorCorrectionLevel: preferred };
}

/** The QR as a data URI, so printing needs no network. */
export function fiscalQrDataUri(url: string, options: FiscalQrOptions): Promise<string> {
  const layout = fiscalQrLayout(url, options.errorCorrectionLevel, options.version);
  return QRCode.toDataURL(url, {
    margin: 0,
    width: options.width,
    errorCorrectionLevel: layout.errorCorrectionLevel,
    ...(layout.version ? { version: layout.version } : {}),
  });
}
