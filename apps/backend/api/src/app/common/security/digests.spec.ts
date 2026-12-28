import { contentDigest, mac, sameSecret } from './digests';
import { newToken, pkceChallenge, tokenDigest } from './tokens';

describe('digests', () => {
  it('is the SHA-256 everybody else computes, whole or in parts', () => {
    expect(contentDigest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(contentDigest('a', Buffer.from('b'), 'c')).toBe(contentDigest('abc'));
  });

  // RFC 4231, test case 2.
  it('signs as HMAC-SHA256 does', () => {
    expect(mac('Jefe', 'what do ya ', 'want for nothing?').toString('hex')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });

  it('tells a secret from what is not it, whatever its length', () => {
    expect(sameSecret('secreto', 'secreto')).toBe(true);
    expect(sameSecret(Buffer.from('secreto'), 'secreto')).toBe(true);
    for (const other of ['secretO', 'secret', 'secreto ', 'x']) expect(sameSecret(other, 'secreto')).toBe(false);
  });

  it('matches nothing when there is no secret, not even nothing', () => {
    for (const nothing of ['', null, undefined]) {
      expect(sameSecret(nothing, nothing)).toBe(false);
      expect(sameSecret('algo', nothing)).toBe(false);
      expect(sameSecret(nothing, 'algo')).toBe(false);
    }
  });
});

describe('tokens', () => {
  it('gives 256 bits that fit in an address, and what to recognise them by', () => {
    const { token, digest } = newToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(digest).toBe(tokenDigest(token));
    expect(newToken().token).not.toBe(token);
  });

  // RFC 7636, appendix B.
  it('derives the S256 challenge', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});
