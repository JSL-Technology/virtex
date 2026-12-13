import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ConfigService } from '@nestjs/config';
import { Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { LocalStorageStrategy } from './local-storage.strategy';
import { isObjectKey } from '../object-keys';
import { STORAGE_UNAVAILABLE } from '../storage.service';
import type { InspectedFile } from '../../common/uploads/upload-inspector';
import { inspectedFile } from '../../common/uploads/testing/inspected-file';

/**
 * The filesystem driver, for development and tests: objects stay inside its directory, whatever key
 * a row holds, and it cannot be built outside development.
 */
describe('LocalStorageStrategy', () => {
  let workspace: string;
  let root: string;
  let checkout: string;

  const config = (dir: string | undefined): ConfigService =>
    ({ get: (name: string) => (name === 'STORAGE_LOCAL_DIR' ? dir : undefined) }) as unknown as ConfigService;

  const read = async (stream: NodeJS.ReadableStream): Promise<string> => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks).toString('utf8');
  };

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'virtex-local-storage-'));
    root = path.join(workspace, 'storage');
    // Relative paths — the default directory, the folder uploads used to go to — resolve inside the
    // workspace, never in the checkout. A real `chdir`: Node's `path.resolve` reads the process's own
    // working directory, not the one Jest's sandbox exposes.
    checkout = process.cwd();
    process.chdir(workspace);
  });

  afterEach(() => {
    process.chdir(checkout);
    fs.rmSync(workspace, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  /** A text file, as the documents route would hand it over after inspection. */
  const note = (name: string, text: string) => inspectedFile('document', name, text);

  it("creates its directory and stores a file under its purpose's prefix and owner, with a key of the shared shape", async () => {
    const storage = new LocalStorageStrategy(config(root));
    expect(storage.root).toBe(path.resolve(root));
    expect(fs.statSync(root).isDirectory()).toBe(true);

    const stored = await storage.upload(await note('Nota.TXT', 'hola'), 'org-1');

    expect(stored).toEqual({ storageKey: expect.stringMatching(/^documents\/org-1\/\d+-[0-9a-f]{32}\.txt$/), fileSize: 4, mimeType: 'text/plain' });
    expect(isObjectKey(stored.storageKey)).toBe(true);
    expect(fs.readFileSync(path.join(root, stored.storageKey), 'utf8')).toBe('hola');
  });

  it('reads back what it stored, with its size', async () => {
    const storage = new LocalStorageStrategy(config(root));
    const { storageKey } = await storage.upload(await note('a.txt', 'contenido'), 'org-1');
    const file = await storage.getStream(storageKey);
    expect(file.fileSize).toBe(9);
    expect(file.mimeType).toBe('application/octet-stream');
    expect(await read(file.stream)).toBe('contenido');
  });

  it('stores the bytes it is given and never follows a path that came with them', async () => {
    // Uploads used to be spooled to disk and handed over as `path`, which this strategy copied and
    // then deleted. The contract now carries bytes only; a `path` smuggled in by a cast is ignored.
    const storage = new LocalStorageStrategy(config(root));
    const elsewhere = path.join(workspace, 'not-an-upload.txt');
    fs.writeFileSync(elsewhere, 'ajeno');

    const smuggled = { ...(await note('b.txt', 'desde memoria')), path: elsewhere };
    const stored = await storage.upload(smuggled as unknown as InspectedFile, 'org-1');

    expect(fs.readFileSync(path.join(root, stored.storageKey), 'utf8')).toBe('desde memoria');
    expect(stored.fileSize).toBe(13);
    expect(fs.readFileSync(elsewhere, 'utf8')).toBe('ajeno');
  });

  it('answers "not available" for a key with nothing behind it, and for a directory', async () => {
    const storage = new LocalStorageStrategy(config(root));
    await storage.upload(await note('d.txt', 'x'), 'org-1');

    await expect(storage.getStream('logos/org-1/1780000000000-00112233445566778899aabbccddeeff.png')).rejects.toBeInstanceOf(NotFoundException);
    await expect(storage.getStream('logos/org-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers "try again" when the disk cannot be read, instead of passing the file off as gone', async () => {
    const storage = new LocalStorageStrategy(config(root));
    const { storageKey } = await storage.upload(await note('e.txt', 'x'), 'org-1');
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(fs.promises, 'stat').mockRejectedValueOnce(Object.assign(new Error('i/o error'), { code: 'EIO' }));

    const error = await storage.getStream(storageKey).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error).toMatchObject({ code: STORAGE_UNAVAILABLE, messageKey: 'errors.storage_unavailable' });
    expect(logged).toHaveBeenCalled();
  });

  it('never resolves a key to anything outside its directory, nor to the directory itself', () => {
    const storage = new LocalStorageStrategy(config(root));
    fs.mkdirSync(`${root}-sibling`, { recursive: true });

    for (const key of ['../outside.txt', '../../etc/passwd', '/etc/passwd', '../storage-sibling/x', '', '.', 'a/../..']) {
      expect(() => storage.resolve(key)).toThrow(NotFoundException);
    }
    expect(storage.resolve('a/b.txt')).toBe(path.join(path.resolve(root), 'a', 'b.txt'));
  });

  it('does not read a file outside its directory through a key a row could hold', async () => {
    const storage = new LocalStorageStrategy(config(root));
    fs.writeFileSync(path.join(workspace, 'secret.txt'), 'no');
    await expect(storage.getStream('../secret.txt')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes an object; one already gone is deleted; any other failure is thrown, not logged', async () => {
    const storage = new LocalStorageStrategy(config(root));
    const { storageKey } = await storage.upload(await note('e.txt', 'x'), 'org-1');

    await storage.delete(storageKey);
    expect(fs.existsSync(path.join(root, storageKey))).toBe(false);
    await expect(storage.delete(storageKey)).resolves.toBeUndefined();

    // A key that is a directory cannot be unlinked: the caller (the reclaimer) must hear of it.
    const folder = path.join(root, 'org-1', 'not-a-file');
    fs.mkdirSync(folder, { recursive: true });
    await expect(storage.delete('org-1/not-a-file')).rejects.toThrow();
  });

  it('says once, at start, where uploads made before the move were left, and how to keep them', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const legacy = path.join(workspace, 'apps', 'backend', 'api', 'public', 'uploads');

    new LocalStorageStrategy(config(root));
    expect(warn).not.toHaveBeenCalled();

    fs.mkdirSync(legacy, { recursive: true });
    new LocalStorageStrategy(config(root));
    expect(warn).not.toHaveBeenCalled();

    fs.writeFileSync(path.join(legacy, 'old.txt'), 'x');
    new LocalStorageStrategy(config(root));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(legacy);
    expect(warn.mock.calls[0][0]).toContain(path.resolve(root));
  });

  it('keeps its objects in `tmp/storage` when no directory is configured, outside anything published', () => {
    const storage = new LocalStorageStrategy(config(undefined));
    expect(storage.root).toBe(path.join(workspace, 'tmp', 'storage'));
  });

  it('cannot be built outside development and tests', () => {
    const previous = process.env['NODE_ENV'];
    try {
      for (const environment of ['production', 'staging', '']) {
        process.env['NODE_ENV'] = environment;
        expect(() => new LocalStorageStrategy(config(root))).toThrow('STORAGE_DRIVER=s3');
      }
    } finally {
      process.env['NODE_ENV'] = previous;
    }
  });
});
