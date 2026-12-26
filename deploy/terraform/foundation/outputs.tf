# What `services` needs of each region, and `edge` of both.
output "regions" {
  value = {
    for place, region in local.regions : region => {
      place                = place
      vpc_id               = module.network[place].vpc_id
      public_subnet_ids    = module.network[place].public_subnet_ids
      private_subnet_ids   = module.network[place].private_subnet_ids
      data_subnet_ids      = module.network[place].data_subnet_ids
      security_group_ids   = module.network[place].security_group_ids
      nat_addresses        = module.network[place].nat_addresses
      data_key_arn         = local.data_keys[place]
      signing_key_arn      = local.signing_keys[place]
      secret_arns          = local.secret_arns[place]
      uploads_bucket       = module.uploads[place].name
      logs_bucket          = module.logs[place].name
      alerts_topic_arn     = aws_sns_topic.alerts[place].arn
      certificate_arn      = aws_acm_certificate_validation.this[region].certificate_arn
      database_host        = place == "primary" ? aws_db_instance.primary.address : aws_db_instance.recovery.address
      database_name        = aws_db_instance.primary.db_name
      database_owner       = aws_db_instance.primary.username
      database_connections = var.database.max_connections
      execution_role_arn   = aws_iam_role.this["execution"].arn
      api_role_arn         = aws_iam_role.this["api"].arn
      no_access_role_arn   = aws_iam_role.this["nothing"].arn
      name                 = var.name
      domain               = var.domain
      registry             = "${local.account}.dkr.ecr.${region}.amazonaws.com/${var.name}"
      log_retention_days   = var.log_retention_days
      secret_versions      = var.secret_versions
    }
  }
}

output "edge" {
  value = {
    name                       = var.name
    domain                     = var.domain
    origin_domain              = local.origin_domain
    zone_id                    = var.zone_id
    primary_region             = var.region
    recovery_region            = var.recovery_region
    cloudfront_certificate_arn = aws_acm_certificate_validation.this["us-east-1"].certificate_arn
    logs_bucket_arn            = module.logs["primary"].arn
    log_retention_days         = var.log_retention_days
  }
}

output "origin_token" {
  description = "What CloudFront tells the balancers. See secrets.tf."
  value       = random_password.origin.result
  sensitive   = true
}

output "registry" {
  description = "Where the images of each version are copied before deploying it."
  value       = "${local.account}.dkr.ecr.${var.region}.amazonaws.com/${var.name}"
}
