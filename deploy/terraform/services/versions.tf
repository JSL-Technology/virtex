# What serves customers in ONE region: balancer, API, web, engine, Redis and their alarms. It is applied
# once per region, each with its own state, and again at every deployment.
#
#   primary    serving = true
#   recovery   serving = false: the balancer and Redis wait, and nothing runs. The day the primary region
#              is lost, `serving = true` starts everything here and the names follow (edge/main.tf).

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
  backend "s3" {
    # The key is given for each region: `services-<region>.tfstate` (README.md).
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = local.name, ManagedBy = "terraform", Stack = "services" }
  }
}

data "aws_caller_identity" "current" {}

data "terraform_remote_state" "foundation" {
  backend = "s3"
  config = {
    bucket = var.state.bucket
    region = var.state.region
    key    = "foundation.tfstate"
  }
}

locals {
  account    = data.aws_caller_identity.current.account_id
  foundation = data.terraform_remote_state.foundation.outputs.regions[var.region]
  name       = local.foundation.name
  domain     = local.foundation.domain
}
