# Who is told, and of what, about what this stack holds. `services` adds its own to the same topics.

resource "aws_sns_topic" "alerts" {
  for_each          = local.regions
  region            = each.value
  name              = "${var.name}-alerts"
  kms_master_key_id = local.data_keys[each.key]
}

resource "aws_sns_topic_policy" "alerts" {
  for_each = local.regions
  region   = each.value
  arn      = aws_sns_topic.alerts[each.key].arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "OnlyTheServicesOfThisAccount"
      Effect    = "Allow"
      Principal = { Service = ["cloudwatch.amazonaws.com", "events.amazonaws.com", "events.rds.amazonaws.com", "aps.amazonaws.com"] }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.alerts[each.key].arn
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    }]
  })
}

resource "aws_sns_topic_subscription" "alerts" {
  for_each  = { for pair in setproduct(keys(local.regions), var.alert_emails) : "${pair[0]}:${pair[1]}" => pair }
  region    = local.regions[each.value[0]]
  topic_arn = aws_sns_topic.alerts[each.value[0]].arn
  protocol  = "email"
  endpoint  = each.value[1]
}

locals {
  primary_database  = { DBInstanceIdentifier = aws_db_instance.primary.identifier }
  recovery_database = { DBInstanceIdentifier = aws_db_instance.recovery.identifier }

  alarms = {
    database-cpu = {
      place = "primary", namespace = "AWS/RDS", metric = "CPUUtilization", dimensions = local.primary_database
      over  = 80, minutes = 15, says = "PostgreSQL pasa del 80 % de CPU desde hace 15 minutos"
    }
    database-connections = {
      place = "primary", namespace = "AWS/RDS", metric = "DatabaseConnections", dimensions = local.primary_database
      over  = floor(var.database.max_connections * 0.8), minutes = 5, says = "PostgreSQL usa más del 80 % de sus conexiones"
    }
    database-storage = {
      place = "primary", namespace = "AWS/RDS", metric = "FreeStorageSpace", dimensions = local.primary_database
      under = var.database.storage_gb * 0.1 * 1024 * 1024 * 1024, minutes = 5, says = "A PostgreSQL le queda menos del 10 % del disco con el que empezó"
    }
    database-memory = {
      place = "primary", namespace = "AWS/RDS", metric = "FreeableMemory", dimensions = local.primary_database
      under = 256 * 1024 * 1024, minutes = 15, says = "A PostgreSQL le queda muy poca memoria"
    }
    # The RPO of losing the region: what the replica has not received would be lost.
    replica-lag = {
      place = "recovery", namespace = "AWS/RDS", metric = "ReplicaLag", dimensions = local.recovery_database
      over  = 240, minutes = 5, missing = "breaching", says = "La réplica de la otra región va más de 4 minutos atrás, o no informa: el RPO de 5 minutos no se cumpliría"
    }
    files-behind = {
      place      = "primary", namespace = "AWS/S3", metric = "ReplicationLatency"
      dimensions = { SourceBucket = module.uploads["primary"].name, DestinationBucket = module.uploads["recovery"].name, RuleId = "to-recovery" }, statistic = "Maximum"
      over       = 900, minutes = 15, says = "Los archivos tardan más de 15 minutos en llegar a la otra región"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  region              = local.regions[each.value.place]
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.says
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = lookup(each.value, "statistic", "Average")
  comparison_operator = contains(keys(each.value), "over") ? "GreaterThanThreshold" : "LessThanThreshold"
  threshold           = lookup(each.value, "over", lookup(each.value, "under", 0))
  period              = each.value.minutes >= 60 ? 3600 : 60
  evaluation_periods  = each.value.minutes >= 60 ? 1 : each.value.minutes
  treat_missing_data  = lookup(each.value, "missing", "notBreaching")
  alarm_actions       = [aws_sns_topic.alerts[each.value.place].arn]
  ok_actions          = [aws_sns_topic.alerts[each.value.place].arn]
}

# What RDS itself announces: a change of zone, a failure, a disk that fills up.
resource "aws_db_event_subscription" "this" {
  for_each         = local.regions
  region           = each.value
  name             = "${var.name}-database"
  sns_topic        = aws_sns_topic.alerts[each.key].arn
  source_type      = "db-instance"
  source_ids       = [each.key == "primary" ? aws_db_instance.primary.identifier : aws_db_instance.recovery.identifier]
  event_categories = ["availability", "failover", "failure", "low storage", "maintenance", "notification", "read replica", "recovery"]
}

# The copies, in the words AWS Backup announces them with.
locals {
  copy_events = {
    copy-failed           = { place = "primary", type = "Backup Job State Change", detail = { state = ["FAILED", "ABORTED", "EXPIRED"] } }
    copy-elsewhere-failed = { place = "primary", type = "Copy Job State Change", detail = { state = ["FAILED"] } }
    # The monthly restore AWS runs by itself (backup.tf).
    restore-failed = { place = "recovery", type = "Restore Job State Change", detail = { status = ["FAILED", "ABORTED"] } }
  }
}

resource "aws_cloudwatch_event_rule" "copies" {
  for_each      = local.copy_events
  region        = local.regions[each.value.place]
  name          = "${var.name}-${each.key}"
  description   = "${each.value.type}: it did not end well"
  event_pattern = jsonencode({ source = ["aws.backup"], "detail-type" = [each.value.type], detail = each.value.detail })
}

resource "aws_cloudwatch_event_target" "copies" {
  for_each = local.copy_events
  region   = local.regions[each.value.place]
  rule     = aws_cloudwatch_event_rule.copies[each.key].name
  arn      = aws_sns_topic.alerts[each.value.place].arn
}
