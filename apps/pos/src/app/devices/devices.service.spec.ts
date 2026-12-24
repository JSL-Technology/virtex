import { TestBed } from '@angular/core/testing';
import { PrinterService } from '../core/printer.service';
import { DeviceError, SerialChannel, type SerialLike, type SerialPortLike, findPort, portHintOf } from './byte-channel';
import { DEFAULT_DEVICE_SETTINGS, DeviceSettings, DeviceSettingsService, isLocalPrinterHost, sanitize } from './device-settings.service';
import { DevicesService } from './devices.service';
import { decodeEscPos } from './escpos';
import type { PrintDocument } from './print-document';

const doc: PrintDocument = { title: 'Recibo', lang: 'es', blocks: [{ kind: 'text', text: 'QA-Recibo 1' }] };

/** A serial port in memory: what is written is kept; `replies` answer each write, in order. */
function fakePort(replies: string[] = [], ids = { usbVendorId: 0x1a86, usbProductId: 0x7523 }) {
  const written: Uint8Array[] = [];
  const queue: Uint8Array[] = [];
  let waiting: ((chunk: { value?: Uint8Array; done: boolean }) => void) | null = null;
  const port = {
    opened: 0,
    closed: 0,
    open: jest.fn(async () => void port.opened++),
    close: jest.fn(async () => void port.closed++),
    getInfo: () => ids,
    writable: {
      getWriter: () => ({
        write: async (data: Uint8Array) => {
          written.push(data);
          const reply = replies.shift();
          if (reply !== undefined) {
            const bytes = new TextEncoder().encode(reply);
            // Two chunks: a reply arrives in pieces over a serial line.
            const parts = [bytes.slice(0, 3), bytes.slice(3)];
            for (const part of parts) {
              if (waiting) {
                const resolve = waiting;
                waiting = null;
                resolve({ value: part, done: false });
              } else queue.push(part);
            }
          }
        },
        releaseLock: () => undefined,
      }),
    },
    readable: {
      getReader: () => ({
        read: () => {
          const next = queue.shift();
          if (next) return Promise.resolve({ value: next, done: false });
          return new Promise<{ value?: Uint8Array; done: boolean }>((resolve) => (waiting = resolve));
        },
        cancel: async () => undefined,
        releaseLock: () => undefined,
      }),
    },
  };
  return { port: port as unknown as SerialPortLike & typeof port, written };
}

