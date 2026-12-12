import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import {
  BadRequestError,
  PayloadTooLargeError,
  ServiceUnavailableError,
  UnprocessableEntityError,
  UnsupportedMediaTypeError,
} from '../../i18n/localized.exception';
import { CONTENT_KINDS, ContentKind, RASTER_IMAGE_KINDS, RefusalReason, detectContent } from './content-detection';
import { safeFileName, withExtension } from './file-names';
import { MALWARE_SCANNER, MalwareScanResult, MalwareScanner } from './scanning/malware-scanner';
import { ScanOutcome, uploadScans } from './scanning/scan-metrics';
import { ImageNormalisation, UPLOAD_POLICIES, UploadPolicy, UploadPurpose, megabytes } from './upload-policy';

declare const inspected: unique symbol;

/**
 * A file whose bytes have been read and judged for its purpose — the only kind storage takes.
 *
 * `kind` and `mimeType` are what the bytes are, not what the sender said; `fileName` carries the
 * extension of that kind, so a page sent as `factura.pdf` cannot be stored, served or downloaded as
 * a PDF. A raster image has already been rewritten as its purpose says (`ImageNormalisation`).
 *
 * The brand cannot be written outside this module: the only way to hold one is `UploadInspector`.
 */
export interface InspectedFile<P extends UploadPurpose = UploadPurpose> {
  readonly purpose: P;
  readonly kind: ContentKind;
  readonly mimeType: string;
  readonly fileName: string;
  readonly size: number;
  readonly buffer: Buffer;
  /** Pixel size, for an image that was rewritten. */
  readonly image?: { readonly width: number; readonly height: number };
  readonly [inspected]: true;
}

/** What the inspector reads: an upload (`FastifyFile`) or an attachment that arrived another way. */
export interface UploadCandidate {
  /** The name it came with. */
  readonly originalname: string;
  readonly buffer: Buffer;
}

/**
 * Why a file was refused, for a caller that reports it instead of failing a request: a mail
 * attachment is skipped and named in the inbox, while the rest of the message is still read.
 */
export const UPLOAD_REFUSALS = [
  /** No bytes at all. */
  'empty',
  /** Larger than its purpose takes. */
  'too_large',
  /** Not one of the kinds its purpose takes: an executable, a page, an archive, a format not listed. */
  'not_allowed',
  /** An office document carrying macros or ActiveX controls. */
  'macros',
  /** A password-protected office document, which nothing — a malware scan included — can read. */
  'encrypted',
  /** An archive that declares more content than any document needs. */
  'unpacks_too_large',
  /** An image its purpose rewrites, which does not decode. */
  'unreadable_image',
  /** Malware: the scanner recognised a signature in the bytes (`MalwareScanner`). */
  'infected',
  /** Too large or complex for the scanner to judge whole: it reached one of its limits first. */
  'unscannable',
] as const;

export type UploadRefusal = (typeof UPLOAD_REFUSALS)[number];

/**
 * The code of the 503 that answers a file when the scanner gave no verdict. The reader's
 * client words it by this code (`errors.malware_scan_unavailable`): a 5xx's message key is never
 * shown, so without its own code the person would read only that something went wrong, not that
 * trying again in a few minutes is what to do.
 */
export const MALWARE_SCAN_UNAVAILABLE = 'MALWARE_SCAN_UNAVAILABLE';

/** What `examine` found: the file as its purpose keeps it, or why it is refused. */
export type UploadVerdict<P extends UploadPurpose = UploadPurpose> =
  | { readonly file: InspectedFile<P> }
  | { readonly refused: UploadRefusal };

/**
 * Decoded size refused beyond this: a few megabytes of file can decompress to gigabytes of pixels.
 * A 48-megapixel phone photo (8000 × 6000) is within it.
 */
const MAX_INPUT_PIXELS = 60_000_000;

/**
 * The decoders the image library may run, for the whole process: the raster formats a purpose
 * rewrites, read from memory.
 *
 * The library reads far more than photos — it renders SVG, for one, and picks a decoder by sniffing
 * the bytes itself. Only `UploadInspector` decodes uploads, and only after `detectContent` has said
 * what they are; confining the library to these decoders means that a file it would sniff
 * differently still cannot reach any other.
 */
