# Two kinds of alarm: the ones of the platform, here, and the ones of the business (what the DGII has not
# received), which are the rules of deploy/monitoring over the metrics of the API.

locals {
  balancer = { LoadBalancer = aws_lb.this.arn_suffix }
  api      = { ClusterName = aws_ecs_cluster.this.name, ServiceName = "api" }
  redis_nodes = { for index in [1, 2] : "redis-memory-${index}" => {
    namespace  = "AWS/ElastiCache", metric = "DatabaseMemoryUsagePercentage", statistic = "Maximum"
    dimensions = { CacheClusterId = format("%s-%03d", aws_elasticache_replication_group.this.id, index) }
    over       = 75, minutes = 10, says = "Redis pasa del 75 % de su memoria. No descarta claves: al llenarse, rechaza escrituras"
  } }

  # Where nothing runs there is nothing to miss.
  alarms = { for name, alarm in merge(local.redis_nodes, {
    api-replicas = {
      namespace = "ECS/ContainerInsights", metric = "RunningTaskCount", dimensions = local.api, statistic = "Minimum"
      under     = var.api.min, minutes = 5, missing = "breaching", says = "Hay menos réplicas de la API que el mínimo"
    }
    api-memory = {
      namespace = "AWS/ECS", metric = "MemoryUtilization", dimensions = local.api, statistic = "Maximum"
      over      = 85, minutes = 10, says = "Una réplica de la API pasa del 85 % de su memoria"
    }
    api-at-its-limit = {
      namespace = "ECS/ContainerInsights", metric = "RunningTaskCount", dimensions = local.api, statistic = "Maximum"
      over      = var.api.max - 1, minutes = 15, says = "La API lleva 15 minutos en su número máximo de réplicas"
    }
    errors = {
      namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", dimensions = local.balancer, statistic = "Sum"
      over      = 10, minutes = 5, says = "La API responde con errores: más de 10 por minuto"
    }
    nobody-answers = {
      namespace = "AWS/ApplicationELB", metric = "HTTPCode_ELB_5XX_Count", dimensions = local.balancer, statistic = "Sum"
      over      = 10, minutes = 5, says = "El balanceador no encuentra quien responda"
    }
    slow = {
      namespace  = "AWS/ApplicationELB", metric = "TargetResponseTime", extended = "p95"
      dimensions = merge(local.balancer, { TargetGroup = aws_lb_target_group.this["api"].arn_suffix })
      over       = 2, minutes = 10, says = "El 5 % de las peticiones tarda más de 2 segundos"
    }
    database-busy = {
      namespace = local.name, metric = "DatabaseBusy", dimensions = {}, statistic = "Sum"
      over      = 5, minutes = 5, says = "Peticiones rechazadas porque no quedaban conexiones a PostgreSQL"
    }
  }) : name => alarm if var.serving }
}

resource "aws_cloudwatch_log_metric_filter" "database_busy" {
  name           = "database-busy"
  log_group_name = aws_cloudwatch_log_group.this["api"].name
  pattern        = "{ $.event = \"database_busy\" }"
  metric_transformation {
    namespace = local.name
    name      = "DatabaseBusy"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.says
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = lookup(each.value, "extended", null) == null ? lookup(each.value, "statistic", null) : null
  extended_statistic  = lookup(each.value, "extended", null)
  comparison_operator = contains(keys(each.value), "over") ? "GreaterThanThreshold" : "LessThanThreshold"
  threshold           = lookup(each.value, "over", lookup(each.value, "under", 0))
  period              = 60
  evaluation_periods  = each.value.minutes
  treat_missing_data  = lookup(each.value, "missing", "notBreaching")
  alarm_actions       = [local.foundation.alerts_topic_arn]
  ok_actions          = [local.foundation.alerts_topic_arn]
}

# ── The metrics of the API ───────────────────────────────────────────────────────────────────────

resource "aws_prometheus_workspace" "this" {
  alias       = local.name
  kms_key_arn = local.foundation.data_key_arn
}

resource "aws_prometheus_rule_group_namespace" "this" {
  # Every file of rules there is. Not in the region that waits: a rule there says that nobody measures,
  # which is true and not a fault.
  for_each     = var.serving ? fileset("${path.module}/../../monitoring", "*-alerts.yml") : []
  name         = trimsuffix(each.key, "-alerts.yml")
  workspace_id = aws_prometheus_workspace.this.id
  data         = file("${path.module}/../../monitoring/${each.key}")
}

resource "aws_prometheus_alert_manager_definition" "this" {
  workspace_id = aws_prometheus_workspace.this.id
  definition = yamlencode({
    alertmanager_config = yamlencode({
      route = { receiver = "alerts", group_by = ["alertname", "country"], group_wait = "30s", group_interval = "5m", repeat_interval = "4h" }
      receivers = [{
        name = "alerts"
        sns_configs = [{
          topic_arn     = local.foundation.alerts_topic_arn
          sigv4         = { region = var.region }
          send_resolved = true
        }]
      }]
    })
  })
}

locals {
  # Beside each replica of the API, asks it for its metrics and sends them on. Each replica signs its
  # own, by the task it is: without it two of them would write over each other.
  collector = {
    name                   = "metrics"
    image                  = var.metrics_collector_image
    essential              = false
    readonlyRootFilesystem = true
    environment = [{
      name = "AOT_CONFIG_CONTENT"
      value = yamlencode({
        receivers = { prometheus = { config = { scrape_configs = [{
          job_name        = "virtex-api"
          scrape_interval = "60s"
          metrics_path    = "/api/v1/metrics"
          authorization   = { credentials = "$${env:METRICS_TOKEN}" }
          static_configs  = [{ targets = ["127.0.0.1:3000"] }]
        }] } } }
        processors = { resource_detection = { detectors = ["ecs"] } }
        exporters = { prometheus_remote_write = {
          endpoint                 = "${aws_prometheus_workspace.this.prometheus_endpoint}api/v1/remote_write"
          auth                     = { authenticator = "sigv4auth" }
          resource_constant_labels = { included = ["aws.ecs.task.arn"] }
        } }
        extensions = { sigv4auth = { region = var.region, service = "aps" } }
        service = {
          extensions = ["sigv4auth"]
          pipelines = { metrics = {
            receivers  = ["prometheus"]
            processors = ["resource_detection"]
            exporters  = ["prometheus_remote_write"]
          } }
        }
      })
    }]
    secrets          = [{ name = "METRICS_TOKEN", valueFrom = "${local.foundation.secret_arns["platform"]}:METRICS_TOKEN::" }]
    logConfiguration = local.logs["api"]
  }
}
