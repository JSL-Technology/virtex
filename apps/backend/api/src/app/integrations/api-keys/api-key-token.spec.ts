import { createHash, randomUUID } from 'node:crypto';
import { mintApiKey, readApiKey } from './api-key-token';

describe('the text of an API key', () => {
  it('names its company and is looked up by its hash', () => {
    for (const organizationId of [randomUUID(), '00000000-0000-0000-0000-000000000001', 'ffffffff-ffff-ffff-ffff-ffffffffffff']) {
      const { token, hash, hint } = mintApiKey(organizationId);
      expect(token).toMatch(/^vtxk_[0-9A-Za-z]{71}$/);
      expect(token.endsWith(hint)).toBe(true);
      // codeql[js/insufficient-password-hash] 256 random bits, not a password: see api-key-token.ts.
      expect(hash).toBe(createHash('sha256').update(token).digest('hex'));
      expect(readApiKey(token)).toEqual({ organizationId, hash });
    }
  });

  it('is never the same twice', () => {
    const organizationId = randomUUID();
    const tokens = new Set(Array.from({ length: 200 }, () => mintApiKey(organizationId).token));
    expect(tokens.size).toBe(200);
  });

  it('refuses what was mistyped, cut short or never one, without asking the database', () => {
    const { token } = mintApiKey(randomUUID());
    const other = token[30] === 'A' ? 'B' : 'A';
    const mistyped = token.slice(0, 30) + other + token.slice(31);
    for (const text of [mistyped, token.slice(0, -1), `${token}A`, token.replace('vtxk_', 'vtxz_'), '', 'vtxk_', ` ${token}`, `${token}\n`]) {
      expect(readApiKey(text)).toBeNull();
    }
  });
});
