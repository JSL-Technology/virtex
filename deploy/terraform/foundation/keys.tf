# Two keys, each the same in both regions (multi-region): what one encrypts, the other opens.
#
#   data     the database, the files, the secrets and the logs
#   signing  wraps the key of each customer's signing certificate. Only the API may use it, and only for
#            that; whoever administers the account can change that rule, which is recorded, but not open
#            a certificate without changing it.

locals {
  account_root = "arn:aws:iam::${local.account}:root"

  data_key_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "TheAccountDecidesWithItsOwnPolicies"
        Effect    = "Allow"
        Principal = { AWS = local.account_root }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "Logs"
        Effect    = "Allow"
        Principal = { Service = [for region in values(local.regions) : "logs.${region}.amazonaws.com"] }
        Action    = ["kms:Encrypt", "kms:Decrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:DescribeKey"]
        Resource  = "*"
        Condition = { ArnLike = { "kms:EncryptionContext:aws:logs:arn" = "arn:aws:logs:*:${local.account}:*" } }
      },
      {
        Sid       = "AlarmsToTheTopic"
        Effect    = "Allow"
        Principal = { Service = ["cloudwatch.amazonaws.com", "events.amazonaws.com", "events.rds.amazonaws.com", "aps.amazonaws.com"] }
        Action    = ["kms:Decrypt", "kms:GenerateDataKey*"]
        Resource  = "*"
        Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
      },
    ]
  })

  signing_key_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AdministeredByTheAccountButNotUsed"
        Effect    = "Allow"
        Principal = { AWS = local.account_root }
        Action = [
          "kms:Describe*", "kms:Get*", "kms:List*", "kms:PutKeyPolicy", "kms:Enable*", "kms:Disable*", "kms:Update*",
          "kms:TagResource", "kms:UntagResource", "kms:ReplicateKey", "kms:CreateKey", "kms:RotateKeyOnDemand",
          "kms:ScheduleKeyDeletion", "kms:CancelKeyDeletion",
        ]
        Resource = "*"
      },
      {
        Sid       = "TheApiWrapsAndOpensSigningMaterial"
        Effect    = "Allow"
        Principal = { AWS = aws_iam_role.this["api"].arn }
        Action    = ["kms:GenerateDataKey", "kms:Decrypt"]
        Resource  = "*"
        Condition = { StringEquals = { "kms:EncryptionContext:purpose" = "signing-material-at-rest" } }
      },
    ]
  })
}

resource "aws_kms_key" "data" {
  description             = "${var.name}: data at rest"
  multi_region            = true
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = local.data_key_policy
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_replica_key" "data" {
  region                  = var.recovery_region
  description             = "${var.name}: data at rest (recovery)"
  primary_key_arn         = aws_kms_key.data.arn
  deletion_window_in_days = 30
  policy                  = local.data_key_policy
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_key" "signing" {
  description             = "${var.name}: signing certificates"
  multi_region            = true
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = local.signing_key_policy
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_replica_key" "signing" {
  region                  = var.recovery_region
  description             = "${var.name}: signing certificates (recovery)"
  primary_key_arn         = aws_kms_key.signing.arn
  deletion_window_in_days = 30
  policy                  = local.signing_key_policy
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "data" {
  for_each      = local.regions
  region        = each.value
  name          = "alias/${var.name}-data"
  target_key_id = local.data_keys[each.key]
}

resource "aws_kms_alias" "signing" {
  for_each      = local.regions
  region        = each.value
  name          = "alias/${var.name}-signing"
  target_key_id = local.signing_keys[each.key]
}

locals {
  data_keys    = { primary = aws_kms_key.data.arn, recovery = aws_kms_replica_key.data.arn }
  signing_keys = { primary = aws_kms_key.signing.arn, recovery = aws_kms_replica_key.signing.arn }
}
