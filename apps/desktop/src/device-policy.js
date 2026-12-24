// The till's devices, as pure trust decisions.
//
// The point-of-sale page cannot open a socket, so the shell sends receipt bytes to a printer on the
// shop's network on its behalf. That is a raw TCP connection made by a trusted process at the
// renderer's request — exactly the kind of capability a compromised page would want to turn against
// the network (port scanning, talking to a router's admin port, reaching the internet). So every
// request is held to the shape of a receipt printer job:
//
//   - the destination is on the shop's own network: a private IPv4 address, or a name that RESOLVES
//     to one (the address actually dialled is the resolved one, so a name cannot be re-pointed at a
//     public host between the check and the connection);
//   - loopback only in development, where the printer is a simulator on the same machine;
//   - the port is one of the raw-printing ports (9100–9109, «JetDirect»/AppSocket) and nothing else;
//   - the payload is bytes, at most 256 KiB (a long receipt with a logo is a few KiB);
//   - and only the point-of-sale origin may ask.
//
// Serial ports (scales, serial printers) go through the browser's Web Serial API; the shell grants
// it to the point-of-sale origin only, and picks the port the cashier chose.
'use strict';

const PRINTER_PORT_MIN = 9100;
const PRINTER_PORT_MAX = 9109;
const MAX_PRINT_BYTES = 256 * 1024;
const PRINT_TIMEOUT_MS = 5000;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOST_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function ipv4Parts(address) {
  const match = IPV4.exec(String(address).trim());
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.some((part) => part > 255) ? null : parts;
}

/** Whether an IPv4 address is on a private network (RFC 1918) or link-local (RFC 3927). */
function isPrivateIpv4(address) {
  const parts = ipv4Parts(address);
  if (!parts) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function isLoopbackIpv4(address) {
  const parts = ipv4Parts(address);
  return parts !== null && parts[0] === 127;
}

/** Whether a dialled address is acceptable: private, or loopback when the build allows it. */
function mayDialAddress(address, { allowLoopback }) {
  return isPrivateIpv4(address) || (allowLoopback && isLoopbackIpv4(address));
}

/**
 * Check a print request before anything is resolved or dialled.
 *
 * @returns {{ ok: true, host: string, port: number, bytes: Uint8Array } | { ok: false, reason: string }}
 */
function validatePrintRequest(request, { allowLoopback }) {
  const host = typeof request?.host === 'string' ? request.host.trim().toLowerCase() : '';
  const port = request?.port;
  const data = request?.data;
  if (!host || host.length > 253) return { ok: false, reason: 'host_invalid' };
  if (ipv4Parts(host)) {
    if (!mayDialAddress(host, { allowLoopback })) return { ok: false, reason: 'host_not_local' };
  } else if (!HOST_NAME.test(host)) {
    return { ok: false, reason: 'host_invalid' };
  } else if (host === 'localhost' && !allowLoopback) {
    return { ok: false, reason: 'host_not_local' };
  }
  if (!Number.isInteger(port) || port < PRINTER_PORT_MIN || port > PRINTER_PORT_MAX) {
    return { ok: false, reason: 'port_not_printer' };
  }
  if (!(data instanceof Uint8Array)) return { ok: false, reason: 'payload_invalid' };
  if (data.byteLength === 0) return { ok: false, reason: 'payload_empty' };
  if (data.byteLength > MAX_PRINT_BYTES) return { ok: false, reason: 'payload_too_large' };
  return { ok: true, host, port, bytes: data };
}

/** Whether a page may use the till's devices (network printing, serial ports, the customer display). */
function isPointOfSale(url, posUrl) {
  try {
    const origin = new URL(url).origin;
    return origin !== 'null' && origin === new URL(posUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Where the customer display opens: the first screen that is not the cashier's, filling it.
 *
 * With a single screen (a laptop at the back office, a demo) it opens as an ordinary window, so the
 * display can still be checked; nothing is placed on top of the till.
 *
 * @param {{ id: number, bounds: { x: number, y: number, width: number, height: number } }[]} displays
 * @param {number} primaryId
 * @returns {{ fullscreen: boolean, bounds: { x: number, y: number, width: number, height: number } }}
 */
function customerDisplayPlacement(displays, primaryId) {
  const secondary = (displays || []).find((display) => display.id !== primaryId);
  if (secondary) return { fullscreen: true, bounds: { ...secondary.bounds } };
  const primary = (displays || []).find((display) => display.id === primaryId);
  const width = 1024;
  const height = 600;
  const origin = primary ? primary.bounds : { x: 0, y: 0, width, height };
  return {
    fullscreen: false,
    bounds: {
      x: origin.x + Math.max(0, Math.round((origin.width - width) / 2)),
      y: origin.y + Math.max(0, Math.round((origin.height - height) / 2)),
      width,
      height,
    },
  };
}

/** The customer display's page: the point-of-sale origin's `/display` route, nothing else. */
function customerDisplayUrl(posUrl) {
  return new URL('/display', posUrl).toString();
}

/**
 * Choose the serial port for a `navigator.serial.requestPort()` call.
 *
 * Electron shows no chooser of its own. The till asks with filters for the port the cashier picked
 * (vendor/product ids); when exactly one port remains, that is the answer. With several the main
 * process asks the cashier; with none the request is cancelled (an empty string).
 *
 * @param {{ portId: string, vendorId?: string, productId?: string }[]} ports
 * @returns {{ portId: string } | { ask: true } | { none: true }}
 */
function chooseSerialPort(ports) {
  const list = Array.isArray(ports) ? ports : [];
  if (list.length === 1) return { portId: list[0].portId };
  if (list.length === 0) return { none: true };
  return { ask: true };
}

/** A port's human name for the chooser: what the OS calls it, then its USB ids. */
function serialPortLabel(port) {
  const name = port.displayName || port.portName || port.portId;
  const ids = port.vendorId && port.productId ? ` (${port.vendorId}:${port.productId})` : '';
  return `${name}${ids}`;
}

module.exports = {
  PRINTER_PORT_MIN,
  PRINTER_PORT_MAX,
  MAX_PRINT_BYTES,
  PRINT_TIMEOUT_MS,
  isPrivateIpv4,
  isLoopbackIpv4,
  mayDialAddress,
  validatePrintRequest,
  isPointOfSale,
  customerDisplayPlacement,
  customerDisplayUrl,
  chooseSerialPort,
  serialPortLabel,
};
