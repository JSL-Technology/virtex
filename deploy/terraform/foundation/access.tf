# What each part may do. All of it here and none in `services`: IAM is written from one region only, and
# raising the services in the other must not depend on it.

locals {
  uploads = { for place, bucket in module.uploads : place => bucket.arn }

  # The service that assumes each role. `api` and `execution` differ on purpose: what starts a task
  # reads its secrets, and the application only receives the ones it was given.
  assumed_by = {
    api                 = "ecs-tasks.amazonaws.com"
    execution           = "ecs-tasks.amazonaws.com"
    nothing             = "ecs-tasks.amazonaws.com" # the web, the engine and the migrations call nothing of AWS
    flow-logs           = "vpc-flow-logs.amazonaws.com"
    database-monitoring = "monitoring.rds.amazonaws.com"
    replication         = "s3.amazonaws.com"
    backup              = "backup.amazonaws.com"
  }

  # The services that say on whose behalf they assume it, so that another account cannot use it.
  says_its_account = ["ecs-tasks.amazonaws.com", "vpc-flow-logs.amazonaws.com", "monitoring.rds.amazonaws.com"]

  statements = {
    api = [
      { Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = [for arn in values(local.uploads) : "${arn}/*"] },
      # Without it, asking for a file that is not there is answered as forbidden.
      { Action = ["s3:ListBucket"], Resource = values(local.uploads) },
      { Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = values(local.data_keys) },
      # Both sides have to agree: this and the policy of the signing key (keys.tf).
      { Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = values(local.signing_keys) },
      # The metrics collector that runs beside it.
      { Action = ["aps:RemoteWrite"], Resource = ["arn:aws:aps:*:${local.account}:workspace/*"] },
    ]
    execution = [
      { Action = ["ecr:GetAuthorizationToken"], Resource = ["*"] },
      {
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = ["arn:aws:ecr:*:${local.account}:repository/${var.name}/*"]
      },
      { Action = ["secretsmanager:GetSecretValue"], Resource = flatten([for arns in values(local.secret_arns) : values(arns)]) },
      { Action = ["kms:Decrypt"], Resource = values(local.data_keys) },
      { Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = ["arn:aws:logs:*:${local.account}:log-group:/${var.name}/*"] },
    ]
    flow-logs = [{
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams", "logs:DescribeLogGroups"]
      Resource = ["arn:aws:logs:*:${local.account}:log-group:/${var.name}*"]
    }]
    replication = [
      { Action = ["s3:GetReplicationConfiguration", "s3:ListBucket"], Resource = values(local.uploads) },
      {
        Action = [
          "s3:GetObjectVersionForReplication", "s3:GetObjectVersionAcl", "s3:GetObjectVersionTagging",
          "s3:ReplicateObject", "s3:ReplicateDelete", "s3:ReplicateTags",
        ]
        Resource = [for arn in values(local.uploads) : "${arn}/*"]
      },
      { Action = ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey"], Resource = values(local.data_keys) },
    ]
  }

  managed = {
    database-monitoring = ["service-role/AmazonRDSEnhancedMonitoringRole"]
    backup = [
      "service-role/AWSBackupServiceRolePolicyForBackup", "service-role/AWSBackupServiceRolePolicyForRestores",
      "AWSBackupServiceRolePolicyForS3Backup", "AWSBackupServiceRolePolicyForS3Restore",
    ]
  }
}

resource "aws_iam_role" "this" {
  for_each = local.assumed_by
  name     = "${var.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [merge(
      { Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = each.value } },
      contains(local.says_its_account, each.value) ? { Condition = { StringEquals = { "aws:SourceAccount" = local.account } } } : {},
    )]
  })
}

resource "aws_iam_role_policy" "this" {
  for_each = local.statements
  name     = "what-it-needs"
  role     = aws_iam_role.this[each.key].name
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [for statement in each.value : merge(statement, { Effect = "Allow" })]
  })
}

resource "aws_iam_role_policy_attachment" "this" {
  for_each   = merge([for role, policies in local.managed : { for policy in policies : "${role}:${policy}" => { role = role, policy = policy } }]...)
  role       = aws_iam_role.this[each.value.role].name
  policy_arn = "arn:aws:iam::aws:policy/${each.value.policy}"
}
