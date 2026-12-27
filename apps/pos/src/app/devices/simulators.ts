import { ByteChannel, DeviceError } from './byte-channel';
import { decodeEscPos } from './escpos';
import type { ScaleUnit } from './device-settings.service';

/**
 * Devices without hardware, for the tests and for a till demonstrated without a printer or a scale
 * (doc 15, V6). Each answers exactly as the protocol it stands for: the drivers cannot tell them
 * from the real thing, which is the point.
 */

/** A receipt printer: keeps what it was sent, and reads it back as the paper would show it. */
export class SimulatedPrinter implements ByteChannel {
  private readonly jobs: Uint8Array[] = [];

  async write(data: Uint8Array): Promise<void> {
    this.jobs.push(data);
  }

  async request(): Promise<Uint8Array> {
    throw new DeviceError('device_unavailable');
  }

  async close(): Promise<void> {
    // Nothing held open.
  }

  /** Every job, decoded. */
  printed(): ReturnType<typeof decodeEscPos>[] {
    return this.jobs.map(decodeEscPos);
  }

  get drawerPulses(): number {
    return this.printed().reduce((total, job) => total + job.drawerPulses, 0);
  }
}

/**
 * A counter scale in the header-comma protocol: asked with `W` (or `Q`), it answers
 * `ST,GS,+001.234kg` with what is on the plate, `US` while it settles, `OL` over its capacity.
 */
export class SimulatedScale implements ByteChannel {
  /** What is on the plate, in `unit`; null: nothing. */
  weight: number | null = null;
  unit: ScaleUnit = 'KG';
  /** How many more requests it answers as still moving. */
  settling = 0;
  capacity = 30;
  /** When set, it does not answer at all (unplugged, wrong speed). */
  silent = false;

  async write(): Promise<void> {
    // A command alone needs no answer.
  }

  async request(data: Uint8Array, complete: (received: Uint8Array) => boolean, timeoutMs: number): Promise<Uint8Array> {
    if (this.silent) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(timeoutMs, 10)));
      throw new DeviceError('device_timeout');
    }
    const command = String.fromCharCode(...data).trim().toUpperCase();
    if (!['W', 'Q', 'P', '\u0005'].includes(command)) return new Uint8Array(0);
    const reply = new TextEncoder().encode(this.reply() + '\r\n');
    if (!complete(reply)) throw new DeviceError('device_timeout');
    return reply;
  }

  async close(): Promise<void> {
    // Nothing held open.
  }

  private reply(): string {
    const weight = this.weight ?? 0;
    const figure = `+${weight.toFixed(3).padStart(7, '0')}${this.unit.toLowerCase()}`;
    if (weight > this.capacity) return `OL,GS,${figure}`;
    if (this.settling > 0) {
      this.settling--;
      return `US,GS,${figure}`;
    }
    return `ST,GS,${figure}`;
  }
}
