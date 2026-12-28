# What must stay true of the foundation, whatever is changed. Nothing is created: AWS is simulated.

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["a", "b", "c", "d"] }
  }
  mock_ephemeral "aws_secretsmanager_secret_version" {
    defaults = { secret_string = "{\"DB_MIGRATION_PASSWORD\":\"simulated\"}" }
  }
}
mock_provider "tls" {}

variables {
  domain       = "app.example.do"
  zone_id      = "Z0123456789ABCDEFGHIJ"
  alert_emails = ["operations@example.do"]
}

run "the_database_survives_its_zone_and_its_region" {
  command = plan
  assert {
    condition     = aws_db_instance.primary.multi_az && aws_db_instance.primary.backup_retention_period == 35
    error_message = "The database needs a standby in another zone and 35 days of point-in-time recovery."
  }
  assert {
    condition     = aws_db_instance.recovery.region == "us-east-2" && aws_db_instance.recovery.backup_retention_period == 35
    error_message = "The replica must be in the recovery region, with copies of its own from the start."
  }
  assert {
    condition = alltrue([for database in [aws_db_instance.primary, aws_db_instance.recovery] :
    database.storage_encrypted && !database.publicly_accessible && database.deletion_protection && !database.skip_final_snapshot && !database.delete_automated_backups])
    error_message = "Every database is encrypted, private, and is not deleted without leaving a copy."
  }
  assert {
    condition     = alltrue([for group in aws_db_parameter_group.this : contains([for one in group.parameter : "${one.name}=${one.value}"], "rds.force_ssl=1")])
    error_message = "PostgreSQL must refuse a connection without TLS."
  }
  assert {
    condition     = alltrue([for group in aws_db_parameter_group.this : contains([for one in group.parameter : "${one.name}=${one.value}"], "jit=0")])
    error_message = "Queries are not compiled: it took longer than running them."
  }
}

run "the_copies_are_kept_elsewhere_for_as_long_as_the_law_asks" {
  command = plan
  # The plan of AWS Backup is not known until its vaults exist; these are the values it is made of.
  assert {
    condition     = local.backup_rules.daily.days == 35 && local.backup_rules.monthly.days == 3653
    error_message = "Daily copies for 35 days and monthly ones for 10 years."
  }
  assert {
    condition     = length(local.copy_to) == 1
    error_message = "Each copy goes to the recovery region."
  }
  assert {
    condition     = aws_backup_vault_lock_configuration.recovery.region == "us-east-2" && aws_backup_vault_lock_configuration.recovery.min_retention_days == 35
    error_message = "The vault of the recovery region must refuse to delete a copy before its time."
  }
}

run "another_account_can_keep_a_copy_too" {
  command = plan
  variables {
    backup = { isolated_vault_arn = "arn:aws:backup:us-east-2:999999999999:backup-vault:virtex" }
  }
  assert {
    condition     = length(local.copy_to) == 2
    error_message = "With a vault in another account, every copy goes there as well."
  }
}

run "a_lock_that_cannot_be_undone_needs_its_three_days" {
  command = plan
  variables {
    backup = { lock_after_days = 1 }
  }
  expect_failures = [var.backup]
}

run "the_files_are_in_both_regions_and_nobody_else_reads_them" {
  command = plan
  assert {
    condition     = length(aws_s3_bucket_replication_configuration.uploads) == 2
    error_message = "Each region copies its files to the other."
  }
}

run "the_two_regions_are_two" {
  command = plan
  variables {
    recovery_region = "us-east-1"
  }
  expect_failures = [var.recovery_region]
}

run "no_secret_is_created_twice_by_accident" {
  command = plan
  assert {
    condition     = aws_secretsmanager_secret_version.generated["encryption"].secret_string_wo_version == 1
    error_message = "What encrypts data keeps its version: a new value would leave the data unreadable."
  }
  assert {
    condition     = alltrue([for secret in aws_secretsmanager_secret.this : length(secret.replica) == 1])
    error_message = "Every secret must be in the recovery region too."
  }
}

run "nobody_reaches_the_database_but_the_api_and_the_engine" {
  command = plan
  module {
    source = "../modules/network"
  }
  variables {
    name               = "virtex"
    region             = "us-east-1"
    cidr               = "10.20.0.0/16"
    nat_per_zone       = true
    log_retention_days = 400
    log_kms_key_arn    = "arn:aws:kms:us-east-1:123456789012:key/mrk-1"
    flow_log_role_arn  = "arn:aws:iam::123456789012:role/virtex-flow-logs"
  }
  assert {
    condition     = toset([for name, path in local.paths : path[0] if path[1] == "database"]) == toset(["api", "engine"])
    error_message = "Only the API (and its migrations) and the engine reach PostgreSQL."
  }
  assert {
    condition     = toset(keys(aws_vpc_security_group_egress_rule.outward)) == toset(["api", "web", "engine"])
    error_message = "What stores data has no way out."
  }
  assert {
    condition     = [for name in ["1", "2", "3"] : aws_subnet.data[name].availability_zone] == ["a", "b", "c"]
    error_message = "The subnets are named by their place, so that the list of zones of tomorrow does not replace them."
  }
  assert {
    condition     = length(aws_nat_gateway.this) == 3 && length(aws_subnet.data) == 3
    error_message = "Three zones, each with its own way out."
  }
}
