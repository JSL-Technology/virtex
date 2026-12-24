# The tasks and the services that keep them running. In a region that does not serve there are task
# definitions, so that the migrations can run, and no service at all: nothing there can write.

locals {
  # Fargate waits 120 s at most between asking a task to end and ending it. The API uses 100 of them to
  # finish what it has in hand (apps/backend/api/src/app/shared/process/ending.ts).
  stop_timeout = 120

  api_origin = "http://127.0.0.1:3000/api/v1"

  tasks = {
    api = {
      image = var.images.api, role = local.foundation.api_role_arn
      # With the antivirus, which judges what people send to this replica.
      cpu  = var.api.cpu + var.antivirus.cpu, memory = var.api.memory + var.antivirus.memory
      port = 3000, environment = local.api_environment, secrets = local.api_secrets
      # Whether the process answers, not its database: restarting it because the database blinked would
      # turn an outage of one into an outage of both.
      health = ["CMD", "node", "-e", "fetch('${local.api_origin}/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
    }
    web = {
      image  = var.images.web, cpu = var.web.cpu, memory = var.web.memory, role = local.foundation.no_access_role_arn
      port   = 8080, environment = {}, secrets = {}
      health = ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/healthz"]
    }
    engine = {
      image = var.images.ai-engine, cpu = var.engine.cpu, memory = var.engine.memory, role = local.foundation.no_access_role_arn
      port  = null, environment = local.engine_environment, secrets = local.engine_secrets, health = null
    }
    migrate = {
      image = var.images.api-migrate, cpu = 1024, memory = 4096, role = local.foundation.no_access_role_arn
      port  = null, environment = local.migrate_environment, secrets = local.migrate_secrets, health = null
    }
  }
}

locals {
  # Judges every file people send, beside each replica of the API (docs/DEPLOYMENT.md §4d): there are as
  # many as replicas, and no file goes out to the network to be judged. Without it the API serves and
  # refuses files, so one that ends is started again and takes nobody with it.
  antivirus = {
    name                   = "antivirus"
    image                  = var.images.antivirus
    essential              = false
    restartPolicy          = { enabled = true, restartAttemptPeriod = 60 }
    readonlyRootFilesystem = true
    # Its own limit: a file made to take all the memory ends this container and not the API.
    cpu              = var.antivirus.cpu
    memory           = var.antivirus.memory
    environment      = []
    mountPoints      = [{ sourceVolume = "signatures", containerPath = "/var/lib/clamav" }, { sourceVolume = "antivirus-tmp", containerPath = "/tmp" }]
    healthCheck      = { command = ["CMD-SHELL", "echo PING | nc 127.0.0.1 3310 | grep -q PONG"], interval = 30, timeout = 10, retries = 3, startPeriod = 300 }
    logConfiguration = local.logs["api"]
  }
}

resource "aws_ecs_cluster" "this" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enhanced"
  }
}

resource "aws_cloudwatch_log_group" "this" {
  for_each          = local.tasks
  name              = "/${local.name}/${each.key}"
  retention_in_days = local.foundation.log_retention_days
  kms_key_id        = local.foundation.data_key_arn
}

