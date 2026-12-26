output "balancer" {
  value = { dns_name = aws_lb.this.dns_name, zone_id = aws_lb.this.zone_id }
}

output "serving" {
  value = var.serving
}

output "migrate" {
  description = "Command that runs the migrations of the version and then gives the roles their passwords (npm run db:deploy), before applying the services. Add `--overrides` to run another command of the same image (README.md)."
  value = join(" ", [
    "aws ecs run-task --region ${var.region} --cluster ${aws_ecs_cluster.this.name} --launch-type FARGATE",
    "--task-definition ${aws_ecs_task_definition.this["migrate"].family}",
    "--network-configuration 'awsvpcConfiguration={subnets=[${join(",", local.foundation.private_subnet_ids)}],securityGroups=[${local.foundation.security_group_ids["api"]}],assignPublicIp=DISABLED}'",
  ])
}
