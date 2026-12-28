// Raw TCP printing (port 9100, «AppSocket»/«JetDirect») for the till, on its behalf.
//
// Electron-free so it can be tested with a real socket and a local server (`node --test`). The
// policy lives in device-policy.js; this module enforces it at the two moments it matters:
// before anything is resolved, and again on the address the name resolved to, which is the one
// actually dialled. A printer is written to and the connection closed; the till never reads a reply
// over the network, so nothing received is passed back to the page.
'use strict';

const net = require('node:net');
const dns = require('node:dns');
const policy = require('./device-policy');

class PrintRefused extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'PrintRefused';
    this.reason = reason;
  }
}

/**
 * @param {{ allowLoopback: boolean, lookup?: (host: string) => Promise<string>, timeoutMs?: number,
 *           connect?: typeof net.connect }} options
 * @returns {(request: { host: string, port: number, data: Uint8Array }) => Promise<{ bytes: number }>}
 */
function createNetworkPrinter(options) {
  const allowLoopback = Boolean(options.allowLoopback);
  const timeoutMs = options.timeoutMs ?? policy.PRINT_TIMEOUT_MS;
  const connect = options.connect ?? net.connect;
  const lookup =
    options.lookup ??
    (async (host) => {
      // IPv4 only: the policy is written for the address ranges a shop's printers live on.
      const { address } = await dns.promises.lookup(host, { family: 4 });
      return address;
    });

  return async function printRaw(request) {
    const checked = policy.validatePrintRequest(request, { allowLoopback });
    if (!checked.ok) throw new PrintRefused(checked.reason);

    let address;
    try {
      address = net.isIPv4(checked.host) ? checked.host : await lookup(checked.host);
    } catch {
      throw new PrintRefused('host_unresolved');
    }
    if (!policy.mayDialAddress(address, { allowLoopback })) throw new PrintRefused('host_not_local');

    await new Promise((resolve, reject) => {
      let settled = false;
      const socket = connect({ host: address, port: checked.port });
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new PrintRefused('printer_timeout')), timeoutMs);
      socket.once('error', () => finish(new PrintRefused('printer_unreachable')));
      socket.once('connect', () => {
        socket.end(Buffer.from(checked.bytes.buffer, checked.bytes.byteOffset, checked.bytes.byteLength), () =>
          finish(),
        );
      });
      // What a printer sends back (status bytes) is not for the page; drain and ignore it.
      socket.on('data', () => undefined);
    });
    return { bytes: checked.bytes.byteLength };
  };
}

module.exports = { createNetworkPrinter, PrintRefused };
