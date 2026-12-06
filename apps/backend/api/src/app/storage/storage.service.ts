import { Readable } from 'stream';

/** What a caller hands to storage. Deliberately not `Express.Multer.File`: see below. */
export interface UploadableFile {
  /** Original name as the user knows it; used for the extension and for display. */
  fileName: string;
  mimeType: string;
  /** The bytes, when the upload was buffered in memory. */
  buffer?: Buffer;
  /** A path on disk, when the upload was streamed to a temporary file. */
  path?: string;
}

/** What storage hands back: the key is the only thing a caller persists. */
export interface StoredFile {
  /** Opaque key that identifies the object. */
  storageKey: string;
  /** Size in bytes, as stored. */
  fileSize: number;
  mimeType: string;
}

export interface StoredFileStream {
  stream: Readable;
  fileSize: number;
  mimeType: string;
}

/**
 * File storage, as the application actually uses it: bytes in, a key out, the bytes back by key.
 *
 * The previous contract was three methods — `upload(file): Promise<string>`, `delete`, `getUrl` —
 * and the callers had outgrown it without anyone updating it. Journal-entry attachments called
 * `storageService.getStream(key)`, which did not exist, and read `storedFile.storageKey` and
 * `.fileSize` off a return value that was a plain `string`. Audit adjustments did the same. So
 * uploading an attachment stored `undefined` for its key and size, and downloading one threw
 * `storageService.getStream is not a function`. The webpack build transpiles without type
 * checking, which is why none of it ever failed to compile.
 *
 * There is no URL here any more. `upload` used to return one and `getUrl` to sign one, and two
 * callers persisted it: the avatar and the company logo. On S3 it was a presigned URL that stopped
 * working fifteen minutes later; on the local driver, `/uploads/<key>`, which nothing served. A link
 * a browser can follow is made when it is needed, from the key, by `StorageLinks` — one scheme for
 * every driver.
 *
 * The parameter type is `UploadableFile`, not `Express.Multer.File`. The application serves on
 * Fastify and its own `FastifyFileInterceptor` produces a different shape, so typing the contract
 * to Multer described a framework this application does not run.
 */
export abstract class StorageService {
  /**
   * Store a file under `subPath` and return everything the caller needs to record it.
   *
   * `subPath` groups objects by tenant or by domain. The S3 strategy used to ignore it entirely
   * and write every object — attachments, audit evidence, avatars — under `avatars/`.
   */
  abstract upload(file: UploadableFile, subPath: string): Promise<StoredFile>;

  /** Read an object back. Used to serve attachments without proxying through memory. */
  abstract getStream(storageKey: string): Promise<StoredFileStream>;

  abstract delete(storageKey: string): Promise<void>;
}
