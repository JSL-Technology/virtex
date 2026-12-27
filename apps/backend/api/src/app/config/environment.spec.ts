import { Environment } from './environment';
import { environmentWith } from './testing/environment';
import { VARIABLES } from './variables';

/** The one reader of the configuration (FU-24): what it gives, what it refuses and when it reads it. */
describe('Environment', () => {
  describe('a value', () => {
    it('is given converted, whoever reads it', () => {
      const environment = environmentWith({ DB_SSL: 'false', JWT_ACCESS_EXPIRATION: '1h30m', EXTERNAL_EFFECTS: 'all', SMS_ALLOWED_COUNTRY_CODES: '1809, 52,' });
      expect(environment.get('DB_SSL')).toBe(false);
      expect(environment.get('JWT_ACCESS_EXPIRATION')).toBe(5_400_000);
      expect(environment.get('EXTERNAL_EFFECTS')).toEqual(new Set(['fiscal_authority', 'reference_data']));
      expect(environment.get('SMS_ALLOWED_COUNTRY_CODES')).toEqual(['1809', '52']);
    });

    it('that is not valid is refused where it is read, and does not get in the way of the others', () => {
      const environment = environmentWith({ REDIS_PORT: 'six thousand', DB_PORT: '5433' });
      expect(() => environment.get('REDIS_PORT')).toThrow(/REDIS_PORT.*number/);
      expect(environment.get('DB_PORT')).toBe(5433);
    });

    it('is the one there was when the process was read: changing the source later changes nothing', () => {
      const source: Record<string, string> = { NODE_ENV: 'test', APP_NAME: 'Una' };
      const environment = new Environment(source);
      source.APP_NAME = 'Otra';
      source.NODE_ENV = 'production';
      expect(environment.get('APP_NAME')).toBe('Una');
      expect(environment.devLike).toBe(true);
    });

    it('that somebody cannot do without says its name when it is missing', () => {
      expect(environmentWith({ MAIL_HOST: 'smtp.example.test' }).need('MAIL_HOST')).toBe('smtp.example.test');
      expect(() => environmentWith().need('MAIL_HOST')).toThrow('MAIL_HOST is required here and is not set.');
    });

    it('of a family is found by what its name ends in, and converted like the rest', () => {
      const environment = environmentWith({ SAAS_PRICE_PRO_MXN: '99900', SAAS_PRICE_PRO_DOP: '299900', SAAS_PRICE_STARTER_MXN: '1' });
      expect(environment.numbersOf('SAAS_PRICE_PRO_')).toEqual({ MXN: 99_900, DOP: 299_900 });
      expect(() => environmentWith({ SAAS_PRICE_PRO_MXN: 'free' }).numbersOf('SAAS_PRICE_PRO_')).toThrow(/SAAS_PRICE_PRO_MXN/);
    });
  });

  describe('starting', () => {
    it('names at once everything that is wrong, and lets a complete one through', () => {
      const wrong = environmentWith({ REDIS_PORT: 'x', THROTTLE_TTL: '60', JWT_ACCESS_EXPIRATION: '900' });
      expect(() => wrong.assertComplete()).toThrow(/REDIS_PORT[^]*THROTTLE_TTL|THROTTLE_TTL[^]*REDIS_PORT/);
      expect(() => wrong.assertComplete()).toThrow(/"JWT_ACCESS_EXPIRATION" takes a duration such as "15m"/);
      const right = environmentWith();
      expect(right.assertComplete()).toBe(right);
    });

    it('never repeats what was given for a secret, nor for what a secret is easily pasted into', () => {
      const secret = 'aB9+secret value/of somebody=';
      const secrets = Object.keys(VARIABLES).filter((name) => /SECRET|PASSWORD|TOKEN|SALT|KEY/.test(name) && !name.endsWith('_EXPIRATION'));
      expect(secrets.length).toBeGreaterThan(40);
      for (const name of secrets) {
        const refusal = (() => {
          try {
            new Environment({ NODE_ENV: 'production', [name]: secret }).assertComplete();
            return '';
          } catch (error) {
            return (error as Error).message;
          }
        })();
        expect({ name, repeats: refusal.toLowerCase().includes(secret.toLowerCase()) }).toEqual({ name, repeats: false });
      }
    });

    it.each(['production', 'staging', 'prod', 'Development ', '', undefined])('takes NODE_ENV=%p for a deployment', (nodeEnv) => {
      expect(environmentWith({ NODE_ENV: nodeEnv }).devLike).toBe(false);
    });

    it('says what is set and nobody will read, and what took its place', () => {
      const environment = new Environment({ NODE_ENV: 'test', PAC_TIMEOUT_MS: '30000', JWT_ACESS_EXPIRATION: '15m', HOME: '/root', SAAS_PRICE_PRO_MXN: '1' });
      expect(environment.unread()).toEqual([
        'PAC_TIMEOUT_MS is no longer read: EINVOICE_TIMEOUT_MS covers every authority and agent.',
        'JWT_ACESS_EXPIRATION is not a variable of the API. Did you mean JWT_ACCESS_EXPIRATION?',
      ]);
    });
  });
});
