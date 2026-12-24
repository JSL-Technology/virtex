# One name for the two regions. CloudFront and its firewall in front; behind, `origin.<domain>` leads to
# the region that serves.
#
# Which one that is, nobody decides here. Route 53 asks the RECOVERY region whether it is ready, and while
# it is not (which is always, until someone raises it) the name leads to the primary one. The moment
# it is, the name follows. So:
#
#   - It does not depend on being able to change anything in AWS that day, only on what already runs.
#   - A slow answer or a failed deployment in the primary region moves nobody to a database that is a
#     replica: only a person raises the other one.
#   - Never both: with the recovery region ready, the primary one gets no visit even if it comes back.

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
  backend "s3" {
    key          = "edge.tfstate"
    use_lockfile = true
    encrypt      = true
  }
}

# Everything of CloudFront is ruled from here, wherever the services are.
provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = { Project = local.edge.name, ManagedBy = "terraform", Stack = "edge" }
  }
}

variable "state" {
  description = "Where the state of the other stacks is: the output `backend` of `bootstrap`."
  type        = object({ bucket = string, region = string })
}

variable "requests_per_address" {
  description = "How many requests one address may make in 5 minutes. A shop is one address, with all its tills behind."
  type        = number
  default     = 6000
}

variable "price_class" {
  description = "PriceClass_100 leaves out the edges nearest to the Caribbean and South America."
  type        = string
  default     = "PriceClass_All"
}

data "aws_caller_identity" "current" {}

data "terraform_remote_state" "foundation" {
  backend = "s3"
  config  = { bucket = var.state.bucket, region = var.state.region, key = "foundation.tfstate" }
}

data "terraform_remote_state" "services" {
  for_each = toset(["primary", "recovery"])
  backend  = "s3"
  config = {
    bucket = var.state.bucket
    region = var.state.region
    key    = "services-${data.terraform_remote_state.foundation.outputs.edge["${each.key}_region"]}.tfstate"
  }
}

locals {
  edge      = data.terraform_remote_state.foundation.outputs.edge
  balancers = { for place, state in data.terraform_remote_state.services : place => state.outputs.balancer }
}

# ── Which region ─────────────────────────────────────────────────────────────────────────────────

resource "aws_route53_health_check" "recovery_not_ready" {
  reference_name    = "recovery-not-ready"
  type              = "HTTPS"
  fqdn              = local.balancers["recovery"].dns_name
  port              = 443
  enable_sni        = true
  resource_path     = "/api/v1/health/ready"
  request_interval  = 30
  failure_threshold = 3
  # Healthy while the recovery region does NOT answer.
  invert_healthcheck = true
  tags               = { Name = "${local.edge.name}: the recovery region is not serving" }
}

resource "aws_route53_record" "origin" {
  for_each       = { PRIMARY = "primary", SECONDARY = "recovery" }
  zone_id        = local.edge.zone_id
  name           = local.edge.origin_domain
  type           = "A"
  set_identifier = each.value
  # Only the primary one is asked about. If its check fails, the other is given without conditions.
  health_check_id = each.key == "PRIMARY" ? aws_route53_health_check.recovery_not_ready.id : null
  failover_routing_policy {
    type = each.key
  }
  alias {
    name                   = local.balancers[each.value].dns_name
    zone_id                = local.balancers[each.value].zone_id
    evaluate_target_health = false
  }
}

# ── CloudFront ───────────────────────────────────────────────────────────────────────────────────

data "aws_cloudfront_cache_policy" "this" {
  for_each = toset(["CachingOptimized", "CachingDisabled"])
  name     = "Managed-${each.key}"
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewer"
}

locals {
  # What the API answers, never kept at the edge: it is different for each person.
  dynamic_paths = ["/api/*", "/socket.io/*", "/.well-known/*"]
}

resource "aws_cloudfront_distribution" "this" {
  #checkov:skip=CKV2_AWS_32:The security headers are those of nginx and of the API, which know what each answer is (apps/core/client-web/deploy/security-headers.conf)
  #checkov:skip=CKV2_AWS_47:The rules against Log4j are in edge/firewall.tf, in a list the scanner does not follow
  #checkov:skip=CKV_AWS_305:nginx answers `/` with the application
  #checkov:skip=CKV_AWS_310:The region is changed by name (`origin`, above): with an origin group CloudFront would send a sale to a region whose database is a replica
  #checkov:skip=CKV_AWS_374:Companies invoice from wherever their people are, and the authority and the buyers' receptors call from anywhere
  #checkov:skip=CKV_AWS_86:It has them, by the current mechanism (`aws_cloudwatch_log_delivery`, below)
  enabled         = true
  comment         = local.edge.name
  aliases         = [local.edge.domain]
  is_ipv6_enabled = true
  http_version    = "http2and3"
  price_class     = var.price_class
  web_acl_id      = aws_wafv2_web_acl.this.arn

  origin {
    origin_id   = "serving-region"
    domain_name = local.edge.origin_domain
    custom_header {
      name  = "X-Origin-Token"
      value = data.terraform_remote_state.foundation.outputs.origin_token
    }
    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "https-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 60
      origin_keepalive_timeout = 60
    }
  }

  # The ERP and the POS. Their pages say `no-cache` and their bundles, whose name changes with their
  # content, a year.
  default_cache_behavior {
    target_origin_id         = "serving-region"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.this["CachingOptimized"].id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
  }

  dynamic "ordered_cache_behavior" {
    for_each = local.dynamic_paths
    content {
      path_pattern             = ordered_cache_behavior.value
      target_origin_id         = "serving-region"
      viewer_protocol_policy   = "https-only"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = true
      cache_policy_id          = data.aws_cloudfront_cache_policy.this["CachingDisabled"].id
      origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
    }
  }

  viewer_certificate {
    acm_certificate_arn      = local.edge.cloudfront_certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
}

resource "aws_route53_record" "domain" {
  for_each = toset(["A", "AAAA"])
  zone_id  = local.edge.zone_id
  name     = local.edge.domain
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

# Who asked for what, without the query, the cookies nor the referrer, which carry people's data.
resource "aws_cloudwatch_log_delivery_source" "this" {
  name         = "${local.edge.name}-cloudfront"
  log_type     = "ACCESS_LOGS"
  resource_arn = aws_cloudfront_distribution.this.arn
}

resource "aws_cloudwatch_log_delivery_destination" "this" {
  name          = "${local.edge.name}-cloudfront"
  output_format = "json"
  delivery_destination_configuration {
    destination_resource_arn = "${local.edge.logs_bucket_arn}/cloudfront"
  }
}

resource "aws_cloudwatch_log_delivery" "this" {
  delivery_source_name     = aws_cloudwatch_log_delivery_source.this.name
  delivery_destination_arn = aws_cloudwatch_log_delivery_destination.this.arn
  record_fields = [
    "date", "time", "x-edge-location", "c-ip", "cs-method", "cs(Host)", "cs-uri-stem", "sc-status", "cs(User-Agent)",
    "x-edge-result-type", "x-edge-request-id", "sc-bytes", "cs-bytes", "time-taken", "ssl-protocol", "cs-protocol-version",
  ]
}
