variable "name" { type = string }
variable "environment" { type = string }
variable "app_env" {
  description = "ENV setting inside the app (dev | staging | prod)."
  type        = string
}
variable "region" { type = string }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "tags" { type = map(string) }

variable "image" {
  description = "ECR repository URL (without tag)."
  type        = string
}
variable "image_tag" {
  description = "Image tag for the first task definitions. Later deploys register new revisions (deploy.sh)."
  type        = string
}

variable "config" {
  description = "Non-secret app settings (env vars), e.g. SUPABASE_URL, CORS_ORIGINS, LLM_PROVIDER."
  type        = map(string)
}
variable "bucket_name" { type = string }
variable "bucket_arn" { type = string }
variable "app_secret_arn" {
  description = "Secrets Manager secret with DATABASE_URL, REDIS_URL, REDIS_PASSWORD."
  type        = string
}
variable "llm_secret_arn" {
  description = "Secrets Manager secret with GEMINI_API_KEY, OPENAI_COMPATIBLE_API_KEY, SUPABASE_SERVICE_ROLE_KEY."
  type        = string
}

variable "cloudfront_price_class" {
  description = "PriceClass_100 (North America + Europe edges, cheapest), PriceClass_200 or PriceClass_All."
  type        = string
  default     = "PriceClass_100"
}

variable "log_retention_days" {
  type    = number
  default = 30
}

# Sizes are Fargate CPU units (1024 = 1 vCPU) and MiB.
variable "api_cpu" {
  type    = number
  default = 512
}
variable "api_memory" {
  type    = number
  default = 1024
}
variable "api_min" {
  type    = number
  default = 2
}
variable "api_max" {
  type    = number
  default = 10
}
variable "api_cpu_target" {
  type    = number
  default = 65
}

variable "worker_ingest_cpu" {
  type    = number
  default = 1024
}
variable "worker_ingest_memory" {
  type    = number
  default = 2048
}
variable "worker_ingest_min" {
  type    = number
  default = 1
}
variable "worker_ingest_max" {
  type    = number
  default = 10
}
variable "worker_ingest_backlog_per_task" {
  description = "Waiting files per ingest worker before another worker is added."
  type        = number
  default     = 5
}

variable "worker_llm_cpu" {
  type    = number
  default = 512
}
variable "worker_llm_memory" {
  description = "MiB. 2048 since LangGraph/LangChain: 4 job processes (-c 4) start near 1 GB before any document is loaded."
  type        = number
  default     = 2048
}
variable "worker_llm_min" {
  type    = number
  default = 1
}
variable "worker_llm_max" {
  type    = number
  default = 6
}
variable "worker_llm_backlog_per_task" {
  description = "Waiting analyses/comparisons per LLM worker before another worker is added."
  type        = number
  default     = 4
}
