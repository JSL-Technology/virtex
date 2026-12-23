# A private, versioned and encrypted bucket. Nobody reaches it without TLS.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
}

variable "name" { type = string }
variable "region" { type = string }

variable "kms_key_arn" {
  description = "The key that encrypts it. Null for the keys S3 manages, the only ones the load balancer's logs admit."
  type        = string
  default     = null
}

variable "noncurrent_days" {
  description = "How long a replaced or deleted version is kept."
  type        = number
}

variable "expiration_days" {
  description = "When a current object is deleted. Null keeps it."
  type        = number
  default     = null
}

variable "access_log_bucket" {
  description = "Where the requests to this bucket are recorded."
  type        = string
  default     = null
}

variable "policy_statements" {
  description = "Statements added to the bucket's policy."
  type        = any
  default     = []
}

resource "aws_s3_bucket" "this" {
  #checkov:skip=CKV2_AWS_62:Nothing here acts on a new object; the product writes its own audit of each file
  #checkov:skip=CKV_AWS_144:The uploads replicate both ways (foundation/storage.tf, tested in foundation/tests); logs and state stay where they are
  region = var.region
  bucket = var.name

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "this" {
  region = var.region
  bucket = aws_s3_bucket.this.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_ownership_controls" "this" {
  region = var.region
  bucket = aws_s3_bucket.this.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  region                  = var.region
  bucket                  = aws_s3_bucket.this.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  region = var.region
  bucket = aws_s3_bucket.this.id
  rule {
    bucket_key_enabled = var.kms_key_arn != null
    apply_server_side_encryption_by_default {
      sse_algorithm     = var.kms_key_arn == null ? "AES256" : "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  region     = var.region
  bucket     = aws_s3_bucket.this.id
  depends_on = [aws_s3_bucket_versioning.this]

  rule {
    id     = "retention"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = var.noncurrent_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
    dynamic "expiration" {
      for_each = var.expiration_days[*]
      content {
        days = expiration.value
      }
    }
  }
}

resource "aws_s3_bucket_logging" "this" {
  count         = var.access_log_bucket == null ? 0 : 1
  region        = var.region
  bucket        = aws_s3_bucket.this.id
  target_bucket = var.access_log_bucket
  target_prefix = "s3/${var.name}/"
}

resource "aws_s3_bucket_policy" "this" {
  region     = var.region
  bucket     = aws_s3_bucket.this.id
  depends_on = [aws_s3_bucket_public_access_block.this]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([{
      Sid       = "OnlyOverTls"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = ["arn:aws:s3:::${var.name}", "arn:aws:s3:::${var.name}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }], var.policy_statements)
  })
}

output "name" {
  description = "Known before the bucket exists, which is what lets others decide on it."
  value       = var.name
  depends_on  = [aws_s3_bucket.this]
}
output "arn" { value = aws_s3_bucket.this.arn }
output "versioned" {
  description = "The same bucket, for what needs its versioning on first (replication)."
  value       = aws_s3_bucket_versioning.this.bucket
}
