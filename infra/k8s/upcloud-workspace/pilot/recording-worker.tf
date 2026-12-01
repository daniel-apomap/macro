# A composite recording needs one node with four vCPUs.
# Reserve this group for Egress; do not resize or drain the application nodes.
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
