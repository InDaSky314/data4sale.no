mod sync;
mod wg;

use std::env;
use std::fs;
use std::process::ExitCode;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::sync::RelayResponse;

enum PeerSource {
    Http {
        url: String,
        token: String,
        agent: ureq::Agent,
    },
    File {
        path: String,
    },
}

impl PeerSource {
    fn from_env() -> Result<Self, String> {
        if let Ok(url) = env::var("ND4S_API_URL") {
            let url = url.trim().to_string();
            if !url.starts_with("https://") {
                return Err("ND4S_API_URL must start with https://".to_string());
            }
            let token = load_relay_token()?;
            let config = ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(15)))
                .build();
            let agent: ureq::Agent = config.into();
            Ok(Self::Http { url, token, agent })
        } else {
            let path =
                env::var("ND4S_PEERS_FILE").unwrap_or_else(|_| "/run/nd4sd/peers.json".to_string());
            Ok(Self::File { path })
        }
    }

    fn describe(&self) -> String {
        match self {
            Self::Http { url, .. } => format!("https({url})"),
            Self::File { path } => format!("file({path})"),
        }
    }

    fn fetch(&self) -> Result<RelayResponse, String> {
        let raw = match self {
            Self::Http { url, token, agent } => {
                let mut resp = agent
                    .get(url)
                    .header("Authorization", &format!("Bearer {token}"))
                    .header("User-Agent", concat!("nd4sd/", env!("CARGO_PKG_VERSION")))
                    .call()
                    .map_err(|e| format!("http GET failed: {e}"))?;
                resp.body_mut()
                    .read_to_string()
                    .map_err(|e| format!("failed to read http body: {e}"))?
            }
            Self::File { path } => {
                fs::read_to_string(path).map_err(|e| format!("failed to read {path}: {e}"))?
            }
        };

        serde_json::from_str(&raw).map_err(|e| format!("failed to parse peers JSON: {e}"))
    }
}

fn load_relay_token() -> Result<String, String> {
    if let Ok(path) = env::var("ND4S_RELAY_TOKEN_FILE") {
        let token = fs::read_to_string(&path)
            .map_err(|e| format!("failed to read ND4S_RELAY_TOKEN_FILE ({path}): {e}"))?;
        let trimmed = token.trim().to_string();
        if trimmed.is_empty() {
            return Err(format!("ND4S_RELAY_TOKEN_FILE ({path}) is empty"));
        }
        return Ok(trimmed);
    }

    if let Ok(token) = env::var("ND4S_RELAY_TOKEN") {
        let trimmed = token.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }

    Err(
        "ND4S_API_URL is set, but neither ND4S_RELAY_TOKEN_FILE nor ND4S_RELAY_TOKEN is configured"
            .to_string(),
    )
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn run_tick(iface: &str, source: &PeerSource) -> Result<(), String> {
    let resp = source.fetch()?;
    let live = wg::read_live_peers(iface)?;
    let now = now_unix();
    let plan = sync::compute_plan(&resp.peers, &live, now);

    wg::apply_plan(iface, &plan)?;

    // Counts only: never log keys or IPs.
    let invalid = resp.peers.iter().filter(|p| !p.is_valid()).count();
    eprintln!(
        "nd4sd: sync ok (snapshot={} desired={} invalid={invalid} live={} +{} -{} ~{})",
        resp.generated_at,
        resp.peers.len(),
        live.len(),
        plan.add.len(),
        plan.remove.len(),
        plan.reset.len(),
    );
    Ok(())
}

fn main() -> ExitCode {
    let iface = env::var("ND4S_WG_IFACE").unwrap_or_else(|_| "wg0".to_string());
    let poll_secs: u64 = env::var("ND4S_POLL_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|&s| s > 0)
        .unwrap_or(60);
    let once = env::args().any(|a| a == "--once");

    let source = match PeerSource::from_env() {
        Ok(s) => s,
        Err(err) => {
            eprintln!("nd4sd: config error: {err}");
            return ExitCode::FAILURE;
        }
    };

    eprintln!(
        "nd4sd: starting (iface={iface} source={} poll_secs={poll_secs} once={once})",
        source.describe()
    );

    loop {
        match run_tick(&iface, &source) {
            Ok(()) if once => return ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("nd4sd: tick error: {err}");
                if once {
                    return ExitCode::FAILURE;
                }
            }
            Ok(()) => {}
        }
        thread::sleep(Duration::from_secs(poll_secs));
    }
}
