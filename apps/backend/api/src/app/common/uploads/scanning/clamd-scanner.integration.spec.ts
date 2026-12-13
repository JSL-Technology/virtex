import { ClamdScanner } from './clamd-scanner';
import { reportMalwareScanner } from './malware-scanner.provider';
import { eicarTestFile, pdfCarryingEicar } from '../testing/malware-samples';
import { samplePdf } from '../testing/sample-files';

/**
 * `ClamdScanner` against a real ClamAV daemon, when one is named — skipped otherwise, as the suites
 * that need a database are:
 *
 *     CLAMD_TEST_HOST=localhost [CLAMD_TEST_PORT=3310] npx jest clamd-scanner.integration
 *
 * `clamd-scanner.spec.ts` pins the protocol against a fake that parses it byte for byte; this proves
 * that the fake and the daemon agree. The daemon must recognise the EICAR test file, as ClamAV's
 * official databases do (`docker compose -f docker-compose.test.yml --profile scanner up -d clamav`).
 */
const HOST = process.env['CLAMD_TEST_HOST'];
const PORT = Number(process.env['CLAMD_TEST_PORT'] ?? 3310);

(HOST ? describe : describe.skip)('ClamdScanner against a real clamd', () => {
  const scanner = new ClamdScanner({ address: { host: HOST ?? '', port: PORT }, scanTimeoutMs: 30_000 });

  it('answers PING and VERSION, and the start-up report reads them', async () => {
    expect(await scanner.status()).toBe('up');
    expect(await scanner.version()).toMatch(/^ClamAV \d+\.\d+/);
    const report = await reportMalwareScanner(scanner);
    expect(report.lines[0]).toMatch(new RegExp(`^Files people send are scanned by ClamAV \\d+\\.\\d+\\.\\d+ at ${HOST}:${PORT}\\.$`));
  });

  it('passes a clean document, and a file sent in many chunks', async () => {
    expect(await scanner.scan(samplePdf())).toEqual({ outcome: 'clean' });
    expect(await scanner.scan(Buffer.alloc(5 * 1024 * 1024, 'QA-'))).toEqual({ outcome: 'clean' });
  });

  it('recognises the EICAR test file', async () => {
    expect(await scanner.scan(eicarTestFile())).toEqual({ outcome: 'infected', signature: expect.stringMatching(/eicar/i) });
  });

  it('judges a document carrying it as the daemon’s databases do', async () => {
    // Recognised by a body signature (any database that matches the string anywhere); a database
    // that knows EICAR only by its hash passes the document. Either way the verdict is a verdict.
    expect(['clean', 'infected']).toContain((await scanner.scan(pdfCarryingEicar())).outcome);
  });
});
