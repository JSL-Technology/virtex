# The files people upload, in both regions. Each one copies to the other, so that what is uploaded while
# the recovery region serves is in the primary one when it comes back.

locals {
  bucket_prefix = "${var.name}-${local.account}"
}

module "logs" {
  source          = "../modules/bucket"
  for_each        = local.regions
  name            = "${local.bucket_prefix}-logs-${each.value}"
  region          = each.value
  noncurrent_days = 7
  expiration_days = var.log_retention_days
  policy_statements = [
    {
      Sid       = "LoadBalancer"
      Effect    = "Allow"
      Principal = { Service = "logdelivery.elasticloadbalancing.amazonaws.com" }
      Action    = "s3:PutObject"
      Resource  = "arn:aws:s3:::${local.bucket_prefix}-logs-${each.value}/balancer/AWSLogs/${local.account}/*"
      Condition = { ArnLike = { "aws:SourceArn" = "arn:aws:elasticloadbalancing:${each.value}:${local.account}:loadbalancer/*" } }
    },
    {
      Sid       = "S3"
      Effect    = "Allow"
      Principal = { Service = "logging.s3.amazonaws.com" }
      Action    = "s3:PutObject"
      Resource  = "arn:aws:s3:::${local.bucket_prefix}-logs-${each.value}/s3/*"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    },
    {
      Sid       = "CloudFront"
      Effect    = "Allow"
      Principal = { Service = "delivery.logs.amazonaws.com" }
      Action    = "s3:PutObject"
      Resource  = "arn:aws:s3:::${local.bucket_prefix}-logs-${each.value}/cloudfront/*"
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account, "s3:x-amz-acl" = "bucket-owner-full-control" }
        ArnLike      = { "aws:SourceArn" = "arn:aws:logs:us-east-1:${local.account}:delivery-source:*" }
      }
    },
  ]
}

module "uploads" {
  source            = "../modules/bucket"
  for_each          = local.regions
  name              = "${local.bucket_prefix}-uploads-${each.value}"
  region            = each.value
  kms_key_arn       = local.data_keys[each.key]
  noncurrent_days   = 365
  access_log_bucket = module.logs[each.key].name
}

resource "aws_s3_bucket_replication_configuration" "uploads" {
  for_each   = { primary = "recovery", recovery = "primary" }
  region     = local.regions[each.key]
  bucket     = module.uploads[each.key].versioned
  role       = aws_iam_role.this["replication"].arn
  depends_on = [module.uploads]

  rule {
    id     = "to-${each.value}"
    status = "Enabled"
    filter {}
    delete_marker_replication {
      status = "Enabled"
    }
    source_selection_criteria {
      sse_kms_encrypted_objects {
        status = "Enabled"
      }
      replica_modifications {
        status = "Enabled"
      }
    }
    destination {
      bucket = module.uploads[each.value].arn
      encryption_configuration {
        replica_kms_key_id = local.data_keys[each.value]
      }
      # Within 15 minutes, and measured: an alarm says when it is not.
      metrics {
        status = "Enabled"
        event_threshold {
          minutes = 15
        }
      }
      replication_time {
        status = "Enabled"
        time {
          minutes = 15
        }
      }
    }
  }
}

# The images, kept here and in the recovery region: raising a replica, or the other region, must not
# depend on the registry where they were published.
resource "aws_ecr_repository" "this" {
  for_each             = toset(["api", "api-migrate", "web", "ai-engine", "antivirus"])
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = local.data_keys["primary"]
  }
}

resource "aws_ecr_replication_configuration" "this" {
  replication_configuration {
    rule {
      destination {
        region      = var.recovery_region
        registry_id = local.account
      }
      repository_filter {
        filter      = "${var.name}/"
        filter_type = "PREFIX_MATCH"
      }
    }
  }
}
