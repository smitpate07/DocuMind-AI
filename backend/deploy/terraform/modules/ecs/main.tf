# DocuMind on ECS Fargate: one image, three always-on services (API, ingest worker, LLM worker) and a one-off
# migration task. Public traffic: CloudFront (HTTPS on its own *.cloudfront.net name, no domain needed) ->
# private Application Load Balancer (reached through a CloudFront VPC origin, so it has no public address). Workers
# scale on Redis queue backlog (published to CloudWatch by the workers), the API on CPU.
#
# Task definitions are created here with an initial image tag; deployments register new revisions with the
# new image (backend/deploy/ecs/deploy.sh), so Terraform ignores later task-definition changes on services.

locals {
  base_environment = merge(var.config, {
    ENV                 = var.app_env
    STORAGE_BACKEND     = "s3"
    STORAGE_BUCKET      = var.bucket_name
    STORAGE_REGION      = var.region
    METRICS_ENVIRONMENT = var.environment
  })

  # Secret env vars: each value is one JSON key of a Secrets Manager secret.
  secrets = concat(
    [for key in ["DATABASE_URL", "REDIS_URL", "REDIS_PASSWORD", "JOB_KEY_SECRET"] : { name = key, valueFrom = "${var.app_secret_arn}:${key}::" }],
    [for key in ["GEMINI_API_KEY", "OPENAI_COMPATIBLE_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"] : { name = key, valueFrom = "${var.llm_secret_arn}:${key}::" }],
  )

  roles = {
    api = {
      cpu          = var.api_cpu
      memory       = var.api_memory
      stop_timeout = 30
      metrics      = false
      command      = ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header", "--timeout-graceful-shutdown", "25"]
    }
    worker-ingest = {
      cpu          = var.worker_ingest_cpu
      memory       = var.worker_ingest_memory
      stop_timeout = 120 # Fargate maximum: lets Celery finish the current task on scale-in
      metrics      = true
      command      = ["celery", "-A", "app.worker.celery_app", "worker", "-Q", "ingest", "-c", "2", "-n", "ingest@%h", "--loglevel", "INFO", "--without-mingle", "--without-gossip"]
    }
    worker-llm = {
      cpu          = var.worker_llm_cpu
      memory       = var.worker_llm_memory
      stop_timeout = 120
      metrics      = true
      command      = ["celery", "-A", "app.worker.celery_app", "worker", "-Q", "llm", "-c", "4", "-n", "llm@%h", "--loglevel", "INFO", "--without-mingle", "--without-gossip"]
    }
    migrate = {
      cpu          = 256
      memory       = 512
      stop_timeout = 30
      metrics      = false
      command      = ["alembic", "upgrade", "head"]
    }
  }

  services = {
    api           = { min = var.api_min, max = var.api_max }
    worker-ingest = { min = var.worker_ingest_min, max = var.worker_ingest_max }
    worker-llm    = { min = var.worker_llm_min, max = var.worker_llm_max }
  }

  worker_queues = {
    worker-ingest = { queue = "ingest", backlog_per_task = var.worker_ingest_backlog_per_task }
    worker-llm    = { queue = "llm", backlog_per_task = var.worker_llm_backlog_per_task }
  }
}

# ------------------------------------------------------------------------------------------------ Cluster
resource "aws_ecs_cluster" "this" {
  name = var.name
  setting {
    name  = "containerInsights"
    value = "enabled" # also provides RunningTaskCount for backlog-per-task scaling
  }
  tags = var.tags
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/${var.name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

# ---------------------------------------------------------------------------------------------------- IAM
data "aws_iam_policy_document" "ecs_tasks_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Used by ECS itself: pull the image, write logs, read the secrets into env vars.
resource "aws_iam_role" "execution" {
  name               = "${var.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
  tags               = var.tags
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["secretsmanager:GetSecretValue"]
      Resource = ["${var.app_secret_arn}*", "${var.llm_secret_arn}*"]
    }]
  })
}

# Used by the app code: S3 files, queue metrics, ECS Exec (unused while the root filesystem is read-only).
resource "aws_iam_role" "task" {
  name               = "${var.name}-ecs-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
  tags               = var.tags
}

