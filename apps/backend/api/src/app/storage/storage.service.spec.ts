import { readFileSync } from 'fs';
import { join } from 'path';
import { Readable } from 'stream';
import { HttpStatus } from '@nestjs/common';
import { composeKey } from '@virtex/shared/types';
import { STORAGE_UNAVAILABLE, StorageService, StoredFileStream, storageUnavailable } from './storage.service';
import { isObjectKey } from './object-keys';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { UPLOAD_POLICIES, UPLOAD_PURPOSES } from '../common/uploads/upload-policy';
import { inspectedFile } from '../common/uploads/testing/inspected-file';
import { sampleCsv, sampleJpeg, samplePdf } from '../common/uploads/testing/sample-files';

/** A driver that keeps what it is given, to see exactly what `upload` asked of it. */
class MemoryStorage extends StorageService {
  readonly objects = new Map<string, { bytes: Buffer; mimeType: string }>();

  protected async put(storageKey: string, bytes: Buffer, mimeType: string): Promise<void> {
    this.objects.set(storageKey, { bytes, mimeType });
  }

  async getStream(storageKey: string): Promise<StoredFileStream> {
    const object = this.objects.get(storageKey);
    if (!object) throw new Error(`nothing stored under ${storageKey}`);
    return { stream: Readable.from(object.bytes), fileSize: object.bytes.length, mimeType: object.mimeType };
  }

  async delete(storageKey: string): Promise<void> {
    this.objects.delete(storageKey);
  }
}

/**
 * Where a file goes, and under what type, is decided by `StorageService.upload` from the inspected
 * file — never by the caller: the prefix is the purpose's, the extension and type the bytes'.
 */
describe('StorageService.upload', () => {
  it("files an inspected file under its purpose's prefix and owner, with the type and extension its bytes have", async () => {
    const storage = new MemoryStorage();
    // A PDF the sender called a picture: stored as the PDF it is.
    const evidence = await inspectedFile('auditEvidence', 'foto.JPG', samplePdf());

    const stored = await storage.upload(evidence, 'org-1');

    expect(stored.storageKey).toMatch(/^audit-evidence\/org-1\/\d+-[0-9a-f]{32}\.pdf$/);
    expect(isObjectKey(stored.storageKey)).toBe(true);
    expect(stored).toMatchObject({ fileSize: evidence.size, mimeType: 'application/pdf' });
    expect(storage.objects.get(stored.storageKey)).toEqual({ bytes: evidence.buffer, mimeType: 'application/pdf' });
  });

  it('stores the rewritten image, not the bytes that were sent', async () => {
    const storage = new MemoryStorage();
    const sent = await sampleJpeg({ gps: true });
    const avatar = await inspectedFile('avatar', 'me.jpeg', sent);

    const stored = await storage.upload(avatar, 'user-1');

    expect(stored.storageKey).toMatch(/^avatars\/user-1\/\d+-[0-9a-f]{32}\.jpg$/);
    const kept = storage.objects.get(stored.storageKey)?.bytes;
    expect(kept?.equals(sent)).toBe(false);
    expect(kept?.equals(avatar.buffer)).toBe(true);
  });

  it('refuses to store a purpose whose files are read and never kept', async () => {
    const storage = new MemoryStorage();
    const statement = await inspectedFile('statementImport', 'banco.csv', sampleCsv());

    await expect(storage.upload(statement, 'org-1')).rejects.toThrow('read where it arrives and never stored');
    expect(storage.objects.size).toBe(0);
  });

  it('takes an owner only as one key segment: an id, never a path', async () => {
    const storage = new MemoryStorage();
    const document = await inspectedFile('document', 'nota.txt', 'QA-nota');

    for (const owner of ['', '../org-2', 'org-1/../../etc', 'org 1', 'org-1/sub', 'a'.repeat(65)]) {
      await expect(storage.upload(document, owner)).rejects.toThrow('is not a single key segment');
    }
    expect(storage.objects.size).toBe(0);
    await expect(storage.upload(document, '6f1d2c3b-0000-4000-8000-00000000abcd')).resolves.toMatchObject({ mimeType: 'text/plain' });
  });

  it('gives every stored purpose a prefix of its own', () => {
    const prefixes = UPLOAD_PURPOSES.map((purpose) => UPLOAD_POLICIES[purpose].storagePrefix).filter((prefix): prefix is string => !!prefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    for (const prefix of prefixes) expect(prefix).toMatch(/^[a-z][a-z-]*$/);
  });

  it('receives a file nobody can retype between inspection and storage', async () => {
    const storage = new MemoryStorage();
    const file: InspectedFile = await inspectedFile('journalAttachment', 'soporte.pdf', samplePdf());

    expect(Object.isFrozen(file)).toBe(true);
    expect(() => {
      (file as { mimeType: string }).mimeType = 'text/html';
    }).toThrow(TypeError);
    await expect(storage.upload(file, 'org-1')).resolves.toMatchObject({ mimeType: 'application/pdf' });
  });
});

describe('storageUnavailable', () => {
  // A 5xx's message key never reaches the reader (`resolveErrorKey`); its code does. Without one the
  // person read the generic «something went wrong» instead of «try again in a few minutes».
  it('is a 503 whose code the client words, in every language', () => {
    const error = storageUnavailable();
    const catalogue = JSON.parse(
      readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', 'libs/shared/locales/src/base/errors.json'), 'utf8'),
    ) as Record<string, Record<string, string>>;

    expect(error.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(error).toMatchObject({ code: STORAGE_UNAVAILABLE, messageKey: 'errors.storage_unavailable' });
    expect(composeKey('errors', STORAGE_UNAVAILABLE)).toBe('errors.storage_unavailable');
    expect(Object.keys(catalogue['errors.storage_unavailable'] ?? {}).sort()).toEqual(['en', 'es', 'pt']);
  });
});
