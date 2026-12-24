import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHUNK_BYTES, ClamdScanner, verdictOf } from './clamd-scanner';
import { MalwareScanUnavailable } from './malware-scanner';
import { FILE_LIMIT_REPLY, FakeClamd } from '../testing/fake-clamd';
import { EICAR_SIGNATURE, eicarTestFile, pdfCarryingEicar } from '../testing/malware-samples';
import { samplePdf } from '../testing/sample-files';

/**
 * `ClamdScanner` against a daemon that parses its protocol byte for byte (`FakeClamd`): what is
 * sent, what each answer means, and that every way of getting no answer is no verdict — never a
 * clean file.
 */
describe('ClamdScanner', () => {
  let clamd: FakeClamd;
  const scanner = (scanTimeoutMs = 2_000) => new ClamdScanner({ address: clamd.address, scanTimeoutMs });
  const noVerdict = (reason: string | RegExp) =>
    expect.objectContaining({ name: 'MalwareScanUnavailable', message: expect.stringMatching(reason) });

  beforeEach(async () => (clamd = await FakeClamd.start()));
  afterEach(() => clamd.stop());

  it('sends the file as INSTREAM chunks of at most 64 KiB, each after its length, ended by an empty one', async () => {
    const file = Buffer.alloc(2 * CHUNK_BYTES + 1000, 7);
    expect(await scanner().scan(file)).toEqual({ outcome: 'clean' });
    expect(clamd.streams).toHaveLength(1);
    expect(clamd.streams[0].chunkLengths).toEqual([CHUNK_BYTES, CHUNK_BYTES, 1000]);
    expect(clamd.streams[0].bytes.equals(file)).toBe(true);
  });

  it('reads `OK` as clean, and `FOUND` as infected with the signature it names', async () => {
    expect(await scanner().scan(samplePdf())).toEqual({ outcome: 'clean' });
    expect(await scanner().scan(eicarTestFile())).toEqual({ outcome: 'infected', signature: EICAR_SIGNATURE });
    // Inside a document every other check accepts: only the scanner can refuse it.
    expect(await scanner().scan(pdfCarryingEicar())).toEqual({ outcome: 'infected', signature: EICAR_SIGNATURE });
  });

  it('gives no verdict on a file larger than the daemon takes (`StreamMaxLength`)', async () => {
    clamd.behaviour = 'size-limit';
    clamd.maxStreamBytes = 100 * 1024;
    await expect(scanner().scan(Buffer.alloc(4 * CHUNK_BYTES, 1))).rejects.toEqual(noVerdict(/INSTREAM size limit exceeded\. ERROR \(127\.0\.0\.1:\d+\)$/));
  });

  it('reads a file the daemon could not judge whole as unscannable, never as infected (`AlertExceedsMax`)', async () => {
    clamd.behaviour = 'file-limit';
    clamd.maxStreamBytes = 100 * 1024;
    expect(await scanner().scan(Buffer.alloc(4 * CHUNK_BYTES, 1))).toEqual({
      outcome: 'unscannable',
      limit: 'Heuristics.Limits.Exceeded.MaxFileSize',
    });
    // Below its limits the same daemon judges as usual.
    expect(await scanner().scan(samplePdf())).toEqual({ outcome: 'clean' });
    expect(await scanner().scan(pdfCarryingEicar())).toEqual({ outcome: 'infected', signature: EICAR_SIGNATURE });
  });

  it('gives no verdict when the daemon does not answer in time', async () => {
    clamd.behaviour = 'silent';
    const started = Date.now();
    await expect(scanner(300).scan(samplePdf())).rejects.toEqual(noVerdict(/no answer within 300 ms/));
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('gives no verdict when the connection drops before an answer', async () => {
    clamd.behaviour = 'hang-up';
    await expect(scanner().scan(samplePdf())).rejects.toBeInstanceOf(MalwareScanUnavailable);
  });

  it('gives no verdict for an answer that is not clamd’s, terminated or not', async () => {
    clamd.behaviour = 'gibberish';
    await expect(scanner().scan(samplePdf())).rejects.toEqual(noVerdict(/an unexpected answer: HELLO THERE \(127\.0\.0\.1:\d+\)$/));
    clamd.behaviour = 'flood';
    await expect(scanner().scan(samplePdf())).rejects.toEqual(noVerdict(/an answer that is not clamd’s/));
  });

  it('gives no verdict when nothing listens, and says where it looked', async () => {
    const { address } = clamd;
    await clamd.stop();
    const unreachable = new ClamdScanner({ address, scanTimeoutMs: 2_000 });
    await expect(unreachable.scan(samplePdf())).rejects.toEqual(noVerdict(/ECONNREFUSED.*127\.0\.0\.1:\d+/));
    expect(await unreachable.status()).toBe('down');
    clamd = await FakeClamd.start();
  });

  it('answers PING and VERSION for the readiness check and the start-up log', async () => {
    expect(await scanner().status()).toBe('up');
    expect(await scanner().version()).toBe(clamd.version);
    clamd.behaviour = 'gibberish';
    expect(await scanner().status()).toBe('down');
  });

  it('speaks to a daemon on a Unix socket the same way', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'clamd-'));
    const local = await FakeClamd.start('scanning', { socket: join(directory, 'clamd.ctl') });
    try {
      const overSocket = new ClamdScanner({ address: local.address, scanTimeoutMs: 2_000 });
      expect(overSocket.location).toBe(join(directory, 'clamd.ctl'));
      expect(await overSocket.scan(pdfCarryingEicar())).toEqual({ outcome: 'infected', signature: EICAR_SIGNATURE });
      expect(await overSocket.status()).toBe('up');
    } finally {
      await local.stop();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('scans files side by side on connections of their own', async () => {
    const files = Array.from({ length: 8 }, (_, index) => (index % 2 ? pdfCarryingEicar() : Buffer.alloc(CHUNK_BYTES + index, index)));
    const verdicts = await Promise.all(files.map((file) => scanner().scan(file)));
    expect(verdicts.map((verdict) => verdict.outcome)).toEqual(['clean', 'infected', 'clean', 'infected', 'clean', 'infected', 'clean', 'infected']);
    expect(clamd.streams).toHaveLength(8);
  });
});

describe('verdictOf', () => {
  it.each([
    ['stream: OK', { outcome: 'clean' }],
    ['stream: Win.Test.EICAR_HDB-1 FOUND', { outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' }],
    // A deployment's own database: clamd marks what is not ClamAV's.
    ['stream: QA.Test.EICAR.UNOFFICIAL FOUND', { outcome: 'infected', signature: 'QA.Test.EICAR.UNOFFICIAL' }],
    // A limit reached before the file was judged whole, which `AlertExceedsMax` reports: no malware.
    // The first is ClamAV 1.5.5's own answer for a file past its MaxFileSize.
    [FILE_LIMIT_REPLY, { outcome: 'unscannable', limit: 'Heuristics.Limits.Exceeded.MaxFileSize' }],
    ['stream: Heuristics.Limits.Exceeded.MaxScanTime FOUND', { outcome: 'unscannable', limit: 'Heuristics.Limits.Exceeded.MaxScanTime' }],
    ['stream: Heuristics.Limits.Exceeded.MaxRecursion FOUND', { outcome: 'unscannable', limit: 'Heuristics.Limits.Exceeded.MaxRecursion' }],
  ])('reads %j', (reply, verdict) => {
    expect(verdictOf(reply)).toEqual(verdict);
  });

  it.each(['INSTREAM size limit exceeded. ERROR', 'stream:  FOUND', 'stream: OK, probably', 'PONG', ''])('reads %j as no verdict', (reply) => {
    expect(verdictOf(reply)).toBeUndefined();
  });
});
