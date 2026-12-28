import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { AddressInfo, LookupFunction } from 'node:net';
import * as forge from 'node-forge';
import { LookupAddress } from 'node:dns';
import { isBlockedAddress, leadsInside } from './outbound-address';
import { requestPublicAddress } from './public-request';

/** A name server that answers with this machine, where the test's server listens. */
const toLoopback: LookupFunction = (_host, options, callback) =>
  (options as { all?: boolean }).all ? (callback as (e: null, list: LookupAddress[]) => void)(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4);

/**
 * What calls the addresses companies choose (audit 2026-12-18, R-16). The workflow webhook checked
 * the name and then had `fetch` resolve it again: between the two a name server could change its
 * answer and turn the request inwards (DNS rebinding).
 */
describe('requestPublicAddress', () => {
  let server: Server;
  let port: number;
  let received: Array<{ method?: string; url?: string; headers: IncomingMessage['headers']; body: string }>;
  let respond: (request: IncomingMessage, response: ServerResponse) => void;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        received.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
        respond(request, response);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => {
    received = [];
    respond = (_request, response) => void response.writeHead(200).end('recibido');
  });

  const post = (url: string, over: object = {}, lookup?: LookupFunction) =>
    requestPublicAddress(new URL(url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"año":1}', timeoutMs: 1_000, maxResponseBytes: 64, ...over }, lookup);

  it('sends the body byte for byte and brings back the answer', async () => {
    await expect(post(`http://receptor.test:${port}/hook?x=1`, {}, toLoopback)).resolves.toMatchObject({ status: 200, body: 'recibido' });
    expect(received).toEqual([expect.objectContaining({ method: 'POST', url: '/hook?x=1', body: '{"año":1}' })]);
    expect(received[0].headers['content-length']).toBe('10');
  });

  it('refuses a name that resolves inwards as it connects, whatever it answered to an earlier check', async () => {
    await expect(post(`http://localhost:${port}/`)).rejects.toMatchObject({ failure: 'private_address' });
    expect(received).toEqual([]);
  });

  it.each(['127.0.0.1', '169.254.169.254', '10.0.0.5', '[::1]', '[::ffff:127.0.0.1]', '0x7f.1'])('refuses %s written as an address, which nothing looks up', async (host) => {
    await expect(post(`http://${host}:${port}/`)).rejects.toMatchObject({ failure: 'private_address' });
    expect(received).toEqual([]);
  });

  it('does not follow a redirect: it is the answer', async () => {
    respond = (_request, response) => void response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
    await expect(post(`http://receptor.test:${port}/`, {}, toLoopback)).resolves.toMatchObject({ status: 302 });
    expect(received).toHaveLength(1);
  });

  it('keeps only the first bytes of an answer without end', async () => {
    respond = (_request, response) => {
      response.writeHead(200);
      const more = setInterval(() => response.write('x'.repeat(50)), 1);
      response.on('close', () => clearInterval(more));
    };
    const { body } = await post(`http://receptor.test:${port}/`, {}, toLoopback);
    expect(body).toBe('x'.repeat(64));
  });

  it('gives up on one that never answers, or never finishes', async () => {
    respond = () => undefined;
    await expect(post(`http://receptor.test:${port}/`, { timeoutMs: 100 }, toLoopback)).rejects.toMatchObject({ failure: 'timeout' });
    respond = (_request, response) => void response.writeHead(200).write('a');
    await expect(post(`http://receptor.test:${port}/`, { timeoutMs: 100 }, toLoopback)).rejects.toMatchObject({ failure: 'timeout' });
  });

  it('tells a server that refuses the connection from a name that does not exist', async () => {
    await expect(post('http://receptor.test:1/', {}, toLoopback)).rejects.toMatchObject({ failure: 'connection_failed' });
    const nowhere: LookupFunction = (host, _options, callback) => callback(Object.assign(new Error(host), { code: 'ENOTFOUND' }), '', 4);
    await expect(post('http://receptor.test/', {}, nowhere)).rejects.toMatchObject({ failure: 'host_unresolvable' });
  });

  it('refuses a server whose certificate nobody vouches for', async () => {
    const own = createTlsServer(selfSigned(), (_request, response) => response.end());
    await new Promise<void>((resolve) => own.listen(0, '127.0.0.1', resolve));
    await expect(post(`https://localhost:${(own.address() as AddressInfo).port}/`, {}, toLoopback)).rejects.toMatchObject({ failure: 'tls_failed' });
    await new Promise((resolve) => own.close(resolve));
  });
});

const INSIDE = [
    '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1', '::ffff:10.0.0.1', // IPv4 as IPv6
    '::127.0.0.1', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b:1::a00:1', '2002:7f00:1::', '2001:0:7f00:1::', // IPv4 carried inside
    '::', '::1', 'fe80::1', 'fec0::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '100::1', '2001:db8::1', '3fff::1',
    '0.0.0.0', '10.1.2.3', '100.100.100.200', '127.0.0.1', '168.63.129.16', '169.254.169.254', '172.17.0.1', '172.31.0.1', '192.168.1.1', '198.19.0.1', '224.0.0.1', '255.255.255.255',
];

describe('what leads inside', () => {
  it.each([...INSIDE, 'no-es-una-dirección', ''])('refuses %s', (address) => expect(isBlockedAddress(address)).toBe(true));

  // The workflow editor had its own shorter list, so it took as good an address the engine then refused.
  it.each(INSIDE)('says it of %s as soon as it is typed', (address) => {
    expect(leadsInside(new URL(`https://${address.includes(':') ? `[${address}]` : address}/hook`))).toBe(true);
  });

  it.each(['http://localhost:3000/', 'https://LOCALHOST./', 'https://api.localhost/', 'https://impresora.local/', 'https://metadata.google.internal/', 'http://2130706433/', 'http://0x7f.1/'])('says it of %s', (address) =>
    expect(leadsInside(new URL(address))).toBe(true),
  );

  it.each(['https://api.example.com/', 'https://1.1.1.1/', 'https://localhost.example.com/', 'https://internal.example.com/', 'https://[2606:4700:4700::1111]/'])('says nothing of %s', (address) =>
    expect(leadsInside(new URL(address))).toBe(false),
  );

  it.each(['1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '223.255.255.255', '::ffff:1.1.1.1', '::ffff:808:808', '2606:4700:4700::1111', '2800:3f0::1'])('lets %s through', (address) =>
    expect(isBlockedAddress(address)).toBe(false),
  );
});

function selfSigned(): { key: string; cert: string } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = keys.publicKey;
  certificate.validity.notBefore = new Date(Date.now() - 86_400_000);
  certificate.validity.notAfter = new Date(Date.now() + 86_400_000);
  const subject = [{ name: 'commonName', value: 'receptor.test' }];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  certificate.sign(keys.privateKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(certificate) };
}
