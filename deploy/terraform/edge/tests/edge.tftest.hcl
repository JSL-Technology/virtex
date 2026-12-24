# What must stay true of the edge. Nothing is created: AWS is simulated.

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
}

override_data {
  target = data.terraform_remote_state.foundation
  values = {
    outputs = {
      origin_token = "a-word-only-cloudfront-knows"
      edge = {
        name                       = "virtex"
        domain                     = "app.example.do"
        origin_domain              = "origin.app.example.do"
        zone_id                    = "Z0123456789ABCDEFGHIJ"
        primary_region             = "us-east-1"
        recovery_region            = "us-east-2"
        cloudfront_certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/1"
        logs_bucket_arn            = "arn:aws:s3:::virtex-logs"
        log_retention_days         = 400
      }
    }
  }
}
override_data {
  target = data.terraform_remote_state.services["primary"]
  values = { outputs = { balancer = { dns_name = "primary.elb.example", zone_id = "Z1" } } }
}
override_data {
  target = data.terraform_remote_state.services["recovery"]
  values = { outputs = { balancer = { dns_name = "recovery.elb.example", zone_id = "Z2" } } }
}

variables {
  state = { bucket = "state", region = "us-east-2" }
}

run "the_name_follows_the_region_that_was_raised" {
  command = plan
  assert {
    condition     = aws_route53_health_check.recovery_not_ready.fqdn == "recovery.elb.example" && aws_route53_health_check.recovery_not_ready.invert_healthcheck
    error_message = "What is asked is whether the RECOVERY region is ready, inverted: a slow primary one must move nobody."
  }
  assert {
    condition     = one(aws_route53_record.origin["PRIMARY"].alias).name == "primary.elb.example" && one(aws_route53_record.origin["SECONDARY"].alias).name == "recovery.elb.example"
    error_message = "While the recovery region is not ready, the name leads to the primary one."
  }
  assert {
    condition     = aws_route53_record.origin["SECONDARY"].health_check_id == null
    error_message = "The recovery region is given without conditions once the first one is out."
  }
}

run "what_the_api_answers_is_never_kept" {
  command = plan
  assert {
    condition     = toset([for behavior in aws_cloudfront_distribution.this.ordered_cache_behavior : behavior.path_pattern]) == toset(["/api/*", "/socket.io/*", "/.well-known/*"])
    error_message = "The three paths of the API have a rule of their own."
  }
  assert {
    condition     = one(one(aws_cloudfront_distribution.this.origin).custom_origin_config).origin_protocol_policy == "https-only"
    error_message = "CloudFront reaches the region by HTTPS alone."
  }
}
