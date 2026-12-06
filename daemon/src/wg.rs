use crate::sync::{DesiredPeer, LivePeer, SyncPlan};
use std::process::Command;

/// Parses `wg show <iface> dump`. The first line is the interface itself.
pub fn parse_dump(stdout: &str) -> Vec<LivePeer> {
    stdout
        .lines()
        .skip(1)
        .filter_map(|line| {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 5 {
                return None;
            }
            Some(LivePeer {
                public_key: cols[0].to_string(),
                has_endpoint: cols[2] != "(none)" && !cols[2].is_empty(),
                allowed_ips: cols[3].to_string(),
                last_handshake: cols[4].parse().unwrap_or(0),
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
    Ok(parse_dump(&String::from_utf8_lossy(&out.stdout)))
}

fn wg_set(iface: &str, args: &[&str]) -> Result<(), String> {
    let status = Command::new("wg")
        .args(["set", iface])
        .args(args)
        .status()
        .map_err(|e| format!("failed to run wg set: {e}"))?;
    if !status.success() {
        return Err(format!("wg set exited with {status}"));
    }
    Ok(())
}

fn add_peer(iface: &str, p: &DesiredPeer) -> Result<(), String> {
    wg_set(
        iface,
        &["peer", &p.public_key, "allowed-ips", &p.allowed_ips()],
    )
}

fn remove_peer(iface: &str, key: &str) -> Result<(), String> {
    wg_set(iface, &["peer", key, "remove"])
}

pub fn apply_plan(iface: &str, plan: &SyncPlan) -> Result<(), String> {
    for key in &plan.remove {
        remove_peer(iface, key)?;
    }
    for peer in &plan.reset {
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
    fn parses_interface_and_peers() {
        let sample = concat!(
            "SERVER_PRIV\tSERVER_PUB\t51820\toff\n",
            "PEER_ACTIVE\t(none)\t198.51.100.7:54321\t10.64.0.2/32,fd64:da7a::2/128\t1700000123\t1024\t2048\toff\n",
            "PEER_IDLE\t(none)\t(none)\t10.64.0.3/32,fd64:da7a::3/128\t0\t0\t0\toff\n",
            "short\tline\n",
        );
        assert_eq!(
            parse_dump(sample),
            vec![
                LivePeer {
                    public_key: "PEER_ACTIVE".to_string(),
                    allowed_ips: "10.64.0.2/32,fd64:da7a::2/128".to_string(),
                    last_handshake: 1700000123,
                    has_endpoint: true,
                },
                LivePeer {
                    public_key: "PEER_IDLE".to_string(),
                    allowed_ips: "10.64.0.3/32,fd64:da7a::3/128".to_string(),
                    last_handshake: 0,
                    has_endpoint: false,
                },
            ]
        );
    }

    #[test]
    fn parses_empty_and_interface_only() {
        assert!(parse_dump("").is_empty());
        assert!(parse_dump("SERVER_PRIV\tSERVER_PUB\t51820\toff\n").is_empty());
    }
}
