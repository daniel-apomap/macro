variable "enable_drive_object_storage" {
  description = "Provision the canonical bucket and a separate DSS user for private Drive files."
  type        = bool
  default     = false
  nullable    = false
}

variable "enable_drive_object_version_reads" {
  description = "Let DSS read exact published Drive object versions for private copy or text indexing."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  drive_bucket_name = "${local.prefix}-drive-documents"
  drive_bucket_arn  = "arn:aws:s3:::${local.drive_bucket_name}"
  drive_object_policy = {
    Version = "2012-10-17"
    Statement = concat([
      {
        Effect   = "Allow"
        Action   = ["s3:GetBucketVersioning"]
        Resource = [local.drive_bucket_arn]
      },
      {
        Effect = "Allow"
        Action = concat(
          ["s3:GetObject", "s3:PutObject", "s3:DeleteObjectVersion"],
          var.enable_drive_object_version_reads ? ["s3:GetObjectVersion"] : [],
        )
        # Human-owned DSS document keys: macro|user/document-id/version or
        # macro|user/document-id/converted.pdf. DSS validates the actual key.
        Resource = ["${local.drive_bucket_arn}/macro|*/*/*"]
      },
      ], var.enable_call_recording_storage ? [{
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:DeleteObject"]
        Resource = [local.recording_objects_arn]
    }] : [])
  }
}

resource "upcloud_managed_object_storage_bucket" "drive" {
  count        = var.enable_drive_object_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = local.drive_bucket_name
  # The management API can delete a nonempty bucket and all its versions.
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_object_storage_user" "drive" {
  count        = var.enable_drive_object_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-dss-objects"
}

resource "upcloud_managed_object_storage_policy" "drive" {
  count        = var.enable_drive_object_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-drive-objects"
  document     = urlencode(jsonencode(local.drive_object_policy))
}

resource "upcloud_managed_object_storage_user_policy" "drive" {
  count        = var.enable_drive_object_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.drive[0].username
  name         = upcloud_managed_object_storage_policy.drive[0].name
}

# Enable bucket versioning using an administrative S3 identity. Issue the DSS
# access key directly into its application Secret, not into OpenTofu state.
