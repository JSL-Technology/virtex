import { Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import type { SerialPortHint } from './byte-channel';

/**
 * Which devices this till has and how it reaches them (doc 15, V6).
 *
 * A device setting, like the terminal id: kept in this browser, set once by whoever installs the
 * till, and different on each till of the shop. Nothing here is a secret or a security boundary —
 * the desktop shell decides which network addresses the till may print to, and the browser which
 * serial ports it may open.
 */
export type PrinterTransport = 'browser' | 'serial' | 'network' | 'simulator';
export type ScaleTransport = 'none' | 'serial' | 'simulator';
/** What the till sends to ask a scale for the weight: `W` (most), `P`, or ENQ (0x05). */
export const SCALE_COMMANDS = ['W', 'P', 'ENQ'] as const;
export type ScaleCommand = (typeof SCALE_COMMANDS)[number];
/** The units a counter scale weighs in: of the catalogue's, the ones a scale is set to. */
export const SCALE_UNITS = ['KG', 'LB', 'G', 'OZ'] as const;
export type ScaleUnit = (typeof SCALE_UNITS)[number];

export interface DeviceSettings {
  printerTransport: PrinterTransport;
  /** Characters per line: 48 on 80 mm paper, 42 on some models, 32 on 58 mm. */
  printerColumns: 32 | 42 | 48;
  printerHost: string;
  printerPort: number;
  printerSerial: SerialPortHint | null;
  printerBaudRate: number;
  /** A drawer wired to the receipt printer (the usual RJ-11/RJ-12 cable): pulsed through it. */
  drawer: 'none' | 'printer';
  scaleTransport: ScaleTransport;
  scaleSerial: SerialPortHint | null;
  scaleBaudRate: number;
  /** The unit the scale weighs in when its reply names none. */
  scaleUnit: ScaleUnit;
  scaleCommand: ScaleCommand;
  /** A second screen facing the customer shows the ticket as it is rung. */
  customerDisplay: boolean;
}

export const DEFAULT_DEVICE_SETTINGS: Readonly<DeviceSettings> = Object.freeze({
  printerTransport: 'browser',
  printerColumns: 48,
  printerHost: '',
  printerPort: 9100,
  printerSerial: null,
  printerBaudRate: 9600,
  drawer: 'none',
  scaleTransport: 'none',
  scaleSerial: null,
  scaleBaudRate: 9600,
  scaleUnit: 'KG',
  scaleCommand: 'W',
  customerDisplay: false,
});

export const BAUD_RATES = [2400, 4800, 9600, 19200, 38400, 57600, 115200] as const;
/** The ports a receipt printer listens on (the "raw" or JetDirect port and its neighbours). */
export const PRINTER_PORT_MIN = 9100;
export const PRINTER_PORT_MAX = 9109;

/** A private IPv4 address or a local host name: where a shop's printer lives. */
export function isLocalPrinterHost(host: string): boolean {
  const value = host.trim().toLowerCase();
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (ipv4.slice(1).some((part) => Number(part) > 255)) return false;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  // A single-label or .local name resolves on the shop's own network.
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.local)?$/.test(value);
}

/** Whether simulated devices may be chosen: in development and demos, never in a production build. */
export const SIMULATORS_ALLOWED = !environment.production;

const STORAGE_KEY = 'virtex.pos.devices';

@Injectable({ providedIn: 'root' })
export class DeviceSettingsService {
  private readonly _settings = signal<DeviceSettings>(this.read());
  readonly settings = this._settings.asReadonly();

  save(settings: DeviceSettings): void {
    const clean = sanitize(settings);
    this._settings.set(clean);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Blocked storage: the settings hold for this page load.
    }
  }

  private read(): DeviceSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return sanitize({ ...DEFAULT_DEVICE_SETTINGS, ...(JSON.parse(raw) as Partial<DeviceSettings>) });
    } catch {
      // Unreadable or blocked: the defaults.
    }
    return { ...DEFAULT_DEVICE_SETTINGS };
  }
}

/** What a stored or typed value may be; anything else falls back to the default. */
export function sanitize(input: DeviceSettings): DeviceSettings {
  const d = DEFAULT_DEVICE_SETTINGS;
  const pick = <T>(value: T, allowed: readonly T[], fallback: T): T => (allowed.includes(value) ? value : fallback);
  const printers: PrinterTransport[] = SIMULATORS_ALLOWED ? ['browser', 'serial', 'network', 'simulator'] : ['browser', 'serial', 'network'];
  const scales: ScaleTransport[] = SIMULATORS_ALLOWED ? ['none', 'serial', 'simulator'] : ['none', 'serial'];
  const port = Number(input.printerPort);
  return {
    printerTransport: pick(input.printerTransport, printers, d.printerTransport),
    printerColumns: pick(Number(input.printerColumns) as DeviceSettings['printerColumns'], [32, 42, 48], d.printerColumns),
    printerHost: String(input.printerHost ?? '').trim().slice(0, 253),
    printerPort: Number.isInteger(port) && port >= PRINTER_PORT_MIN && port <= PRINTER_PORT_MAX ? port : d.printerPort,
    printerSerial: hint(input.printerSerial),
    printerBaudRate: pick(Number(input.printerBaudRate), [...BAUD_RATES], d.printerBaudRate),
    drawer: pick(input.drawer, ['none', 'printer'], d.drawer),
    scaleTransport: pick(input.scaleTransport, scales, d.scaleTransport),
    scaleSerial: hint(input.scaleSerial),
    scaleBaudRate: pick(Number(input.scaleBaudRate), [...BAUD_RATES], d.scaleBaudRate),
    scaleUnit: pick(input.scaleUnit, SCALE_UNITS, d.scaleUnit),
    scaleCommand: pick(input.scaleCommand, SCALE_COMMANDS, d.scaleCommand),
    customerDisplay: input.customerDisplay === true,
  };
}

function hint(value: SerialPortHint | null | undefined): SerialPortHint | null {
  if (!value || typeof value !== 'object') return null;
  const id = (n: unknown) => (Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 0xffff ? (n as number) : null);
  return { usbVendorId: id(value.usbVendorId), usbProductId: id(value.usbProductId), index: Math.max(0, Math.min(15, Number(value.index) || 0)) };
}
