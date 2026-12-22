variable "region" {
  type    = string
  default = "us-east-2"
}

variable "environment" {
  type    = string
  default = "dev"
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "az_count" {
  type    = number
  default = 2
}

variable "postgres_version" {
  type    = string
  default = "16"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_storage_gb" {
  type    = number
  default = 20
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_backup_retention_days" {
  description = "Days of automatic RDS backups (0-35). The AWS Free plan only allows a short period: use 1 there."
  type        = number
  default     = 7
}

variable "redis_engine" {
  description = "valkey (cheaper, Redis-compatible) or redis"
  type        = string
  default     = "valkey"
}

variable "redis_engine_version" {
  type    = string
  default = "8.0"
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.small"
}

variable "redis_replicas" {
  type    = number
  default = 0
}

variable "deletion_protection" {
  description = "true for prod: protects RDS, keeps final snapshot, keeps S3 objects on destroy."
  type        = bool
  default     = false
}

variable "github_repository" {
  description = "Repo part of the GitHub OIDC sub claim allowed to deploy, e.g. owner@<owner_id>/repo@<repo_id> (GitHub adds IDs to the claim). null disables the deploy role."
  type        = string
  default     = null
}

variable "github_oidc_provider_arn" {
  description = "Existing token.actions.githubusercontent.com OIDC provider ARN (one per AWS account)."
  type        = string
  default     = null
}

variable "image_tag" {
  description = "Image tag for the first deploy. Later deploys roll out new images with deploy.sh (make ship)."
  type        = string
  default     = "initial"
}

variable "supabase_url" {
  description = "Your Supabase project URL (verifies sign-ins)."
  type        = string
}

variable "cors_origins" {
  description = "Website origins allowed to call the API, e.g. your Lovable URL."
  type        = list(string)
}

variable "extra_config" {
  description = "Extra non-secret app settings (env vars) merged over the defaults."
  type        = map(string)
  default     = {}
}
