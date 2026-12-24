# Copies apart from the ones RDS makes. Those die with the instance or with whoever controls the account;
# these are in vaults, the one of the recovery region locked, and the monthly ones last what the tax
# records must.

resource "aws_backup_vault" "this" {
  for_each    = local.regions
  region      = each.value
  name        = var.name
  kms_key_arn = local.data_keys[each.key]
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_backup_vault_lock_configuration" "recovery" {
  region              = var.recovery_region
  backup_vault_name   = aws_backup_vault.this["recovery"].name
  min_retention_days  = var.backup.daily_days
  max_retention_days  = var.backup.monthly_days
  changeable_for_days = var.backup.lock_after_days
}

locals {
  copy_to = concat([aws_backup_vault.this["recovery"].arn], var.backup.isolated_vault_arn[*])
  backup_rules = {
    daily   = { schedule = "cron(0 8 * * ? *)", days = var.backup.daily_days }
    monthly = { schedule = "cron(0 9 1 * ? *)", days = var.backup.monthly_days }
  }
}

resource "aws_backup_plan" "this" {
  name = var.name
  dynamic "rule" {
    for_each = local.backup_rules
    content {
      rule_name         = rule.key
      target_vault_name = aws_backup_vault.this["primary"].name
      schedule          = rule.value.schedule
      start_window      = 60
      completion_window = 480
      lifecycle {
        delete_after = rule.value.days
      }
      dynamic "copy_action" {
        for_each = local.copy_to
        content {
          destination_vault_arn = copy_action.value
          lifecycle {
            delete_after = rule.value.days
          }
        }
      }
    }
  }
}

resource "aws_backup_selection" "this" {
  name         = var.name
  plan_id      = aws_backup_plan.this.id
  iam_role_arn = aws_iam_role.this["backup"].arn
  resources    = [aws_db_instance.primary.arn, module.uploads["primary"].arn]
}

# Once a month AWS restores the last copy of the database on its own, in the recovery region, and says
# how long it took. It proves that the copy can be restored, not the rest of the procedure.
resource "aws_backup_restore_testing_plan" "this" {
  region                       = var.recovery_region
  name                         = replace(var.name, "-", "_")
  schedule_expression          = "cron(0 12 2 * ? *)"
  schedule_expression_timezone = "Etc/UTC"
  start_window_hours           = 1
  recovery_point_selection {
    algorithm             = "LATEST_WITHIN_WINDOW"
    include_vaults        = [aws_backup_vault.this["recovery"].arn]
    recovery_point_types  = ["SNAPSHOT"]
    selection_window_days = 7
  }
}

resource "aws_backup_restore_testing_selection" "database" {
  region                    = var.recovery_region
  name                      = "database"
  restore_testing_plan_name = aws_backup_restore_testing_plan.this.name
  protected_resource_type   = "RDS"
  protected_resource_arns   = [aws_db_instance.primary.arn]
  iam_role_arn              = aws_iam_role.this["backup"].arn
  validation_window_hours   = 1
  restore_metadata_overrides = {
    dbSubnetGroupName  = aws_db_subnet_group.this["recovery"].name
    publiclyAccessible = "false"
  }
}
