import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DgiiSchemaEngine } from './dgii-schema-engine';

const SEED = 'Semilla v.1.0.xsd';
const RECEIPT = 'e-CF 32 v.1.0.xsd';
const seed = (value = 'abc') => `<?xml version="1.0" encoding="utf-8"?><SemillaModel><valor>${value}</valor><fecha>2026-12-23T10:00:00-04:00</fecha><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/></SemillaModel>`;

describe('the engine that validates against the DGII schemas', () => {
  let engine: DgiiSchemaEngine;
  afterEach(() => engine.close());

  it('says nothing of a valid document, and names every defect of another', async () => {
    engine = new DgiiSchemaEngine();
    expect(await engine.validate(seed('ñandú'), SEED)).toEqual([]);
    const missing = await engine.validate('<ECF><Encabezado/></ECF>', RECEIPT);
    expect(missing).toEqual([
      expect.stringMatching(/^Element 'Encabezado': Missing child element\(s\)\. Expected is/),
      "Element 'ECF': Missing child element(s). Expected is ( DetallesItems ).",
    ]);
  });

  it('answers what is not even XML, in the words of the parser and without the document', async () => {
    engine = new DgiiSchemaEngine();
    const found = await engine.validate('<SemillaModel><valor>un secreto</val', SEED);
    expect(found.length).toBeGreaterThan(0);
    expect(found.join()).not.toContain('un secreto');
  });

  it('gives each caller its own answer, however many ask at once', async () => {
    engine = new DgiiSchemaEngine();
    const asked = Array.from({ length: 60 }, (_, i) => engine.validate(i % 3 === 0 ? '<ECF/>' : seed(String(i)), i % 3 === 0 ? RECEIPT : SEED));
    const wrong = (await Promise.all(asked)).flatMap((found, i) => (found.length > 0 ? [i] : []));
    expect(wrong).toEqual(Array.from({ length: 20 }, (_, i) => i * 3));
  });

  /** R-15: a thread and a compilation per document took 60 ms each, and they add up. */
  it('compiles a schema once: two hundred receipts take a fraction of the twelve seconds they used to', async () => {
    engine = new DgiiSchemaEngine();
    await engine.validate('<ECF/>', RECEIPT);
    const started = performance.now();
    for (let i = 0; i < 200; i++) await engine.validate('<ECF/>', RECEIPT);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  describe('when a document brings the thread down', () => {
    const folder = mkdtempSync(join(tmpdir(), 'schema-engine-'));
    const file = join(folder, 'fragile.mjs');
    writeFileSync(
      file,
      `import { parentPort } from 'node:worker_threads';
       parentPort.on('message', ({ xml, text }) => {
         if (xml === 'dies') process.exit(3);
         if (xml === 'throws') throw new Error('out of memory');
         if (xml === 'hangs') for (;;);
         parentPort.postMessage([xml, text === undefined ? 'known' : 'compiled']);
       });`,
    );
    afterAll(() => rmSync(folder, { recursive: true }));

    it.each([
      ['dies', 'stopped with code 3'],
      ['throws', 'out of memory'],
      ['hangs', 'took more than 300 ms'],
    ])('refuses the one that %s, and answers those behind it from a new thread', async (poison, reason) => {
      engine = new DgiiSchemaEngine(300, file);
      const [before, culprit, after, last] = await Promise.allSettled(['a', poison, 'b', 'c'].map((xml) => engine.validate(xml, SEED)));
      expect(before).toEqual({ status: 'fulfilled', value: ['a', 'compiled'] });
      expect(culprit).toEqual({ status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining(reason) }) });
      // The new thread has not compiled anything yet, and is told the schema again.
      expect(after).toEqual({ status: 'fulfilled', value: ['b', 'compiled'] });
      expect(last).toEqual({ status: 'fulfilled', value: ['c', 'known'] });
    });
  });

  it('refuses who was waiting when it closes', async () => {
    engine = new DgiiSchemaEngine();
    const refused = expect(engine.validate(seed(), SEED)).rejects.toThrow('closed');
    await engine.close();
    await refused;
  });
});
