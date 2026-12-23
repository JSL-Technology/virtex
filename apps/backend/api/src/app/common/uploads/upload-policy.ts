import type { ContentKind } from './content-detection';

/**
 * Every kind of file the application accepts, and the rules for each, in one table.
 *
 * ## Why a purpose and not rules on each route
 *
 * Each upload route used to state its own rules in its own words: a size here, a regular
 * expression over the declared type there, a `ParseFilePipe` on a third, and on several nothing at
 * all. The declared type is the sender's word, so those rules decided nothing: an HTML page sent as
 * `application/pdf` was a PDF. The documents route announced 50 MB while the multipart plugin cut
 * every request at 10 MB. Nobody could answer "what does this application accept?" without reading
 * seventeen handlers.
 *
 * A route now names what the file is FOR (`@ReceivesFile('file', 'document')`), and this table says
 * what that purpose accepts, decided by the bytes (`content-detection.ts`). The table is the
 * security policy for uploads: reviewing it is reviewing every upload, and a new route cannot
 * invent a rule of its own.
 */

const MB = 1024 * 1024;

/** The largest attachment a mailbox keeps: mail itself is rarely allowed more than ten megabytes. */
const MAILED_FILE_BYTES = 7 * MB;

export const UPLOAD_PURPOSES = [
  /** A person's profile photo. */
  'avatar',
  /** The company logo: drawn in every member's browser and on the documents the company issues. */
  'logo',
  /** A product photo for the catalogue, uploaded directly or read by the AI into a product. */
  'productPhoto',
  /** A supplier's invoice: a photo, a PDF or the electronic invoice's XML. */
  'vendorBill',
  /** An attachment of a message received by one of the company's mailboxes. Not uploaded: mailed. */
  'inboundMail',
  /** A mailed attachment as the reader of customer orders reads it. Read, never stored: the mail keeps it. */
  'customerOrder',
  /** A file in the company's document repository. */
  'document',
  /** Support attached to a journal entry. */
  'journalAttachment',
  /** A working paper attached to an audit adjustment proposal. */
  'auditEvidence',
  /** A spreadsheet of journal entries to import. Read, never stored. */
  'journalImport',
  /** A bank statement to import (CSV, OFX or camt.053). Read, never stored. */
  'statementImport',
  /** A spreadsheet of records for the data-transfer importer. Read, never stored. */
  'dataImport',
  /** The company's electronic-invoice signing certificate (PKCS#12). Encrypted at rest, never in storage. */
  'signingCertificate',
  /** The registry of taxpayers a market's authority publishes, as it publishes it. Platform operators only. */
  'taxpayerRegistry',
  'fiscalDocument',
] as const;

export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

/**
 * How a raster image is rewritten before anything keeps it.
 *
 * Decoded and re-encoded, never copied: the EXIF (often the GPS position of a shop or a home) does
 * not survive, the rotation it describes is applied to the pixels, the size is bounded, and a file
 * that only claims to be an image fails to decode.
 */
export interface ImageNormalisation {
  /** Longest side kept, in pixels. A smaller image is not enlarged. */
  readonly maxEdge: number;
  /** `png` keeps transparency; `jpeg-unless-transparent` keeps it only where there is some. */
  readonly output: 'jpeg' | 'png' | 'jpeg-unless-transparent';
  /** JPEG quality, 1–100. */
  readonly quality: number;
}

export interface UploadPolicy {
  /**
   * The largest file accepted, in bytes.
   *
   * Enforced while the upload is read: the request is refused (413) the moment it passes this,
   * not after the rest of it has arrived.
   */
  readonly maxBytes: number;
  /** What the bytes may be. Anything else is refused, whatever it was called or declared as. */
  readonly accepts: readonly ContentKind[];
  /** Raster images are rewritten as this says. Absent: the file is kept exactly as it came. */
  readonly images?: ImageNormalisation;
  /**
   * Where stored files of this purpose live: `<prefix>/<owner>/<generated name>`. Absent for a
   * file that is read and never stored; `StorageService` refuses to store one.
   */
  readonly storagePrefix?: string;
}

/**
 * Photos the image library decodes, and so can rewrite (`ImageNormalisation`).
 *
 * HEIC is not among them: its codec (HEVC) is not in the library this application ships, so a
 * purpose that rewrites images would accept a HEIC only to fail decoding it. A phone's browser
 * converts a HEIC to JPEG when the page does not ask for HEIC (`accept`), which is the case for
 * these purposes.
 */
const DECODABLE_PHOTOS: readonly ContentKind[] = ['jpeg', 'png', 'webp', 'gif', 'avif'];

/** Photos as a camera or a phone saves them, for purposes that keep a file exactly as it came. */
const PHOTOS: readonly ContentKind[] = [...DECODABLE_PHOTOS, 'heic'];

