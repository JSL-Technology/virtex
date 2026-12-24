# What must stay true of the services of a region. Nothing is created: AWS is simulated.

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_ephemeral "aws_secretsmanager_secret_version" {
    defaults = { secret_string = "{\"REDIS_PASSWORD\":\"simulated-simulated\"}" }
  }
}

override_data {
  target = data.terraform_remote_state.foundation
  values = {
    outputs = {
      origin_token = "a-word-only-cloudfront-knows"
      regions = { for region in ["us-east-1", "us-east-2"] : region => {
        name                 = "virtex"
        domain               = "app.example.do"
        vpc_id               = "vpc-1"
        public_subnet_ids    = ["subnet-1", "subnet-2", "subnet-3"]
        private_subnet_ids   = ["subnet-4", "subnet-5", "subnet-6"]
        data_subnet_ids      = ["subnet-7", "subnet-8", "subnet-9"]
        security_group_ids   = { for name in ["balancer", "probes", "api", "web", "engine", "database", "redis"] : name => "sg-${name}" }
        data_key_arn         = "arn:aws:kms:${region}:123456789012:key/mrk-1"
        signing_key_arn      = "arn:aws:kms:${region}:123456789012:key/mrk-2"
        secret_arns          = { for name in ["encryption", "sessions", "database", "platform", "provided"] : name => "arn:aws:secretsmanager:${region}:123456789012:secret:virtex/${name}-AbCdEf" }
        uploads_bucket       = "virtex-uploads-${region}"
        logs_bucket          = "virtex-logs-${region}"
        alerts_topic_arn     = "arn:aws:sns:${region}:123456789012:virtex-alerts"
        certificate_arn      = "arn:aws:acm:${region}:123456789012:certificate/1"
        database_host        = "database.${region}.example"
        database_name        = "virtex"
        database_owner       = "virtex_owner"
        database_connections = 400
        execution_role_arn   = "arn:aws:iam::123456789012:role/virtex-execution"
        api_role_arn         = "arn:aws:iam::123456789012:role/virtex-api"
        no_access_role_arn   = "arn:aws:iam::123456789012:role/virtex-nothing"
        registry             = "123456789012.dkr.ecr.${region}.amazonaws.com/virtex"
        log_retention_days   = 400
        secret_versions      = { sessions = 1, database = 1, platform = 1 }
      } }
    }
  }
}

override_resource {
  target          = aws_elasticache_replication_group.this
  override_during = plan
  values          = { id = "virtex", primary_endpoint_address = "redis.example" }
}
override_resource {
  target          = aws_prometheus_workspace.this
  override_during = plan
  values          = { prometheus_endpoint = "https://aps-workspaces.us-east-1.amazonaws.com/workspaces/ws-1/" }
}
override_resource {
  target          = aws_ecs_cluster.this
  override_during = plan
  values          = { id = "arn:aws:ecs:us-east-1:123456789012:cluster/virtex" }
}
override_resource {
  target          = aws_lb_target_group.this
  override_during = plan
  values          = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/virtex/1", arn_suffix = "targetgroup/virtex/1" }
}

variables {
  region  = "us-east-1"
  serving = true
  state   = { bucket = "state", region = "us-east-2" }
  images = {
    api         = "registry.example/api@sha256:0000000000000000000000000000000000000000000000000000000000000001"
    api-migrate = "registry.example/api-migrate@sha256:0000000000000000000000000000000000000000000000000000000000000002"
    web         = "registry.example/web@sha256:0000000000000000000000000000000000000000000000000000000000000003"
    ai-engine   = "registry.example/ai-engine@sha256:0000000000000000000000000000000000000000000000000000000000000004"
    antivirus   = "registry.example/antivirus@sha256:0000000000000000000000000000000000000000000000000000000000000005"
  }
  mail                 = { host = "smtp.example.do", from_address = "no-reply@example.do", from_name = "Virtex" }
  stripe_prices        = { starter = "price_1", pro = "price_2", enterprise = "price_3" }
  signing_trust_bundle = "../certificates/rds-us-east-1.pem"
}

