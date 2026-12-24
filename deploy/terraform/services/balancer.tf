# What the internet reaches, through CloudFront alone: the network admits only its addresses, and the
# rules, only the distribution that knows the word.

resource "aws_lb" "this" {
  #checkov:skip=CKV2_AWS_28:The firewall is in CloudFront (edge/firewall.tf), and nothing reaches this but through it
  name                       = local.name
  load_balancer_type         = "application"
  internal                   = false
  subnets                    = local.foundation.public_subnet_ids
  security_groups            = [local.foundation.security_group_ids["balancer"], local.foundation.security_group_ids["probes"]]
  drop_invalid_header_fields = true
  enable_deletion_protection = true
  # CloudFront waits up to 60 s for an answer; a socket is pinged every 25.
  idle_timeout = 120

  access_logs {
    bucket  = local.foundation.logs_bucket
    prefix  = "balancer"
    enabled = true
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = local.foundation.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
}

resource "aws_lb_target_group" "this" {
  #checkov:skip=CKV_AWS_378:The balancer ends the encryption; from it to the tasks the traffic does not leave the private network, and only it may enter
  for_each    = { api = "/api/v1/health/live", web = "/healthz" }
  name        = "${local.name}-${each.key}"
  vpc_id      = local.foundation.vpc_id
  target_type = "ip"
  protocol    = "HTTP"
  port        = local.tasks[each.key].port
  # A replica that leaves gets no more requests from here on; the ones it has, it finishes.
  deregistration_delay = 30

  health_check {
    path                = each.value
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
    matcher             = "200"
  }

  # A browser that cannot open a WebSocket asks again and again, and every time to the same replica.
  stickiness {
    enabled = each.key == "api"
    type    = "lb_cookie"
  }
}

locals {
  rules = {
    # Telemetry of the whole deployment. The collector asks for it from beside the API, never from here.
    metrics = { priority = 10, paths = ["/api/v1/metrics", "/api/v1/metrics/*"], to = null, any_caller = true }
    # For Route 53, which does not come through CloudFront. It only says whether this region serves.
    ready = { priority = 20, paths = ["/api/v1/health/ready"], to = "api", any_caller = true }
    api   = { priority = 30, paths = ["/api/*", "/socket.io/*", "/.well-known/*"], to = "api", any_caller = false }
    web   = { priority = 40, paths = ["/*"], to = "web", any_caller = false }
  }
}

resource "aws_lb_listener_rule" "this" {
  for_each     = local.rules
  listener_arn = aws_lb_listener.https.arn
  priority     = each.value.priority

  dynamic "action" {
    for_each = each.value.to[*]
    content {
      type             = "forward"
      target_group_arn = aws_lb_target_group.this[action.value].arn
    }
  }
  dynamic "action" {
    for_each = each.value.to == null ? [1] : []
    content {
      type = "fixed-response"
      fixed_response {
        content_type = "text/plain"
        status_code  = "404"
      }
    }
  }

  condition {
    path_pattern {
      values = each.value.paths
    }
  }
  dynamic "condition" {
    for_each = each.value.any_caller ? [] : [1]
    content {
      http_header {
        http_header_name = "X-Origin-Token"
        values           = [data.terraform_remote_state.foundation.outputs.origin_token]
      }
    }
  }
}
