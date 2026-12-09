variable "host_ssh_public_key" {
  description = "Pilot administrator's OpenSSH public key, supplied outside Git. Never supply the private key."
  type        = string
  nullable    = false
  validation {
    condition     = can(regex("^ssh-ed25519 [A-Za-z0-9+/]{68}( [^\\r\\n]+)?$", var.host_ssh_public_key))
    error_message = "Supply a single-line Ed25519 public key."
  }
}

variable "app_worker_ips" {
  description = "InternalIPv4 addresses of the two pilot workers (app and app-large); refresh when replacing workers."
  type        = set(string)
  nullable    = false
  validation {
    condition = length(var.app_worker_ips) == 2 && alltrue([
      for ip in var.app_worker_ips : can(cidrnetmask("${ip}/32")) && cidrcontains(local.subnet, ip)
    ])
    error_message = "Use the two app workers' addresses on the pilot SDN."
  }
}

# The workers need a DHCP default route via NAT. The dual-homed relay needs
# its public default route instead, plus a private route to the worker subnet.
resource "upcloud_network" "relay" {
  name   = "${local.prefix}-relay-net"
  zone   = local.zone
  router = upcloud_router.pilot.id
  labels = local.labels
  ip_network {
    family             = "IPv4"
    address            = "172.24.17.0/27"
    dhcp               = true
    dhcp_default_route = false
    gateway            = "172.24.17.1"
    dhcp_routes        = ["${local.subnet}-nexthop=172.24.17.1"]
  }
}

resource "upcloud_server" "relay" {
  title    = "${local.prefix}-relay"
  hostname = "${local.prefix}-relay"
  zone     = local.zone
  plan     = "STARTER-1xCPU-1GB"
  metadata = true
  labels   = merge(local.labels, { role = "meeting-relay" })
  login {
    user              = "pilotadmin"
    keys              = [var.host_ssh_public_key]
    create_password   = false
    password_delivery = "none"
  }
  template {
    storage = "Debian GNU/Linux 12 (Bookworm)"
    title   = "${local.prefix}-relay-os"
    size    = 10
    tier    = "standard"
    encrypt = true
  }
  network_interface {
    type = "public"
  }
  network_interface {
    type    = "private"
    network = upcloud_network.relay.id
  }
  user_data = templatefile("${path.module}/relay-init.sh.tftpl", {
    workers  = sort(tolist(var.app_worker_ips))
    operator = var.operator_ipv4
  })
  # The worker addresses are first-boot data. When workers change, update the
  # relay's /etc/nftables.conf over SSH (see README) instead of replacing it.
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [user_data]
  }
}
