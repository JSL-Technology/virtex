import { HttpException, Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { MultipartFile } from '@fastify/multipart';
import { fileNameOf, withoutHiddenCharacters } from '@virtex/shared/formats';
import {
  BadRequestError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
} from '../../i18n/localized.exception';
import type { FastifyFile } from '../interfaces/fastify-file.interface';
import type { UploadSpec } from './receives-upload.decorator';
import { UPLOAD_POLICIES, megabytes } from './upload-policy';

/**
 * The form beside the file: a handful of short fields, never a second channel for data.
 *
 * The longest field any upload form sends is a column mapping, a few hundred bytes of JSON.
 */
export const FORM_LIMITS = {
  /** Text fields per request. */
  fields: 50,
  /** One field's value, in bytes. */
  fieldSize: 64 * 1024,
  /** All field values together, in bytes. */
  totalFieldBytes: 256 * 1024,
  /** A field's name, in bytes. */
  fieldNameSize: 100,
  /** Header lines in one part. A browser sends two or three. */
  headerPairs: 20,
} as const;

/** Boundaries and part headers, allowed on top of the files and fields when judging a declared length. */
const FRAMING_ALLOWANCE_BYTES = 64 * 1024;

export interface MultipartUpload {
  /** The text fields, by name; a name sent twice becomes an array. Strings unless the part said JSON. */
  readonly fields: Record<string, unknown>;
  readonly files: FastifyFile[];
}

type PartsOptions = NonNullable<Parameters<FastifyRequest['parts']>[0]> & { throwFileSizeLimit: boolean };

const logger = new Logger('MultipartReader');

/**
 * Read a multipart body within what `spec` allows, and nothing more.
 *
 * ## What used to happen
 *
 * `@fastify/multipart` was registered with `attachFieldsToBody: true`, which installs a hook that
 * reads and buffers EVERY multipart request, on every route, before routing reaches a guard. Any
 * caller, signed in or not, could make the server read and hold up to 1000 parts of 10 MB each by
 * posting a form to the sign-in route. The route's own limit was checked by its interceptor after
 * all of that had already been read into memory.
 *
 * ## What happens now
 *
 * This runs from `UploadInterceptor`, after every guard has accepted the request, for a route that
 * declared its upload, with that route's limits:
 *
 *  - a declared `Content-Length` above what the route could ever accept is refused before a byte of
 *    the body is read;
 *  - a file is refused the moment it passes the purpose's size, not when it ends (busboy's own
 *    behaviour is to truncate and keep reading to the end of the part);
 *  - the number of files, of fields and the size of each field are capped, and a truncated field
 *    is refused rather than silently cut;
 *  - a file in any field other than the declared one is refused, not read.
 *
 * A refusal stops reading; the response then closes the connection (see `registerMultipart`), so
 * the rest of the upload is not drained.
 */
export async function readMultipartUpload(request: FastifyRequest, spec: UploadSpec): Promise<MultipartUpload> {
  if (!request.isMultipart()) throw new UnsupportedMediaTypeError('storage.upload_expected_multipart');

  const policy = UPLOAD_POLICIES[spec.purpose];
  const tooLarge = () => new PayloadTooLargeError('storage.upload_too_large', { maxMegabytes: megabytes(policy.maxBytes) });

  const declared = declaredLength(request);
  if (declared !== null && declared > requestCeiling(spec)) throw tooLarge();

  const fields: Record<string, unknown> = {};
  const files: FastifyFile[] = [];
  let fieldBytes = 0;

  try {
    const options: PartsOptions = {
      limits: {
        fileSize: policy.maxBytes,
        files: spec.maxFiles,
        fields: FORM_LIMITS.fields,
        fieldSize: FORM_LIMITS.fieldSize,
        fieldNameSize: FORM_LIMITS.fieldNameSize,
        parts: spec.maxFiles + FORM_LIMITS.fields,
        headerPairs: FORM_LIMITS.headerPairs,
      },
      // Size is enforced in `readFile`, the moment it is passed.
      throwFileSizeLimit: false,
    };

    for await (const part of request.parts(options)) {
      if (part.type === 'file') {
        if (part.fieldname !== spec.field) {
          throw new BadRequestError('storage.upload_unexpected_field', { field: printable(part.fieldname) });
        }
        const buffer = await readFile(part, policy.maxBytes, tooLarge);
        // A file input left empty still sends a part: no name, no bytes. Nothing was chosen.
        if (buffer.length === 0 && !part.filename) continue;
        if (buffer.length === 0) throw new BadRequestError('storage.upload_empty_file', { name: fileNameOf(part.filename, 'last') });
        files.push({
          fieldname: part.fieldname,
          originalname: fileNameOf(part.filename, 'last'),
          mimetype: part.mimetype,
          encoding: part.encoding,
          size: buffer.length,
          buffer,
        });
        continue;
      }

      if (part.fieldnameTruncated || part.valueTruncated) throw formTooLarge();
      // Text where the file goes: as if no file had been sent, which is refused below.
      if (part.fieldname === spec.field) continue;
      fieldBytes += Buffer.byteLength(part.fieldname) + valueBytes(part.value);
      if (fieldBytes > FORM_LIMITS.totalFieldBytes) throw formTooLarge();
      const previous = fields[part.fieldname];
      fields[part.fieldname] =
        previous === undefined ? part.value : Array.isArray(previous) ? [...previous, part.value] : [previous, part.value];
    }

    // The parser reports a request cut off between two parts as an ordinary end.
    if (request.raw.readableAborted) throw new BadRequestError('storage.upload_malformed');
    if (files.length === 0) throw new BadRequestError('storage.upload_missing_file');
    return { fields, files };
  } catch (error) {
    stopReading(request);
    throw describe(error, spec, tooLarge);
  }
}

/** The most a request for this route could legitimately be: every file at its limit, and the form. */
export function requestCeiling(spec: UploadSpec): number {
  return spec.maxFiles * UPLOAD_POLICIES[spec.purpose].maxBytes + FORM_LIMITS.totalFieldBytes + FRAMING_ALLOWANCE_BYTES;
}

/**
 * The bytes of one file part, refused the moment they pass `maxBytes`.
 *
 * Busboy marks the stream truncated when the part passes its limit and then keeps reading the
 * request to the end of that part, discarding it. Waiting for the stream to end would therefore
 * read the whole oversized upload anyway; listening for `limit` stops at the limit.
 */
function readFile(part: MultipartFile, maxBytes: number, tooLarge: () => HttpException): Promise<Buffer> {
  const stream = part.file;
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;

    const detach = () => {
      stream.off('data', onData);
      stream.off('limit', onLimit);
      stream.off('end', onEnd);
      stream.off('error', onError);
    };
    const refuse = () => {
      detach();
      chunks.length = 0;
      stream.destroy();
      reject(tooLarge());
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) return refuse();
      chunks.push(chunk);
    };
    const onLimit = () => refuse();
    const onEnd = () => {
      detach();
      if (stream.truncated) return reject(tooLarge());
      resolve(Buffer.concat(chunks, size));
    };
    const onError = (error: Error) => {
      detach();
      reject(error);
    };

    stream.on('data', onData);
    stream.once('limit', onLimit);
    stream.once('end', onEnd);
    stream.once('error', onError);
  });
}

