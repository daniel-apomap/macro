# Generate the access key directly into the application secret at installation.
# The runtime needs neither bucket administration nor access to the state store.
resource "upcloud_managed_object_storage_user" "documents" {
  service_uuid = upcloud_managed_object_storage.app.id
  username     = "${local.prefix}-documents"
}

resource "upcloud_managed_object_storage_policy" "documents" {
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-document-objects"
  document = urlencode(jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"]
      Resource = [
        "arn:aws:s3:::${upcloud_managed_object_storage_bucket.app["files"].name}/private-files/*",
        "arn:aws:s3:::${upcloud_managed_object_storage_bucket.app["media"].name}/private-documents/*",
      ]
    }]
  }))
}

resource "upcloud_managed_object_storage_user_policy" "documents" {
  service_uuid = upcloud_managed_object_storage.app.id
  username     = upcloud_managed_object_storage_user.documents.username
  name         = upcloud_managed_object_storage_policy.documents.name
}
