module "network" {
  source             = "../modules/network"
  for_each           = local.regions
  name               = var.name
  region             = each.value
  cidr               = var.cidrs[each.key]
  nat_per_zone       = each.key == "primary"
  log_retention_days = var.log_retention_days
  log_kms_key_arn    = local.data_keys[each.key]
  flow_log_role_arn  = aws_iam_role.this["flow-logs"].arn
}

# The certificates the balancers and CloudFront present. All of them here, because validating one needs
# the control plane of Route 53, which may not be there the day the recovery region is needed.
# CloudFront only takes its own from us-east-1.
locals {
  origin_domain       = "origin.${var.domain}"
  certificate_regions = toset(concat(values(local.regions), ["us-east-1"]))
}

resource "aws_acm_certificate" "this" {
  for_each                  = local.certificate_regions
  region                    = each.value
  domain_name               = var.domain
  subject_alternative_names = [local.origin_domain]
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

# One record per name serves the certificates of every region.
resource "aws_route53_record" "certificate" {
  for_each        = toset([var.domain, local.origin_domain])
  zone_id         = var.zone_id
  allow_overwrite = true
  ttl             = 300
  name            = local.validation[each.key].resource_record_name
  type            = local.validation[each.key].resource_record_type
  records         = [local.validation[each.key].resource_record_value]
}

locals {
  validation = { for option in aws_acm_certificate.this[var.region].domain_validation_options : option.domain_name => option }
}

resource "aws_acm_certificate_validation" "this" {
  for_each                = local.certificate_regions
  region                  = each.value
  certificate_arn         = aws_acm_certificate.this[each.key].arn
  validation_record_fqdns = [for record in aws_route53_record.certificate : record.fqdn]
}
