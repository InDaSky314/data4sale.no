use serde::Deserialize;
use std::collections::{HashMap, HashSet};

/// Idle threshold from docs/ARCHITECTURE.md: wipe endpoint/handshake after 3 minutes idle.
pub const IDLE_WIPE_SECS: u64 = 180;

/// Matches GET /relay/v1/peers from web/src/relay.ts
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
    pub expires_at: u64,
}

/// Represents what is currently loaded in kernel WireGuard (`wg show wg0 dump`)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LivePeer {
    pub public_key: String,
    /// Unix timestamp of last handshake (0 = never handshook since added)
    pub last_handshake: u64,
    /// True if WireGuard currently has a client endpoint IP stored in RAM
    pub has_endpoint: bool,
}

/// The exact actions d4sd needs to apply to wg0 on this 60s tick
#[derive(Debug, Default, PartialEq, Eq)]
pub struct SyncPlan {
    /// Peers to remove completely (expired or deleted from account API)
    pub remove: Vec<String>,
    /// Peers to add (new peers not yet in wg0)
    pub add: Vec<DesiredPeer>,
    /// Peers to remove AND immediately re-add (erases stored client IP & handshake after 3 min idle)
    pub wipe_idle: Vec<DesiredPeer>,
}

pub fn compute_plan(desired: &[DesiredPeer], live: &[LivePeer], now: u64) -> SyncPlan {
    let mut plan = SyncPlan::default();

    // Index active desired peers (ignore anything already expired)
    let active_desired: HashMap<&str, &DesiredPeer> = desired
        .iter()
        .filter(|p| p.expires_at > now)
        .map(|p| (p.public_key.as_str(), p))
        .collect();

    let mut live_keys: HashSet<&str> = HashSet::new();

    for lp in live {
        live_keys.insert(lp.public_key.as_str());

        match active_desired.get(lp.public_key.as_str()) {
            // 1. Live in wg0, but no longer active/paid -> remove
            None => plan.remove.push(lp.public_key.clone()),
            // 2. Still active, check if it has a stale IP/handshake older than 3 minutes
            Some(dp) => {
                let is_idle = lp.last_handshake > 0
                    && now.saturating_sub(lp.last_handshake) >= IDLE_WIPE_SECS;
                if is_idle || (lp.last_handshake == 0 && lp.has_endpoint) {
                    plan.wipe_idle.push((*dp).clone());
                }
            }
        }
    }

    // 3. Active in desired list, not yet in wg0 -> add
    for dp in active_desired.values() {
        if !live_keys.contains(dp.public_key.as_str()) {
            plan.add.push((*dp).clone());
        }
    }

    plan
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer(key: &str, expires_at: u64) -> DesiredPeer {
        DesiredPeer {
            public_key: key.to_string(),
            ipv4: "10.64.0.2".to_string(),
            ipv6: "fd64:da7a::2".to_string(),
            expires_at,
        }
    }

    #[test]
    fn expired_peer_is_removed_and_not_added() {
        let now = 1000;
        let desired = vec![peer("key_expired", 900), peer("key_new", 2000)];
        let live = vec![LivePeer {
            public_key: "key_expired".to_string(),
            last_handshake: 850,
            has_endpoint: true,
        }];

        let plan = compute_plan(&desired, &live, now);
        assert_eq!(plan.remove, vec!["key_expired"]);
        assert_eq!(plan.add.len(), 1);
        assert_eq!(plan.add[0].public_key, "key_new");
        assert!(plan.wipe_idle.is_empty());
    }

    #[test]
    fn idle_peer_over_180s_is_wiped() {
        let now = 1000;
        let desired = vec![peer("key_idle", 2000)];
        let live = vec![LivePeer {
            public_key: "key_idle".to_string(),
            last_handshake: now - 181,
            has_endpoint: true,
        }];

        let plan = compute_plan(&desired, &live, now);
        assert!(plan.remove.is_empty());
        assert!(plan.add.is_empty());
        assert_eq!(plan.wipe_idle.len(), 1);
        assert_eq!(plan.wipe_idle[0].public_key, "key_idle");
    }

    #[test]
    fn active_recent_peer_is_untouched() {
        let now = 1000;
        let desired = vec![peer("key_active", 2000)];
        let live = vec![LivePeer {
            public_key: "key_active".to_string(),
            last_handshake: now - 30,
            has_endpoint: true,
        }];

        let plan = compute_plan(&desired, &live, now);
        assert_eq!(plan, SyncPlan::default());
    }

    #[test]
    fn unhandshook_peer_with_stale_endpoint_is_wiped() {
        let now = 1000;
        let desired = vec![peer("key_stale", 2000)];
        let live = vec![LivePeer {
            public_key: "key_stale".to_string(),
            last_handshake: 0,
            has_endpoint: true,
        }];

        let plan = compute_plan(&desired, &live, now);
        assert_eq!(plan.wipe_idle.len(), 1);
        assert_eq!(plan.wipe_idle[0].public_key, "key_stale");
    }
}