resource "aws_iam_role_policy" "task" {
  role = aws_iam_role.task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:ListBucket"], Resource = var.bucket_arn },
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "${var.bucket_arn}/*" },
      {
        Effect    = "Allow"
        Action    = ["cloudwatch:PutMetricData"]
        Resource  = "*"
        Condition = { StringEquals = { "cloudwatch:namespace" = "DocuMind/Queues" } }
      },
      {
        Effect   = "Allow"
        Action   = ["ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel", "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"]
        Resource = "*"
      },
    ]
  })
}

# ------------------------------------------------------------------------------------------------ Network
# AWS-managed list of the addresses CloudFront uses to reach origins (VPC origins included).
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name_prefix = "${var.name}-alb-"
  vpc_id      = var.vpc_id
  ingress {
    description     = "CloudFront only"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = var.tags
  lifecycle { create_before_destroy = true }
}

resource "aws_security_group" "app" {
  name_prefix = "${var.name}-app-"
  vpc_id      = var.vpc_id
  ingress {
    description     = "API traffic from the load balancer only"
    from_port       = 8000
    to_port         = 8000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = var.tags
  lifecycle { create_before_destroy = true }
}

# ---------------------------------------------------------------------------------------- Load balancer
resource "aws_lb" "api" {
  name                       = substr("${var.name}-api", 0, 32)
  load_balancer_type         = "application"
  internal                   = true # only CloudFront reaches it, through the VPC origin
  subnets                    = var.private_subnet_ids
  security_groups            = [aws_security_group.alb.id]
  idle_timeout               = 120 # chat answers stream as Server-Sent Events
  drop_invalid_header_fields = true
  tags                       = var.tags
}

resource "aws_lb_target_group" "api" {
  name                 = substr("${var.name}-api", 0, 32)
  port                 = 8000
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = var.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/readyz"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
  tags = var.tags
}

# CloudFront terminates HTTPS and talks plain HTTP to the ALB inside the VPC (traffic stays on AWS's network).
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.api.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
}

# ------------------------------------------------------------------------------------------------ CloudFront
resource "aws_cloudfront_vpc_origin" "api" {
  vpc_origin_endpoint_config {
    name                   = "${var.name}-api"
    arn                    = aws_lb.api.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "http-only"
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
  tags = var.tags
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled" # an API: never cache
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewer" # forwards every header (incl. Authorization), query string and cookie
}

resource "aws_cloudfront_distribution" "api" {
  enabled         = true
  comment         = "${var.name} API"
  price_class     = var.cloudfront_price_class
  http_version    = "http2and3"
  is_ipv6_enabled = true

  origin {
    origin_id   = "api"
    domain_name = aws_lb.api.dns_name
    vpc_origin_config {
      vpc_origin_id            = aws_cloudfront_vpc_origin.api.id
      origin_read_timeout      = 60 # max wait for the first byte / between chunks (SSE chat); 60 s is the default quota
      origin_keepalive_timeout = 60
    }
  }

  default_cache_behavior {
    target_origin_id         = "api"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
    compress                 = false # keeps Server-Sent Events flowing chunk by chunk
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = var.tags
}

# ------------------------------------------------------------------------------------- Task definitions
resource "aws_ecs_task_definition" "this" {
  for_each                 = local.roles
  family                   = "${var.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  volume {
    name = "tmp" # writable scratch space; the root filesystem is read-only
  }
  container_definitions = jsonencode([{
    name                   = "app"
    image                  = "${var.image}:${var.image_tag}"
    essential              = true
    command                = each.value.command
    readonlyRootFilesystem = true
    stopTimeout            = each.value.stop_timeout
    portMappings           = each.key == "api" ? [{ containerPort = 8000, protocol = "tcp" }] : []
    mountPoints            = [{ sourceVolume = "tmp", containerPath = "/tmp" }]
    environment            = [for k, v in merge(local.base_environment, { QUEUE_METRICS_ENABLED = tostring(each.value.metrics) }) : { name = k, value = v }]
    secrets                = local.secrets
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = each.key
      }
    }
  }])
  tags = var.tags
}

