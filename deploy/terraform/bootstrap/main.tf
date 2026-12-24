# The bucket that holds the state of the other stacks. It lives in the RECOVERY region: the day the
# primary one is lost, the state is what is needed to raise the services in the other.
#
# Applied once, by hand, with its own state kept locally until `terraform init -migrate-state` moves
# it to the bucket it created (README.md).

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
}

variable "bucket" {
  description = "Name of the bucket, unique in all of AWS."
  type        = string
}

variable "region" {
  description = "The recovery region."
  type        = string
  default     = "us-east-2"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "virtex", ManagedBy = "terraform", Stack = "bootstrap" }
  }
}

data "aws_caller_identity" "current" {}

resource "aws_kms_key" "state" {
  description             = "Terraform state"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TheAccountDecidesWithItsOwnPolicies"
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
      Action    = "kms:*"
      Resource  = "*"
    }]
  })

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "state" {
  name          = "alias/virtex-terraform-state"
  target_key_id = aws_kms_key.state.key_id
}

module "state" {
  source          = "../modules/bucket"
  name            = var.bucket
  region          = var.region
  kms_key_arn     = aws_kms_key.state.arn
  noncurrent_days = 365
}

output "backend" {
  description = "For the `-backend-config` file of the other stacks."
  value = {
    bucket     = module.state.name
    region     = var.region
    kms_key_id = aws_kms_key.state.arn
  }
}
