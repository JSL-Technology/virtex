import { Test, TestingModule } from '@nestjs/testing';
import { tenantRepositoryToken } from '../../shared/tenancy/tenant-unit-of-work';
import { TwoFactorAuthService } from './two-factor-auth.service';
import { User } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { UserCacheService } from '../modules/user-cache.service';
import { PasswordService } from './password.service';
import { generateSecret, generateSync } from 'otplib';
import { ConfigService } from '@nestjs/config';
import { expectLocalizedError } from '../../i18n/testing/expect-localized-error';

describe('TwoFactorAuthService', () => {
  let service: TwoFactorAuthService;
  let userSecurityRepo: any;
  let userRepo: any;
  let userCacheService: any;
  let cryptoUtil: any;
  let configService: any;
  let passwordService: any;

  beforeEach(async () => {
    userSecurityRepo = {
      save: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
          insert: jest.fn().mockReturnThis(),
          into: jest.fn().mockReturnThis(),
          values: jest.fn().mockReturnThis(),
          orIgnore: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({})
      })),
      findOne: jest.fn(),
      // Spending a backup code is one conditional UPDATE now, not a read-modify-write: two
      // requests presenting the SAME code both used to match and both used to return true.
      // The double returns one row, meaning "this caller is the one that spent it".
      query: jest.fn().mockResolvedValue([{ id: 'security-1' }])
    };
    userRepo = {
        findOne: jest.fn()
    };
    userCacheService = {
        clearUserSession: jest.fn()
    };
    cryptoUtil = {
        encrypt: jest.fn(val => `encrypted-${val}`),
        decrypt: jest.fn(val => val.replace('encrypted-', ''))
    };
    configService = {
        get: jest.fn(key => 'App')
    };
    passwordService = {
        hash: jest.fn(val => Promise.resolve(`hashed-${val}`)),
        verify: jest.fn((plain, hashed) => Promise.resolve(hashed === `hashed-${plain}`))
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TwoFactorAuthService,
        { provide: tenantRepositoryToken(UserSecurity), useValue: userSecurityRepo },
        { provide: tenantRepositoryToken(User), useValue: userRepo },
        { provide: UserCacheService, useValue: userCacheService },
        { provide: CryptoUtil, useValue: cryptoUtil },
        { provide: ConfigService, useValue: configService },
        { provide: PasswordService, useValue: passwordService }
      ],
    }).compile();

    service = module.get<TwoFactorAuthService>(TwoFactorAuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateBackupCodes', () => {
      it('should generate 10 hashed backup codes', async () => {
          const user = { id: 'user-1', email: 'test@test.com', security: { isTwoFactorEnabled: true } } as User;

          userSecurityRepo.save.mockImplementation((sec: unknown) => Promise.resolve(sec));
          passwordService.hash.mockImplementation((val: string) => Promise.resolve(`hashed-${val}`));

          const result = await service.generateBackupCodes(user);

          expect(result.codes.length).toBe(10);
          expect(userSecurityRepo.save).toHaveBeenCalled();
          const savedSecurity = userSecurityRepo.save.mock.calls[0][0];
          expect(savedSecurity.backupCodes.length).toBe(10);
      });
  });

  describe('verifyBackupCode', () => {
      it('should return true and spend the code atomically if valid', async () => {
           const user = {
             id: 'user-1',
             security: { id: 'security-1', userId: 'user-1', isTwoFactorEnabled: true },
           } as User;

           passwordService.verify.mockResolvedValue(true);

           user.security.backupCodes = ['hashed-code'];

           const result = await service.verifyBackupCode(user, 'plain-code');

           expect(result).toBe(true);
           // Removed by a single guarded UPDATE, not by writing an array back.
           expect(userSecurityRepo.query).toHaveBeenCalledTimes(1);
           const [sql, parameters] = userSecurityRepo.query.mock.calls[0];
           expect(sql).toContain('jsonb_array_elements');
           // The guard is what makes it atomic: no match, no spend.
           expect(sql).toContain('@>');
           expect(parameters).toEqual(['security-1', 'hashed-code']);
           // And the in-memory copy follows, for anything that reads it after this call.
           expect(user.security.backupCodes).toEqual([]);
      });

      /**
       * The case the old read-modify-write could not distinguish.
       *
       * `filter` + `save` meant two concurrent requests presenting the same code both read a list
       * containing it, both matched, and both returned true — a single-use credential used twice.
       * A backup code is what somebody types when their phone is gone, so a double-submitted form
       * lands here. Zero rows affected means somebody else already spent it.
       */
      it('refuses a code another request already spent', async () => {
           const user = {
             id: 'user-1',
             security: { id: 'security-1', userId: 'user-1', isTwoFactorEnabled: true },
           } as User;

           passwordService.verify.mockResolvedValue(true);
           user.security.backupCodes = ['hashed-code'];
           // The guarded UPDATE matched nothing: the code is gone.
           userSecurityRepo.query.mockResolvedValue([]);

           await expect(service.verifyBackupCode(user, 'plain-code')).resolves.toBe(false);
      });

       it('should return false if invalid', async () => {
           const user = { id: 'user-1', security: { isTwoFactorEnabled: true } } as User;
           passwordService.verify.mockResolvedValue(false);

           user.security.backupCodes = ['hashed-code'];

           const result = await service.verifyBackupCode(user, 'wrong-code');

           expect(result).toBe(false);
           expect(userSecurityRepo.query).not.toHaveBeenCalled();
      });
  });

  /**
   * Enabling 2FA was unreachable from the product for every account, and no test caught it:
   * the service was exercised with a valid password while the settings screen sent an empty
   * string, which the DTO's `@IsNotEmpty()` rejected with 400 before the service ran.
   *
   * These tests pin the contract that replaces it — the code, and nothing else — and assert
   * that the path a federated identity takes (no `passwordHash` at all) now succeeds.
   */
  describe('enableTwoFactor', () => {
      const stagedSecret = generateSecret();

      const userWith = (security: Record<string, unknown>) => {
          userRepo.findOne.mockResolvedValue({
              id: 'user-1',
              email: 'test@test.com',
              security: { pendingTwoFactorSecret: `encrypted-${stagedSecret}`, ...security },
          });
          userSecurityRepo.save.mockImplementation((sec: unknown) => Promise.resolve(sec));
      };

      it('enables 2FA from the code alone — no password argument exists', async () => {
          userWith({ passwordHash: 'hashed-whatever' });

          const result = await service.enableTwoFactor(
              { id: 'user-1' } as User,
              generateSync({ secret: stagedSecret }),
          );

          expect(result.backupCodes.length).toBe(10);
          const saved = userSecurityRepo.save.mock.calls[0][0];
          expect(saved.isTwoFactorEnabled).toBe(true);
          expect(saved.twoFactorSecret).toBe(`encrypted-${stagedSecret}`);
          expect(saved.pendingTwoFactorSecret).toBeNull();
          // The whole defect: this method must never consult a password again.
          expect(passwordService.verify).not.toHaveBeenCalled();
      });

      it('enables 2FA for a federated account that has no local password', async () => {
          userWith({ passwordHash: null });

          const result = await service.enableTwoFactor(
              { id: 'user-1' } as User,
              generateSync({ secret: stagedSecret }),
          );

          expect(result.backupCodes.length).toBe(10);
          expect(userSecurityRepo.save.mock.calls[0][0].isTwoFactorEnabled).toBe(true);
      });

      it('still refuses a wrong code', async () => {
          userWith({ passwordHash: 'hashed-whatever' });

          await expectLocalizedError(
              service.enableTwoFactor({ id: 'user-1' } as User, '000000'),
              'auth.invalid_2_fa_token',
          );
          expect(userSecurityRepo.save).not.toHaveBeenCalled();
      });

      it('refuses when no secret was staged first', async () => {
          userRepo.findOne.mockResolvedValue({ id: 'user-1', security: { pendingTwoFactorSecret: null } });

          await expectLocalizedError(
              service.enableTwoFactor({ id: 'user-1' } as User, '123456'),
              'auth.two_step_verification_setup_has_not',
          );
      });
  });

  /**
   * The DTO is the contract the client codes against. It carrying a required field the client
   * cannot fill is what broke the feature, so the shape itself is asserted here.
   */
  describe('EnableTwoFactorDto', () => {
      it('requires the code and nothing else', async () => {
          const { validate } = await import('class-validator');
          const { plainToInstance } = await import('class-transformer');
          const { EnableTwoFactorDto } = await import('../dto/enable-2fa.dto');

          const ok = plainToInstance(EnableTwoFactorDto, { token: '123456' });
          expect(await validate(ok)).toHaveLength(0);

          expect(Object.prototype.hasOwnProperty.call(new EnableTwoFactorDto(), 'currentPassword')).toBe(false);
      });
  });
});