resource "aws_ecs_task_definition" "this" {
  for_each                 = local.tasks
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = local.foundation.execution_role_arn
  task_role_arn            = each.value.role
  # The earlier ones stay, which is what a way back starts.
  skip_destroy = true

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  # The only places a container may write. Its image declares them as volumes, which is what gives them
  # to a user that is not root.
  dynamic "volume" {
    for_each = each.key == "api" ? ["tmp", "antivirus-tmp", "signatures"] : ["tmp"]
    content {
      name = volume.value
    }
  }

  container_definitions = jsonencode(concat([{
    name                   = each.key
    image                  = each.value.image
    essential              = true
    readonlyRootFilesystem = each.key != "migrate"
    # A task reads its secrets when it starts, so changing one has to start new ones.
    dockerLabels = { for group, version in local.foundation.secret_versions : "secrets.${group}" => tostring(version) }
    stopTimeout  = local.stop_timeout
    environment  = [for name, value in each.value.environment : { name = name, value = value }]
    secrets = [for name, from in each.value.secrets : {
      name      = name
      valueFrom = "${local.foundation.secret_arns[from[0]]}:${from[1]}::"
    }]
    portMappings     = [for port in each.value.port[*] : { containerPort = port, protocol = "tcp" }]
    mountPoints      = each.key == "migrate" ? [] : [{ sourceVolume = "tmp", containerPath = "/tmp" }]
    healthCheck      = each.value.health == null ? null : { command = each.value.health, interval = 30, timeout = 5, retries = 3, startPeriod = 90 }
    logConfiguration = local.logs[each.key]
    # The one named here ends after this one: a file sent while the task is leaving is still judged.
    dependsOn = each.key == "api" ? [{ containerName = local.antivirus.name, condition = "START" }] : []
  }], [for beside in [local.collector, local.antivirus] : beside if each.key == "api"]))

  lifecycle {
    precondition {
      condition     = local.connections <= local.foundation.database_connections
      error_message = "The replicas could ask for ${local.connections} connections and PostgreSQL has ${local.foundation.database_connections}. Lower api.max or api.pool_size, or raise database.max_connections in foundation."
    }
  }
}

locals {
  # Every replica at its limit, twice as many while a deployment replaces them, plus the engine, the
  # migrations and whoever has to go in to see what is wrong.
  connections = var.api.max * var.api.pool_size * 2 + 40

  logs = {
    for name in keys(local.tasks) : name => {
      logDriver = "awslogs"
      options = {
        awslogs-group         = "/${local.name}/${name}"
        awslogs-region        = var.region
        awslogs-stream-prefix = "task"
        # A log that cannot be delivered must not stop a sale.
        mode            = "non-blocking"
        max-buffer-size = "25m"
      }
    }
  }
}

# ── Services ─────────────────────────────────────────────────────────────────────────────────────

locals {
  services = { for name, one in {
    api    = { count = var.api.min, max = var.api.max, group = "api" }
    web    = { count = var.web.count, max = var.web.count * 3, group = "web" }
    engine = { count = var.engine.count, max = var.engine.count, group = "engine" }
  } : name => one if var.serving }
  balanced = { for name, one in local.services : name => one if name != "engine" }
}

resource "aws_ecs_service" "this" {
  for_each         = local.services
  name             = each.key
  cluster          = aws_ecs_cluster.this.id
  task_definition  = aws_ecs_task_definition.this[each.key].arn
  desired_count    = each.value.count
  launch_type      = "FARGATE"
  platform_version = "LATEST"
  propagate_tags   = "SERVICE"

  availability_zone_rebalancing = "ENABLED"

  # The new ones take over before the old ones leave, and a version that does not start undoes itself.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  health_check_grace_period_seconds = each.key == "engine" ? null : 120
  wait_for_steady_state             = true

  network_configuration {
    subnets          = local.foundation.private_subnet_ids
    security_groups  = [local.foundation.security_group_ids[each.value.group]]
    assign_public_ip = false
  }

  dynamic "load_balancer" {
    for_each = each.key == "engine" ? [] : [each.key]
    content {
      target_group_arn = aws_lb_target_group.this[load_balancer.value].arn
      container_name   = load_balancer.value
      container_port   = local.tasks[load_balancer.value].port
    }
  }

  depends_on = [aws_lb_listener_rule.this]
  lifecycle {
    # Set by the scaling below. A deployment must not send away the replicas a busy hour added.
    ignore_changes = [desired_count]
  }
}

resource "aws_appautoscaling_target" "this" {
  for_each           = local.balanced
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.this[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.count
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = local.balanced
  name               = "cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.this[each.key].service_namespace
  resource_id        = aws_appautoscaling_target.this[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.this[each.key].scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value       = 55
    scale_out_cooldown = 60
    scale_in_cooldown  = 300
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}
