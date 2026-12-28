import { Injectable, inject, signal } from '@angular/core';
import { readScaleReply, type ScaleReading } from '@virtex/shared/types';
import { PrinterService } from '../core/printer.service';
import {
  ByteChannel,
  DeviceError,
  DeviceFailure,
  desktopDevices,
  findPort,
  NetworkPrinterChannel,
  portHintOf,
  SerialChannel,
  serialApi,
  type SerialPortHint,
} from './byte-channel';
import { DeviceSettings, DeviceSettingsService, isLocalPrinterHost, SIMULATORS_ALLOWED } from './device-settings.service';
import { escPosDocument, escPosDrawerPulse } from './escpos';
import { printDocumentHtml, type PrintDocument } from './print-document';
import { SimulatedPrinter, SimulatedScale } from './simulators';

/** How long a scale has to answer one request. */
const SCALE_TIMEOUT_MS = 1500;
/** How many times the till asks again while the scale says the weight is still moving. */
const SCALE_SETTLE_ATTEMPTS = 8;
const SCALE_SETTLE_PAUSE_MS = 250;

/**
 * The till's devices, driven (doc 15, V6): the receipt printer, the drawer wired to it, and the
 * scale. Which ones this till has and how it reaches them is `DeviceSettingsService`; how each
 * speaks is the protocol's own module (`escpos.ts`, `scale-reading.contract.ts`).
 *
 * A device that fails never loses a sale: the sale is the server's, already recorded. The till
 * says what failed (`lastFailure`) and the cashier reprints, or opens the drawer with the key.
 */
@Injectable({ providedIn: 'root' })
export class DevicesService {
  private readonly config = inject(DeviceSettingsService);
  private readonly browserPrinter = inject(PrinterService);

  /** The simulated devices, kept for the page's life so their output can be shown. */
  readonly simulatedPrinter = new SimulatedPrinter();
  readonly simulatedScale = new SimulatedScale();

  private readonly _lastFailure = signal<DeviceFailure | null>(null);
  readonly lastFailure = this._lastFailure.asReadonly();

  get settings(): DeviceSettings {
    return this.config.settings();
  }

  /** Whether a drawer can be opened from the till: wired to a printer the till talks to directly. */
  canPulseDrawer(): boolean {
    const s = this.settings;
    return s.drawer === 'printer' && s.printerTransport !== 'browser';
  }

  hasScale(): boolean {
    return this.settings.scaleTransport !== 'none';
  }

  /**
   * Prints a document: through the browser's dialog, or as ESC/POS to the receipt printer. With
   * `openDrawer`, a drawer wired to that printer opens with the same job (a cash sale).
   */
  async print(doc: PrintDocument, options: { openDrawer?: boolean } = {}): Promise<void> {
    const s = this.settings;
    if (s.printerTransport === 'browser') {
      await this.browserPrinter.print(printDocumentHtml(doc));
      if (options.openDrawer) await this.openDrawer();
      return;
    }
    const bytes = escPosDocument(doc, { columns: s.printerColumns, openDrawer: !!options.openDrawer && s.drawer === 'printer' });
    await this.send(() => this.printerChannel(), (channel) => channel.write(bytes));
  }

  /** Pulses the drawer. The caller has a reason the server knows: a cash sale, a refund, a recorded opening. */
  async openDrawer(): Promise<boolean> {
    if (!this.canPulseDrawer()) return false;
    return this.send(
      () => this.printerChannel(),
      async (channel) => {
        await channel.write(escPosDrawerPulse());
        return true;
      },
    ).catch(() => false);
  }

  /**
   * What is on the scale, once it is still: asks, and asks again while it is moving, for up to two
   * seconds. A weight that never settles is returned as `unstable`; the till never charges one.
   */
  async readWeight(): Promise<ScaleReading> {
    const s = this.settings;
    if (s.scaleTransport === 'none') return { status: 'unreadable' };
    const command = new TextEncoder().encode(s.scaleCommand === 'ENQ' ? '\u0005' : s.scaleCommand);
    const complete = (received: Uint8Array) => received.some((b) => b === 0x0d || b === 0x0a || b === 0x03);
    return this.send(
      () => this.scaleChannel(),
      async (channel) => {
        let reading: ScaleReading = { status: 'unreadable' };
        for (let attempt = 0; attempt < SCALE_SETTLE_ATTEMPTS; attempt++) {
          const reply = await channel.request(command, complete, SCALE_TIMEOUT_MS);
          reading = readScaleReply(new TextDecoder('latin1').decode(reply), s.scaleUnit);
          if (reading.status !== 'unstable') return reading;
          await new Promise((resolve) => setTimeout(resolve, SCALE_SETTLE_PAUSE_MS));
        }
        return reading;
      },
    );
  }

  /** Asks the browser for a serial port (the person picks it), and returns how to find it again. */
  async choosePort(): Promise<SerialPortHint> {
    const serial = serialApi();
    if (!serial) throw new DeviceError('serial_unsupported');
    const port = await serial.requestPort();
    return portHintOf(port, await serial.getPorts());
  }

  serialSupported(): boolean {
    return serialApi() !== null;
  }

  networkSupported(): boolean {
    return desktopDevices() !== null;
  }

  private async send<T>(open: () => Promise<ByteChannel>, use: (channel: ByteChannel) => Promise<T>): Promise<T> {
    let channel: ByteChannel | null = null;
    try {
      channel = await open();
      const result = await use(channel);
      this._lastFailure.set(null);
      return result;
    } catch (error) {
      const failure = error instanceof DeviceError ? error.failure : 'device_unavailable';
      this._lastFailure.set(failure);
      throw error instanceof DeviceError ? error : new DeviceError(failure);
    } finally {
      await channel?.close().catch(() => undefined);
    }
  }

  private async printerChannel(): Promise<ByteChannel> {
    const s = this.settings;
    switch (s.printerTransport) {
      case 'simulator':
        if (SIMULATORS_ALLOWED) return this.simulatedPrinter;
        throw new DeviceError('device_unavailable');
      case 'network': {
        const bridge = desktopDevices();
        if (!bridge) throw new DeviceError('network_unsupported');
        if (!isLocalPrinterHost(s.printerHost)) throw new DeviceError('network_refused');
        return new NetworkPrinterChannel(bridge, s.printerHost, s.printerPort);
      }
      case 'serial':
        return this.serialChannel(s.printerSerial, s.printerBaudRate);
      default:
        throw new DeviceError('device_unavailable');
    }
  }

  private async scaleChannel(): Promise<ByteChannel> {
    const s = this.settings;
    if (s.scaleTransport === 'simulator' && SIMULATORS_ALLOWED) return this.simulatedScale;
    if (s.scaleTransport === 'serial') return this.serialChannel(s.scaleSerial, s.scaleBaudRate);
    throw new DeviceError('device_unavailable');
  }

  private async serialChannel(hint: SerialPortHint | null, baudRate: number): Promise<ByteChannel> {
    const serial = serialApi();
    if (!serial) throw new DeviceError('serial_unsupported');
    const port = hint ? await findPort(serial, hint) : null;
    if (!port) throw new DeviceError('serial_port_missing');
    return new SerialChannel(port, baudRate);
  }
}
