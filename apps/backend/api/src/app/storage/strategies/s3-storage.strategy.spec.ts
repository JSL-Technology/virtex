import type { ConfigService } from '@nestjs/config';
import { Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { GetObjectCommand, NoSuchKey, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { S3StorageStrategy } from './s3-storage.strategy';
import { isObjectKey } from '../object-keys';
import { STORAGE_UNAVAILABLE } from '../storage.service';
import { inspectedFile } from '../../common/uploads/testing/inspected-file';
import { samplePng } from '../../common/uploads/testing/sample-files';

/**
 * The S3 driver, the only one a deployment may use: objects are private, keyed by the shared shape,
 * and a read tells a missing object (404) from a store that fails (503) — which every read used to
 * report as "not available", hiding a broken role or an outage behind what looked like deleted files.
 */
describe('S3StorageStrategy', () => {
  const values: Record<string, string> = { AWS_S3_BUCKET_NAME: 'qa-bucket', AWS_REGION: 'us-east-1' };
  const config = { get: (name: string) => values[name], getOrThrow: (name: string) => values[name] } as unknown as ConfigService;

  /** A driver whose client answers each command with `answer`, and records what it was sent. */
  const driverAnswering = (answer: (command: unknown) => Promise<unknown>) => {
    const driver = new S3StorageStrategy(config);
    const sent: unknown[] = [];
    jest.spyOn(driver.s3, 'send').mockImplementation((async (command: unknown) => {
      sent.push(command);
      return answer(command);
    }) as never);
    return { driver, sent };
  };

  const failure = (name: string, httpStatusCode: number) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });

  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it("uploads a private object, under its purpose's prefix and owner, with a key of the shared shape and its type", async () => {
    const { driver, sent } = driverAnswering(async () => ({}));
    const logo = await inspectedFile('logo', 'Logo.PNG', await samplePng());

    const stored = await driver.upload(logo, 'org-1');

    expect(stored).toEqual({ storageKey: expect.stringMatching(/^logos\/org-1\/\d+-[0-9a-f]{32}\.png$/), fileSize: logo.size, mimeType: 'image/png' });
    expect(isObjectKey(stored.storageKey)).toBe(true);
    expect(sent).toHaveLength(1);
    const put = sent[0] as PutObjectCommand;
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toMatchObject({ Bucket: 'qa-bucket', Key: stored.storageKey, ContentType: 'image/png' });
    expect(put.input.ACL).toBeUndefined();
  });

  it('reads an object back as a stream, with its size and type', async () => {
    const body = Readable.from(Buffer.from('PNGDATA'));
    const { driver, sent } = driverAnswering(async () => ({ Body: body, ContentLength: 7, ContentType: 'image/png' }));

    const file = await driver.getStream('logos/org-1/1780000000000-00112233445566778899aabbccddeeff.png');

    expect(file).toEqual({ stream: body, fileSize: 7, mimeType: 'image/png' });
    expect((sent[0] as GetObjectCommand).input).toEqual({ Bucket: 'qa-bucket', Key: 'logos/org-1/1780000000000-00112233445566778899aabbccddeeff.png' });
  });

  it('answers "not available" for a key the bucket does not hold', async () => {
    const missing = [
      new NoSuchKey({ message: 'The specified key does not exist.', $metadata: { httpStatusCode: 404 } }),
      failure('NoSuchKey', 404),
      failure('NotFound', 404),
    ];
    for (const answer of missing) {
      const { driver } = driverAnswering(async () => Promise.reject(answer));
      const error = await driver.getStream('misc/1780000000000-00112233445566778899aabbccddeeff.txt').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as { messageKey?: string }).messageKey).toBe('storage.file_not_available');
    }
  });

  it('answers "try again" when the store refuses or fails, and logs it as an error', async () => {
    const failing = [failure('AccessDenied', 403), failure('SlowDown', 503), failure('InternalError', 500), Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })];
    for (const answer of failing) {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { driver } = driverAnswering(async () => Promise.reject(answer));
      const error = await driver.getStream('misc/1780000000000-00112233445566778899aabbccddeeff.txt').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error).toMatchObject({ code: STORAGE_UNAVAILABLE, messageKey: 'errors.storage_unavailable' });
      expect(logged).toHaveBeenCalled();
    }
  });
});