# ----------------------------------------------------------------------------------------- DB tunnel task
# On-demand hop for `make db-tunnel`: ECS Exec's agent needs a writable root filesystem, which the app
# containers deliberately don't have. This tiny task only sleeps; Session Manager port-forwards through it
# to RDS. It has its own role (ECS Exec only, no S3) and stops itself after 8 hours if left running.
resource "aws_iam_role" "db_tunnel" {
  name               = "${var.name}-ecs-db-tunnel"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
  tags               = var.tags
}

resource "aws_iam_role_policy" "db_tunnel" {
  role = aws_iam_role.db_tunnel.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssmmessages:CreateControlChannel", "ssmmessages:CreateDataChannel", "ssmmessages:OpenControlChannel", "ssmmessages:OpenDataChannel"]
      Resource = "*"
    }]
  })
}

resource "aws_ecs_task_definition" "db_tunnel" {
  family                   = "${var.name}-db-tunnel"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.db_tunnel.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  container_definitions = jsonencode([{
    name            = "tunnel"
    image           = "public.ecr.aws/amazonlinux/amazonlinux:2023-minimal"
    essential       = true
    command         = ["sleep", "28800"]
    linuxParameters = { initProcessEnabled = true } # reaps the Session Manager agent's child processes
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "db-tunnel"
      }
    }
  }])
  tags = var.tags
}

# --------------------------------------------------------------------------------------------- Services
resource "aws_ecs_service" "this" {
  for_each                           = local.services
  name                               = "${var.name}-${each.key}"
  cluster                            = aws_ecs_cluster.this.id
  task_definition                    = aws_ecs_task_definition.this[each.key].arn
  desired_count                      = each.value.min
  launch_type                        = "FARGATE"
  enable_execute_command             = true
  propagate_tags                     = "SERVICE"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = each.key == "api" ? 60 : null

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  dynamic "load_balancer" {
    for_each = each.key == "api" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.api.arn
      container_name   = "app"
      container_port   = 8000
    }
  }

  # Deployments (new image) and autoscaling (task count) change these outside Terraform.
  lifecycle { ignore_changes = [task_definition, desired_count] }
  depends_on = [aws_lb_listener.http]
  tags       = var.tags
}

# ------------------------------------------------------------------------------------------ Autoscaling
resource "aws_appautoscaling_target" "this" {
  for_each           = local.services
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.this[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "${var.name}-api-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.this["api"].resource_id
  scalable_dimension = aws_appautoscaling_target.this["api"].scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value       = var.api_cpu_target
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# Workers: keep (queue length / running tasks) near a target, i.e. add workers when files pile up.
resource "aws_appautoscaling_policy" "worker_backlog" {
  for_each           = local.worker_queues
  name               = "${var.name}-${each.key}-backlog"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.this[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.this[each.key].scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value       = each.value.backlog_per_task
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    customized_metric_specification {
      metrics {
        id          = "queue"
        label       = "Messages waiting"
        return_data = false
        metric_stat {
          stat = "Maximum"
          metric {
            namespace   = "DocuMind/Queues"
            metric_name = "QueueLength"
            dimensions {
              name  = "Environment"
              value = var.environment
            }
            dimensions {
              name  = "Queue"
              value = each.value.queue
            }
          }
        }
      }
      metrics {
        id          = "tasks"
        label       = "Running workers"
        return_data = false
        metric_stat {
          stat = "Average"
          metric {
            namespace   = "ECS/ContainerInsights"
            metric_name = "RunningTaskCount"
            dimensions {
              name  = "ClusterName"
              value = aws_ecs_cluster.this.name
            }
            dimensions {
              name  = "ServiceName"
              value = aws_ecs_service.this[each.key].name
            }
          }
        }
      }
      metrics {
        id    = "backlog"
        label = "Backlog per worker"
        # CloudWatch can't MAX a time series with a scalar; the services keep >= 1 task (min capacity), and a
        # divide-by-zero just yields no datapoint (no scaling) instead of an error.
        expression  = "queue / tasks"
        return_data = true
      }
    }
  }
}
