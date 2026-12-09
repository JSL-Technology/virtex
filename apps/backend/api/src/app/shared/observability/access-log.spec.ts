import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { Writable } from 'stream';
import pinoHttp from 'pino-http';
import { accessLogRedaction, withoutQuerySecrets } from './access-log';

type Line = { req: { url: string; query?: Record<string, unknown>; headers: Record<string, unknown> } };

/**
 * The access log, as the API configures it, writes no credential: a signed link to a stored file
 * and an identity provider's redirect carry one in the query string, and some headers carry one too.
 */
describe('access log', () => {
  let server: Server;
  let base: string;
  const lines: Line[] = [];
  /** The query objects the handler held, to see that logging left them as they were. */
  const queries: Array<Record<string, string>> = [];

  beforeAll(async () => {
    const destination = new Writable({
      write(chunk, _encoding, done) {
        lines.push(JSON.parse(chunk.toString()));
        done();
      },
    });
    const log = pinoHttp({ ...accessLogRedaction() }, destination);
    server = createServer((req: IncomingMessage & { query?: Record<string, string> }, res) => {
      // Fastify gives the raw request its parsed query; the serializer receives that very object.
      req.query = Object.fromEntries(new URL(req.url ?? '/', 'http://localhost').searchParams);
      queries.push(req.query);
      log(req, res);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    lines.length = 0;
    queries.length = 0;
  });

  /** Makes the request and returns the access line it produced. */
  const logged = async (path: string, headers: Record<string, string> = {}): Promise<Line> => {
    const response = await fetch(`${base}${path}`, { headers });
    await response.text();
    for (let tick = 0; tick < 100 && lines.length === 0; tick++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(lines).toHaveLength(1);
    return lines[0];
  };

  it('writes a link to a stored file without its signature, in the URL and in the query alike', async () => {
    const signature = 'Zm9yZ2VkLWJ1dC1yZWFsLWxvb2tpbmctc2lnbmF0dXJlLTQzY2hhcnM';
    const line = await logged(`/api/v1/storage/objects?key=bG9nb3MvYQ&expires=1796536800&signature=${signature}`);

    expect(line.req.url).toBe('/api/v1/storage/objects?key=bG9nb3MvYQ&expires=1796536800&signature=[REDACTED]');
    expect(line.req.query).toEqual({ key: 'bG9nb3MvYQ', expires: '1796536800', signature: '[REDACTED]' });
    expect(JSON.stringify(line)).not.toContain(signature);
    // What the handler reads is untouched.
    expect(queries[0].signature).toBe(signature);
  });

  it("writes an identity provider's redirect without its code or its state", async () => {
    const line = await logged('/api/v1/auth/google/callback?state=st-QA-123&code=4%2F0AQA-qa-code&scope=openid%20email');
    expect(line.req.url).toBe('/api/v1/auth/google/callback?state=[REDACTED]&code=[REDACTED]&scope=openid%20email');
    expect(line.req.query).toEqual({ state: '[REDACTED]', code: '[REDACTED]', scope: 'openid email' });
  });

  it('censors a name however it is written', async () => {
    const line = await logged('/x?Signature=a1&sig%6Eature=a2&TOKEN=a3&access_token=a4&page=2');
    expect(line.req.url).toBe('/x?Signature=[REDACTED]&sig%6Eature=[REDACTED]&TOKEN=[REDACTED]&access_token=[REDACTED]&page=2');
    expect(JSON.stringify(line)).not.toMatch(/a[1-4]/);
  });

  it('still censors the headers that carry a credential', async () => {
    const line = await logged('/x', { cookie: 'session=QA-secret', authorization: 'Bearer QA-secret', 'x-xsrf-token': 'QA-secret' });
    expect(line.req.headers).toMatchObject({ cookie: '[REDACTED]', authorization: '[REDACTED]', 'x-xsrf-token': '[REDACTED]' });
    expect(JSON.stringify(line)).not.toContain('QA-secret');
  });

  it('leaves a request with nothing to censor as it is', async () => {
    const line = await logged('/api/v1/inventory?page=2&code_challenge_method=S256');
    expect(line.req.url).toBe('/api/v1/inventory?page=2&code_challenge_method=S256');
    expect(line.req.query).toEqual({ page: '2', code_challenge_method: 'S256' });
  });

  describe('withoutQuerySecrets', () => {
    it('returns what it was given when there is nothing to censor, and never changes it', () => {
      const plain = { url: '/a?b=1', query: { b: '1' } };
      expect(withoutQuerySecrets(plain)).toBe(plain);

      const query = { code: 'secret' };
      const withSecret = { url: '/a?code=secret#frag', query };
      const censored = withoutQuerySecrets(withSecret);
      expect(censored).toEqual({ url: '/a?code=[REDACTED]#frag', query: { code: '[REDACTED]' } });
      expect(withSecret.url).toBe('/a?code=secret#frag');
      expect(query.code).toBe('secret');
    });

    it('copes with what is not a URL or a query', () => {
      for (const odd of [{}, { url: undefined, query: undefined }, { url: '/a?%E0%A4%A=1', query: ['x'] }, { url: 42, query: null }]) {
        expect(withoutQuerySecrets(odd)).toBe(odd);
      }
    });
  });
});
