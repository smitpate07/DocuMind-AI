output "region" { value = var.region }
output "cluster_name" { value = module.ecs.cluster_name }
output "ecr_repository_url" { value = aws_ecr_repository.backend.repository_url }
output "api_url" {
  description = "Set this as VITE_DOCUMIND_API_URL in Lovable."
  value       = module.ecs.api_url
}
output "alb_dns_name" { value = module.ecs.alb_dns_name }
output "cloudfront_distribution_id" { value = module.ecs.cloudfront_distribution_id }
output "service_names" { value = module.ecs.service_names }
output "log_group" { value = module.ecs.log_group }
output "github_deploy_role_arn" { value = module.iam.github_role_arn }
output "llm_secret_name" {
  description = "Put GEMINI_API_KEY and SUPABASE_SERVICE_ROLE_KEY into this secret."
  value       = module.data.secret_names[1]
}
