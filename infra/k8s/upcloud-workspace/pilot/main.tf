locals {
  prefix = "macro-pilot"
  zone   = "de-fra1"
  labels = {
    project     = "macro"
    environment = "pilot"
    managed-by  = "opentofu"
  }
  subnet = "172.24.16.0/24"
}

variable "operator_ipv4" {
  description = "Primary operator IPv4 address for the UKS API and relay SSH, not the public application address."
  type        = string
  nullable    = false
  validation {
    condition     = can(cidrnetmask("${var.operator_ipv4}/32"))
    error_message = "Specify one IPv4 address without a CIDR prefix."
  }
}

variable "additional_api_operator_ipv4s" {
  description = "Additional trusted IPv4 addresses for the UKS API only. These do not grant access to relay SSH."
  type        = set(string)
  default     = []
  nullable    = false
  validation {
    condition     = alltrue([for ip in var.additional_api_operator_ipv4s : can(cidrnetmask("${ip}/32"))])
    error_message = "Supply individual IPv4 addresses, without CIDR prefixes."
  }
}

resource "upcloud_router" "pilot" {
  name   = "${local.prefix}-router"
  labels = local.labels
}

resource "upcloud_network" "pilot" {
  name   = "${local.prefix}-net"
  zone   = local.zone
  router = upcloud_router.pilot.id
  labels = local.labels
  ip_network {
    family             = "IPv4"
    address            = local.subnet
    dhcp               = true
    dhcp_default_route = true
    # Private nodes have no public or utility interface to supply DNS.
    dhcp_dns = ["94.237.127.9", "94.237.40.9"]
  }
}

resource "upcloud_gateway" "nat" {
  name     = "${local.prefix}-nat"
  zone     = local.zone
  plan     = "essentials"
  features = ["nat"]
  labels   = local.labels
  router { id = upcloud_router.pilot.id }
}

resource "upcloud_kubernetes_cluster" "pilot" {
  name                    = "${local.prefix}-uks"
  zone                    = local.zone
  version                 = "1.36"
  plan                    = "dev-md"
  labels                  = local.labels
  private_node_groups     = true
  storage_encryption      = "data-at-rest"
  network                 = upcloud_network.pilot.id
  control_plane_ip_filter = [for ip in sort(tolist(setunion([var.operator_ipv4], var.additional_api_operator_ipv4s))) : "${ip}/32"]
  fetch_kubeconfig        = false
  depends_on              = [upcloud_gateway.nat]
}

resource "upcloud_kubernetes_node_group" "app" {
  name                   = "${local.prefix}-app"
  plan                   = "STARTER-2xCPU-4GB"
  cluster                = upcloud_kubernetes_cluster.pilot.id
  node_count             = 1
  anti_affinity          = true
  utility_network_access = false
  labels                 = local.labels
  # Let nodes receive the managed services' routes on their first DHCP lease.
  depends_on = [upcloud_managed_object_storage.app, upcloud_managed_database_postgresql.app]
}

# The second worker is larger: it runs application services like the first
# and LiveKit, which is pinned to it with a reserved core. A node group has
# one plan, so the two sizes are two groups.
resource "upcloud_kubernetes_node_group" "app_large" {
  name                   = "${local.prefix}-app-large"
  plan                   = "STARTER-4xCPU-8GB"
  cluster                = upcloud_kubernetes_cluster.pilot.id
  node_count             = 1
  utility_network_access = false
  storage_encryption     = "data-at-rest"
  labels                 = merge(local.labels, { role = "app-large" })
  depends_on             = [upcloud_managed_object_storage.app, upcloud_managed_database_postgresql.app]
}

resource "upcloud_managed_database_postgresql" "app" {
  name                   = "${local.prefix}-pg"
  title                  = "${local.prefix}-pg"
  zone                   = local.zone
  labels                 = local.labels
  # 4 GiB allows 100 connections (97 usable); 2 GiB allowed only 50.
  plan_compute           = "rdb.development.1CPU-4GB"
  plan_node_count        = 1
  plan_storage_gib       = 10
  plan_backups           = "mini"
  termination_protection = true

  network {
    name   = "pilot"
    family = "IPv4"
    type   = "private"
    uuid   = upcloud_network.pilot.id
  }
  properties {
    version       = "18"
    public_access = false
    ip_filter     = [local.subnet]
  }
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_database_logical_database" "app" {
  for_each = toset(["macrodb", "workspace_auth"])
  service  = upcloud_managed_database_postgresql.app.id
  name     = each.key
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_object_storage" "app" {
  name              = "${local.prefix}-objects"
  region            = "europe-2"
  configured_status = "started"
  labels            = local.labels
  network {
    name   = "pilot"
    family = "IPv4"
    type   = "private"
    uuid   = upcloud_network.pilot.id
  }
  lifecycle { prevent_destroy = true }
}

resource "upcloud_managed_object_storage_bucket" "app" {
  for_each     = toset(["files", "media"])
  service_uuid = upcloud_managed_object_storage.app.id
  name         = "${local.prefix}-${each.key}"
  lifecycle { prevent_destroy = true }
}
