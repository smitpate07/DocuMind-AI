terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.80" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }

  # Remote state (create the bucket once, then uncomment). State contains generated DB/Redis passwords,
  # so the bucket must be private and encrypted.
  # backend "s3" {
  #   bucket       = "YOUR-TF-STATE-BUCKET"
  #   key          = "documind/dev/terraform.tfstate"
  #   region       = "us-east-1"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}

provider "aws" {
  region = var.region
  default_tags { tags = local.tags }
}
