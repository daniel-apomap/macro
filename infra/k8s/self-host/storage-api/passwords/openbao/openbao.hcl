ui = false
disable_mlock = true
log_format = "json"
default_max_request_duration = "90s"
api_addr = "https://workspace-openbao:8200"
cluster_addr = "https://127.0.0.1:8201"

listener "tcp" {
  address = "0.0.0.0:8200"
  cluster_address = "127.0.0.1:8201"
  tls_cert_file = "/run/openbao/tls/tls.crt"
  tls_key_file = "/run/openbao/tls/tls.key"
  tls_acme_ca_directory = ""
  tls_min_version = "tls12"
}

storage "raft" {
  path = "/openbao/file/"
  node_id = "workspace-openbao-0"
}

# No seal stanza: the operator initializes and manually unseals with Shamir
# shares kept outside the cluster. The pod never has those shares.
audit "file" "passwords" {
  options {
    file_path = "stdout"
    log_raw = "false"
  }
}
