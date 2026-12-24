import { Readable } from 'node:stream';
import { ZipFile } from 'yazl';

/** One file of a ZIP: where it goes in it, and what it holds. */
export interface ZipEntry {
  /** Its path inside the ZIP, with `/` between folders. */
  path: string;
  content: string | Buffer;
  /** The date it is listed with; now when absent. */
  modifiedAt?: Date | null;
}

/**
 * A ZIP written as it is read.
 *
 * An entry is asked of `entries` only once the one before it has left, at the pace of whoever reads
 * the result, so a ZIP of any size takes the memory of one file. When the reader goes away — a
 * download cancelled halfway — `entries` is closed too, and releases whatever it held.
 *
 * An error halfway destroys the stream: the ZIP then ends without its directory, which every
 * program that opens one refuses, so a file missing some of its documents never passes for whole.
 */
export function zipStream(entries: AsyncIterable<ZipEntry>): Readable {
  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  const source = entries[Symbol.asyncIterator]();

  let gone = false;
  const readerGone = new Promise<void>((resolve) =>
    output.once('close', () => {
      gone = true;
      resolve();
    }),
  );
  /** Adds one file, and waits until the ZIP starts reading it: everything before it has left. */
  const add = (entry: ZipEntry) =>
    Promise.race([
      readerGone,
      new Promise<void>((resolve) =>
        zip.addReadStreamLazy(entry.path, { mtime: entry.modifiedAt ?? new Date() }, (read) => {
          read(null, Readable.from([typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content]));
          resolve();
        }),
      ),
    ]);

  const write = async () => {
    try {
      for (let next = await source.next(); !next.done && !gone; next = await source.next()) await add(next.value);
      if (!gone) zip.end();
    } catch (error) {
      output.destroy(error as Error);
    } finally {
      await source.return?.();
    }
  };
  zip.on('error', (error: Error) => output.destroy(error));
  void write();
  return output;
}
