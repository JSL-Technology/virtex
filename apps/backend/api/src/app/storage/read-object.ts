import { StorageService } from './storage.service';

/**
 * A stored object's bytes, read whole into memory — for what is embedded rather than streamed
 * (a logo inlined in a document).
 *
 * Bounded twice: by the size the driver reports, before a byte is read, and by what actually
 * arrives, since a size is only what the driver says. Past `maxBytes` the stream is destroyed and
 * this throws, so an object that grew, or was never what its row claims, cannot fill the memory of
 * the process that asked for it.
 */
export async function readStoredObject(storage: StorageService, storageKey: string, maxBytes: number): Promise<Buffer> {
  const file = await storage.getStream(storageKey);
  if (file.fileSize > maxBytes) {
    file.stream.destroy();
    throw new Error(`The object is ${file.fileSize} bytes, over the ${maxBytes} this read allows.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of file.stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += bytes.length;
    if (total > maxBytes) {
      file.stream.destroy();
      throw new Error(`The object is over the ${maxBytes} bytes this read allows.`);
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, total);
}
