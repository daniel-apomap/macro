variable "enable_call_recording_worker" {
  description = "Run the dedicated four-vCPU worker that call video recording needs."
  type        = bool
  default     = false
  nullable    = false
}

moved {
  from = upcloud_kubernetes_node_group.recording
  to   = upcloud_kubernetes_node_group.recording[0]
}

# A composite recording needs one node with four vCPUs.
# Reserve this group for Egress; do not resize or drain the application nodes.
# Video recording is off: transcription and summaries need no worker here.
resource "upcloud_kubernetes_node_group" "recording" {
  count                  = var.enable_call_recording_worker ? 1 : 0
  name                   = "${local.prefix}-recording"
  plan                   = "STARTER-4xCPU-8GB"
  cluster                = upcloud_kubernetes_cluster.pilot.id
  node_count             = 1
  utility_network_access = false
  storage_encryption     = "data-at-rest"
  labels                 = merge(local.labels, { role = "call-recording" })

  taint {
    key    = "dedicated"
    value  = "call-recording"
    effect = "NoSchedule"
  }
}
