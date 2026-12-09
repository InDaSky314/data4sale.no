use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::net::{Ipv4Addr, Ipv6Addr};

/// Peers with no handshake for this long are removed and re-added, which clears
/// the client IP and handshake time WireGuard keeps in memory.
pub const IDLE_WIPE_SECS: u64 = 180;

/// Response of GET /relay/v1/peers (web/src/relay.ts).
#[derive(Debug, Clone, Deserialize)]
pub struct RelayResponse {
    pub generated_at: u64,
    pub peers: Vec<DesiredPeer>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct DesiredPeer {
    pub public_key: String,
    pub ipv4: String,
    pub ipv6: String,
    /// WireGuard preshared key, against future quantum computers. None for older devices.
    #[serde(default)]
    pub preshared_key: Option<String>,
    pub expires_at: u64,
}

impl DesiredPeer {
    pub fn allowed_ips(&self) -> String {
        format!("{}/32,{}/128", self.ipv4, self.ipv6)
    }

    /// The account API is not trusted with anything beyond handing out tunnel
    /// addresses: a peer must have a real WireGuard key and exactly one address
    /// inside our own ranges, so a bad list can never route other users' traffic.
    pub fn is_valid(&self) -> bool {
        valid_key(&self.public_key)
            && self.preshared_key.as_deref().is_none_or(valid_key)
            && self
                .ipv4
                .parse::<Ipv4Addr>()
                .is_ok_and(|ip| matches!(ip.octets(), [10, 64, a, b] if (a, b) != (0, 0) && (a, b) != (0, 1) && (a, b) != (255, 255)))
            && self
                .ipv6
                .parse::<Ipv6Addr>()
                .is_ok_and(|ip| matches!(ip.segments(), [0xfd64, 0xda7a, 0, 0, 0, 0, 0, n] if n > 1 && n < 0xffff))
    }
}

fn valid_key(key: &str) -> bool {
    key.len() == 44
        && key.ends_with('=')
        && key[..43]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// A peer as currently loaded in the kernel (`wg show wg0 dump`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LivePeer {
    pub public_key: String,
    pub allowed_ips: String,
    pub preshared_key: Option<String>,
    /// Unix time of the last handshake, 0 if none since the peer was added.
    pub last_handshake: u64,
    /// Whether WireGuard holds a client IP for this peer.
    pub has_endpoint: bool,
}

/// Changes to apply to wg0 on one tick.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct SyncPlan {
    /// Expired, deleted or invalid peers.
    pub remove: Vec<String>,
    /// Peers not in wg0 yet.
    pub add: Vec<DesiredPeer>,
    /// Peers to remove and re-add: idle ones, and ones whose addresses or preshared key changed.
    pub reset: Vec<DesiredPeer>,
}

pub fn compute_plan(desired: &[DesiredPeer], live: &[LivePeer], now: u64) -> SyncPlan {
    let mut plan = SyncPlan::default();

    let active: HashMap<&str, &DesiredPeer> = desired
        .iter()
        .filter(|p| p.expires_at > now && p.is_valid())
        .map(|p| (p.public_key.as_str(), p))
        .collect();

    let mut live_keys = HashSet::new();
    for lp in live {
        live_keys.insert(lp.public_key.as_str());
        let Some(dp) = active.get(lp.public_key.as_str()) else {
            plan.remove.push(lp.public_key.clone());
            continue;
        };
        let idle = if lp.last_handshake > 0 {
            now.saturating_sub(lp.last_handshake) >= IDLE_WIPE_SECS
        } else {
            lp.has_endpoint
        };
        if idle
            || !same_allowed_ips(&lp.allowed_ips, &dp.allowed_ips())
            || lp.preshared_key != dp.preshared_key
        {
            plan.reset.push((*dp).clone());
        }
    }

    for dp in active.values() {
        if !live_keys.contains(dp.public_key.as_str()) {
            plan.add.push((*dp).clone());
        }
    }
    plan
}

