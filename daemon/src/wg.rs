use crate::sync::{DesiredPeer, LivePeer, SyncPlan};
use std::process::Command;

/// Pure parser for `wg show <iface> dump` output (easy to unit-test on Mac!)
pub fn parse_dump(stdout: &str) -> Vec<LivePeer> {
    stdout
        .lines()
        .skip(1) // line 1 is the server interface itself, not a peer
        .filter_map(|line| {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 5 {
                return None;
            }
            let public_key = cols[0].to_string();
            let has_endpoint = cols[2] != "(none)" && !cols[2].is_empty();
            let last_handshake = cols[4].parse::<u64>().unwrap_or(0);
            Some(LivePeer {
                public_key,
                last_handshake,
                has_endpoint,
            })
        })
        .collect()
}

pub fn read_live_peers(iface: &str) -> Result<Vec<LivePeer>, String> {
    let out = Command::new("wg")
        .args(["show", iface, "dump"])
        .output()
        .map_err(|e| format!("failed to run wg show: {e}"))?;

    if !out.status.success() {
        return Err(format!("wg show exited with {}", out.status));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    Ok(parse_dump(&stdout))
}

fn add_peer(iface: &str, p: &DesiredPeer) -> Result<(), String> {
    let allowed = format!("{}/32,{}/128", p.ipv4, p.ipv6);
    let status = Command::new("wg")
        .args(["set", iface, "peer", &p.public_key, "allowed-ips", &allowed])
        .status()
        .map_err(|e| format!("failed to run wg set: {e}"))?;
    if !status.success() {
        return Err(format!("wg set add exited with {status}"));
    }
    Ok(())
}

fn remove_peer(iface: &str, pubkey: &str) -> Result<(), String> {
    let status = Command::new("wg")
        .args(["set", iface, "peer", pubkey, "remove"])
        .status()
        .map_err(|e| format!("failed to run wg set remove: {e}"))?;
    if !status.success() {
        return Err(format!("wg set remove exited with {status}"));
    }
    Ok(())
}

pub fn apply_plan(iface: &str, plan: &SyncPlan) -> Result<(), String> {
    for key in &plan.remove {
        remove_peer(iface, key)?;
    }
    for peer in &plan.wipe_idle {
        remove_peer(iface, &peer.public_key)?;
        add_peer(iface, peer)?;
    }
    for peer in &plan.add {
        add_peer(iface, peer)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_dump_handles_interface_and_peers() {
        let sample = concat!(
            "SERVER_PRIV\tSERVER_PUB\t51820\toff\n",
            "PEER_ACTIVE\t(none)\t198.51.100.7:54321\t10.64.0.2/32,fd64:da7a::2/128\t1700000123\t1024\t2048\toff\n",
            "PEER_IDLE\t(none)\t(none)\t10.64.0.3/32,fd64:da7a::3/128\t0\t0\t0\toff\n",
            "malformed_short_line\tonly_two_cols\n",
        );

        let peers = parse_dump(sample);
        assert_eq!(peers.len(), 2);

        assert_eq!(
            peers[0],
            LivePeer {
                public_key: "PEER_ACTIVE".to_string(),
                last_handshake: 1700000123,
                has_endpoint: true,
            }
        );

        assert_eq!(
            peers[1],
            LivePeer {
                public_key: "PEER_IDLE".to_string(),
                last_handshake: 0,
                has_endpoint: false,
            }
        );
    }

    #[test]
    fn parse_dump_empty_or_interface_only() {
        assert!(parse_dump("").is_empty());
        assert!(parse_dump("SERVER_PRIV\tSERVER_PUB\t51820\toff\n").is_empty());
    }
}
