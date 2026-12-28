import { useEnvironment } from '../../config/testing/use-environment';
import { contentDigest } from './digests';
import { fingerprint, maskedAddress, maskedEmail, phoneFingerprint } from './personal-traces';

describe('how a person is written down in a log', () => {
  const change = useEnvironment({ ENCRYPTION_SECRET: 'a'.repeat(64) });

  it('is the same however the address was typed: the attempts of one person can be put together', () => {
    const one = fingerprint('ana@example.test');
    expect(one).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint('  ANA@Example.test ')).toBe(one);
    expect(fingerprint('ana2@example.test')).not.toBe(one);
  });

  it('cannot be found by digesting every address there is: it needs the key', () => {
    const address = '203.0.113.7';
    const seen = fingerprint(address);
    expect(contentDigest(address).startsWith(String(seen))).toBe(false);
    change({ ENCRYPTION_SECRET: 'b'.repeat(64) });
    expect(fingerprint(address)).not.toBe(seen);
  });

  it('counts only the digits of a telephone', () => {
    expect(phoneFingerprint('+1 (809) 555-0100')).toBe(phoneFingerprint('+18095550100'));
  });

  it('says nothing when there is nobody, instead of the same thing for everybody', () => {
    for (const nobody of [undefined, null, '', '  ']) expect(fingerprint(nobody)).toBeUndefined();
    expect(phoneFingerprint('sin número')).toBeUndefined();
  });

  it.each([
    ['190.80.12.34', '190.80.*.*'],
    ['::ffff:190.80.12.34', '::ffff:190.80.*.*'],
    ['2800:3f0:4001:81a::200e', '2800:3f0:4001:*:*:*:*:*'],
    ['no es una dirección 190.80.12.34', '***'],
  ])('shows of %s only the network: %s', (address, shown) => expect(maskedAddress(address)).toBe(shown));

  it('shows no address when there was none', () => expect(maskedAddress(undefined)).toBeUndefined());

  it.each([
    ['ana.perez@example.test', 'a***z@example.test'],
    ['an@example.test', 'a***@example.test'],
    ['a@example.test', 'a***@example.test'],
    ['sin arroba', '***'],
    ['@example.test', '***'],
  ])('masks %s as %s', (email, shown) => expect(maskedEmail(email)).toBe(shown));
});
