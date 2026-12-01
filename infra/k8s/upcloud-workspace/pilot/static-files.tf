variable "enable_static_file_storage" {
  description = "Provision the bucket and a separate user for chat, canvas and profile picture files."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  static_files_bucket_name = "${local.prefix}-static-files"
  static_files_bucket_arn  = "arn:aws:s3:::${local.static_files_bucket_name}"
}

# A bucket on the existing object service; no new service or cost tier.
resource "upcloud_managed_object_storage_bucket" "static_files" {
  count        = var.enable_static_file_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = local.static_files_bucket_name
  # The management API can delete a nonempty bucket.
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_object_storage_user" "static_files" {
  count        = var.enable_static_file_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-static-files"
}

# The service writes each key once (If-None-Match), reads it back, and deletes
# it with its file. Keys are `file/{uuid}`; no listing or bucket administration.
resource "upcloud_managed_object_storage_policy" "static_files" {
  count        = var.enable_static_file_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-static-file-objects"
  document = urlencode(jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = ["${local.static_files_bucket_arn}/file/*"]
    }]
  }))
}

resource "upcloud_managed_object_storage_user_policy" "static_files" {
  count        = var.enable_static_file_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.static_files[0].username
  name         = upcloud_managed_object_storage_policy.static_files[0].name
}
