'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const policy = require('./device-policy');
const { createNetworkPrinter, PrintRefused } = require('./network-printer');

const bytes = (text) => new TextEncoder().encode(text);

test('private and link-local IPv4 addresses are local; public and loopback are not', () => {
  for (const address of ['10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.50', '169.254.10.20']) {
    assert.equal(policy.isPrivateIpv4(address), true, address);
  }
  for (const address of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '127.0.0.1', '256.1.1.1', 'printer']) {
    assert.equal(policy.isPrivateIpv4(address), false, address);
  }
});

test('a print request is held to the shape of a receipt job', () => {
  const ok = policy.validatePrintRequest({ host: ' 192.168.1.50 ', port: 9100, data: bytes('hola') }, { allowLoopback: false });
  assert.equal(ok.ok, true);
  assert.equal(ok.host, '192.168.1.50');

  const refused = (request, allowLoopback = false) => policy.validatePrintRequest(request, { allowLoopback }).reason;
  assert.equal(refused({ host: '8.8.8.8', port: 9100, data: bytes('x') }), 'host_not_local');
  assert.equal(refused({ host: '127.0.0.1', port: 9100, data: bytes('x') }), 'host_not_local');
  assert.equal(policy.validatePrintRequest({ host: '127.0.0.1', port: 9100, data: bytes('x') }, { allowLoopback: true }).ok, true);
  assert.equal(refused({ host: 'localhost', port: 9100, data: bytes('x') }), 'host_not_local');
  assert.equal(refused({ host: 'http://printer', port: 9100, data: bytes('x') }), 'host_invalid');
  assert.equal(refused({ host: '', port: 9100, data: bytes('x') }), 'host_invalid');
  assert.equal(refused({ host: 'printer', port: 22, data: bytes('x') }), 'port_not_printer');
  assert.equal(refused({ host: 'printer', port: 9110, data: bytes('x') }), 'port_not_printer');
  assert.equal(refused({ host: 'printer', port: 9100.5, data: bytes('x') }), 'port_not_printer');
  assert.equal(refused({ host: 'printer', port: 9100, data: 'texto' }), 'payload_invalid');
  assert.equal(refused({ host: 'printer', port: 9100, data: new Uint8Array(0) }), 'payload_empty');
  assert.equal(refused({ host: 'printer', port: 9100, data: new Uint8Array(policy.MAX_PRINT_BYTES + 1) }), 'payload_too_large');
  assert.equal(refused(null), 'host_invalid');
});

test('only the point-of-sale origin may use the devices', () => {
  const pos = 'https://pos.example.test';
  assert.equal(policy.isPointOfSale('https://pos.example.test/terminal', pos), true);
  assert.equal(policy.isPointOfSale('https://portal.example.test/', pos), false);
  assert.equal(policy.isPointOfSale('http://pos.example.test/', pos), false);
  assert.equal(policy.isPointOfSale('not a url', pos), false);
  assert.equal(policy.customerDisplayUrl('https://pos.example.test/terminal?x=1'), 'https://pos.example.test/display');
});

test('the customer display fills the first screen that is not the cashier\'s', () => {
  const primary = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const second = { id: 2, bounds: { x: 1920, y: 0, width: 800, height: 480 } };
  assert.deepEqual(policy.customerDisplayPlacement([primary, second], 1), { fullscreen: true, bounds: second.bounds });
  const alone = policy.customerDisplayPlacement([primary], 1);
  assert.equal(alone.fullscreen, false);
  assert.deepEqual(alone.bounds, { x: 448, y: 240, width: 1024, height: 600 });
});

test('a serial port is chosen when exactly one matches the till\'s filters', () => {
  assert.deepEqual(policy.chooseSerialPort([{ portId: 'a' }]), { portId: 'a' });
  assert.deepEqual(policy.chooseSerialPort([]), { none: true });
  assert.deepEqual(policy.chooseSerialPort([{ portId: 'a' }, { portId: 'b' }]), { ask: true });
  assert.equal(policy.serialPortLabel({ portId: 'x', displayName: 'USB Scale', vendorId: '1a86', productId: '7523' }), 'USB Scale (1a86:7523)');
  assert.equal(policy.serialPortLabel({ portId: 'x', portName: 'COM3' }), 'COM3');
});

/** A receipt printer on the loopback interface: collects what it is sent. */
function simulatedPrinter() {
  const received = [];
  const server = net.createServer((socket) => {
    const chunks = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => received.push(Buffer.concat(chunks)));
  });
  return new Promise((resolve) => {
    // Port 0: the OS picks a free one; the policy's port check is exercised by the test through
    // `connect`, which re-targets the dial at the simulator.
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, received }));
  });
}

test('a job reaches a printer on the network, byte for byte', async () => {
  const printer = await simulatedPrinter();
  try {
    const printRaw = createNetworkPrinter({
      allowLoopback: true,
      connect: (target) => {
        assert.equal(target.host, '127.0.0.1');
        assert.equal(target.port, 9100);
        return net.connect({ host: '127.0.0.1', port: printer.port });
      },
    });
    const job = Uint8Array.from([0x1b, 0x40, 0x68, 0x6f, 0x6c, 0x61, 0x0a, 0x1d, 0x56, 66, 3]);
    assert.deepEqual(await printRaw({ host: '127.0.0.1', port: 9100, data: job }), { bytes: job.length });
    await new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < 50 && printer.received.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual([...printer.received[0]], [...job]);
  } finally {
    printer.server.close();
  }
});

test('a name is dialled only if it resolves to the shop\'s network', async () => {
  const dialled = [];
  const printRaw = createNetworkPrinter({
    allowLoopback: false,
    lookup: async (host) => (host === 'caja-impresora' ? '192.168.1.60' : '93.184.216.34'),
    connect: (target) => {
      dialled.push(target);
      const socket = new net.Socket();
      setImmediate(() => socket.emit('error', new Error('no route')));
      return socket;
    },
  });
  await assert.rejects(printRaw({ host: 'rebinding', port: 9100, data: bytes('x') }), (error) => error instanceof PrintRefused && error.reason === 'host_not_local');
  assert.equal(dialled.length, 0);
  await assert.rejects(printRaw({ host: 'caja-impresora', port: 9100, data: bytes('x') }), (error) => error.reason === 'printer_unreachable');
  assert.deepEqual(dialled, [{ host: '192.168.1.60', port: 9100 }]);
});

test('a name that does not resolve, or a printer that never answers, fails within the timeout', async () => {
  const unresolved = createNetworkPrinter({ allowLoopback: false, lookup: async () => { throw new Error('ENOTFOUND'); } });
  await assert.rejects(unresolved({ host: 'nadie', port: 9100, data: bytes('x') }), (error) => error.reason === 'host_unresolved');

  const silent = createNetworkPrinter({ allowLoopback: false, timeoutMs: 30, connect: () => new net.Socket() });
  await assert.rejects(silent({ host: '10.0.0.9', port: 9100, data: bytes('x') }), (error) => error.reason === 'printer_timeout');
});
