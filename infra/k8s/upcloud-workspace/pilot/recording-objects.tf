variable "enable_call_recording_storage" {
  description = "Provision private call recording storage. Does not start capture."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  recording_bucket_name = "${local.prefix}-call-recordings"
  recording_objects_arn = "arn:aws:s3:::${local.recording_bucket_name}/calls/*"
}

resource "upcloud_managed_object_storage_bucket" "recordings" {
  count        = var.enable_call_recording_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = local.recording_bucket_name
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = var.enable_drive_object_storage
      error_message = "The recording reader uses the pilot's existing DSS object identity."
    }
  }
}

# Egress receives a write-only credential per recording request. DSS uses
# its own identity to serve authorized reads and delete recordings.
resource "upcloud_managed_object_storage_user" "recorder" {
  count        = var.enable_call_recording_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-call-recorder"
}

resource "upcloud_managed_object_storage_policy" "recorder" {
  count        = var.enable_call_recording_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-call-recorder"
  document = urlencode(jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
      Resource = [local.recording_objects_arn]
    }]
  }))
}

resource "upcloud_managed_object_storage_user_policy" "recorder" {
  count        = var.enable_call_recording_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.recorder[0].username
  name         = upcloud_managed_object_storage_policy.recorder[0].name
}