/**
 * What a business keeps as a document: PDF, pictures, office documents of both generations and
 * plain data. No archives, no executables, no HTML or SVG, no office document with macros.
 */
const BUSINESS_DOCUMENTS: readonly ContentKind[] = [
  'pdf',
  ...PHOTOS,
  'tiff',
  'docx',
  'xlsx',
  'pptx',
  'odt',
  'ods',
  'odp',
  'doc',
  'xls',
  'ppt',
  'csv',
  'txt',
  'xml',
];

export const UPLOAD_POLICIES: { readonly [P in UploadPurpose]: UploadPolicy } = {
  avatar: {
    maxBytes: 5 * MB,
    accepts: DECODABLE_PHOTOS,
    images: { maxEdge: 512, output: 'jpeg-unless-transparent', quality: 88 },
    storagePrefix: 'avatars',
  },
  logo: {
    maxBytes: 2 * MB,
    accepts: ['png', 'jpeg', 'webp'],
    // PNG always: a logo is flat colour and edges, often transparent, and the PDF generator and
    // email clients draw PNG everywhere, which is not true of WebP.
    images: { maxEdge: 1024, output: 'png', quality: 100 },
    storagePrefix: 'logos',
  },
  productPhoto: {
    maxBytes: 12 * MB,
    accepts: [...DECODABLE_PHOTOS, 'tiff'],
    // The size vision models read at without downscaling.
    images: { maxEdge: 1568, output: 'jpeg', quality: 88 },
    storagePrefix: 'product-images',
  },
  vendorBill: {
    maxBytes: 20 * MB,
    accepts: ['pdf', 'xml', ...DECODABLE_PHOTOS, 'tiff'],
    // Enough for the small print on a thermal receipt.
    images: { maxEdge: 2000, output: 'jpeg', quality: 90 },
    storagePrefix: 'vendor-bills',
  },
  inboundMail: {
    maxBytes: MAILED_FILE_BYTES,
    // Kept as received: it is the evidence of what was sent. Anything else is skipped, not stored,
    // and named in the inbox. A HEIC is kept to be opened from the inbox; the purposes that read
    // mail (`vendorBill`, `customerOrder`) rewrite only what they can decode, and name the rest.
    accepts: ['pdf', 'xml', 'jpeg', 'png', 'webp', 'heic'],
    storagePrefix: 'inbound-mail',
  },
  customerOrder: {
    maxBytes: MAILED_FILE_BYTES,
    accepts: ['pdf', 'xml', ...DECODABLE_PHOTOS],
    // A photo is sent to the model at the size it reads, not as the phone took it: the model refuses
    // an image of more than a few megabytes, and a mailed photo may be seven.
    images: { maxEdge: 1568, output: 'jpeg', quality: 88 },
  },
  // 25 MB, said and enforced. The route used to claim 50 MB while the plugin refused anything above
  // 10 MB; an upload is held in memory while it is inspected, so the number is also a memory bound.
  document: { maxBytes: 25 * MB, accepts: BUSINESS_DOCUMENTS, storagePrefix: 'documents' },
  journalAttachment: { maxBytes: 10 * MB, accepts: BUSINESS_DOCUMENTS, storagePrefix: 'journal-entries' },
  auditEvidence: { maxBytes: 20 * MB, accepts: BUSINESS_DOCUMENTS, storagePrefix: 'audit-evidence' },
  journalImport: { maxBytes: 2 * MB, accepts: ['csv', 'xlsx'] },
  statementImport: { maxBytes: 5 * MB, accepts: ['csv', 'txt', 'ofx', 'xml'] },
  dataImport: { maxBytes: 5 * MB, accepts: ['csv', 'xlsx'] },
  signingCertificate: { maxBytes: 5 * MB, accepts: ['pkcs12'] },
  // An e-CF or a commercial approval posted by a counterparty to the DGII receptor services: the
  // XML itself, never stored as a file (it is kept in the database as evidence).
  fiscalDocument: { maxBytes: 2 * MB, accepts: ['xml'] },
  // The DGII's ZIP was 26.8 MB in December 2026 and grows some two megabytes a year. The only purpose
  // that takes an archive: a platform operator sends it, `taxpayer-registry/reading` opens it, and
  // nobody is ever served it back.
  taxpayerRegistry: { maxBytes: 40 * MB, accepts: ['zip'], storagePrefix: 'taxpayer-registry' },
};

/** The most files one request may carry, whatever the route declares. */
export const MAX_FILES_PER_REQUEST = 10;

/** The largest file any route accepts. The multipart plugin's own limit, a backstop to the route's. */
export const LARGEST_UPLOAD_BYTES = Math.max(...Object.values(UPLOAD_POLICIES).map((policy) => policy.maxBytes));

/** For the message that states a limit: `25`, or `0.5` for half a megabyte. */
export function megabytes(bytes: number): number {
  return Math.round((bytes / MB) * 10) / 10;
}