/** Stop feeding the parser: whatever is still on its way is not read. */
function stopReading(request: FastifyRequest): void {
  request.raw.unpipe();
  request.raw.pause();
}

/** A refusal the reader can act on, from whatever the parser threw. */
function describe(error: unknown, spec: UploadSpec, tooLarge: () => HttpException): HttpException {
  if (error instanceof HttpException) return error;
  const code = (error as { code?: unknown })?.code;
  switch (code) {
    case 'FST_FILES_LIMIT':
      return spec.maxFiles === 1
        ? new BadRequestError('storage.upload_single_file')
        : new PayloadTooLargeError('storage.upload_too_many_files', { max: spec.maxFiles });
    case 'FST_PARTS_LIMIT':
    case 'FST_FIELDS_LIMIT':
      return formTooLarge();
    case 'FST_REQ_FILE_TOO_LARGE':
      return tooLarge();
    default:
      // The parser's own words stay in the log; the reader gets a sentence in their language.
      logger.debug(`Unreadable multipart body: ${(error as Error)?.message ?? String(error)}`);
      return new BadRequestError('storage.upload_malformed');
  }
}

function formTooLarge(): HttpException {
  return new PayloadTooLargeError('storage.upload_form_too_large');
}

function declaredLength(request: FastifyRequest): number | null {
  const raw = request.headers['content-length'];
  return typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
}

function valueBytes(value: unknown): number {
  return Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value) ?? '');
}

/** A field name as it may appear in a message: short, and without controls (`withoutHiddenCharacters`). */
function printable(name: string | undefined): string {
  return Array.from(withoutHiddenCharacters(name ?? '')).slice(0, 64).join('');
}
