/**
 * A line to a device that takes and gives bytes: a receipt printer, a scale (doc 15, V6).
 *
 * The drivers (`DevicesService`) speak to devices only through this, so the same driver drives a
 * printer on a serial port, one on the shop's network through the desktop shell, and the
 * simulators the tests and the demo use.
 */
export interface ByteChannel {
  write(data: Uint8Array): Promise<void>;
  /**
   * Writes `data` and collects what comes back until `complete` says the reply is whole, or
   * `timeoutMs` passes (then rejects with `device_timeout`).
   */
  request(data: Uint8Array, complete: (received: Uint8Array) => boolean, timeoutMs: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

/** Why talking to a device failed, as an i18n key under `pos.devices.`. */
export type DeviceFailure =
  | 'device_timeout'
  | 'device_unavailable'
  | 'serial_unsupported'
  | 'serial_port_missing'
  | 'network_unsupported'
  | 'network_refused';

export class DeviceError extends Error {
  constructor(readonly failure: DeviceFailure) {
    super(failure);
    this.name = 'DeviceError';
  }
}

// ── Web Serial ────────────────────────────────────────────────────────────────────────────────
// The browser's own access to a serial port (Chromium, and the desktop shell, which grants it to
// the till's origin only). Declared here: the DOM library does not carry it yet.

export interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialPortLike {
  open(options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: 'none' | 'even' | 'odd' }): Promise<void>;
  close(): Promise<void>;
  getInfo(): SerialPortInfo;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}

export interface SerialLike {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options?: { filters?: SerialPortInfo[] }): Promise<SerialPortLike>;
}

/** Which port a device is on, as the browser lets a page remember it: its USB ids, and which of those it was. */
export interface SerialPortHint {
  usbVendorId: number | null;
  usbProductId: number | null;
  /** Among the granted ports with the same ids (two identical adapters), which one. */
  index: number;
}

export function serialApi(): SerialLike | null {
  return ((globalThis as { navigator?: { serial?: SerialLike } }).navigator?.serial) ?? null;
}

export function portHintOf(port: SerialPortLike, granted: readonly SerialPortLike[]): SerialPortHint {
  const info = port.getInfo();
  const same = granted.filter((p) => sameIds(p.getInfo(), info));
  return { usbVendorId: info.usbVendorId ?? null, usbProductId: info.usbProductId ?? null, index: Math.max(0, same.indexOf(port)) };
}

function sameIds(a: SerialPortInfo, b: SerialPortInfo): boolean {
  return (a.usbVendorId ?? null) === (b.usbVendorId ?? null) && (a.usbProductId ?? null) === (b.usbProductId ?? null);
}

/** The granted port a hint names, or null when it is not plugged in or no longer granted. */
export async function findPort(serial: SerialLike, hint: SerialPortHint): Promise<SerialPortLike | null> {
  const granted = await serial.getPorts();
  const same = granted.filter((p) =>
    sameIds(p.getInfo(), { usbVendorId: hint.usbVendorId ?? undefined, usbProductId: hint.usbProductId ?? undefined }),
  );
  return same[hint.index] ?? same[0] ?? null;
}

/** A serial port, opened for one exchange and closed after it: a port held open blocks every other tab. */
export class SerialChannel implements ByteChannel {
  private opened = false;

  constructor(
    private readonly port: SerialPortLike,
    private readonly baudRate: number,
  ) {}

  private async ensureOpen(): Promise<void> {
    if (this.opened) return;
    await this.port.open({ baudRate: this.baudRate, dataBits: 8, stopBits: 1, parity: 'none' });
    this.opened = true;
  }

  async write(data: Uint8Array): Promise<void> {
    await this.ensureOpen();
    const writer = this.port.writable?.getWriter();
    if (!writer) throw new DeviceError('device_unavailable');
    try {
      await writer.write(data);
    } finally {
      writer.releaseLock();
    }
  }

  async request(data: Uint8Array, complete: (received: Uint8Array) => boolean, timeoutMs: number): Promise<Uint8Array> {
    await this.ensureOpen();
    const reader = this.port.readable?.getReader();
    if (!reader) throw new DeviceError('device_unavailable');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.write(data);
      let received: Uint8Array = new Uint8Array(0);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void reader.cancel();
          reject(new DeviceError('device_timeout'));
        }, timeoutMs);
      });
      while (!complete(received)) {
        const { value, done } = await Promise.race([reader.read(), timeout]);
        if (done) break;
        if (value) received = concat(received, value);
      }
      return received;
    } finally {
      clearTimeout(timer);
      reader.releaseLock();
    }
  }

  async close(): Promise<void> {
    if (!this.opened) return;
    this.opened = false;
    await this.port.close();
  }
}

export function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

// ── The desktop shell ─────────────────────────────────────────────────────────────────────────

/** What the desktop shell offers the till (apps/desktop/src/preload.js, `devices`). */
export interface DesktopDevicesBridge {
  /** Sends bytes to a printer on the shop's network (raw TCP, port 9100–9109); private addresses only. */
  printRaw(host: string, port: number, data: Uint8Array): Promise<void>;
  /** Opens the customer display on the second screen, or brings it forward. */
  openCustomerDisplay(): Promise<boolean>;
}

export function desktopDevices(): DesktopDevicesBridge | null {
  return ((globalThis as { virtexDesktop?: { devices?: DesktopDevicesBridge } }).virtexDesktop?.devices) ?? null;
}

/** A printer on the shop's network, reached through the desktop shell (a browser cannot open a socket). */
export class NetworkPrinterChannel implements ByteChannel {
  constructor(
    private readonly bridge: DesktopDevicesBridge,
    private readonly host: string,
    private readonly port: number,
  ) {}

  async write(data: Uint8Array): Promise<void> {
    try {
      await this.bridge.printRaw(this.host, this.port, data);
    } catch {
      throw new DeviceError('network_refused');
    }
  }

  async request(): Promise<Uint8Array> {
    // A network receipt printer is written to; nothing the till asks of it needs a reply.
    throw new DeviceError('device_unavailable');
  }

  async close(): Promise<void> {
    // Each print is its own connection.
  }
}
