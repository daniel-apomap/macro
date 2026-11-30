mock_provider "upcloud" {}

variables {
  operator_ipv4       = "192.0.2.1"
  app_worker_ips      = ["172.24.16.10", "172.24.16.11"]
  host_ssh_public_key = "ssh-ed25519 AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}

run "app_group_alone_by_default" {
  command = plan
  assert {
    condition     = length(upcloud_kubernetes_node_group.parser) == 0 && upcloud_kubernetes_node_group.app.node_count == 2
    error_message = "Ordinary plans must keep just the existing app group."
  }
}

run "isolated_parser_group" {
  command = plan
  variables {
    parser_worker_ssh_public_key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
  }
  assert {
    condition = (
      length(upcloud_kubernetes_node_group.parser) == 1 &&
      upcloud_kubernetes_node_group.parser[0].node_count == 1 &&
      upcloud_kubernetes_node_group.parser[0].plan == "STARTER-2xCPU-4GB" &&
      upcloud_kubernetes_cluster.pilot.private_node_groups &&
      !upcloud_kubernetes_node_group.parser[0].utility_network_access &&
      !contains(keys(upcloud_kubernetes_node_group.parser[0].labels), "workspace-drive-preview-sandbox") &&
      one(upcloud_kubernetes_node_group.parser[0].taint).effect == "NoSchedule" &&
      one(upcloud_kubernetes_node_group.parser[0].taint).key == "dedicated" &&
      one(upcloud_kubernetes_node_group.parser[0].taint).value == "drive-parser" &&
      upcloud_kubernetes_node_group.app.node_count == 2
    )
    error_message = "Opt-in must reserve one private worker and may not certify it or replace the app workers."
  }
}
