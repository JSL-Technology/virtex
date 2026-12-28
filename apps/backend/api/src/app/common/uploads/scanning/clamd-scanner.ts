import { Socket, createConnection } from 'node:net';
import { MalwareScanResult, MalwareScanUnavailable, MalwareScanner } from './malware-scanner';

/** Where clamd listens: TCP (`TCPSocket`, port 3310 by default) or a Unix socket (`LocalSocket`). */
export type ClamdAddress = { readonly host: string; readonly port: number } | { readonly socket: string };

export interface ClamdOptions {
  readonly address: ClamdAddress;
  /** The whole exchange — connect, send, verdict — must fit in this, or there is no verdict. */
  readonly scanTimeoutMs: number;
}

/** `PING` and `VERSION` answer at once or the daemon is not answering. */
export const CONTROL_TIMEOUT_MS = 2000;

/** INSTREAM sends the file in chunks of at most this size, each after its length. */
export const CHUNK_BYTES = 64 * 1024;

/** No reply clamd sends is this long. More than this without the terminator is not clamd. */
const MAX_REPLY_BYTES = 4096;

/**
 * ClamAV's daemon, spoken to with its own protocol (`man clamd`): `zINSTREAM`, then the file as
 * chunks each preceded by its length in four big-endian bytes, then a chunk of length zero. The
 * `z` prefix makes every reply end in a NUL byte, so a reply is complete when it is terminated —
 * never when the connection happens to close.
 *
 * The file goes to the daemon as a stream, so the API needs no disk shared with it and the daemon
 * no access to the bucket: it sees the bytes, judges them and forgets them.
 *
 * Replies:
 * - `stream: OK` — clean;
 * - `stream: <signature> FOUND` — infected (`Win.Test.EICAR_HDB-1`, or a custom database's
 *   `<name>.UNOFFICIAL`);
 * - `stream: Heuristics.Limits.Exceeded.<limit> FOUND` — not judged whole: the file reached one
 *   of the daemon's limits (`MaxFileSize`, `MaxScanSize`, `MaxFiles`, `MaxRecursion`,
 *   `MaxScanTime`…), which `AlertExceedsMax` reports as a detection. It is no malware, so it is
 *   `unscannable`, never `infected`;
 * - `<reason> ERROR` — no verdict, `INSTREAM size limit exceeded` among them when the file is
 *   larger than the daemon's `StreamMaxLength`.
 *
 * Anything else, a timeout, a refused or a dropped connection is no verdict either
 * (`MalwareScanUnavailable`), and the inspector keeps nothing.
 */
export class ClamdScanner implements MalwareScanner {
  readonly engine = 'clamav' as const;
  readonly location: string;

  constructor(private readonly options: ClamdOptions) {
    const { address } = options;
    this.location = 'socket' in address ? address.socket : `${address.host}:${address.port}`;
  }

  async scan(bytes: Buffer): Promise<MalwareScanResult> {
    const reply = await this.exchange((socket) => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
        const chunk = bytes.subarray(offset, offset + CHUNK_BYTES);
        socket.write(lengthOf(chunk.length));
        socket.write(chunk);
      }
      socket.write(lengthOf(0));
    }, this.options.scanTimeoutMs);
    const verdict = verdictOf(reply);
    if (verdict) return verdict;
    const reason = reply.endsWith(' ERROR') ? reply : `an unexpected answer: ${reply.slice(0, 200)}`;
    throw new MalwareScanUnavailable(`${reason} (${this.location})`);
  }

  async status(): Promise<'up' | 'down'> {
    try {
      return (await this.exchange((socket) => socket.write('zPING\0'), CONTROL_TIMEOUT_MS)) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async version(): Promise<string> {
    return this.exchange((socket) => socket.write('zVERSION\0'), CONTROL_TIMEOUT_MS);
  }

  /** One connection, one command, one NUL-terminated reply — or `MalwareScanUnavailable`. */
  private exchange(send: (socket: Socket) => void, timeoutMs: number): Promise<string> {
    const { address } = this.options;
    return new Promise<string>((resolve, reject) => {
      const socket = 'socket' in address ? createConnection({ path: address.socket }) : createConnection({ host: address.host, port: address.port });
      const received: Buffer[] = [];
      let length = 0;
      let settled = false;
      const settle = (outcome: { reply: string } | { reason: string; cause?: unknown }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if ('reply' in outcome) return resolve(outcome.reply);
        // Where it looked, once: a refused connection already names the address.
        const reason = outcome.reason.includes(this.location) ? outcome.reason : `${outcome.reason} (${this.location})`;
        reject(new MalwareScanUnavailable(reason, { cause: outcome.cause }));
      };
      const timer = setTimeout(() => settle({ reason: `no answer within ${timeoutMs} ms` }), timeoutMs);

      socket.once('connect', () => send(socket));
      socket.on('data', (data: Buffer) => {
        received.push(data);
        length += data.length;
        const reply = Buffer.concat(received, length);
        const end = reply.indexOf(0);
        if (end !== -1) settle({ reply: reply.subarray(0, end).toString('utf8').trim() });
        else if (length > MAX_REPLY_BYTES) settle({ reason: 'an answer that is not clamd’s' });
      });
      // A daemon that refuses the size answers, then closes while the rest is still being sent: the
      // answer has been read by then, and settling first means it is the answer reported. `on`,
      // not `once`: a second error from the same socket must find a listener, not crash the process.
      socket.on('error', (error) => settle({ reason: error.message, cause: error }));
      socket.once('close', () => settle({ reason: 'the connection closed before an answer' }));
    });
  }
}

/** A chunk's length as INSTREAM reads it: four bytes, network order. */
function lengthOf(bytes: number): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(bytes, 0);
  return header;
}

/** What clamd names a file it could not judge whole: `Heuristics.Limits.Exceeded.MaxFileSize`… */
const LIMIT_EXCEEDED = 'Heuristics.Limits.Exceeded.';

/**
 * The verdict an INSTREAM reply gives, or none (`undefined`): an `ERROR`, or anything else. Read
 * with plain string tests: the reply is the daemon's text.
 */
export function verdictOf(reply: string): MalwareScanResult | undefined {
  const STREAM = 'stream: ';
  const FOUND = ' FOUND';
  if (reply === `${STREAM}OK`) return { outcome: 'clean' };
  if (reply.startsWith(STREAM) && reply.endsWith(FOUND)) {
    const signature = reply.slice(STREAM.length, reply.length - FOUND.length).trim();
    if (signature.startsWith(LIMIT_EXCEEDED)) return { outcome: 'unscannable', limit: signature };
    if (signature) return { outcome: 'infected', signature };
  }
  return undefined;
}
