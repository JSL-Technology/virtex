import { HttpException, Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import {
  BadRequestError,
  PayloadTooLargeError,
  UnprocessableEntityError,
  UnsupportedMediaTypeError,
} from '../../i18n/localized.exception';
import { CONTENT_KINDS, ContentKind, RASTER_IMAGE_KINDS, RefusalReason, detectContent } from './content-detection';
import { safeFileName, withExtension } from './file-names';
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
] as const;

export type UploadRefusal = (typeof UPLOAD_REFUSALS)[number];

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
 * bytes (`detectContent`).
 */
@Injectable()
export class UploadInspector {
  private readonly logger = new Logger(UploadInspector.name);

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
   */
  async examine<P extends UploadPurpose>(candidate: UploadCandidate, purpose: P): Promise<UploadVerdict<P>> {
    const policy = UPLOAD_POLICIES[purpose];
    const name = safeFileName(candidate.originalname);
    if (candidate.buffer.length === 0) return { refused: 'empty' };
    if (candidate.buffer.length > policy.maxBytes) return { refused: 'too_large' };

    let detection = detectContent(candidate.buffer, name);
    // An archive is refused everywhere but where what the purpose reads IS an archive, and its reader
    // opens it entry by entry, counting what comes out (`common/archives`).
    if ('refused' in detection && detection.refused === 'archive' && policy.accepts.includes('zip')) detection = { kind: 'zip' };
    if ('refused' in detection) return { refused: refusalFor(detection.refused) };
    if (!policy.accepts.includes(detection.kind)) return { refused: 'not_allowed' };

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
