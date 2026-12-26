import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { csvLine } from './csv';
import { ZipEntry, zipStream } from './zip-stream';

async function* files(...entries: ZipEntry[]): AsyncGenerator<ZipEntry> {
  yield* entries;
}

describe('zipStream', () => {
  let folder: string;
  beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'zip-'))));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('writes a ZIP another program opens, with folders, accents and empty files intact', async () => {
    const bytes = await buffer(
      zipStream(
        files(
          { path: 'emitidos/2026-12/E310000000001.xml', content: '<ECF>Peña & Cía</ECF>' },
          { path: 'índice.csv', content: Buffer.from('a;b\r\n') },
          { path: 'vacío.txt', content: '' },
        ),
      ),
    );
    writeFileSync(join(folder, 'a.zip'), bytes);
    // Python's reader checks every CRC against the content.
    execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])', join(folder, 'a.zip'), folder]);
    expect(readFileSync(join(folder, 'emitidos/2026-12/E310000000001.xml'), 'utf8')).toBe('<ECF>Peña & Cía</ECF>');
    expect(readFileSync(join(folder, 'índice.csv'), 'utf8')).toBe('a;b\r\n');
    expect(readFileSync(join(folder, 'vacío.txt'), 'utf8')).toBe('');
  });

  it('asks for a file only when the reader has taken the ones before it', async () => {
    let asked = 0;
    async function* many(): AsyncGenerator<ZipEntry> {
      // Incompressible, so each one fills the stream's buffer.
      for (; asked < 200; ) {
        asked++;
        yield { path: `${asked}.bin`, content: Buffer.from(Array.from({ length: 65_536 }, () => Math.floor(Math.random() * 256))) };
      }
    }
    const stream = zipStream(many());
    stream.once('readable', () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(asked).toBeLessThan(10);
    stream.destroy();
  });

  it('closes its source when the reader goes away halfway', async () => {
    const closed = jest.fn();
    async function* endless(): AsyncGenerator<ZipEntry> {
      try {
        for (let i = 0; ; i++) yield { path: `${i}.txt`, content: 'x'.repeat(100_000) };
      } finally {
        closed();
      }
    }
    const stream = zipStream(endless());
    for await (const chunk of stream) if (chunk) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('fails the download when a file cannot be produced, instead of ending as if it were whole', async () => {
    async function* broken(): AsyncGenerator<ZipEntry> {
      yield { path: '1.txt', content: 'one' };
      throw new Error('the database went away');
    }
    await expect(buffer(zipStream(broken()))).rejects.toThrow('the database went away');
  });
});

describe('csvLine', () => {
  it('quotes what would break the row and defuses what a spreadsheet would run', () => {
    expect(csvLine(['Peña; e hijos', 'dijo "sí"', '=1+1', '-12.50', 'llano'], ';')).toBe(`"Peña; e hijos";"dijo ""sí""";'=1+1;-12.50;llano`);
  });
});
