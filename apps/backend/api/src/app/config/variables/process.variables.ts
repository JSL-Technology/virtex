import * as Joi from 'joi';
import { isSlug } from '@virtex/shared/formats';
import { parseExternalEffects } from '../external-effect-kinds';
import { parseTrustProxy } from '../../shared/http/trust-proxy';
import { parseProductUrls } from '../product-deployments';
import { byEnvironment, converted, DEV_LIKE, developmentDefault, flag, formatted, given, list, oneOf, perhaps, whole } from '../variable';

/** A page's origin, exactly as a browser sends it: with a path or a slash at the end it would match nobody. */
const origins = (byDefault?: string) => list('origins (https://app.example.com)', /^[a-z][a-z0-9+.-]*:\/\/[^\s/]+$/i, byDefault);

/** What this process is, where it is reached and what it may do to the outside world. */
export const PROCESS_VARIABLES = {
  // Declared explicitly, always. There used to be a default, `development`, and it was the widest
  // hole in the configuration: «the operator forgot» became «the operator asked for the development
  // posture», with generated secrets, no HSTS, no bot check and a seeded administrator.
  NODE_ENV: given(
    'What this process is: `development`, `test` or `production`. There is no default, and any other value ' +
      '(`staging`, `prod`, a typo) stops the start: it decides whether development secrets are allowed.',
    oneOf('development', 'test', 'production')
      .required()
      .messages({
        'any.required':
          'NODE_ENV must be set explicitly to "development", "test" or "production". ' +
          'There is no default: an unset value used to mean "development", which silently unlocked ' +
          'development secrets and a seeded administrator account. For a local checkout, copy ' +
          '.env.example to .env (it sets NODE_ENV=development).',
        'any.only':
          'NODE_ENV must be exactly "development", "test" or "production" (got "{{#value}}"). ' +
          'A value such as "staging" or "prod" is rejected rather than falling through to the ' +
          'development branch.',
      }),
    'development',
  ),
  PORT: given('The port the API listens on.', Joi.number().port().default(3000)),
  API_PREFIX: given('The path every route of the API hangs from.', Joi.string().default('api/v1')),
  APP_NAME: given('What the product is called in its e-mails, authenticator apps and passkeys.', Joi.string().default('Virtex')),
  API_PUBLIC_URL: given(
    'Where the API is reached from outside, with its prefix. Everything it hands out that must come back to it is ' +
      'built from this: the redirect addresses registered at each identity provider, the MCP endpoint and the signed ' +
      'links to stored files. Outside development it must be https: a link to a file is a credential for that file.',
    byEnvironment(
      Joi.string().uri({ scheme: ['https', 'http'] }).default('http://localhost:3000/api/v1'),
      Joi.string().uri({ scheme: ['https'] }).required(),
    ),
  ),
  FRONTEND_URL: given(
    'Where the web client lives. Every link sent by e-mail and every redirect is built from it.',
    developmentDefault('http://localhost:4200', Joi.string().uri()),
  ),
  CORS_ORIGIN: given(
    'The origins that may call the API from a browser, separated by commas: the ERP and the point of sale are separate applications.',
    byEnvironment(origins('http://localhost:4200,http://localhost:4300'), origins().required()),
  ),
  TRUST_PROXY: given(
    'The proxies in front, whose word on the client address is taken. A number of hops (1 behind one balancer, 2 ' +
      'behind a CDN and a balancer), a list of addresses or networks (`10.0.0.0/8,192.168.1.1`), or `true` for all of ' +
      'them, which is only safe when nothing else can reach the API. Wrong, ' +
      'every request seems to come from the proxy and the limits, the lockouts and the session addresses stop meaning anything.',
    byEnvironment(converted(parseTrustProxy, 'false'), converted(parseTrustProxy, '1')),
  ),
  LOG_LEVEL: given(
    'What the log keeps: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`.',
    oneOf('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent').when('NODE_ENV', {
      is: DEV_LIKE,
      then: Joi.string().default('debug'),
      otherwise: Joi.string().default('info'),
    }),
  ),
  SHUTDOWN_WAIT_MS: given(
    'How long a process that was asked to end may take to finish what it has in hand, in milliseconds. Below the time ' +
      'the platform waits before it kills it (in ECS, `stopTimeout`, 120 s at most).',
    whole(100_000, { min: 0, max: 600_000 }),
  ),
  CELL_CODE: given(
    'The cell this deployment is (ADR-0011): its code in the control plane, checked at the start.',
    formatted(isSlug, 'lower-case letters, digits and hyphens', 'primary'),
  ),
  PRODUCT_URLS: given(
    'The products this cell serves besides the ERP, and where: a JSON object from product code to address.',
    converted(parseProductUrls, '{}'),
    '{"retail":"https://retail.example.com"}',
  ),
  APP_VERSION: given('The version this process is, published in the metrics. The release writes it in the image.', Joi.string().max(64).default('')),
  GIT_COMMIT: given('The commit this process was built from, published in the metrics. The release writes it in the image.', Joi.string().max(64).default('')),
  METRICS_TOKEN: perhaps('What the metrics scraper presents at `GET /metrics`, 24 characters at least. Unset: that address answers 404.', Joi.string().min(24)),
  SWAGGER_USER: given('Who may read the API documentation outside production.', Joi.string().default('admin')),
  SWAGGER_PASSWORD: given('The password of SWAGGER_USER. Unset: nobody reads the documentation.', Joi.string().default('')),
  EXTERNAL_EFFECTS: given(
    'What this process may do to the outside world: `all`, `none`, or a list with `fiscal_authority` (send to a tax ' +
      'authority) and `reference_data` (read official exchange rates). In development, nothing: ' +
      'a laptop never files a document by accident. Outside it `none` is refused.',
    byEnvironment(
      converted(parseExternalEffects, 'none'),
      converted((written) => {
        const kinds = parseExternalEffects(written);
        if (!kinds.size) throw new Error('cannot be "none" outside development and test');
        return kinds;
      }, 'all'),
    ),
  ),
  DEPLOY_ALLOW_UNPROTECTED_BOOTSTRAP: given(
    'Start with a database that has no isolation between companies yet: the first deployment, before the migrations ' +
      'have run. Close it as soon as they have.',
    flag(false),
  ),
};