const RASTER_DECODERS = [
  'VipsForeignLoadJpegBuffer',
  'VipsForeignLoadUhdrBuffer',
  'VipsForeignLoadPngBuffer',
  'VipsForeignLoadWebpBuffer',
  'VipsForeignLoadNsgifBuffer',
  'VipsForeignLoadTiffBuffer',
  'VipsForeignLoadHeifBuffer',
];
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: RASTER_DECODERS });

/**
 * Decides what an upload is and whether its purpose takes it, before anything keeps or reads it.
 *
 * Runs from `UploadInterceptor` for every multipart route, and directly wherever a file arrives
 * some other way (an inbound mail attachment). The rules are `UPLOAD_POLICIES`; the evidence is the
 * bytes (`detectContent`) and, for a file its purpose takes, the malware scanner's verdict on them.
 *
 * ## Scanned before it is decoded, refused when there is no verdict
 *
 * The scanner sees the bytes as they came, after the cheap checks and before an image is decoded:
 * a file crafted against a decoder is judged before the decoder reads it, and a file refused for
 * its size or its kind costs no scan. When the scanner gives no verdict the file is not kept and the
 * request fails with 503 `MALWARE_SCAN_UNAVAILABLE` — fail closed: a file nobody judged is not a
 * clean file, and a person told to retry in a few minutes loses nothing.
 */
@Injectable()
export class UploadInspector {
  private readonly logger = new Logger(UploadInspector.name);

  constructor(@Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner) {}

  /**
   * The file as `purpose` keeps it, or the request fails with the reason, in the reader's language.
   * For a request: the refusal is the answer.
   */
  async inspect<P extends UploadPurpose>(candidate: UploadCandidate, purpose: P): Promise<InspectedFile<P>> {
    const verdict = await this.examine(candidate, purpose);
    if ('refused' in verdict) throw refusalError(verdict.refused, UPLOAD_POLICIES[purpose], safeFileName(candidate.originalname));
    return verdict.file;
  }

  /**
   * The same judgement, as a value: for a caller that reads several files and reports the ones it
   * refused rather than failing on the first (an inbound mail's attachments).
   *
   * A scanner that gives no verdict is not a refusal of this file but a failure of the whole
   * operation (503 `MALWARE_SCAN_UNAVAILABLE`): a mail is then not received at all, and whatever
   * posted it has to post it again, rather than received with an attachment silently missing.
   */
  async examine<P extends UploadPurpose>(candidate: UploadCandidate, purpose: P): Promise<UploadVerdict<P>> {
    const policy = UPLOAD_POLICIES[purpose];
    const name = safeFileName(candidate.originalname);
    if (candidate.buffer.length === 0) return { refused: 'empty' };
    if (candidate.buffer.length > policy.maxBytes) return { refused: 'too_large' };

    const detection = detectContent(candidate.buffer, name);
    if ('refused' in detection) return { refused: refusalFor(detection.refused) };
    if (!policy.accepts.includes(detection.kind)) return { refused: 'not_allowed' };
    const scanRefusal = await this.scanned(candidate.buffer, purpose);
    if (scanRefusal) return { refused: scanRefusal };

    let kind: ContentKind = detection.kind;
    let buffer = candidate.buffer;
    let image: InspectedFile['image'];
    if (policy.images && RASTER_IMAGE_KINDS.includes(kind)) {
      const rewritten = await this.normaliseImage(candidate.buffer, policy.images);
      if (!rewritten) return { refused: 'unreadable_image' };
      ({ kind, buffer, image } = rewritten);
    }

    const file = {
      purpose,
      kind,
      mimeType: CONTENT_KINDS[kind].mimeType,
      fileName: withExtension(name, CONTENT_KINDS[kind].extension),
      size: buffer.length,
      buffer,
      ...(image ? { image } : {}),
    };
    return { file: Object.freeze(file) as InspectedFile<P> };
  }

