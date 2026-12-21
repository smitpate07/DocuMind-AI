output "cluster_name" { value = aws_ecs_cluster.this.name }
output "service_names" { value = { for k, s in aws_ecs_service.this : k => s.name } }
output "task_families" { value = { for k, t in aws_ecs_task_definition.this : k => t.family } }
output "execution_role_arn" { value = aws_iam_role.execution.arn }
output "task_role_arn" { value = aws_iam_role.task.arn }
output "log_group" { value = aws_cloudwatch_log_group.app.name }
output "alb_dns_name" { value = aws_lb.api.dns_name } # internal: only resolvable inside the VPC
output "cloudfront_distribution_id" { value = aws_cloudfront_distribution.api.id }
output "api_url" {
  value = "https://${aws_cloudfront_distribution.api.domain_name}"
}