/** Doc 15, V6: the till's devices, driven through the same channels real hardware uses. */
describe('DevicesService', () => {
  let devices: DevicesService;
  let settings: DeviceSettingsService;
  const browserPrinter = { print: jest.fn(async () => undefined) };

  function use(patch: Partial<DeviceSettings>) {
    settings.save({ ...DEFAULT_DEVICE_SETTINGS, ...patch });
  }

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: PrinterService, useValue: browserPrinter }] });
    devices = TestBed.inject(DevicesService);
    settings = TestBed.inject(DeviceSettingsService);
  });

  afterEach(() => {
    delete (globalThis as { virtexDesktop?: unknown }).virtexDesktop;
    delete (navigator as { serial?: unknown }).serial;
    jest.clearAllMocks();
  });

  it('prints through the browser by default, and has no drawer to pulse', async () => {
    await devices.print(doc, { openDrawer: true });
    expect(browserPrinter.print).toHaveBeenCalledWith(expect.stringContaining('QA-Recibo 1'));
    expect(devices.canPulseDrawer()).toBe(false);
    await expect(devices.openDrawer()).resolves.toBe(false);
  });

  it('prints ESC/POS to the receipt printer and opens the drawer with a cash sale', async () => {
    use({ printerTransport: 'simulator', drawer: 'printer', printerColumns: 32 });
    await devices.print(doc, { openDrawer: true });
    await devices.print(doc);
    const jobs = devices.simulatedPrinter.printed();
    expect(jobs).toHaveLength(2);
    expect(jobs[0].text).toContain('QA-Recibo 1');
    expect(jobs.map((job) => job.drawerPulses)).toEqual([1, 0]);
    await expect(devices.openDrawer()).resolves.toBe(true);
    expect(devices.simulatedPrinter.drawerPulses).toBe(2);
    expect(devices.lastFailure()).toBeNull();
  });

  it('waits for the scale to settle, and never returns a moving or overloaded weight as stable', async () => {
    use({ scaleTransport: 'simulator', scaleUnit: 'KG' });
    devices.simulatedScale.weight = 1.235;
    devices.simulatedScale.settling = 2;
    await expect(devices.readWeight()).resolves.toEqual({ status: 'stable', weight: 1.235, unit: 'KG' });
    devices.simulatedScale.weight = 45;
    await expect(devices.readWeight()).resolves.toEqual({ status: 'overload' });
    devices.simulatedScale.silent = true;
    await expect(devices.readWeight()).rejects.toEqual(new DeviceError('device_timeout'));
    expect(devices.lastFailure()).toBe('device_timeout');
  });

  it('talks to a serial scale: opens the port, asks, reads the reply in pieces, closes it', async () => {
    const { port, written } = fakePort(['ST,GS,+0002.500lb\r\n']);
    (navigator as { serial?: SerialLike }).serial = { getPorts: async () => [port], requestPort: async () => port };
    use({ scaleTransport: 'serial', scaleSerial: portHintOf(port, [port]), scaleBaudRate: 9600, scaleCommand: 'P' });
    await expect(devices.readWeight()).resolves.toEqual({ status: 'stable', weight: 2.5, unit: 'LB' });
    expect(port.open).toHaveBeenCalledWith({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none' });
    expect(new TextDecoder().decode(written[0])).toBe('P');
    expect(port.closed).toBe(1);
  });

  it('says the port is missing when the scale is unplugged, and that the browser has no serial access', async () => {
    use({ scaleTransport: 'serial', scaleSerial: { usbVendorId: 1, usbProductId: 2, index: 0 } });
    await expect(devices.readWeight()).rejects.toEqual(new DeviceError('serial_unsupported'));
    (navigator as { serial?: SerialLike }).serial = { getPorts: async () => [], requestPort: async () => { throw new Error('cancelled'); } };
    await expect(devices.readWeight()).rejects.toEqual(new DeviceError('serial_port_missing'));
  });

  it('prints to a network printer only through the desktop shell, and only on the shop\'s network', async () => {
    use({ printerTransport: 'network', printerHost: '192.168.1.60', printerPort: 9100, drawer: 'printer' });
    await expect(devices.print(doc)).rejects.toEqual(new DeviceError('network_unsupported'));

    const printRaw = jest.fn(async () => undefined);
    (globalThis as { virtexDesktop?: unknown }).virtexDesktop = { devices: { printRaw, openCustomerDisplay: jest.fn() } };
    await devices.print(doc, { openDrawer: true });
    const [host, port, data] = (printRaw.mock.calls[0] as unknown as [string, number, Uint8Array]);
    expect([host, port]).toEqual(['192.168.1.60', 9100]);
    expect(decodeEscPos(data).drawerPulses).toBe(1);

    use({ printerTransport: 'network', printerHost: '8.8.8.8', printerPort: 9100 });
    await expect(devices.print(doc)).rejects.toEqual(new DeviceError('network_refused'));
    printRaw.mockRejectedValueOnce(new Error('printer_unreachable'));
    use({ printerTransport: 'network', printerHost: 'caja-1', printerPort: 9100 });
    await expect(devices.print(doc)).rejects.toEqual(new DeviceError('network_refused'));
  });
});

describe('device settings', () => {
  it('accepts only private addresses and local names for a network printer', () => {
    for (const host of ['192.168.0.10', '10.1.2.3', '172.20.0.5', '169.254.1.1', 'impresora', 'caja-1.local']) expect(isLocalPrinterHost(host)).toBe(true);
    for (const host of ['8.8.8.8', '172.32.0.1', 'printer.example.com', '300.1.1.1', '']) expect(isLocalPrinterHost(host)).toBe(false);
  });

  it('falls back to the default for anything a stored setting may not be', () => {
    const clean = sanitize({ ...DEFAULT_DEVICE_SETTINGS, printerPort: 22, printerColumns: 99 as 48, scaleUnit: 'TON' as 'KG', printerHost: ' 10.0.0.2 ' });
    expect(clean.printerPort).toBe(DEFAULT_DEVICE_SETTINGS.printerPort);
    expect(clean.printerColumns).toBe(DEFAULT_DEVICE_SETTINGS.printerColumns);
    expect(clean.scaleUnit).toBe(DEFAULT_DEVICE_SETTINGS.scaleUnit);
    expect(clean.printerHost).toBe('10.0.0.2');
  });

  it('finds the same port again by its USB ids, and the second of two identical adapters by its place', async () => {
    const a = fakePort().port;
    const b = fakePort().port;
    const other = fakePort([], { usbVendorId: 9, usbProductId: 9 }).port;
    const serial: SerialLike = { getPorts: async () => [other, a, b], requestPort: async () => b };
    const hint = portHintOf(b, [other, a, b]);
    expect(hint).toEqual({ usbVendorId: 0x1a86, usbProductId: 0x7523, index: 1 });
    await expect(findPort(serial, hint)).resolves.toBe(b);
  });

  it('gives up on a serial device that never answers', async () => {
    const { port } = fakePort();
    const channel = new SerialChannel(port, 9600);
    await expect(channel.request(new Uint8Array([0x57]), (r) => r.includes(0x0a), 20)).rejects.toEqual(new DeviceError('device_timeout'));
    await channel.close();
    expect(port.closed).toBe(1);
  });
});
