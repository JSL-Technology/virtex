import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { LoginUserDto } from './login-user.dto';
import { ForgotPasswordDto } from './forgot-password.dto';
import { useEnvironment } from '../../config/testing/use-environment';

/**
 * `RECAPTCHA_DISABLED=true` is documented as the way to turn the bot check off, and
 * `GoogleRecaptchaModule` honours it with `skipIf`. The DTOs did not: they demanded the token
 * unconditionally, so the request was rejected with 400 before the guard that was supposed to be
 * skipping the check ever ran. Login was therefore impossible in every environment that used the
 * switch — which is every local checkout, and the reason a browser console showed a failing
 * POST /auth/login next to the connection errors.
 *
 * Both directions are pinned, because only one of them is dangerous: the token must become
 * optional when the flag is exactly 'true', and must stay MANDATORY for every other value.
 */
describe('IsRecaptchaToken', () => {
  const withFlag = useEnvironment();

  const errorsFor = async (dto: object) =>
    (await validate(dto)).map((e) => e.property);

  const login = (extra: Record<string, unknown> = {}) =>
    plainToInstance(LoginUserDto, { email: 'a@b.com', password: 'Secret123456!', ...extra });

  describe('when the check is switched off', () => {
    beforeEach(() => void withFlag({ RECAPTCHA_DISABLED: 'true' }));

    it('accepts a login with no token at all', async () => {
      expect(await errorsFor(login())).not.toContain('recaptchaToken');
    });

    it('accepts a password reset with no token at all', async () => {
      const dto = plainToInstance(ForgotPasswordDto, { email: 'a@b.com' });
      expect(await errorsFor(dto)).not.toContain('recaptchaToken');
    });

    it('still validates every other field', async () => {
      const errors = await errorsFor(plainToInstance(LoginUserDto, { email: 'not-an-email' }));
      expect(errors).toContain('email');
      expect(errors).toContain('password');
    });
  });

  describe('when the check is on', () => {
    it('requires the token when RECAPTCHA_DISABLED is false', async () => {
      withFlag({ RECAPTCHA_DISABLED: 'false' });
      expect(await errorsFor(login())).toContain('recaptchaToken');
    });

    it.each([
      ['unset', {}],
      ['empty', { RECAPTCHA_DISABLED: '' }],
    ])('is on in a deployment that leaves it %s', async (_label, flag) => {
      withFlag({ NODE_ENV: 'production', ...flag });
      expect(await errorsFor(login())).toContain('recaptchaToken');
    });

    it('is off in development, where no key can satisfy it', async () => {
      withFlag({ NODE_ENV: 'development' });
      expect(await errorsFor(login())).not.toContain('recaptchaToken');
    });

    it.each(['0', '1', 'no', 'yes', 'ture'])('refuses to guess what %s means: the process does not start', (flag) => {
      // A typo in the flag must cost a developer an error message, never a deployment its protection.
      expect(() => withFlag({ RECAPTCHA_DISABLED: flag }).assertComplete()).toThrow(/RECAPTCHA_DISABLED/);
    });

    it('accepts a login that carries a token', async () => {
      withFlag({ RECAPTCHA_DISABLED: 'false' });
      expect(await errorsFor(login({ recaptchaToken: 'tok' }))).not.toContain('recaptchaToken');
    });

    it('rejects an empty-string token', async () => {
      withFlag({ RECAPTCHA_DISABLED: 'false' });
      expect(await errorsFor(login({ recaptchaToken: '' }))).toContain('recaptchaToken');
    });
  });

  it('is read per request, not captured when the class is first evaluated', async () => {
    // A decorator argument is computed when the class is imported; a ValidateIf callback, at each request.
    withFlag({ RECAPTCHA_DISABLED: 'false' });
    expect(await errorsFor(login())).toContain('recaptchaToken');

    withFlag({ RECAPTCHA_DISABLED: 'true' });
    expect(await errorsFor(login())).not.toContain('recaptchaToken');
  });
});
