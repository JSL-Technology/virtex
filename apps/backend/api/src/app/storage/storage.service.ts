import { Readable } from 'stream';
import { isPlainName } from '@virtex/shared/formats';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { ServiceUnavailableError } from '../i18n/localized.exception';
import { UPLOAD_POLICIES } from '../common/uploads/upload-policy';
import { newObjectKey } from './object-keys';

/** What storage hands back: the key is the only thing a caller persists. */
export interface StoredFile {
  /** Opaque key that identifies the object. */
  storageKey: string;
  /** Size in bytes, as stored. */
  fileSize: number;
  /** What the bytes are, as inspection found them: the type to record and to serve. */
  mimeType: string;
}

export interface StoredFileStream {
  stream: Readable;
  fileSize: number;
  mimeType: string;
}

/** Who an object belongs to: a company's id, or a person's for their own photo. One key segment. */
const isOwner = (value: unknown): value is string => isPlainName(value, 64);

/**
 * The code of the 503 a store answers when it cannot be read or written: a permission the role
 * lacks, the bucket unreachable, throttling, a local disk that fails. Never a missing object (404).
 * The client words it by this code (`errors.storage_unavailable`); a 5xx's message key is not shown.
 */
export const STORAGE_UNAVAILABLE = 'STORAGE_UNAVAILABLE';

/** The store failed: logged by the caller with the cause, answered to the person as «try again». */
export function storageUnavailable(): ServiceUnavailableError {
  return new ServiceUnavailableError('errors.storage_unavailable', {}, STORAGE_UNAVAILABLE);
}

/**
 * File storage, as the application actually uses it: an inspected file in, a key out, the bytes
 * back by key.
 *
 * ## Only inspected files
 *
 * `upload` takes an `InspectedFile` and nothing else: bytes that `UploadInspector` read, judged
 * against their purpose (`UPLOAD_POLICIES`) and named by what they are. Storage used to take
 * whatever a caller handed it — a name, the type the sender declared, and the bytes — so an HTML
 * page sent as `factura.pdf` was stored as a PDF and served back as one. The type is now not a
 * parameter at all, and neither is where the object goes: the prefix is the purpose's
 * (`storagePrefix`) and the extension is the detected kind's, so no caller can file an avatar among
 * the audit evidence, or anything at all under a name of its choosing.
 *
 * A purpose with no prefix is read where it arrives and never kept (a spreadsheet to import, a
 * signing certificate); asking to store one is a mistake in the code and fails as one.
 *
 * ## Where the bytes go
 *
 * Each driver implements `put`: write these bytes at this key. The key is made here, once, for
 * every driver (`object-keys.ts`). There is no URL in this contract: a link a browser can follow is
 * made when it is needed, from the key, by `StorageLinks`.
 */
export abstract class StorageService {
  /** Keep an inspected file for `owner` and return what the caller records: the key, the size, the type. */
  async upload(file: InspectedFile, owner: string): Promise<StoredFile> {
    const prefix = UPLOAD_POLICIES[file.purpose].storagePrefix;
    if (!prefix) throw new Error(`A file for "${file.purpose}" is read where it arrives and never stored.`);
    if (!isOwner(owner)) throw new Error(`Storage owner ${JSON.stringify(owner)} is not a single key segment.`);
    const storageKey = newObjectKey(`${prefix}/${owner}`, file.fileName);
    await this.put(storageKey, file.buffer, file.mimeType);
    return { storageKey, fileSize: file.size, mimeType: file.mimeType };
  }

  /** Write `bytes` at `storageKey`, which is new: a driver never overwrites an object. */
  protected abstract put(storageKey: string, bytes: Buffer, mimeType: string): Promise<void>;

  /** Read an object back. Used to serve attachments without proxying through memory. */
  abstract getStream(storageKey: string): Promise<StoredFileStream>;

  /**
   * Delete an object. Idempotent — an object already gone is deleted — and a failure is thrown, not
   * logged: what to do about it is {@link StorageReclaimer}'s, which every caller goes through.
   */
  abstract delete(storageKey: string): Promise<void>;
}
