# One region's network, in three layers: what faces the internet (balancer and NAT), what runs (tasks,
# with a way out and none in) and what stores (database and Redis, with neither).

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "cidr" { type = string }

variable "nat_per_zone" {
  description = "One way out per availability zone. With a single one, losing its zone leaves every task without the authority."
  type        = bool
}

variable "log_retention_days" { type = number }
variable "log_kms_key_arn" { type = string }
variable "flow_log_role_arn" { type = string }

data "aws_availability_zones" "this" {
  #checkov:skip=CKV_AWS_394:Only the first creation reads it; the subnets ignore what it says later
  region = var.region
  state  = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  # Named by their place and not by their zone, for the same reason the subnets ignore it below: a zone
  # that AWS adds or withdraws must not replace them, and the database with them.
  zones     = { for index in range(3) : tostring(index + 1) => index }
  nat_zones = { for name, index in local.zones : name => index if var.nat_per_zone || index == 0 }
}

resource "aws_vpc" "this" {
  region               = var.region
  cidr_block           = var.cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags                 = { Name = var.name }
}

# The group nothing uses, closed, so that whatever is left without one of its own reaches nobody.
resource "aws_default_security_group" "this" {
  region = var.region
  vpc_id = aws_vpc.this.id
}

resource "aws_flow_log" "this" {
  region          = var.region
  vpc_id          = aws_vpc.this.id
  traffic_type    = "ALL"
  iam_role_arn    = var.flow_log_role_arn
  log_destination = aws_cloudwatch_log_group.flow.arn
}

resource "aws_cloudwatch_log_group" "flow" {
  region            = var.region
  name              = "/${var.name}/network"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.log_kms_key_arn
}

# ── Subnets ──────────────────────────────────────────────────────────────────────────────────────

resource "aws_subnet" "public" {
  for_each          = local.zones
  region            = var.region
  vpc_id            = aws_vpc.this.id
  availability_zone = data.aws_availability_zones.this.names[each.value]
  cidr_block        = cidrsubnet(var.cidr, 4, each.value)
  tags              = { Name = "${var.name}-public-${each.key}" }

  lifecycle {
    ignore_changes = [availability_zone]
  }
}

resource "aws_subnet" "private" {
  for_each          = local.zones
  region            = var.region
  vpc_id            = aws_vpc.this.id
  availability_zone = data.aws_availability_zones.this.names[each.value]
  cidr_block        = cidrsubnet(var.cidr, 4, each.value + 4)
  tags              = { Name = "${var.name}-private-${each.key}" }

  lifecycle {
    ignore_changes = [availability_zone]
  }
}

resource "aws_subnet" "data" {
  for_each          = local.zones
  region            = var.region
  vpc_id            = aws_vpc.this.id
  availability_zone = data.aws_availability_zones.this.names[each.value]
  cidr_block        = cidrsubnet(var.cidr, 4, each.value + 8)
  tags              = { Name = "${var.name}-data-${each.key}" }

  lifecycle {
    ignore_changes = [availability_zone]
  }
}

# ── Routes ───────────────────────────────────────────────────────────────────────────────────────

resource "aws_internet_gateway" "this" {
  region = var.region
  vpc_id = aws_vpc.this.id
  tags   = { Name = var.name }
}

resource "aws_eip" "nat" {
  for_each = local.nat_zones
  region   = var.region
  domain   = "vpc"
  tags     = { Name = "${var.name}-nat-${each.key}" }
}

resource "aws_nat_gateway" "this" {
  for_each      = local.nat_zones
  region        = var.region
  allocation_id = aws_eip.nat[each.key].id
  subnet_id     = aws_subnet.public[each.key].id
  depends_on    = [aws_internet_gateway.this]
  tags          = { Name = "${var.name}-${each.key}" }
}

resource "aws_route_table" "public" {
  region = var.region
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-public" }
}

resource "aws_route" "public" {
  region                 = var.region
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  for_each       = local.zones
  region         = var.region
  subnet_id      = aws_subnet.public[each.key].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  for_each = local.zones
  region   = var.region
  vpc_id   = aws_vpc.this.id
  tags     = { Name = "${var.name}-private-${each.key}" }
}

resource "aws_route" "private" {
  for_each               = local.zones
  region                 = var.region
  route_table_id         = aws_route_table.private[each.key].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = try(aws_nat_gateway.this[each.key], one(values(aws_nat_gateway.this))).id
}

