import Fastify from 'fastify';
import { environmentWith } from '../../config/testing/environment';

/**
 * Whose address a request carries decides who a login limit locks out, and nobody may choose it by
 * sending a header. Asked of a real Fastify, since what counts is what it makes of the answer.
 */
describe('the client address behind proxies', () => {
  const CLIENT = '203.0.113.7';
  const FORGED = '198.51.100.99';
  const LOAD_BALANCER = '10.0.0.9';
  const CDN = '130.176.0.1';

  const addressSeen = async (setting: string | undefined, forwardedFor: string | undefined, nodeEnv = 'production') => {
    const app = Fastify({ trustProxy: environmentWith({ NODE_ENV: nodeEnv, TRUST_PROXY: setting }).get('TRUST_PROXY') });
    app.get('/', async (request) => ({ ip: request.ip }));
    try {
      const response = await app.inject({
        url: '/',
        remoteAddress: LOAD_BALANCER,
        headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
      });
      return response.json<{ ip: string }>().ip;
    } finally {
      await app.close();
    }
  };

  it.each([
    ['one proxy, by default', undefined, `${CLIENT}`],
    ['one proxy', '1', `${CLIENT}`],
    ['a CDN and a load balancer', '2', `${CLIENT}, ${CDN}`],
    ['the proxies by their addresses', `${LOAD_BALANCER}/32,130.176.0.0/16`, `${CLIENT}, ${CDN}`],
  ])('is the client behind %s, whatever the client claims', async (_case, setting, chain) => {
    await expect(addressSeen(setting, chain)).resolves.toBe(CLIENT);
    await expect(addressSeen(setting, `${FORGED}, ${chain}`)).resolves.toBe(CLIENT);
    await expect(addressSeen(setting, `${FORGED}, ${FORGED}, ${chain}`)).resolves.toBe(CLIENT);
  });

  it('is the peer itself when no proxy is to be believed, as in development', async () => {
    await expect(addressSeen('false', FORGED)).resolves.toBe(LOAD_BALANCER);
    await expect(addressSeen(undefined, FORGED, 'development')).resolves.toBe(LOAD_BALANCER);
  });
});
