import type { CryptoUtil } from '../../shared/utils/crypto.util';

/**
 * A cache and a lock shared by several "instances", as Redis is for the authority tokens
 * (`AuthorityTokenBroker`): one store handed to several brokers is several processes of one
 * deployment. Each method is a `jest.fn`, so a test can make Redis fail or count what was asked.
 */
export function sharedTokenStore() {
  const values = new Map<string, unknown>();
  const locks = new Set<string>();
  return {
    values,
    cache: {
      get: jest.fn(async (key: string) => values.get(key)),
      set: jest.fn(
        async (key: string, value: unknown) => void values.set(key, value),
      ),
      del: jest.fn(async (key: string) => void values.delete(key)),
    },
    atomic: {
      claimOnce: jest.fn(async (key: string) =>
        locks.has(key) ? false : (locks.add(key), true),
      ),
      reset: jest.fn(async (key: string) => void locks.delete(key)),
    },
  };
}

/** Reversible and visibly not the plain text, which is all a test needs from the real cipher. */
export const reversibleTestCipher = {
  encrypt: (text: string) => `enc:${Buffer.from(text).toString('base64')}`,
  decrypt: (text: string) =>
    Buffer.from(text.slice(4), 'base64').toString('utf8'),
} as unknown as CryptoUtil;
