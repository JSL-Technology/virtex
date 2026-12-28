# PostgreSQL: one instance with a synchronous standby in another zone, recoverable to any second of the
# last 35 days, and a replica in the recovery region that is promoted if the primary one is lost
# (docs/operacion/recuperacion-ante-desastres.md, §4).

locals {
  engine_version = jsondecode(file("${path.module}/../../versions.json")).postgres
  recovery_class = coalesce(var.database.recovery_instance_class, var.database.instance_class)
}

resource "aws_db_subnet_group" "this" {
  for_each   = local.regions
  region     = each.value
  name       = var.name
  subnet_ids = module.network[each.key].data_subnet_ids
}

resource "aws_db_parameter_group" "this" {
  for_each = local.regions
  region   = each.value
  name     = "${var.name}-postgres${local.engine_version}"
  family   = "postgres${local.engine_version}"

  dynamic "parameter" {
    for_each = {
      "rds.force_ssl"              = { value = "1" }
      "max_connections"            = { value = tostring(var.database.max_connections), restart = true }
      "shared_preload_libraries"   = { value = "pg_stat_statements", restart = true }
      "log_min_duration_statement" = { value = "1000" }
      "log_connections"            = { value = "1" }
      "log_disconnections"         = { value = "1" }
      "log_lock_waits"             = { value = "1" }
      # Whoever changes the structure or the roles is recorded, never the rows (they are the customers').
      "log_statement" = { value = "ddl" }
      # Compiling a query took up to eight seconds on ones that then ran in one: no report here is
      # long enough to earn it back (audit 2026-12-28, SD-07).
      "jit" = { value = "0" }
      # A forgotten transaction must not keep the tables from being cleaned.
      "idle_in_transaction_session_timeout" = { value = "300000" }
    }
    content {
      name         = parameter.key
      value        = parameter.value.value
      apply_method = lookup(parameter.value, "restart", false) ? "pending-reboot" : "immediate"
    }
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_db_instance" "primary" {
  #checkov:skip=CKV2_AWS_69:`rds.force_ssl` is in its parameter group, which is tested in tests/foundation.tftest.hcl
  #checkov:skip=CKV_AWS_161:Each role has a password of its own, which the migrations set and Secrets Manager keeps
  region                 = var.region
  identifier             = var.name
  engine                 = "postgres"
  engine_version         = local.engine_version
  instance_class         = var.database.instance_class
  db_name                = "virtex"
  username               = "virtex_owner"
  password_wo            = jsondecode(ephemeral.aws_secretsmanager_secret_version.database.secret_string)["DB_MIGRATION_PASSWORD"]
  password_wo_version    = var.secret_versions.database
  multi_az               = true
  db_subnet_group_name   = aws_db_subnet_group.this["primary"].name
  vpc_security_group_ids = [module.network["primary"].security_group_ids["database"]]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.this["primary"].name
  ca_cert_identifier     = "rds-ca-rsa2048-g1"

  storage_type          = "gp3"
  allocated_storage     = var.database.storage_gb
  max_allocated_storage = var.database.max_storage_gb
  storage_encrypted     = true
  kms_key_id            = local.data_keys["primary"]

  backup_retention_period   = 35            # the most RDS keeps
  backup_window             = "07:00-08:00" # 03:00 in Santo Domingo
  maintenance_window        = "sun:08:30-sun:09:30"
  copy_tags_to_snapshot     = true
  delete_automated_backups  = false
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${var.name}-final"

  auto_minor_version_upgrade = true
  apply_immediately          = false

  enabled_cloudwatch_logs_exports       = ["postgresql", "upgrade"]
  monitoring_interval                   = 60
  monitoring_role_arn                   = aws_iam_role.this["database-monitoring"].arn
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = local.data_keys["primary"]
  performance_insights_retention_period = 7

  depends_on = [aws_cloudwatch_log_group.database]
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_db_instance" "recovery" {
  #checkov:skip=CKV2_AWS_69:`rds.force_ssl` is in its parameter group, which is tested in tests/foundation.tftest.hcl
  #checkov:skip=CKV_AWS_161:Each role has a password of its own, which the migrations set and Secrets Manager keeps
  #checkov:skip=CKV_AWS_157:It is itself the copy; `database.recovery_multi_az` decides whether it waits with a standby (README.md)
  region                 = var.recovery_region
  identifier             = "${var.name}-recovery"
  replicate_source_db    = aws_db_instance.primary.arn
  instance_class         = local.recovery_class
  multi_az               = var.database.recovery_multi_az
  db_subnet_group_name   = aws_db_subnet_group.this["recovery"].name
  vpc_security_group_ids = [module.network["recovery"].security_group_ids["database"]]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.this["recovery"].name
  ca_cert_identifier     = "rds-ca-rsa2048-g1"

  storage_type          = "gp3"
  max_allocated_storage = var.database.max_storage_gb
  storage_encrypted     = true
  kms_key_id            = local.data_keys["recovery"]

  # From the start, so that the day it is promoted it already has copies of its own.
  backup_retention_period   = 35
  backup_window             = "07:00-08:00"
  maintenance_window        = "sun:10:00-sun:11:00"
  copy_tags_to_snapshot     = true
  delete_automated_backups  = false
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${var.name}-recovery-final"

  auto_minor_version_upgrade = true
  apply_immediately          = false

  enabled_cloudwatch_logs_exports       = ["postgresql", "upgrade"]
  monitoring_interval                   = 60
  monitoring_role_arn                   = aws_iam_role.this["database-monitoring"].arn
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = local.data_keys["recovery"]
  performance_insights_retention_period = 7

  depends_on = [aws_cloudwatch_log_group.database]
  lifecycle {
    prevent_destroy = true
    # Once promoted it is no longer a replica. Terraform must not try to turn it back into one, which
    # would mean replacing the database that is in service.
    ignore_changes = [replicate_source_db]
  }
}

# Created before the instances, which otherwise create them without encryption and for ever.
resource "aws_cloudwatch_log_group" "database" {
  for_each = {
    for pair in setproduct(keys(local.regions), ["postgresql", "upgrade"]) : "${pair[0]}-${pair[1]}" => { place = pair[0], log = pair[1] }
  }
  region            = local.regions[each.value.place]
  name              = "/aws/rds/instance/${var.name}${each.value.place == "recovery" ? "-recovery" : ""}/${each.value.log}"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.data_keys[each.value.place]
}
