# Sessions, limits, queues and cache. Two nodes in two zones; it also waits in the region that does not
# serve, because creating it takes longer than everything else together.

locals {
  redis_version = jsondecode(file("${path.module}/../../versions.json")).elasticacheForRedis
  redis_family  = "redis${split(".", local.redis_version)[0]}"
}

resource "aws_elasticache_subnet_group" "this" {
  name       = local.name
  subnet_ids = local.foundation.data_subnet_ids
}

resource "aws_elasticache_parameter_group" "this" {
  name   = "${local.name}-${local.redis_family}"
  family = local.redis_family
  # The queues live here: a Redis that throws keys away when it fills up would lose work in silence.
  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }
}

ephemeral "aws_secretsmanager_secret_version" "platform" {
  secret_id = local.foundation.secret_arns["platform"]
}

resource "aws_elasticache_replication_group" "this" {
  #checkov:skip=CKV_AWS_31:It is encrypted and has a password, given as `auth_token_wo` so that it is not in the state
  replication_group_id       = local.name
  description                = "Sessions, limits, queues and cache"
  engine                     = "redis"
  engine_version             = local.redis_version
  node_type                  = var.redis_node_type
  parameter_group_name       = aws_elasticache_parameter_group.this.name
  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [local.foundation.security_group_ids["redis"]]
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true
  at_rest_encryption_enabled = true
  kms_key_id                 = local.foundation.data_key_arn
  transit_encryption_enabled = true
  auth_token_wo              = jsondecode(ephemeral.aws_secretsmanager_secret_version.platform.secret_string)["REDIS_PASSWORD"]
  auth_token_wo_version      = local.foundation.secret_versions.platform
  auth_token_update_strategy = "ROTATE"
  snapshot_retention_limit   = 1
  snapshot_window            = "07:00-08:00"
  maintenance_window         = "sun:08:30-sun:09:30"
  auto_minor_version_upgrade = true
}
