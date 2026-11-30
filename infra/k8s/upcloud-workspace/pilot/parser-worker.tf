variable "parser_worker_ssh_public_key" {
  description = "Public Ed25519 key for the parser node administrator, without a comment. Null leaves the dedicated group absent."
  type        = string
  default     = null
  validation {
    condition     = var.parser_worker_ssh_public_key == null || can(regex("^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$", var.parser_worker_ssh_public_key))
    error_message = "Supply only the algorithm and base64 fields of an Ed25519 public key."
  }
}

resource "upcloud_kubernetes_node_group" "parser" {
  count                  = var.parser_worker_ssh_public_key == null ? 0 : 1
  name                   = "${local.prefix}-parser"
  plan                   = "STARTER-2xCPU-4GB"
  cluster                = upcloud_kubernetes_cluster.pilot.id
  node_count             = 1
  storage_encryption     = "data-at-rest"
  utility_network_access = false
  ssh_keys               = [var.parser_worker_ssh_public_key]
  labels                 = merge(local.labels, { role = "drive-parser" })

  # Reserve capacity, but never propagate the runtime-qualified label to a
  # new or replacement node. Only a passing per-node probe earns that label.
  taint {
    key    = "dedicated"
    value  = "drive-parser"
    effect = "NoSchedule"
  }
}