resource "aws_route_table_association" "private" {
  for_each       = local.zones
  region         = var.region
  subnet_id      = aws_subnet.private[each.key].id
  route_table_id = aws_route_table.private[each.key].id
}

# No route out: whoever got into the database could not send it anywhere.
resource "aws_route_table" "data" {
  region = var.region
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-data" }
}

resource "aws_route_table_association" "data" {
  for_each       = local.zones
  region         = var.region
  subnet_id      = aws_subnet.data[each.key].id
  route_table_id = aws_route_table.data.id
}

# Uploads and image layers go to S3 without crossing the NAT.
resource "aws_vpc_endpoint" "s3" {
  region          = var.region
  vpc_id          = aws_vpc.this.id
  service_name    = "com.amazonaws.${var.region}.s3"
  route_table_ids = [for table in aws_route_table.private : table.id]
  tags            = { Name = "${var.name}-s3" }
}

# ── Who may talk to whom ─────────────────────────────────────────────────────────────────────────

locals {
  groups = {
    balancer = "The balancer: CloudFront alone"
    probes   = "The balancer: Route 53 health checks alone"
    api      = "The API and the migrations"
    web      = "The ERP and the POS as static files"
    engine   = "The forecasting engine"
    database = "PostgreSQL"
    redis    = "Redis"
  }

  # Who, to whom, on which port. Everything else is closed.
  paths = {
    balancer-api    = ["balancer", "api", 3000]
    balancer-web    = ["balancer", "web", 8080]
    api-database    = ["api", "database", 5432]
    engine-database = ["engine", "database", 5432]
    api-redis       = ["api", "redis", 6379]
    engine-redis    = ["engine", "redis", 6379]
  }

  # The balancer takes a list of addresses that belong to AWS. They go in two groups because each entry
  # of a list counts against a group's 60 rules: CloudFront's takes 55 and Route 53's 25.
  callers = {
    balancer = "com.amazonaws.global.cloudfront.origin-facing"
    probes   = "com.amazonaws.${var.region}.route53-healthchecks"
  }

  # Any port for the API: the buyers' receptors in the DGII's directory and the customers' webhooks
  # listen where each one decided, besides the authority, the mail and the payment provider.
  outward = { api = [1, 65535], web = [443, 443], engine = [443, 443] }
}

data "aws_ec2_managed_prefix_list" "callers" {
  for_each = local.callers
  region   = var.region
  name     = each.value
}

resource "aws_security_group" "this" {
  #checkov:skip=CKV2_AWS_5:Those of what serves are used in the `services` stack
  for_each    = local.groups
  region      = var.region
  name        = "${var.name}-${each.key}"
  description = each.value
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${var.name}-${each.key}" }
}

resource "aws_vpc_security_group_ingress_rule" "callers" {
  for_each          = local.callers
  region            = var.region
  security_group_id = aws_security_group.this[each.key].id
  description       = each.value
  prefix_list_id    = data.aws_ec2_managed_prefix_list.callers[each.key].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "inside" {
  for_each                     = local.paths
  region                       = var.region
  security_group_id            = aws_security_group.this[each.value[0]].id
  referenced_security_group_id = aws_security_group.this[each.value[1]].id
  description                  = "To ${each.value[1]}"
  ip_protocol                  = "tcp"
  from_port                    = each.value[2]
  to_port                      = each.value[2]
}

resource "aws_vpc_security_group_ingress_rule" "inside" {
  for_each                     = local.paths
  region                       = var.region
  security_group_id            = aws_security_group.this[each.value[1]].id
  referenced_security_group_id = aws_security_group.this[each.value[0]].id
  description                  = "From ${each.value[0]}"
  ip_protocol                  = "tcp"
  from_port                    = each.value[2]
  to_port                      = each.value[2]
}

resource "aws_vpc_security_group_egress_rule" "outward" {
  for_each          = local.outward
  region            = var.region
  security_group_id = aws_security_group.this[each.key].id
  description       = "To the internet"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = each.value[0]
  to_port           = each.value[1]
}

output "vpc_id" { value = aws_vpc.this.id }
output "public_subnet_ids" { value = [for subnet in aws_subnet.public : subnet.id] }
output "private_subnet_ids" { value = [for subnet in aws_subnet.private : subnet.id] }
output "data_subnet_ids" { value = [for subnet in aws_subnet.data : subnet.id] }
output "security_group_ids" { value = { for name, group in aws_security_group.this : name => group.id } }
output "nat_addresses" { value = [for address in aws_eip.nat : address.public_ip] }
