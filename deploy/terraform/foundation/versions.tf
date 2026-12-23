# What outlives every deployment: keys, secrets, networks, the database, the files and their copies, in
# the two regions. Applied a few times a year.

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.75" }
    random = { source = "hashicorp/random", version = "~> 3.9" }
    tls    = { source = "hashicorp/tls", version = "~> 4.1" }
  }
  backend "s3" {
    key          = "foundation.tfstate"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = var.name, ManagedBy = "terraform", Stack = "foundation" }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account = data.aws_caller_identity.current.account_id
  # The two regions by the part they play. Everything that exists in both is written once over this.
  regions = { primary = var.region, recovery = var.recovery_region }
}
