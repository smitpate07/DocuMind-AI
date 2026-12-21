data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name = "documind-${var.environment}"
  azs  = slice(data.aws_availability_zones.available.names, 0, var.az_count)
  tags = { Project = "documind", Environment = var.environment, ManagedBy = "terraform" }
}

module "network" {
  source             = "../../modules/network"
  name               = local.name
  cidr               = var.vpc_cidr
  azs                = local.azs
  single_nat_gateway = !var.deletion_protection
  tags               = local.tags
}

module "data" {
  source                   = "../../modules/data"
  name                     = local.name
  environment              = var.environment
  vpc_id                   = module.network.vpc_id
  vpc_cidr                 = module.network.vpc_cidr
  private_subnet_ids       = module.network.private_subnet_ids
  database_subnet_group    = module.network.database_subnet_group
  postgres_version         = var.postgres_version
  db_instance_class        = var.db_instance_class
  db_storage_gb            = var.db_storage_gb
  db_multi_az              = var.db_multi_az
  db_backup_retention_days = var.db_backup_retention_days
  redis_engine             = var.redis_engine
  redis_engine_version     = var.redis_engine_version
  redis_node_type          = var.redis_node_type
  redis_replicas           = var.redis_replicas
  deletion_protection      = var.deletion_protection
  tags                     = local.tags
}

resource "aws_ecr_repository" "backend" {
  name                 = "documind-backend"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = !var.deletion_protection
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "AES256" }
}

resource "aws_ecr_lifecycle_policy" "backend" {
  repository = aws_ecr_repository.backend.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep the last 30 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
      action       = { type = "expire" }
    }]
  })
}

data "aws_caller_identity" "current" {}

module "ecs" {
  source             = "../../modules/ecs"
  name               = local.name
  environment        = var.environment
  app_env            = var.environment == "prod" ? "prod" : "dev"
  region             = var.region
  vpc_id             = module.network.vpc_id
  private_subnet_ids = module.network.private_subnet_ids
  image              = aws_ecr_repository.backend.repository_url
  image_tag          = var.image_tag
  bucket_name        = module.data.bucket_name
  bucket_arn         = module.data.bucket_arn
  app_secret_arn     = module.data.secret_arns[0]
  llm_secret_arn     = module.data.secret_arns[1]
  config = merge({
    AUTH_MODE          = "jwt"
    SUPABASE_URL       = var.supabase_url
    CORS_ORIGINS       = jsonencode(var.cors_origins)
    LLM_PROVIDER       = "gemini"
    LLM_MODEL          = "gemini-2.5-flash"
    EMBEDDING_PROVIDER = "gemini"
    EMBEDDING_MODEL    = "gemini-embedding-001"
  }, var.extra_config)
  tags = local.tags
}

module "iam" {
  source                   = "../../modules/iam"
  name                     = local.name
  environment              = var.environment
  region                   = var.region
  account_id               = data.aws_caller_identity.current.account_id
  cluster_name             = module.ecs.cluster_name
  ecr_repository_arn       = aws_ecr_repository.backend.arn
  execution_role_arn       = module.ecs.execution_role_arn
  task_role_arn            = module.ecs.task_role_arn
  log_group                = module.ecs.log_group
  github_repository        = var.github_repository
  github_oidc_provider_arn = var.github_oidc_provider_arn
  tags                     = local.tags
}