fn same_allowed_ips(live: &str, desired: &str) -> bool {
    let mut a: Vec<&str> = live.split(',').map(str::trim).collect();
    let mut b: Vec<&str> = desired.split(',').map(str::trim).collect();
    a.sort_unstable();
    b.sort_unstable();
    a == b
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_A: &str = "QJM2eR01YWfEUhSsEmA7q4tnxkiknmWiqXCb7kBvmBI=";
    const KEY_B: &str = "aRGKnN2vorvsjPldGoqJn3G2c6KDST4BCRiCAvAPvG8=";

    fn peer(key: &str, expires_at: u64) -> DesiredPeer {
        DesiredPeer {
            public_key: key.to_string(),
            ipv4: "10.64.0.2".to_string(),
            ipv6: "fd64:da7a::2".to_string(),
            preshared_key: None,
            expires_at,
        }
    }

    fn live(key: &str, last_handshake: u64, has_endpoint: bool) -> LivePeer {
        LivePeer {
            public_key: key.to_string(),
            allowed_ips: "10.64.0.2/32,fd64:da7a::2/128".to_string(),
            preshared_key: None,
            last_handshake,
            has_endpoint,
        }
    }

    #[test]
    fn expired_peer_is_removed_and_new_peer_added() {
        let desired = vec![peer(KEY_A, 900), peer(KEY_B, 2000)];
        let plan = compute_plan(&desired, &[live(KEY_A, 850, true)], 1000);
        assert_eq!(plan.remove, vec![KEY_A]);
        assert_eq!(plan.add, vec![peer(KEY_B, 2000)]);
        assert!(plan.reset.is_empty());
    }

    #[test]
    fn idle_peer_is_reset() {
        let plan = compute_plan(&[peer(KEY_A, 2000)], &[live(KEY_A, 1000 - 181, true)], 1000);
        assert_eq!(plan.reset, vec![peer(KEY_A, 2000)]);
        assert!(plan.remove.is_empty() && plan.add.is_empty());
    }

    #[test]
    fn recent_peer_is_untouched() {
        let plan = compute_plan(&[peer(KEY_A, 2000)], &[live(KEY_A, 1000 - 30, true)], 1000);
        assert_eq!(plan, SyncPlan::default());
    }

    #[test]
    fn endpoint_without_handshake_is_reset() {
        let plan = compute_plan(&[peer(KEY_A, 2000)], &[live(KEY_A, 0, true)], 1000);
        assert_eq!(plan.reset.len(), 1);
    }

    #[test]
    fn changed_address_is_reset() {
        let mut moved = peer(KEY_A, 2000);
        moved.ipv4 = "10.64.0.9".to_string();
        moved.ipv6 = "fd64:da7a::9".to_string();
        let plan = compute_plan(&[moved.clone()], &[live(KEY_A, 1000 - 30, true)], 1000);
        assert_eq!(plan.reset, vec![moved]);
    }

    #[test]
    fn new_preshared_key_is_reset() {
        let mut with_psk = peer(KEY_A, 2000);
        with_psk.preshared_key = Some(KEY_B.to_string());
        let plan = compute_plan(&[with_psk.clone()], &[live(KEY_A, 1000 - 30, true)], 1000);
        assert_eq!(plan.reset, vec![with_psk.clone()]);

        let mut live_psk = live(KEY_A, 1000 - 30, true);
        live_psk.preshared_key = Some(KEY_B.to_string());
        assert_eq!(
            compute_plan(&[with_psk], &[live_psk], 1000),
            SyncPlan::default()
        );
    }

    #[test]
    fn invalid_peers_are_never_added() {
        let mut wide = peer(KEY_A, 2000);
        wide.ipv4 = "0.0.0.0/0,10.64.0.2".to_string();
        let mut server = peer(KEY_B, 2000);
        server.ipv4 = "10.64.0.1".to_string();
        let mut outside = peer(KEY_B, 2000);
        outside.ipv6 = "2001:db8::2".to_string();
        let mut bad_key = peer(KEY_A, 2000);
        bad_key.public_key = "--help".to_string();
        let mut bad_psk = peer(KEY_A, 2000);
        bad_psk.preshared_key = Some("--help".to_string());

        for p in [wide, server, outside, bad_key, bad_psk] {
            assert!(!p.is_valid(), "{p:?}");
            assert_eq!(compute_plan(&[p], &[], 1000), SyncPlan::default());
        }
    }

    #[test]
    fn invalid_peer_already_live_is_removed() {
        let mut wide = peer(KEY_A, 2000);
        wide.ipv6 = "::/0".to_string();
        let plan = compute_plan(&[wide], &[live(KEY_A, 1000 - 30, true)], 1000);
        assert_eq!(plan.remove, vec![KEY_A]);
    }
}
