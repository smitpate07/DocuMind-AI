# Managed data services. The app only needs a Postgres URL (with pgvector), a Redis URL and an S3 API,
# so each of these maps 1:1 to Cloud SQL / Memorystore / GCS or Azure equivalents.

data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.name}-documents-${data.aws_caller_identity.current.account_id}"
}

# ------------------------------------------------------------------------------------------ Postgres
resource "random_password" "db" {
  length  = 32
  special = false
}

resource "aws_security_group" "db" {
  name_prefix = "${var.name}-db-"
  vpc_id      = var.vpc_id
  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  tags = var.tags
  lifecycle { create_before_destroy = true }
}

resource "aws_db_instance" "postgres" {
  identifier                   = var.name
  engine                       = "postgres"
  engine_version               = var.postgres_version # pgvector ships with RDS PostgreSQL
  instance_class               = var.db_instance_class
  allocated_storage            = var.db_storage_gb
  max_allocated_storage        = var.db_storage_gb * 5
  storage_type                 = "gp3"
  storage_encrypted            = true
  db_name                      = "documind"
  username                     = "documind"
  password                     = random_password.db.result
  db_subnet_group_name         = var.database_subnet_group
  vpc_security_group_ids       = [aws_security_group.db.id]
  multi_az                     = var.db_multi_az
  backup_retention_period      = var.db_backup_retention_days
  deletion_protection          = var.deletion_protection
  skip_final_snapshot          = !var.deletion_protection
  final_snapshot_identifier    = var.deletion_protection ? "${var.name}-final" : null
  performance_insights_enabled = true
  auto_minor_version_upgrade   = true
  apply_immediately            = !var.deletion_protection
  tags                         = var.tags
}

# --------------------------------------------------------------------------------------------- Redis
# Encrypts users' own AI keys inside background job messages (keys are never stored).
resource "random_password" "job_key" {
  length  = 48
  special = false
}

resource "random_password" "redis" {
  length  = 40
  special = false
}

resource "aws_security_group" "redis" {
  name_prefix = "${var.name}-redis-"
  vpc_id      = var.vpc_id
  ingress {
    from_port   = 6379
    to_port     = 6379
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
  tags = var.tags
  lifecycle { create_before_destroy = true }
}

resource "aws_elasticache_subnet_group" "redis" {
  name       = "${var.name}-redis"
  subnet_ids = var.private_subnet_ids
}

# Cluster mode disabled: Celery's Redis transport needs a single keyspace.
resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = var.name
  description                = "DocuMind Celery broker, cache and rate limits"
  engine                     = var.redis_engine
  engine_version             = var.redis_engine_version
  node_type                  = var.redis_node_type
  num_cache_clusters         = var.redis_replicas + 1
  automatic_failover_enabled = var.redis_replicas > 0
  multi_az_enabled           = var.redis_replicas > 0
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.redis.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = random_password.redis.result
  apply_immediately          = true
  snapshot_retention_limit   = 0 # memory only: job messages (with encrypted user keys) never go to snapshots
  tags                       = var.tags
}

# ------------------------------------------------------------------------------------------------ S3
resource "aws_s3_bucket" "documents" {
  bucket        = local.bucket_name
  force_destroy = !var.deletion_protection
  tags          = var.tags
}

resource "aws_s3_bucket_public_access_block" "documents" {
  bucket                  = aws_s3_bucket.documents.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_versioning" "documents" {
  bucket = aws_s3_bucket.documents.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_lifecycle_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule {
    id     = "cleanup"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 2 }
    noncurrent_version_expiration { noncurrent_days = 30 } # deleted documents are purged after 30 days
  }
  # Analysis-only uploads: the app deletes them after 7 days (ANALYSIS_UPLOAD_RETENTION_HOURS) when the user
  # is next active; this rule removes them even if the user never comes back.
  rule {
    id     = "analysis-uploads"
    status = "Enabled"
    filter { prefix = "analysis/" }
    expiration { days = 8 }
    noncurrent_version_expiration { noncurrent_days = 1 }
  }
}

resource "aws_s3_bucket_policy" "tls_only" {
  bucket = aws_s3_bucket.documents.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.documents.arn, "${aws_s3_bucket.documents.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
  depends_on = [aws_s3_bucket_public_access_block.documents]
}

# ------------------------------------------------------------------------------------------- Secrets
resource "aws_secretsmanager_secret" "app" {
  name                    = "documind/${var.environment}/app"
  recovery_window_in_days = var.deletion_protection ? 30 : 0
  tags                    = var.tags
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL   = "postgresql+psycopg://documind:${random_password.db.result}@${aws_db_instance.postgres.address}:5432/documind?sslmode=require"
    REDIS_URL      = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379/0?ssl_cert_reqs=required"
    REDIS_PASSWORD = random_password.redis.result
    JOB_KEY_SECRET = random_password.job_key.result
  })
}

# Model API keys and the Supabase secret key (processing trace) are set by you (console/CLI),
# never stored in Terraform state.
resource "aws_secretsmanager_secret" "llm" {
  name                    = "documind/${var.environment}/llm"
  recovery_window_in_days = var.deletion_protection ? 30 : 0
  tags                    = var.tags
}

resource "aws_secretsmanager_secret_version" "llm" {
  secret_id     = aws_secretsmanager_secret.llm.id
  secret_string = jsonencode({ GEMINI_API_KEY = "", OPENAI_COMPATIBLE_API_KEY = "", SUPABASE_SERVICE_ROLE_KEY = "" })
  lifecycle { ignore_changes = [secret_string] }
}

# -------------------------------------------------------------------------------------------- Inputs
variable "name" { type = string }
variable "environment" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "database_subnet_group" { type = string }
variable "postgres_version" { type = string }
variable "db_instance_class" { type = string }
variable "db_storage_gb" { type = number }
variable "db_multi_az" { type = bool }
variable "db_backup_retention_days" { type = number }
variable "redis_engine" { type = string }
variable "redis_engine_version" { type = string }
variable "redis_node_type" { type = string }
variable "redis_replicas" { type = number }
variable "deletion_protection" { type = bool }
variable "tags" { type = map(string) }

output "bucket_name" { value = aws_s3_bucket.documents.bucket }
output "bucket_arn" { value = aws_s3_bucket.documents.arn }
output "db_address" { value = aws_db_instance.postgres.address }
output "redis_address" { value = "${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379" }
output "secret_arns" { value = [aws_secretsmanager_secret.app.arn, aws_secretsmanager_secret.llm.arn] }
output "secret_names" { value = [aws_secretsmanager_secret.app.name, aws_secretsmanager_secret.llm.name] }