run "the_region_that_serves" {
  command = plan
  assert {
    condition     = toset(keys(aws_ecs_service.this)) == toset(["api", "web", "engine"]) && aws_ecs_service.this["api"].desired_count == 2
    error_message = "The API with two replicas, the web and the engine."
  }
  assert {
    condition = alltrue([for name, service in aws_ecs_service.this :
    one(service.deployment_circuit_breaker).rollback && service.deployment_minimum_healthy_percent == 100 && !one(service.network_configuration).assign_public_ip])
    error_message = "A deployment takes nobody away before the new ones answer, undoes itself, and no task has a public address."
  }
  assert {
    condition = alltrue(flatten([for name, task in aws_ecs_task_definition.this : [for container in jsondecode(task.container_definitions) :
    can(regex("@sha256:", container.image)) && (container.readonlyRootFilesystem || name == "migrate")]]))
    error_message = "Every container runs exactly the image it was given and writes only to its temporary directory."
  }
  assert {
    condition = alltrue(flatten([for task in aws_ecs_task_definition.this : [for container in jsondecode(task.container_definitions) :
    [for variable in container.environment : !can(regex("(PASSWORD|SECRET|_TOKEN$|PRIVATE_KEY|SALT)", variable.name))]]]))
    error_message = "A secret goes by reference to Secrets Manager, never written in the task."
  }
  assert {
    condition     = one([for one in jsondecode(aws_ecs_task_definition.this["api"].container_definitions) : one.stopTimeout if one.name == "api"]) == 120
    error_message = "The API needs the time to finish what it has in hand before it is ended."
  }
  assert {
    condition = alltrue([for one in jsondecode(aws_ecs_task_definition.this["api"].container_definitions) :
    !one.essential && one.restartPolicy.enabled && one.memory >= 3072 if one.name == "antivirus"]) && contains([for one in jsondecode(aws_ecs_task_definition.this["api"].container_definitions) : one.name], "antivirus")
    error_message = "Each replica of the API judges the files it is sent, and does not end when its antivirus does."
  }
}

run "whoever_must_know_is_told" {
  command = plan
  assert {
    condition     = toset([for one in aws_prometheus_rule_group_namespace.this : one.name]) == toset(["fiscal", "upload-scanning"])
    error_message = "Every file of rules in deploy/monitoring is in force."
  }
}

run "the_region_that_waits" {
  command = plan
  variables {
    region  = "us-east-2"
    serving = false
  }
  assert {
    condition     = length(aws_ecs_service.this) == 0 && length(aws_appautoscaling_target.this) == 0
    error_message = "Nothing may run where the database is a replica."
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.this) == 0 && length(aws_prometheus_rule_group_namespace.this) == 0
    error_message = "And nobody is told that nothing runs there."
  }
  assert {
    condition     = length(aws_ecs_task_definition.this) == 4 && aws_elasticache_replication_group.this.multi_az_enabled
    error_message = "What takes long to create is already there."
  }
}

run "nobody_enters_but_through_cloudfront" {
  command = plan
  assert {
    condition     = one(aws_lb_listener.https.default_action).type == "fixed-response"
    error_message = "What matches no rule gets no answer."
  }
  assert {
    condition     = toset([for name, rule in local.rules : name if rule.any_caller]) == toset(["metrics", "ready"]) && local.rules.metrics.to == null
    error_message = "Without the word of CloudFront, only the check of Route 53. The metrics, to nobody."
  }
  assert {
    condition     = local.rules.metrics.priority < local.rules.api.priority
    error_message = "The metrics are refused before the rule of the API takes them."
  }
}

run "an_image_by_its_tag_is_refused" {
  command = plan
  variables {
    images = { api = "registry.example/api:1.0.0", api-migrate = "x", web = "x", ai-engine = "x", antivirus = "x" }
  }
  expect_failures = [var.images]
}

run "more_replicas_than_the_database_admits_are_refused" {
  command = plan
  variables {
    api = { max = 20 }
  }
  expect_failures = [aws_ecs_task_definition.this]
}

run "a_single_replica_is_refused" {
  command = plan
  variables {
    api = { min = 1 }
  }
  expect_failures = [var.api]
}
