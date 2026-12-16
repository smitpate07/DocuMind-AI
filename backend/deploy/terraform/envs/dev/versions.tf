terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }

  # Remote state in S3 (private, versioned bucket; the state holds generated DB/Redis passwords).
  # Locking uses an S3 lock file (use_lockfile), so no DynamoDB table is needed.
  # The bucket name lives in backend.hcl (gitignored, copy backend.hcl.example) so the account ID stays out of git;
  # `make tf-init` passes it in.
  backend "s3" {
    key          = "documind/dev/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = local.tags }
}
