use std::net::{Ipv4Addr, SocketAddr};

#[cfg(test)]
mod test;

/// Use the same single address as the NetworkPolicy, never a DNS answer or
/// a broader range. The operator must also verify the cluster's IP routing.
pub(super) fn pinned_address(cidr: &str) -> Option<SocketAddr> {
    let address = cidr.strip_suffix("/32")?.parse::<Ipv4Addr>().ok()?;
    let [a, b, c, _] = address.octets();
    let special = matches!(
        (a, b, c),
        (0 | 224..=255, _, _) // this network, multicast, reserved and broadcast
            | (100, 64..=127, _) // carrier-grade NAT
            | (192, 0, 0) // IETF protocol assignments
            | (192, 88, 99) // deprecated 6to4 relay
            | (198, 18..=19, _) // benchmarking
    );
    if special
        || address.is_private()
        || address.is_loopback()
        || address.is_link_local()
        || address.is_documentation()
    {
        return None;
    }
    Some(SocketAddr::from((address, 443)))
}
