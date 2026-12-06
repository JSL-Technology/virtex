import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { StorageService, StoredFile, StoredFileStream, UploadableFile } from '../storage.service';
import { NotFoundError, ServiceUnavailableError } from '../../i18n/localized.exception';
import { isDevLikeEnvironment } from '../../config/environment';
import { newObjectKey } from '../object-keys';

/** Where uploads used to go: inside the source tree, under a folder a static server published. */
const LEGACY_UPLOAD_DIR = path.join('apps', 'backend', 'api', 'public', 'uploads');

/**
 * Filesystem storage, for development and tests.
 *
 * Objects are stored under `<STORAGE_LOCAL_DIR>/<subPath>/<key>`. The directory used to be
 * `apps/backend/api/public/uploads` — inside the source tree, so a test upload was committed once,
 * and inside the `public/` folder the API's static server published at `/` (PLT-STO-04). That it
 * published nothing was a coincidence of the bundle's layout. Now nothing serves this directory at
 * all: an object is read through `getStream`, behind the API's permission checks, or through a
 * signed link (`StorageLinks`).
 *
 * A deployment cannot use this driver: `env.validation.ts` admits `local` only in development and
 * test, and the constructor refuses as well, should anything ever build it by hand.
 */
@Injectable()
export class LocalStorageStrategy implements StorageService {
  private readonly logger = new Logger(LocalStorageStrategy.name);
  /** Absolute, resolved once. */
  readonly root: string;

  constructor(configService: ConfigService) {
    if (!isDevLikeEnvironment()) {
      throw new Error(
        'The local storage driver keeps files on this container only and is for development and tests. ' +
          'Set STORAGE_DRIVER=s3 with AWS_S3_BUCKET_NAME and AWS_REGION.',
      );
    }
    this.root = path.resolve(configService.get<string>('STORAGE_LOCAL_DIR') ?? 'tmp/storage');
    fs.mkdirSync(this.root, { recursive: true });
    this.warnAboutLegacyUploads();
  }

  async upload(file: UploadableFile, subPath: string): Promise<StoredFile> {
    const key = newObjectKey(subPath, file.fileName);
    const fullPath = this.resolve(key);
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });

    if (file.buffer) {
      await fs.promises.writeFile(fullPath, file.buffer, { flag: 'wx' });
    } else if (file.path) {
      await fs.promises.copyFile(file.path, fullPath, fs.constants.COPYFILE_EXCL);
      try {
        await fs.promises.unlink(file.path);
      } catch (err) {
        this.logger.warn(`Failed to delete temp file ${file.path}: ${(err as Error).message}`);
      }
    } else {
      throw new Error('File has no buffer or path');
    }

    const { size } = await fs.promises.stat(fullPath);
    return { storageKey: key, fileSize: size, mimeType: file.mimeType };
  }

  async getStream(storageKey: string): Promise<StoredFileStream> {
    const fullPath = this.resolve(storageKey);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(fullPath);
    } catch (error) {
      // Missing is a 404; a disk that cannot be read is the store failing, not the file gone.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') throw new NotFoundError('storage.file_not_available');
      this.logger.error(`Failed to read file: ${storageKey}`, error);
      throw new ServiceUnavailableError('storage.temporarily_unavailable');
    }
    if (!stat.isFile()) throw new NotFoundError('storage.file_not_available');

    return {
      stream: fs.createReadStream(fullPath) as Readable,
      fileSize: stat.size,
      // A filesystem records no type; callers serve the one they recorded at upload.
      mimeType: 'application/octet-stream',
    };
  }

  async delete(storageKey: string): Promise<void> {
    try {
      await fs.promises.unlink(this.resolve(storageKey));
    } catch (error) {
      this.logger.error(`Failed to delete file: ${storageKey}`, error);
    }
  }

  /**
   * Resolve a key to a path INSIDE the storage directory, and refuse anything else.
   *
   * Keys reach this class from database rows, and a row holding `../../etc/passwd` would otherwise
   * be read and served. `path.resolve` collapses the traversal; the prefix check is what makes the
   * result safe to open. The directory itself is not an object either.
   */
  resolve(storageKey: string): string {
    const full = path.resolve(this.root, storageKey);
    if (!full.startsWith(this.root + path.sep)) {
      throw new NotFoundError('storage.file_not_available');
    }
    return full;
  }

  /** Files left where uploads used to go are no longer read; say so once, with the way to keep them. */
  private warnAboutLegacyUploads(): void {
    const legacy = path.resolve(LEGACY_UPLOAD_DIR);
    if (legacy === this.root || !fs.existsSync(legacy)) return;
    const left = fs.readdirSync(legacy);
    if (left.length === 0) return;
    this.logger.warn(
      `Uploads made before storage moved out of public/ are in ${legacy} and are no longer read. ` +
        `To keep them, move what is inside it into ${this.root} (the keys are the same), then delete the old folder.`,
    );
  }
}
