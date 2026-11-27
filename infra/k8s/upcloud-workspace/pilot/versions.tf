terraform {
  required_version = ">= 1.10.0, < 2.0.0"
  required_providers {
    upcloud = {
      source  = "UpCloudLtd/upcloud"
      version = "5.49.1"
    }
  }

  # Supply the installation's S3 endpoint at init; never put keys in backend
  # configuration. This bucket is outside the stack it records.
  backend "s3" {
    bucket                      = "macro-pilot-state"
    key                         = "macro/pilot/infrastructure.tfstate"
    region                      = "europe-2"
    use_lockfile                = true
    use_path_style              = true
    skip_s3_checksum            = true
    skip_metadata_api_check     = true
    skip_credentials_validation = true
    skip_requesting_account_id  = true
    skip_region_validation      = true
  }
}

provider "upcloud" {}