  /**
   * The refusal the scanner's verdict on these bytes calls for, or none. Throws 503
   * `MALWARE_SCAN_UNAVAILABLE` when it gives no verdict, whatever the reason — logged with the
   * reason, for the operator. Every outcome is counted in `upload_scans_total`; the signature or the
   * limit reached is logged, never sent to the person.
   */
  private async scanned(bytes: Buffer, purpose: UploadPurpose): Promise<'infected' | 'unscannable' | null> {
    let result: MalwareScanResult;
    try {
      result = await this.scanner.scan(bytes);
    } catch (error) {
      uploadScans.inc({ purpose, outcome: 'unavailable' satisfies ScanOutcome });
      this.logger.error(`Refused a file (purpose ${purpose}) that could not be scanned: ${(error as Error).message}`);
      throw new ServiceUnavailableError('errors.malware_scan_unavailable', {}, MALWARE_SCAN_UNAVAILABLE);
    }
    // A verdict the counter has no outcome for does not compile, nor one this switch leaves out.
    uploadScans.inc({ purpose, outcome: result.outcome satisfies ScanOutcome });
    switch (result.outcome) {
      case 'clean':
      case 'not_scanned':
        return null;
      case 'infected':
        this.logger.warn(`Refused a file (purpose ${purpose}, ${bytes.length} bytes): the scanner found ${result.signature}.`);
        return 'infected';
      case 'unscannable':
        this.logger.warn(
          `Refused a file (purpose ${purpose}, ${bytes.length} bytes) the scanner could not judge whole: ${result.limit}.`,
        );
        return 'unscannable';
    }
  }

  /**
   * Decode and re-encode: no metadata survives, the rotation is applied, and the size is bounded.
   * Null when the bytes do not decode as the image they start like.
   */
  private async normaliseImage(
    input: Buffer,
    rule: ImageNormalisation,
  ): Promise<{ kind: ContentKind; buffer: Buffer; image: { width: number; height: number } } | null> {
    const decode = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false });
    try {
      // Only an image with an alpha channel can be transparent, and only then is it worth measuring.
      const transparent =
        rule.output === 'jpeg-unless-transparent' && (await decode().metadata()).hasAlpha && !(await decode().stats()).isOpaque;
      const asPng = rule.output === 'png' || transparent;
      const resized = decode()
        .rotate()
        .resize({ width: rule.maxEdge, height: rule.maxEdge, fit: 'inside', withoutEnlargement: true });
      const { data, info } = asPng
        ? await resized.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
        : // A transparent area becomes white, not the black a JPEG encoder would leave.
          await resized.flatten({ background: '#ffffff' }).jpeg({ quality: rule.quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      return { kind: asPng ? 'png' : 'jpeg', buffer: data, image: { width: info.width, height: info.height } };
    } catch (error) {
      this.logger.debug(`Image refused: ${(error as Error).message}`);
      return null;
    }
  }
}

/** The formats a purpose takes, as a reader names them. */
export function acceptedLabels(policy: UploadPolicy): string {
  return [...new Set(policy.accepts.map((kind) => CONTENT_KINDS[kind].label))].join(', ');
}

/** The refusal a request answers with, in the reader's language. */
export function refusalError(reason: UploadRefusal, policy: UploadPolicy, name: string): HttpException {
  switch (reason) {
    case 'empty':
      return new BadRequestError('storage.upload_empty_file', { name });
    case 'too_large':
      return new PayloadTooLargeError('storage.upload_too_large', { maxMegabytes: megabytes(policy.maxBytes) });
    case 'not_allowed':
      return new UnsupportedMediaTypeError('storage.content_not_allowed', { allowed: acceptedLabels(policy) });
    case 'macros':
      return new UnprocessableEntityError('storage.content_with_macros');
    case 'encrypted':
      return new UnprocessableEntityError('storage.content_encrypted');
    case 'unpacks_too_large':
      return new UnprocessableEntityError('storage.content_unpacks_too_large');
    case 'unreadable_image':
      return new UnprocessableEntityError('storage.content_unreadable_image');
    case 'infected':
      return new UnprocessableEntityError('storage.content_infected', { name });
    case 'unscannable':
      return new UnprocessableEntityError('storage.content_unscannable', { name });
  }
}

/** What detection's reason means for the person who sent the file. */
function refusalFor(reason: RefusalReason): UploadRefusal {
  switch (reason) {
    case 'macros':
      return 'macros';
    case 'encrypted':
      return 'encrypted';
    case 'oversized':
      return 'unpacks_too_large';
    case 'unknown':
    case 'markup':
    case 'archive':
      return 'not_allowed';
  }
}
