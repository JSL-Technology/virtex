/**
 * No unit or integration test reaches the network (audit 2026-12-13, A-08).
 *
 * A spy left without an implementation (`jest.spyOn(axios, 'get')`) calls through, and a suite
 * that did so asked the DGII's real status portal: slow, flaky, dependent on where the run
 * happens, and a request to a fiscal authority nobody meant to make. Every socket to a host other
 * than this machine and the configured database and cache is refused at once, with an error that
 * names the host, so the test fails where the request is made instead of timing out.
 *
 * `ALLOW_TEST_NETWORK=1` lifts it for a deliberate run against a real service.
 */
const net = require('node:net') as typeof import('node:net');

if (process.env['ALLOW_TEST_NETWORK'] !== '1') {
  const allowed = new Set(
    ['localhost', '127.0.0.1', '::1', '0.0.0.0', process.env['DB_HOST'], process.env['REDIS_HOST'], process.env['MAIL_HOST']]
      .filter((host): host is string => Boolean(host))
      .map((host) => host.toLowerCase()),
  );
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function patched(this: import('node:net').Socket, ...args: unknown[]) {
    const first = args[0] as { host?: string; path?: string } | number | string | undefined;
    // `connect(path)` and `{ path }` are local sockets; `connect(port, host)` and `{ host, port }` are not.
    const host =
      typeof first === 'object' && first !== null
        ? first.path
          ? null
          : (first.host ?? 'localhost')
        : typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))
          ? typeof args[1] === 'string'
            ? args[1]
            : 'localhost'
          : null;
    if (host !== null && !allowed.has(String(host).toLowerCase())) {
      const error = Object.assign(new Error(`Network access is disabled in tests: refused a connection to ${host} (ALLOW_TEST_NETWORK=1 to allow it).`), {
        code: 'ETESTNETWORK',
      });
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return (original as (...a: unknown[]) => import('node:net').Socket).apply(this, args);
  } as typeof original;
}
