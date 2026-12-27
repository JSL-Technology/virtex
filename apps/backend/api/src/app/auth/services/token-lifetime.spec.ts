import { generateKeyPairSync } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import * as jwt from 'jsonwebtoken';
import { testDouble } from '../../common/testing/test-double';
import { parseDuration } from '../auth.config';
import { TokenService } from './token.service';

type Parameter<I extends number> = ConstructorParameters<
  typeof TokenService
>[I];

/**
 * A token lives as long as the configuration says, read by the parser its cookie is read with (F-36).
 *
 * The signing read the lifetime with `ms` (directly, or through `jsonwebtoken`), and the cookie that
 * carries the token with `parseDuration`. The two disagree: `ms('1h30m')` is `undefined`, so the
 * token could not be signed while the cookie took an hour and a half, and `ms('3600')` is 3.6
 * seconds where `parseDuration` refuses it.
 */
describe('token lifetimes', () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const part = <I extends number>(
    index: I,
    name: string,
    members: Record<string, unknown> = {},
  ) => testDouble<Parameter<I>>(name, members as never);
  const service = new TokenService(
    new JwtService({}),
    part(1, 'configService'),
    part(2, 'refreshTokenRepository'),
    part(3, 'userCacheService'),
    part(4, 'usersService'),
    part(5, 'cacheManager'),
    part(6, 'geoService'),
    part(7, 'keyManagementService', {
      getActiveKey: () => ({ kid: 'k1', privateKey }),
    }),
    part(8, 'userIdentityService'),
    part(9, 'cryptoUtil'),
    part(10, 'securityAnalysisService'),
    part(11, 'db'),
  );
  const lifetime = (token: string) => {
    const { exp, iat } = jwt.decode(token) as { exp: number; iat: number };
    return exp - iat;
  };

  it('signs an access token for the lifetime its cookie is given, compound durations included', () => {
    for (const duration of ['15m', '1h30m', '7d']) {
      expect(
        lifetime(service.getJwtToken({ sub: 'user-1' } as never, duration)),
      ).toBe(parseDuration(duration) / 1000);
    }
  });

  it('signs a token with its own secret for the same lifetime', () => {
    expect(
      lifetime(
        service.getJwtToken(
          { sub: 'user-1' } as never,
          '1h30m',
          'a-test-secret',
        ),
      ),
    ).toBe(5400);
  });

  it('refuses a lifetime the configuration cannot state, instead of reading it as milliseconds', () => {
    expect(() =>
      service.getJwtToken({ sub: 'user-1' } as never, '3600'),
    ).toThrow('Invalid duration "3600"');
  });
});
