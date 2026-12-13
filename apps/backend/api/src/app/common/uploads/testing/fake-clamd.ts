import { Server, Socket, createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { ClamdAddress } from '../scanning/clamd-scanner';
import { EICAR_SIGNATURE, eicarTestFile } from './malware-samples';

/**
 * How the fake daemon behaves:
 * - `scanning`: as clamd does — `FOUND` for a stream holding the EICAR file anywhere, `OK` for any
 *   other;
 * - `size-limit`: refuses a stream longer than `maxStreamBytes`, as clamd's `StreamMaxLength`;
 * - `file-limit`: judges a stream longer than `maxStreamBytes` as one it could not scan whole,
 *   as clamd does with `AlertExceedsMax` past its `MaxFileSize`;
 * - `silent`: reads everything and never answers;
 * - `hang-up`: closes the connection as soon as a command arrives;
 * - `gibberish`: answers something that is not clamd's protocol;
 * - `flood`: answers without ever terminating the answer.
 */
export type FakeClamdBehaviour = 'scanning' | 'size-limit' | 'file-limit' | 'silent' | 'hang-up' | 'gibberish' | 'flood';

/** What clamd answers, with `AlertExceedsMax`, for a file larger than its `MaxFileSize`. */
export const FILE_LIMIT_REPLY = 'stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND';

/** One INSTREAM as the fake received it: the chunks' lengths, and the bytes they reassemble to. */
export interface ReceivedStream {
  readonly chunkLengths: number[];
  readonly bytes: Buffer;
}

/** A date as clamd's `VERSION` writes its database's (C's `ctime`, `Wed Dec  9 08:23:11 2026`). */
export function clamdDate(date: Date): string {
  const [weekday, , month] = date.toUTCString().split(' ');
  const day = String(date.getUTCDate()).padStart(2, ' ');
  const time = date.toISOString().slice(11, 19);
  return `${weekday.replace(',', '')} ${month} ${day} ${time} ${date.getUTCFullYear()}`;
}

/**
 * ClamAV's daemon, as far as `ClamdScanner` speaks to it: `zPING`, `zVERSION` and `zINSTREAM`,
 * over TCP or a Unix socket. It parses the stream exactly as clamd does — a command ending in NUL,
 * then chunks each after its length in four big-endian bytes, ended by a zero length — so a client
 * that framed the stream wrongly reads no verdict here either.
 */
export class FakeClamd {
  /** Every INSTREAM received, in order. */
  readonly streams: ReceivedStream[] = [];
  /** `StreamMaxLength` for `size-limit`, `MaxFileSize` for `file-limit`. */
  maxStreamBytes = 1024;
  /** What `VERSION` answers: signatures published today, unless a test says otherwise. */
  version = `ClamAV 1.4.2/27480/${clamdDate(new Date())}`;

  private readonly server: Server = createServer((socket) => this.serve(socket));
  private readonly sockets = new Set<Socket>();

  private constructor(public behaviour: FakeClamdBehaviour) {}

  /** Listening on a free TCP port of the loopback, or on `socket` (a Unix socket's path). */
  static async start(behaviour: FakeClamdBehaviour = 'scanning', { socket }: { socket?: string } = {}): Promise<FakeClamd> {
    const fake = new FakeClamd(behaviour);
    await new Promise<void>((resolve) => (socket ? fake.server.listen(socket, resolve) : fake.server.listen(0, '127.0.0.1', resolve)));
    return fake;
  }

  /** Where `ClamdScanner` finds it. */
  get address(): ClamdAddress {
    const address = this.server.address();
    return typeof address === 'string' ? { socket: address } : { host: '127.0.0.1', port: (address as AddressInfo).port };
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);

    let pending = Buffer.alloc(0);
    let command: string | null = null;
    const chunkLengths: number[] = [];
    const chunks: Buffer[] = [];
    let received = 0;
    // One command, one answer: whatever the client still sends after it is not read.
    let answered = false;
    const reply = (text: string) => {
      answered = true;
      socket.end(`${text}\0`);
    };

    socket.on('data', (data: Buffer) => {
      if (answered) return;
      pending = Buffer.concat([pending, data]);
      if (command === null) {
        const end = pending.indexOf(0);
        if (end === -1) return;
        command = pending.subarray(0, end).toString('ascii');
        pending = pending.subarray(end + 1);
        if (this.behaviour === 'hang-up') return void socket.destroy();
        if (this.behaviour === 'gibberish') return reply('HELLO THERE');
        if (this.behaviour === 'flood') return void socket.write(Buffer.alloc(8192, 0x41));
        if (command === 'zPING') return reply('PONG');
        if (command === 'zVERSION') return reply(this.version);
        if (command !== 'zINSTREAM') return reply('UNKNOWN COMMAND');
      }
      while (pending.length >= 4) {
        const length = pending.readUInt32BE(0);
        if (length === 0) {
          const bytes = Buffer.concat(chunks);
          this.streams.push({ chunkLengths: [...chunkLengths], bytes });
          if (this.behaviour === 'silent') return;
          if (this.behaviour === 'file-limit' && bytes.length > this.maxStreamBytes) return reply(FILE_LIMIT_REPLY);
          return reply(bytes.includes(eicarTestFile()) ? `stream: ${EICAR_SIGNATURE} FOUND` : 'stream: OK');
        }
        if (pending.length < 4 + length) return;
        chunkLengths.push(length);
        chunks.push(pending.subarray(4, 4 + length));
        received += length;
        pending = pending.subarray(4 + length);
        if (this.behaviour === 'size-limit' && received > this.maxStreamBytes) {
          return reply('INSTREAM size limit exceeded. ERROR');
        }
      }
    });
  }
}
