import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  GetObjectCommandOutput,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { StorageService, StoredFile, StoredFileStream, UploadableFile } from '../storage.service';
import { NotFoundError, ServiceUnavailableError } from '../../i18n/localized.exception';
import { newObjectKey } from '../object-keys';

/**
 * S3 storage: the only driver a deployment may use (PLT-STO-01).
 *
 * Objects are private. `ACL: 'public-read'` once made every uploaded object world-readable,
 * journal-entry attachments and audit evidence included, and the key was hardcoded to
 * `avatars/${filename}` with `subPath` ignored, so every object shared one prefix. Both are gone:
 * the key is grouped by tenant and domain (`object-keys.ts`) and an object is read through the API
 * — `getStream` behind its permission checks, or a signed link (`StorageLinks`).
 *
 * Credentials: a static key pair when one is configured, otherwise the SDK's default chain — the
 * role of the ECS task, the instance profile or a web identity — which is what a deployment on AWS
 * should use. The pair used to be mandatory.
 *
 * A read tells a missing object from a failing store. Every failure used to answer 404 "not
 * available", so a role missing a permission, or S3 unreachable, looked to every reader like files
 * that had been deleted, and to monitoring like nothing at all: a 404 is not an error rate.
 */
@Injectable()
export class S3StorageStrategy implements StorageService {
  private readonly logger = new Logger(S3StorageStrategy.name);
  readonly s3: S3Client;
  private readonly bucketName: string;

  constructor(configService: ConfigService) {
    this.bucketName = configService.getOrThrow<string>('AWS_S3_BUCKET_NAME');
    const accessKeyId = configService.get<string>('AWS_ACCESS_KEY_ID');
    const secretAccessKey = configService.get<string>('AWS_SECRET_ACCESS_KEY');
    const options: S3ClientConfig = { region: configService.getOrThrow<string>('AWS_REGION') };
    if (accessKeyId && secretAccessKey) options.credentials = { accessKeyId, secretAccessKey };
    this.s3 = new S3Client(options);
  }

  async upload(file: UploadableFile, subPath: string): Promise<StoredFile> {
    const key = newObjectKey(subPath, file.fileName);
    const body = file.buffer ?? (await this.readFromDisk(file));

    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Body: body,
          ContentType: file.mimeType,
          // No ACL: the object is private and reached only through the API.
        }),
      );
      return { storageKey: key, fileSize: body.byteLength, mimeType: file.mimeType };
    } catch (error) {
      this.logger.error(`S3 Upload Error: ${(error as Error).message}`, error);
      throw error;
    }
  }

  async getStream(storageKey: string): Promise<StoredFileStream> {
    let result: GetObjectCommandOutput;
    try {
      result = await this.s3.send(new GetObjectCommand({ Bucket: this.bucketName, Key: storageKey }));
    } catch (error) {
      if (isMissingObject(error)) throw new NotFoundError('storage.file_not_available');
      this.logger.error(`S3 read failed (${storageKey}): ${(error as Error).message}`, error);
      throw new ServiceUnavailableError('storage.temporarily_unavailable');
    }
    return {
      stream: result.Body as Readable,
      fileSize: result.ContentLength ?? 0,
      mimeType: result.ContentType ?? 'application/octet-stream',
    };
  }

  async delete(storageKey: string): Promise<void> {
    try {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucketName, Key: storageKey }));
    } catch (error) {
      this.logger.error(`S3 Delete Error: ${(error as Error).message}`, error);
    }
  }

  private async readFromDisk(file: UploadableFile): Promise<Buffer> {
    if (!file.path) throw new Error('File has no buffer or path');
    const fs = await import('fs/promises');
    return fs.readFile(file.path);
  }
}

/**
 * Whether S3 said the key is not in the bucket — as opposed to refusing, failing or throttling.
 *
 * S3 says so only to a role allowed to list the bucket: to any other, a missing key is "access
 * denied", indistinguishable from a real denial. That is why the role needs `s3:ListBucket`
 * (docs/DEPLOYMENT.md §4c); without it a missing object reads as a failing store, never the
 * reverse.
 */
function isMissingObject(error: unknown): boolean {
  if (error instanceof NoSuchKey) return true;
  const { name, $metadata } = (error ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };
  return name === 'NoSuchKey' || name === 'NotFound' || $metadata?.httpStatusCode === 404;
}
