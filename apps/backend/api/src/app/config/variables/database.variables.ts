import * as Joi from 'joi';
import { developmentDefault, flag, given, givenEvenEmpty, perhaps, whole } from '../variable';

/** PostgreSQL. The development defaults are the container the README says to start. */
export const DATABASE_VARIABLES = {
  DB_HOST: given('The host PostgreSQL answers on.', developmentDefault('localhost')),
  DB_PORT: given('The port PostgreSQL answers on.', Joi.number().port().default(5432)),
  DB_NAME: given('The database of the product in PostgreSQL.', developmentDefault('erp')),
  DB_USERNAME: given(
    'The role the application connects as. In a deployment, `virtex_app`: it owns no table and does not bypass row ' +
      'security. The API refuses to start with a role the isolation between companies does not apply to. The migrations ' +
      'create it without a password: `ALTER ROLE virtex_app WITH PASSWORD …`.',
    developmentDefault('postgres'),
  ),
  DB_PASSWORD: givenEvenEmpty('The password of DB_USERNAME.', developmentDefault('postgres', Joi.string().allow(''))),
  DB_MIGRATION_USERNAME: perhaps(
    'The owner of the schema, for the migrations alone (`npm run migration:run`). Unset: DB_USERNAME.',
    Joi.string(),
    'your_db_owner',
  ),
  DB_MIGRATION_PASSWORD: perhaps('The password of DB_MIGRATION_USERNAME. Unset: DB_PASSWORD.', Joi.string(), 'your_db_owner_password'),
  APP_DB_PASSWORD: perhaps('The password `tools/db/set-role-passwords.ts` gives to `virtex_app` after migrating.', Joi.string()),
  AI_ENGINE_DB_PASSWORD: perhaps('The password that same tool gives to `virtex_ai_engine`, the role of the forecasting engine.', Joi.string()),
  DB_SSL: given('Encrypt the connection with PostgreSQL. Needed whenever PostgreSQL is on another machine.', flag(false)),
  DB_SSL_REJECT_UNAUTHORIZED: given('Check the certificate of PostgreSQL. Turn it off only to look into a problem.', flag(true)),
  DB_SSL_CA: perhaps(
    'The authority that signed the certificate of the server: the path of its PEM file, or the PEM itself. The API, the ' +
      'migrations and the forecasting engine use it.',
    Joi.string(),
    '/etc/ssl/certs/db-ca.pem',
  ),
  DB_POOL_SIZE: given(
    'Connections with PostgreSQL of each replica. All of them together must fit in the `max_connections` of PostgreSQL.',
    whole(20, { min: 2, max: 500 }),
  ),
  DB_POOL_WAIT_MS: given('How long a request waits for a connection with PostgreSQL, in milliseconds.', whole(30_000, { min: 0 })),
  DB_STATEMENT_TIMEOUT_MS: given('How long a statement may take, in milliseconds.', whole(120_000, { min: 0 })),
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: given('How long a transaction may hold its connection doing nothing, in milliseconds.', whole(60_000, { min: 0 })),
  DB_LOGGING: given('Write every SQL statement in the log.', flag(false)),
  DB_SYNCHRONIZE: given('Let the entities change the tables on their own. Never in a deployment: the schema changes by migrations.', flag(false)),
};

/** Redis: the shared cache, the request limits and the queues, through one connection description. */
export const REDIS_VARIABLES = {
  REDIS_URL: perhaps(
    'The address a managed Redis hands out. It wins over REDIS_HOST and the rest.',
    Joi.string().uri({ scheme: ['redis', 'rediss'] }),
    'rediss://user:password@cache.example.com:6380',
  ),
  REDIS_HOST: given(
    'Where Redis answers. It is not optional: it holds the revoked sessions, the pending second factors, the usage ' +
      'counters and the queues. Outside development the API does not start without it.',
    developmentDefault('localhost'),
  ),
  REDIS_PORT: given('The port Redis answers on.', Joi.number().port().default(6379)),
  REDIS_USERNAME: perhaps('The user of Redis, when it has one.', Joi.string()),
  REDIS_PASSWORD: perhaps('The password of Redis, when it has one.', Joi.string()),
  REDIS_TLS: given('Encrypt the connection with Redis.', flag(false)),
  REDIS_NAMESPACE: given('What every key starts with. Change it to share one Redis between environments.', Joi.string().default('virtex')),
  CACHE_TTL: given('How long the cache keeps what does not say otherwise, in milliseconds.', whole(600_000, { min: 0 })),
};
