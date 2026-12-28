import { MalwareScanResult, MalwareScanUnavailable, MalwareScanner } from '../scanning/malware-scanner';
import { UnscannedUploads } from '../scanning/malware-scanner.provider';

/**
 * A scanner whose answer a test decides, recording every file it was asked about. For the
 * inspector's own rules — what is scanned, in which order, and what each verdict does — without a
 * daemon; the protocol is tested against `FakeClamd`.
 */
export class ScriptedScanner implements MalwareScanner {
  readonly engine = 'clamav' as const;
  readonly location = 'scripted';
  /** Every file scanned, in order. */
  readonly scanned: Buffer[] = [];

  constructor(private readonly answer: (bytes: Buffer) => MalwareScanResult | MalwareScanUnavailable) {}

  async scan(bytes: Buffer): Promise<MalwareScanResult> {
    this.scanned.push(bytes);
    const result = this.answer(bytes);
    if (result instanceof MalwareScanUnavailable) throw result;
    return result;
  }

  async status(): Promise<'up'> {
    return 'up';
  }

  async version(): Promise<string> {
    return 'ClamAV (scripted)';
  }
}

/** Every file is clean. */
export const cleanScanner = () => new ScriptedScanner(() => ({ outcome: 'clean' }));

/** Every file carries `signature`. */
export const infectedScanner = (signature = 'Win.Test.EICAR_HDB-1') =>
  new ScriptedScanner(() => ({ outcome: 'infected', signature }));

/** Every file reaches one of the engine's limits before it is judged whole. */
export const limitReachingScanner = (limit = 'Heuristics.Limits.Exceeded.MaxScanSize') =>
  new ScriptedScanner(() => ({ outcome: 'unscannable', limit }));

/** No verdict ever comes back. */
export const unavailableScanner = () => new ScriptedScanner(() => new MalwareScanUnavailable('no answer within 30000 ms (scripted)'));

/**
 * What development runs (`MALWARE_SCANNER=none`): nothing is scanned. For tests of what a handler
 * does with an inspected file, where scanning is not the subject.
 */
export const notScanning = (): MalwareScanner => new UnscannedUploads();
