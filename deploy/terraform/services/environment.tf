# What each container is told. `npm run verify:infrastructure-environment` checks the names of this file
# against the schema the API validates on starting, so that a setting it requires is missed here and not
# in production.

locals {
  origin = "https://${local.domain}"

  database = {
    DB_HOST = coalesce(var.database_host, local.foundation.database_host)
    DB_PORT = "5432"
    DB_NAME = local.foundation.database_name
    DB_SSL  = "true"
    # The authority of the region's RDS, as text: a task has no file to point at.
    DB_SSL_CA = file("${path.module}/../certificates/rds-${var.region}.pem")
  }

  redis = {
    REDIS_HOST = aws_elasticache_replication_group.this.primary_endpoint_address
    REDIS_PORT = "6379"
    REDIS_TLS  = "true"
  }

  api_environment = merge(var.extra_environment, local.database, local.redis, {
    NODE_ENV       = "production"
    PORT           = "3000"
    CELL_CODE      = "primary"
    TRUST_PROXY    = "2" # CloudFront and the balancer
    FRONTEND_URL   = local.origin
    CORS_ORIGIN    = local.origin
    API_PUBLIC_URL = "${local.origin}/api/v1"
    WEBAUTHN_RP_ID = local.domain

    DB_USERNAME      = "virtex_app"
    DB_POOL_SIZE     = tostring(var.api.pool_size)
    SHUTDOWN_WAIT_MS = tostring((local.stop_timeout - 20) * 1000)

    AWS_REGION         = var.region
    STORAGE_DRIVER     = "s3"
    AWS_S3_BUCKET_NAME = local.foundation.uploads_bucket

    # Beside it, in the same task: a file does not travel to be judged.
    CLAMD_HOST = "127.0.0.1"

    SIGNING_CERT_KMS_KEY         = local.foundation.signing_key_arn
    SIGNING_CERT_KMS_REGION      = var.region
    SIGNING_TRUSTED_CA_BUNDLE_DO = file(var.signing_trust_bundle)

    # The key changes its name with its value, so that a browser asks for the new one.
    RS_KEY_ID = "key-${local.foundation.secret_versions.sessions}"

    MAIL_HOST         = var.mail.host
    MAIL_PORT         = tostring(var.mail.port)
    MAIL_FROM_ADDRESS = var.mail.from_address
    MAIL_FROM_NAME    = var.mail.from_name

    STRIPE_PRICE_STARTER    = var.stripe_prices.starter
    STRIPE_PRICE_PRO        = var.stripe_prices.pro
    STRIPE_PRICE_ENTERPRISE = var.stripe_prices.enterprise
  })

  # Which secret each one comes from, and under which name when it is another.
  api_secrets = merge(
    { for name in var.extra_secrets : name => ["provided", name] },
    {
      ENCRYPTION_SECRET = ["encryption", "ENCRYPTION_SECRET"]
      AUTH_SALT         = ["encryption", "AUTH_SALT"]

      JWT_SECRET         = ["sessions", "JWT_SECRET"]
      JWT_REFRESH_SECRET = ["sessions", "JWT_REFRESH_SECRET"]
      # For the version before this one (tools/db/awaiting-removal.json).
      JWT_2FA_TEMP_SECRET        = ["sessions", "JWT_2FA_TEMP_SECRET"]
      JWT_PREVERIFY_SECRET       = ["sessions", "JWT_PREVERIFY_SECRET"]
      JWT_SOCIAL_REGISTER_SECRET = ["sessions", "JWT_SOCIAL_REGISTER_SECRET"]
      JWT_STEP_UP_SECRET         = ["sessions", "JWT_STEP_UP_SECRET"]
      CSRF_SECRET                = ["sessions", "CSRF_SECRET"]
      OAUTH_STATE_SECRET         = ["sessions", "OAUTH_STATE_SECRET"]
      RS_PRIVATE_KEY             = ["sessions", "RS_PRIVATE_KEY"]
      RS_PUBLIC_KEY              = ["sessions", "RS_PUBLIC_KEY"]

      DB_PASSWORD    = ["database", "APP_DB_PASSWORD"]
      REDIS_PASSWORD = ["platform", "REDIS_PASSWORD"]
      METRICS_TOKEN  = ["platform", "METRICS_TOKEN"]

      MAIL_USER               = ["provided", "MAIL_USER"]
      MAIL_PASSWORD           = ["provided", "MAIL_PASSWORD"]
      STRIPE_SECRET_KEY       = ["provided", "STRIPE_SECRET_KEY"]
      STRIPE_WEBHOOK_SECRET   = ["provided", "STRIPE_WEBHOOK_SECRET"]
      RECAPTCHA_V3_SECRET_KEY = ["provided", "RECAPTCHA_V3_SECRET_KEY"]
    },
  )

  # The migrations connect as the owner of the schema and give the other two roles their passwords.
  migrate_environment = merge(local.database, {
    NODE_ENV              = "production"
    DB_USERNAME           = local.foundation.database_owner
    DB_MIGRATION_USERNAME = local.foundation.database_owner
  })
  migrate_secrets = {
    DB_MIGRATION_PASSWORD = ["database", "DB_MIGRATION_PASSWORD"]
    APP_DB_PASSWORD       = ["database", "APP_DB_PASSWORD"]
    AI_ENGINE_DB_PASSWORD = ["database", "AI_ENGINE_DB_PASSWORD"]
  }

  engine_environment = merge(local.redis, {
    AI_ENGINE_DB_HOST    = local.database.DB_HOST
    AI_ENGINE_DB_PORT    = local.database.DB_PORT
    AI_ENGINE_DB_NAME    = local.database.DB_NAME
    AI_ENGINE_DB_USER    = "virtex_ai_engine"
    AI_ENGINE_DB_SSLMODE = "verify-full"
    DB_SSL_CA            = local.database.DB_SSL_CA
  })
  engine_secrets = {
    AI_ENGINE_DB_PASSWORD = ["database", "AI_ENGINE_DB_PASSWORD"]
    REDIS_PASSWORD        = ["platform", "REDIS_PASSWORD"]
  }
}
