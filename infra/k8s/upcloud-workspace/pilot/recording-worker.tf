# One dedicated four-vCPU worker for call media: LiveKit runs here alone.
# It was the video recording worker; its name, role label and taint keep the
# recording names because renaming them replaces the node. If video recording
# returns, Egress needs its own node again.
resource "upcloud_kubernetes_node_group" "recording" {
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
