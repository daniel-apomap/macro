variable "enable_mail_attachment_storage" {
  description = "Provision the private bucket and a separate user for employee mail attachments and draft uploads."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  mail_attachments_bucket_name = "${local.prefix}-mail-attachments"
  mail_attachments_bucket_arn  = "arn:aws:s3:::${local.mail_attachments_bucket_name}"
}

# A bucket on the existing object service; unversioned: it holds copies of
# provider mail and short-lived draft uploads that can be fetched again.
resource "upcloud_managed_object_storage_bucket" "mail_attachments" {
  count        = var.enable_mail_attachment_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = local.mail_attachments_bucket_name
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_object_storage_user" "mail_attachments" {
  count        = var.enable_mail_attachment_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-mail-attachments"
}

# The email service reads, writes and deletes objects (HeadObject is covered
# by GetObject); no listing or bucket administration.
resource "upcloud_managed_object_storage_policy" "mail_attachments" {
  count        = var.enable_mail_attachment_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-mail-attachment-objects"
  document = urlencode(jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = ["${local.mail_attachments_bucket_arn}/*"]
    }]
  }))
}

resource "upcloud_managed_object_storage_user_policy" "mail_attachments" {
  count        = var.enable_mail_attachment_storage ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.mail_attachments[0].username
  name         = upcloud_managed_object_storage_policy.mail_attachments[0].name
}

variable "enable_agent_mail_attachments" {
  description = "Give the attachment sender its own identity, never the mail or DSS key."
  type        = bool
  default     = false
  nullable    = false
  validation {
    condition     = !var.enable_agent_mail_attachments || (var.enable_drive_object_storage && var.enable_mail_attachment_storage)
    error_message = "Agent attachments require both private Drive and mail storage."
  }
}

resource "upcloud_managed_object_storage_user" "agent_attachments" {
  count        = var.enable_agent_mail_attachments ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-agent-attachments"
}

resource "upcloud_managed_object_storage_policy" "agent_attachments" {
  count        = var.enable_agent_mail_attachments ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-agent-attachments"
  document = urlencode(jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${local.drive_bucket_arn}/macro|*/*/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = ["${local.mail_attachments_bucket_arn}/draft/*/*"]
      },
    ]
  }))
}

resource "upcloud_managed_object_storage_user_policy" "agent_attachments" {
  count        = var.enable_agent_mail_attachments ? 1 : 0
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.agent_attachments[0].username
  name         = upcloud_managed_object_storage_policy.agent_attachments[0].name
}
