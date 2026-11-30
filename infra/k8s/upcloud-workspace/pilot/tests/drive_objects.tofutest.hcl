mock_provider "upcloud" {}

variables {
  operator_ipv4       = "192.0.2.1"
  app_worker_ips      = ["172.24.16.10", "172.24.16.11"]
  host_ssh_public_key = "ssh-ed25519 AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}

run "ordinary_pilot_has_no_drive_resources" {
  command = plan

  assert {
    condition = (
      length(upcloud_managed_object_storage_bucket.drive) == 0 &&
      length(upcloud_managed_object_storage_user.drive) == 0 &&
      length(upcloud_managed_object_storage_policy.drive) == 0 &&
      length(upcloud_managed_object_storage_user_policy.drive) == 0 &&
      toset(keys(upcloud_managed_object_storage_bucket.app)) == toset(["files", "media"])
    )
    error_message = "The default plan must not provision a DSS bucket or identity or change existing bucket addresses."
  }
}

run "drive_opt_in_is_separate_and_least_privilege" {
  command = plan

  variables {
    enable_drive_object_storage = true
  }

  assert {
    condition = (
      upcloud_managed_object_storage_bucket.drive[0].name == "macro-pilot-drive-documents" &&
      toset(keys(upcloud_managed_object_storage_bucket.app)) == toset(["files", "media"]) &&
      upcloud_managed_object_storage_user_policy.drive[0].username == "macro-pilot-dss-objects" &&
      upcloud_managed_object_storage_user_policy.drive[0].name == "macro-pilot-drive-objects" &&
      upcloud_managed_object_storage_user_policy.documents.username == "macro-pilot-documents" &&
      upcloud_managed_object_storage_user_policy.documents.name == "macro-pilot-document-objects"
    )
    error_message = "Drive must use a separate bucket and identity, without reattaching the media or folder-file writer."
  }

  assert {
    condition = upcloud_managed_object_storage_policy.drive[0].document == urlencode(jsonencode({
      Version = "2012-10-17"
      Statement = [
        {
          Action   = ["s3:GetBucketVersioning"]
          Effect   = "Allow"
          Resource = ["arn:aws:s3:::macro-pilot-drive-documents"]
        },
        {
          Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObjectVersion"]
          Effect   = "Allow"
          Resource = ["arn:aws:s3:::macro-pilot-drive-documents/macro|*/*/*"]
        },
      ]
    }))
    error_message = "The Drive policy must not allow other buckets, other prefixes, bare deletes, listing or bucket administration."
  }
}

run "drive_version_reads_are_explicit_and_scoped" {
  command = plan

  variables {
    enable_drive_object_storage       = true
    enable_drive_object_version_reads = true
  }

  assert {
    condition = upcloud_managed_object_storage_policy.drive[0].document == urlencode(jsonencode({
      Version = "2012-10-17"
      Statement = [
        {
          Action   = ["s3:GetBucketVersioning"]
          Effect   = "Allow"
          Resource = ["arn:aws:s3:::macro-pilot-drive-documents"]
        },
        {
          Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObjectVersion", "s3:GetObjectVersion"]
          Effect   = "Allow"
          Resource = ["arn:aws:s3:::macro-pilot-drive-documents/macro|*/*/*"]
        },
      ]
    }))
    error_message = "Pinned reads must not change the bucket, principal prefixes or any other permissions."
  }
}
