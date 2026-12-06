//! Orkivo Host listener (ADR 0009): WebSocket over TLS with a pinned self-signed certificate.
//! A connection's first message either pairs a new device with a one-time code or
//! authenticates a paired device with its key; anything else is closed. Nothing here starts on
//! its own: the caller decides when the Host runs.
use crate::session::{SessionEvent, Supervisor};
use crate::storage::{HostDevice, Store};
use crate::{Error, Result};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;
use tokio_rustls::rustls::{self, pki_types};
use tokio_rustls::{TlsAcceptor, TlsConnector};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Message, http::StatusCode};
use tokio_util::sync::CancellationToken;

/// Time a client has to finish TLS, the WebSocket upgrade and send its first message.
pub const AUTH_TIMEOUT: Duration = Duration::from_secs(5);
/// Largest message a client may send (ADR 0009).
pub const MAX_MESSAGE: usize = 64 * 1024;
pub const CODE_TTL: Duration = Duration::from_secs(5 * 60);
const CODE_LEN: usize = 8;
const CODE_ATTEMPTS: u32 = 5;
/// No 0/O, 1/I/L: easy to read aloud and type (31 symbols, about 40 bits for 8).
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_CONNECTIONS: usize = 16;
const ATTEMPTS_PER_MINUTE: u32 = 10;
const MAX_DEVICE_NAME: usize = 64;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum ClientMsg {
    Auth {
        key: String,
    },
    Pair {
        code: String,
        name: String,
    },
    /// Shared sessions.
    List,
    /// Streams one shared session: scrollback, then live output as binary frames.
    Watch {
        session: String,
    },
    Unwatch,
    /// Needs the device's `stop` scope and a shared session.
    Stop {
        session: String,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum HostMsg {
    Ready,
    Paired {
        device_id: String,
        key: String,
    },
    Sessions {
        sessions: Vec<RemoteSession>,
    },
    /// Output was dropped because this viewer fell behind.
    Lagged,
    /// The watched session ended (exit) or is no longer shared or available (`exit_code` null).
    Ended {
        exit_code: Option<i64>,
    },
    /// Reply to `stop`: `message` says why it was refused.
    StopResult {
        ok: bool,
        message: Option<String>,
    },
}

/// A shared session as a paired device sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSession {
    pub id: String,
    pub workspace: String,
    pub provider: String,
    pub started_at: String,
}

/// Output frames a slow viewer may have queued before output is dropped.
const VIEWER_QUEUE: usize = 64;
/// At most one remote Stop per second per connection (ADR 0009).
const STOP_INTERVAL: Duration = Duration::from_secs(1);

/// Refuses addresses that would expose the Host beyond the one interface the user chose.
pub fn check_bind(addr: SocketAddr) -> Result<()> {
    let ip = addr.ip();
    if ip.is_unspecified() || ip.is_multicast() {
        return Err(Error::InvalidInput(
            "choose one address of this machine, such as its Tailscale IP; listening on all interfaces is not allowed".into(),
        ));
    }
    if ip.is_loopback() && !cfg!(test) {
        return Err(Error::InvalidInput(
            "a loopback address cannot be reached from another device".into(),
        ));
    }
    if addr.port() == 0 && !cfg!(test) {
        return Err(Error::InvalidInput(
            "choose a port between 1 and 65535".into(),
        ));
    }
    Ok(())
}

/// The Host's TLS certificate and key. Clients pin `fingerprint`.
pub struct HostIdentity {
    cert: pki_types::CertificateDer<'static>,
    key: Vec<u8>,
    pub fingerprint: String,
}

impl HostIdentity {
    pub fn generate() -> Result<Self> {
        let c = rcgen::generate_simple_self_signed(vec!["orkivo-host".into()])
            .map_err(|_| Error::Io("could not create the Host certificate".into()))?;
        Ok(Self::from_parts(
            c.cert.der().clone(),
            c.signing_key.serialize_der(),
        ))
    }

    fn from_parts(cert: pki_types::CertificateDer<'static>, key: Vec<u8>) -> Self {
        Self {
            fingerprint: fingerprint(&cert),
            cert,
            key,
        }
    }

    /// Text form for the OS credential store: `<key hex>.<cert hex>`.
    pub fn to_secret(&self) -> String {
        format!("{}.{}", hex(&self.key), hex(&self.cert))
    }

    pub fn from_secret(s: &str) -> Result<Self> {
        let bad = || Error::CredentialStore("the stored Host identity is unreadable".into());
        let (k, c) = s.split_once('.').ok_or_else(bad)?;
        let (key, cert) = (unhex(k).ok_or_else(bad)?, unhex(c).ok_or_else(bad)?);
        Ok(Self::from_parts(cert.into(), key))
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

/// Lowercase hex SHA-256 of a DER certificate.
pub fn fingerprint(der: &[u8]) -> String {
    hex(&Sha256::digest(der))
}

fn key_hash(key: &str) -> String {
    hex(&Sha256::digest(key.as_bytes()))
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::aws_lc_rs::default_provider())
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut b = [0u8; N];
    provider()
        .secure_random
        .fill(&mut b)
        .map_err(|_| Error::Io("no secure random source".into()))?;
    Ok(b)
}

fn tls_err(_: rustls::Error) -> Error {
    Error::Io("TLS setup failed".into())
}

struct Pairing {
    code: String,
    can_stop: bool,
    expires: Instant,
    attempts: u32,
}

struct Shared {
    store: Store,
    sup: Arc<Supervisor>,
    pairing: Mutex<Option<Pairing>>,
    /// Open authenticated connection per device; cancelled on revoke or a newer connection.
    conns: Mutex<HashMap<String, (u64, CancellationToken)>>,
    next_conn: std::sync::atomic::AtomicU64,
    attempts: Mutex<HashMap<IpAddr, (Instant, u32)>>,
}

impl Shared {
    /// At most `ATTEMPTS_PER_MINUTE` connections per address per minute.
    fn allow(&self, ip: IpAddr) -> bool {
        let mut m = self.attempts.lock().unwrap();
        let now = Instant::now();
        m.retain(|_, (t, _)| now.duration_since(*t) < Duration::from_secs(60));
        let e = m.entry(ip).or_insert((now, 0));
        e.1 += 1;
        e.1 <= ATTEMPTS_PER_MINUTE
    }

    /// Checks a pairing code. Wrong codes count against the attempt limit; the code is used up
    /// on success.
    fn redeem(&self, code: &str) -> Option<bool> {
        let mut p = self.pairing.lock().unwrap();
        let cur = p.as_mut()?;
        if Instant::now() >= cur.expires {
            *p = None;
            return None;
        }
        if cur.code != code.trim().to_ascii_uppercase() {
            cur.attempts += 1;
            if cur.attempts >= CODE_ATTEMPTS {
                *p = None;
            }
            return None;
        }
        p.take().map(|c| c.can_stop)
    }
}

/// A new pairing code, shown on the Host.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingCode {
    pub code: String,
    pub expires_in_secs: u64,
}

/// A running Host. Dropping it or calling `stop` closes the listener and every connection.
pub struct Host {
    addr: SocketAddr,
    pub fingerprint: String,
    stop: CancellationToken,
    shared: Arc<Shared>,
}

impl Host {
    pub async fn start(
        addr: SocketAddr,
        id: HostIdentity,
        store: Store,
        sup: Arc<Supervisor>,
    ) -> Result<Host> {
        check_bind(addr)?;
        let fingerprint = id.fingerprint.clone();
        let config = rustls::ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .map_err(tls_err)?
            .with_no_client_auth()
            .with_single_cert(
                vec![id.cert],
                pki_types::PrivateKeyDer::Pkcs8(id.key.into()),
            )
            .map_err(tls_err)?;
        let listener = TcpListener::bind(addr).await.map_err(|e| match e.kind() {
            std::io::ErrorKind::AddrNotAvailable => {
                Error::InvalidInput(format!("{} is not an address of this machine", addr.ip()))
            }
            std::io::ErrorKind::AddrInUse => {
                Error::Conflict(format!("port {} is already in use", addr.port()))
            }
            _ => Error::from(e),
        })?;
        let addr = listener.local_addr()?;
        let stop = CancellationToken::new();
        let shared = Arc::new(Shared {
            store,
            sup,
            pairing: Mutex::new(None),
            conns: Mutex::new(HashMap::new()),
            next_conn: Default::default(),
            attempts: Mutex::new(HashMap::new()),
        });
        tokio::spawn(accept_loop(
            listener,
            TlsAcceptor::from(Arc::new(config)),
            shared.clone(),
            stop.clone(),
        ));
        Ok(Host {
            addr,
            fingerprint,
            stop,
            shared,
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    /// Replaces any earlier code. `can_stop` is granted to the device that redeems it.
    pub fn pairing_code(&self, can_stop: bool) -> Result<PairingCode> {
        self.pairing_code_with_ttl(can_stop, CODE_TTL)
    }

    fn pairing_code_with_ttl(&self, can_stop: bool, ttl: Duration) -> Result<PairingCode> {
        // Rejection sampling keeps every symbol equally likely.
        let mut code = String::with_capacity(CODE_LEN);
        while code.len() < CODE_LEN {
            for b in random::<16>()? {
                let limit = 256 - 256 % CODE_ALPHABET.len();
                if (b as usize) < limit && code.len() < CODE_LEN {
                    code.push(CODE_ALPHABET[b as usize % CODE_ALPHABET.len()] as char);
                }
            }
        }
        let store = self.shared.store.clone();
        tokio::spawn(async move { store.audit("code_created", None, None).await });
        *self.shared.pairing.lock().unwrap() = Some(Pairing {
            code: code.clone(),
            can_stop,
            expires: Instant::now() + ttl,
            attempts: 0,
        });
        Ok(PairingCode {
            code,
            expires_in_secs: ttl.as_secs(),
        })
    }

    pub fn cancel_pairing(&self) {
        *self.shared.pairing.lock().unwrap() = None;
    }

    /// Removes the device and closes its open connection at once.
    pub async fn revoke(&self, device_id: &str) -> Result<()> {
        revoke_device(&self.shared.store, device_id).await?;
        self.disconnect(device_id);
        Ok(())
    }

    pub fn disconnect(&self, device_id: &str) {
        if let Some((_, t)) = self.shared.conns.lock().unwrap().remove(device_id) {
            t.cancel();
        }
    }

    pub fn stop(&self) {
        self.stop.cancel();
    }
}

/// Revoking works while the Host is off too; it then only removes the record.
pub async fn revoke_device(store: &Store, device_id: &str) -> Result<()> {
    let name = store
        .list_devices()
        .await?
        .into_iter()
        .find(|d| d.id == device_id)
        .ok_or(Error::NotFound)?
        .name;
    store.delete_device(device_id).await?;
    store.audit("revoked", Some((device_id, &name)), None).await
}

impl Drop for Host {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

async fn accept_loop(
    listener: TcpListener,
    tls: TlsAcceptor,
    shared: Arc<Shared>,
    stop: CancellationToken,
) {
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        let (tcp, peer) = tokio::select! {
            _ = stop.cancelled() => return,
            r = listener.accept() => match r { Ok(c) => c, Err(_) => continue },
        };
        // Over a limit: drop the socket instead of queueing work.
        if !shared.allow(peer.ip()) {
            continue;
        }
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let (tls, shared, stop) = (tls.clone(), shared.clone(), stop.clone());
        tokio::spawn(async move {
            serve(tcp, peer, tls, shared, stop).await;
            drop(slot);
        });
    }
}

fn ws_config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE))
}

fn valid_name(name: &str) -> Option<String> {
    let n = name.trim();
    (!n.is_empty() && n.chars().count() <= MAX_DEVICE_NAME && !n.chars().any(char::is_control))
        .then(|| n.to_owned())
}

async fn serve(
    tcp: TcpStream,
    peer: SocketAddr,
    tls: TlsAcceptor,
    shared: Arc<Shared>,
    stop: CancellationToken,
) {
    let from = peer.ip().to_string();
    let audit = |event: &'static str, device: Option<(&str, &str)>| {
        let (store, from) = (shared.store.clone(), from.clone());
        let device = device.map(|(i, n)| (i.to_owned(), n.to_owned()));
        async move {
            let d = device.as_ref().map(|(i, n)| (i.as_str(), n.as_str()));
            let _ = store.audit(event, d, Some(&from)).await;
        }
    };
    let handshake = async {
        let stream = tls.accept(tcp).await.ok()?;
        // Browsers always send Origin; the Orkivo client never does (ADR 0009).
        let no_origin =
            |req: &Request, res: Response| -> std::result::Result<Response, ErrorResponse> {
                if req.headers().contains_key("origin") {
                    let mut e = ErrorResponse::new(None);
                    *e.status_mut() = StatusCode::FORBIDDEN;
                    return Err(e);
                }
                Ok(res)
            };
        let mut ws =
            tokio_tungstenite::accept_hdr_async_with_config(stream, no_origin, Some(ws_config()))
                .await
                .ok()?;
        let first = match ws.next().await {
            Some(Ok(Message::Text(t))) => serde_json::from_str::<ClientMsg>(&t).ok(),
            _ => None,
        };
        Some((ws, first))
    };
    let (mut ws, first) = tokio::select! {
        _ = stop.cancelled() => return,
        r = tokio::time::timeout(AUTH_TIMEOUT, handshake) => match r {
            Ok(Some(v)) => v,
            _ => return,
        },
    };
    let refuse = CloseFrame {
        code: CloseCode::Policy,
        reason: "unauthorized".into(),
    };
    let reply = |m: HostMsg| Message::text(serde_json::to_string(&m).expect("plain struct"));
    match first {
        Some(ClientMsg::Pair { code, name }) => {
            let (Some(name), Some(can_stop)) = (valid_name(&name), shared.redeem(&code)) else {
                audit("pair_failed", None).await;
                let _ = ws.close(Some(refuse)).await;
                return;
            };
            let Ok(key) = random::<32>().map(|b| hex(&b)) else {
                return;
            };
            let Ok(device) = shared
                .store
                .insert_device(&name, &key_hash(&key), can_stop)
                .await
            else {
                return;
            };
            audit("paired", Some((&device.id, &device.name))).await;
            // The key is sent once; only its hash stays here.
            let _ = ws
                .send(reply(HostMsg::Paired {
                    device_id: device.id,
                    key,
                }))
                .await;
            let _ = ws.close(None).await;
        }
        Some(ClientMsg::Auth { key }) => {
            let device = match shared.store.device_by_key_hash(&key_hash(&key)).await {
                Ok(Some(d)) => d,
                _ => {
                    audit("auth_failed", None).await;
                    let _ = ws.close(Some(refuse)).await;
                    return;
                }
            };
            // One connection per device: a newer one replaces the older.
            let token = stop.child_token();
            let conn = shared
                .next_conn
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            if let Some((_, old)) = shared
                .conns
                .lock()
                .unwrap()
                .insert(device.id.clone(), (conn, token.clone()))
            {
                old.cancel();
            }
            audit("connected", Some((&device.id, &device.name))).await;
            if ws.send(reply(HostMsg::Ready)).await.is_ok() {
                session_loop(&mut ws, &shared, &device, &from, &token).await;
            }
            let _ = ws.close(Some(refuse_or_normal(token.is_cancelled()))).await;
            {
                let mut conns = shared.conns.lock().unwrap();
                if conns.get(&device.id).is_some_and(|(c, _)| *c == conn) {
                    conns.remove(&device.id);
                }
            }
            audit("disconnected", Some((&device.id, &device.name))).await;
        }
        _ => {
            audit("auth_failed", None).await;
            let _ = ws.close(Some(refuse)).await;
        }
    }
}

fn text(m: &HostMsg) -> Message {
    Message::text(serde_json::to_string(m).expect("plain struct"))
}

async fn shared_sessions(shared: &Shared) -> Vec<RemoteSession> {
    let ids = shared.sup.shared_ids();
    let mut out = Vec::new();
    for r in shared.store.list_sessions(500).await.unwrap_or_default() {
        if !ids.contains(&r.id) {
            continue;
        }
        let workspace = shared
            .store
            .get_workspace(&r.workspace_id)
            .await
            .map(|w| w.name);
        let provider = shared
            .store
            .get_profile(&r.connection_profile_id)
            .await
            .map(|p| p.label);
        out.push(RemoteSession {
            id: r.id,
            workspace: workspace.unwrap_or_default(),
            provider: provider.unwrap_or_default(),
            started_at: r.started_at,
        });
    }
    out
}

/// Requests from an authenticated device until it leaves, is revoked or the Host stops.
async fn session_loop(
    ws: &mut tokio_tungstenite::WebSocketStream<tokio_rustls::server::TlsStream<TcpStream>>,
    shared: &Shared,
    device: &HostDevice,
    from: &str,
    token: &CancellationToken,
) {
    type Watch = (
        String,
        u64,
        tokio::sync::mpsc::Receiver<SessionEvent>,
        Arc<std::sync::atomic::AtomicBool>,
    );
    let mut watch: Option<Watch> = None;
    let mut last_stop: Option<Instant> = None;
    let unwatch = |w: &mut Option<Watch>| {
        if let Some((id, wid, ..)) = w.take() {
            shared.sup.unwatch(&id, wid);
        }
    };
    loop {
        let event = async {
            match watch.as_mut() {
                Some((_, _, rx, _)) => rx.recv().await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            _ = token.cancelled() => break,
            ev = event => {
                let lagged = watch.as_ref().is_some_and(|w| w.3.swap(false, std::sync::atomic::Ordering::Relaxed));
                if lagged && ws.send(text(&HostMsg::Lagged)).await.is_err() {
                    break;
                }
                let sent = match ev {
                    Some(SessionEvent::Output { data, .. }) => ws.send(Message::binary(data)).await,
                    Some(SessionEvent::Exit { exit_code, .. }) => {
                        watch = None;
                        ws.send(text(&HostMsg::Ended { exit_code })).await
                    }
                    Some(SessionEvent::State { .. }) => Ok(()),
                    // Unshared: the supervisor dropped this viewer.
                    None => {
                        watch = None;
                        ws.send(text(&HostMsg::Ended { exit_code: None })).await
                    }
                };
                if sent.is_err() {
                    break;
                }
            }
            m = ws.next() => {
                let msg = match m {
                    Some(Ok(Message::Text(t))) => serde_json::from_str::<ClientMsg>(&t).ok(),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break,
                };
                let sent = match msg {
                    Some(ClientMsg::List) => ws.send(text(&HostMsg::Sessions { sessions: shared_sessions(shared).await })).await,
                    Some(ClientMsg::Watch { session }) => {
                        unwatch(&mut watch);
                        let (tx, rx) = tokio::sync::mpsc::channel(VIEWER_QUEUE);
                        let lagged = Arc::new(std::sync::atomic::AtomicBool::new(false));
                        let flag = lagged.clone();
                        let sink: crate::session::Sink = Arc::new(move |ev| {
                            if tx.try_send(ev).is_err() {
                                flag.store(true, std::sync::atomic::Ordering::Relaxed);
                            }
                        });
                        match shared.sup.watch(&session, sink) {
                            Ok((wid, back)) => {
                                let _ = shared.store.audit_session("watched", Some((&device.id, &device.name)), Some(from), Some(&session)).await;
                                watch = Some((session, wid, rx, lagged));
                                ws.send(Message::binary(back)).await
                            }
                            Err(_) => ws.send(text(&HostMsg::Ended { exit_code: None })).await,
                        }
                    }
                    Some(ClientMsg::Stop { session }) => {
                        let refused = |m: &str| Some(m.to_owned());
                        let why = if !device.can_stop {
                            refused("this device may only watch; pair it again with stop allowed")
                        } else if last_stop.is_some_and(|t| t.elapsed() < STOP_INTERVAL) {
                            refused("too many stop requests; try again in a second")
                        } else if !shared.sup.shared_ids().contains(&session) {
                            refused("that session is not shared or has ended")
                        } else {
                            last_stop = Some(Instant::now());
                            shared.sup.stop(&session).err().map(|e| e.to_string())
                        };
                        let event = if why.is_none() { "remote_stop" } else { "remote_stop_refused" };
                        let _ = shared.store.audit_session(event, Some((&device.id, &device.name)), Some(from), Some(&session)).await;
                        ws.send(text(&HostMsg::StopResult { ok: why.is_none(), message: why })).await
                    }
                    Some(ClientMsg::Unwatch) => {
                        unwatch(&mut watch);
                        Ok(())
                    }
                    // Auth, pair or anything unknown after authentication.
                    _ => break,
                };
                if sent.is_err() {
                    break;
                }
            }
        }
    }
    unwatch(&mut watch);
}

fn refuse_or_normal(cancelled: bool) -> CloseFrame {
    if cancelled {
        CloseFrame {
            code: CloseCode::Policy,
            reason: "disconnected by the host".into(),
        }
    } else {
        CloseFrame {
            code: CloseCode::Normal,
            reason: "".into(),
        }
    }
}

/// Client TLS config that accepts only the certificate with this fingerprint (no CA, no name).
pub fn pinned_client(fingerprint: &str) -> Result<TlsConnector> {
    let config = rustls::ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(tls_err)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned {
            fingerprint: fingerprint.trim().to_ascii_lowercase(),
            algs: provider().signature_verification_algorithms,
        }))
        .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

#[derive(Debug)]
struct Pinned {
    fingerprint: String,
    algs: rustls::crypto::WebPkiSupportedAlgorithms,
}

impl rustls::client::danger::ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end_entity: &pki_types::CertificateDer<'_>,
        _: &[pki_types::CertificateDer<'_>],
        _: &pki_types::ServerName<'_>,
        _: &[u8],
        _: pki_types::UnixTime,
    ) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        if fingerprint(end_entity) == self.fingerprint {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(
                "Host certificate does not match the paired one".into(),
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.algs.supported_schemes()
    }
}

pub type ClientWs = tokio_tungstenite::WebSocketStream<tokio_rustls::client::TlsStream<TcpStream>>;

/// Opens a pinned connection to a Host.
pub async fn connect(addr: SocketAddr, fingerprint: &str) -> Result<ClientWs> {
    let fail = |_| {
        Error::Io(format!(
            "could not reach the Host at {addr} with the paired certificate"
        ))
    };
    let tcp = tokio::time::timeout(AUTH_TIMEOUT, TcpStream::connect(addr))
        .await
        .map_err(|_| Error::Io(format!("the Host at {addr} did not answer")))??;
    let name = pki_types::ServerName::try_from("orkivo-host").expect("static name");
    let tls = pinned_client(fingerprint)?
        .connect(name, tcp)
        .await
        .map_err(fail)?;
    let req = format!("wss://{addr}/")
        .into_client_request()
        .map_err(|_| Error::InvalidInput("bad Host address".into()))?;
    let (ws, _) = tokio_tungstenite::client_async_with_config(req, tls, Some(ws_config()))
        .await
        .map_err(|_| Error::Io(format!("the Host at {addr} refused the connection")))?;
    Ok(ws)
}

/// Pairs this device with a Host using a code shown there. Returns `(device id, device key)`;
/// the caller stores the key in the OS credential store.
pub async fn pair(
    addr: SocketAddr,
    fingerprint: &str,
    code: &str,
    name: &str,
) -> Result<(String, String)> {
    let mut ws = connect(addr, fingerprint).await?;
    let msg = serde_json::json!({"type": "pair", "code": code, "name": name}).to_string();
    ws.send(Message::text(msg))
        .await
        .map_err(|_| Error::Io("the Host closed the connection".into()))?;
    match ws.next().await {
        Some(Ok(Message::Text(t))) => match serde_json::from_str(&t) {
            Ok(HostMsg::Paired { device_id, key }) => Ok((device_id, key)),
            _ => Err(Error::Io("unexpected reply from the Host".into())),
        },
        _ => Err(Error::InvalidInput(
            "the Host refused the code; it may be wrong, used or expired".into(),
        )),
    }
}

/// Connects and authenticates with a device key; returns the connection once the Host is ready.
pub async fn open(addr: SocketAddr, fingerprint: &str, key: &str) -> Result<ClientWs> {
    let mut ws = connect(addr, fingerprint).await?;
    let msg = serde_json::json!({"type": "auth", "key": key}).to_string();
    let gone = || Error::Io("the Host closed the connection".into());
    ws.send(Message::text(msg)).await.map_err(|_| gone())?;
    match ws.next().await {
        Some(Ok(Message::Text(t))) if matches!(serde_json::from_str(&t), Ok(HostMsg::Ready)) => {
            Ok(ws)
        }
        _ => Err(Error::InvalidInput(
            "the Host no longer accepts this device; pair it again".into(),
        )),
    }
}

/// Something a watching client receives.
#[derive(Debug, Clone, PartialEq)]
pub enum RemoteEvent {
    Sessions(Vec<RemoteSession>),
    Output(Vec<u8>),
    Lagged,
    Ended { exit_code: Option<i64> },
    StopResult { ok: bool, message: Option<String> },
}

/// Parses one frame from the Host. `None` for pings and anything unexpected.
pub fn parse_frame(m: Message) -> Option<RemoteEvent> {
    match m {
        Message::Binary(b) => Some(RemoteEvent::Output(b.to_vec())),
        Message::Text(t) => match serde_json::from_str(&t).ok()? {
            HostMsg::Sessions { sessions } => Some(RemoteEvent::Sessions(sessions)),
            HostMsg::Lagged => Some(RemoteEvent::Lagged),
            HostMsg::Ended { exit_code } => Some(RemoteEvent::Ended { exit_code }),
            HostMsg::StopResult { ok, message } => Some(RemoteEvent::StopResult { ok, message }),
            _ => None,
        },
        _ => None,
    }
}

/// Lists a Host's shared sessions.
pub async fn remote_list(
    addr: SocketAddr,
    fingerprint: &str,
    key: &str,
) -> Result<Vec<RemoteSession>> {
    let mut ws = open(addr, fingerprint, key).await?;
    let gone = || Error::Io("the Host closed the connection".into());
    ws.send(request_list()).await.map_err(|_| gone())?;
    while let Some(Ok(m)) = ws.next().await {
        if let Some(RemoteEvent::Sessions(list)) = parse_frame(m) {
            let _ = ws.close(None).await;
            return Ok(list);
        }
    }
    Err(gone())
}

/// A stream of one shared session. Output is read-only; the only request is Stop, sent
/// through its `RemoteControl` on the same connection.
pub struct RemoteStream {
    ws: ClientWs,
    stops: tokio::sync::mpsc::Receiver<String>,
}

/// Sends Stop for the watched session over the watch connection.
#[derive(Clone)]
pub struct RemoteControl(tokio::sync::mpsc::Sender<String>);

impl RemoteControl {
    pub fn stop(&self, session: &str) -> Result<()> {
        self.0.try_send(session.to_owned()).map_err(|_| Error::Busy)
    }
}

impl RemoteStream {
    /// `None` once the connection is gone.
    pub async fn next(&mut self) -> Option<RemoteEvent> {
        loop {
            tokio::select! {
                m = self.ws.next() => match m {
                    Some(Ok(m)) => {
                        if let Some(e) = parse_frame(m) {
                            return Some(e);
                        }
                    }
                    _ => return None,
                },
                Some(session) = self.stops.recv() => {
                    let msg = serde_json::json!({"type": "stop", "session": session}).to_string();
                    if self.ws.send(Message::text(msg)).await.is_err() {
                        return None;
                    }
                }
            }
        }
    }

    pub async fn close(mut self) {
        let _ = self.ws.close(None).await;
    }
}

pub async fn remote_watch(
    addr: SocketAddr,
    fingerprint: &str,
    key: &str,
    session: &str,
) -> Result<(RemoteStream, RemoteControl)> {
    let mut ws = open(addr, fingerprint, key).await?;
    ws.send(request_watch(session))
        .await
        .map_err(|_| Error::Io("the Host closed the connection".into()))?;
    let (tx, stops) = tokio::sync::mpsc::channel(1);
    Ok((RemoteStream { ws, stops }, RemoteControl(tx)))
}

/// Client requests after `open`.
pub fn request_list() -> Message {
    Message::text(r#"{"type":"list"}"#)
}

pub fn request_watch(session: &str) -> Message {
    Message::text(serde_json::json!({"type": "watch", "session": session}).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sup(store: &Store) -> Arc<Supervisor> {
        sup_with(store, crate::session::Limits::default())
    }

    fn sup_with(store: &Store, limits: crate::session::Limits) -> Arc<Supervisor> {
        Supervisor::new(store.clone(), tokio::runtime::Handle::current(), limits)
    }

    async fn host() -> (Host, Store, tempfile::TempDir) {
        let (h, store, _, tmp) = host_with_sup().await;
        (h, store, tmp)
    }

    async fn host_with_sup() -> (Host, Store, Arc<Supervisor>, tempfile::TempDir) {
        host_with_limits(crate::session::Limits::default()).await
    }

    async fn host_with_limits(
        limits: crate::session::Limits,
    ) -> (Host, Store, Arc<Supervisor>, tempfile::TempDir) {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("t.db")).await.unwrap();
        let id = HostIdentity::generate().unwrap();
        let sup = sup_with(&store, limits);
        let h = Host::start(
            "127.0.0.1:0".parse().unwrap(),
            id,
            store.clone(),
            sup.clone(),
        )
        .await
        .unwrap();
        (h, store, sup, tmp)
    }

    async fn send_first(h: &Host, msg: &str) -> (ClientWs, Option<Message>) {
        let mut ws = connect(h.local_addr(), &h.fingerprint).await.unwrap();
        ws.send(Message::text(msg)).await.unwrap();
        let m = ws.next().await.and_then(|m| m.ok());
        (ws, m)
    }

    fn is_policy_close(m: &Option<Message>) -> bool {
        matches!(m, Some(Message::Close(Some(f))) if f.code == CloseCode::Policy)
    }

    fn auth(key: &str) -> String {
        serde_json::json!({"type": "auth", "key": key}).to_string()
    }

    async fn paired(h: &Host, can_stop: bool) -> (String, String) {
        let c = h.pairing_code(can_stop).unwrap();
        pair(h.local_addr(), &h.fingerprint, &c.code, "Laptop")
            .await
            .unwrap()
    }

    #[test]
    fn binding_to_all_interfaces_is_refused() {
        for a in ["0.0.0.0:7000", "[::]:7000", "224.0.0.1:7000"] {
            assert_eq!(
                check_bind(a.parse().unwrap()).unwrap_err().code(),
                "INVALID_INPUT"
            );
        }
        assert!(check_bind("100.64.1.2:7000".parse().unwrap()).is_ok());
    }

    #[test]
    fn identity_round_trips_through_its_secret_form() {
        let id = HostIdentity::generate().unwrap();
        let back = HostIdentity::from_secret(&id.to_secret()).unwrap();
        assert_eq!(back.fingerprint, id.fingerprint);
        assert_eq!(back.key, id.key);
        assert!(HostIdentity::from_secret("zz.00").is_err());
        assert!(HostIdentity::from_secret("abc").is_err());
    }

    #[tokio::test]
    async fn an_address_not_on_this_machine_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("t.db")).await.unwrap();
        let id = HostIdentity::generate().unwrap();
        // TEST-NET-3 (RFC 5737): never assigned to a local interface.
        let e = Host::start(
            "203.0.113.7:0".parse().unwrap(),
            id,
            store.clone(),
            sup(&store),
        )
        .await
        .err()
        .unwrap();
        assert_eq!(e.code(), "INVALID_INPUT");
    }

    #[tokio::test]
    async fn unpaired_and_malformed_requests_are_refused() {
        let (h, _s, _t) = host().await;
        for msg in [
            auth("anything").as_str(),
            r#"{"type":"stop","session":"x"}"#,
            r#"{"type":"auth","key":"k","extra":1}"#,
            "not json",
        ] {
            assert!(is_policy_close(&send_first(&h, msg).await.1), "{msg}");
        }
    }

    #[tokio::test]
    async fn pairing_gives_a_key_that_authenticates_and_is_stored_hashed() {
        let (h, store, _t) = host().await;
        let (id, key) = paired(&h, true).await;
        assert_eq!(key.len(), 64);
        let devs = store.list_devices().await.unwrap();
        assert_eq!(devs.len(), 1);
        assert_eq!(
            (devs[0].id.as_str(), devs[0].name.as_str(), devs[0].can_stop),
            (id.as_str(), "Laptop", true)
        );
        assert_ne!(devs[0].key_hash, key, "only the hash is stored");
        let (_ws, m) = send_first(&h, &auth(&key)).await;
        assert_eq!(m, Some(Message::text(r#"{"type":"ready"}"#)));
    }

    #[tokio::test]
    async fn a_code_works_once_and_not_after_it_expires() {
        let (h, store, _t) = host().await;
        let c = h.pairing_code(false).unwrap();
        pair(h.local_addr(), &h.fingerprint, &c.code.to_lowercase(), "A")
            .await
            .unwrap();
        let reused = pair(h.local_addr(), &h.fingerprint, &c.code, "B").await;
        assert_eq!(reused.unwrap_err().code(), "INVALID_INPUT");

        let c = h.pairing_code_with_ttl(false, Duration::ZERO).unwrap();
        let expired = pair(h.local_addr(), &h.fingerprint, &c.code, "C").await;
        assert_eq!(expired.unwrap_err().code(), "INVALID_INPUT");
        assert_eq!(store.list_devices().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn five_wrong_codes_cancel_the_code_and_bad_names_are_refused() {
        let (h, _s, _t) = host().await;
        let c = h.pairing_code(false).unwrap();
        assert!(
            pair(h.local_addr(), &h.fingerprint, &c.code, "")
                .await
                .is_err()
        );
        assert!(
            pair(h.local_addr(), &h.fingerprint, &c.code, "a\u{7}b")
                .await
                .is_err()
        );
        for _ in 0..5 {
            assert!(
                pair(h.local_addr(), &h.fingerprint, "WRONG", "X")
                    .await
                    .is_err()
            );
        }
        assert!(
            pair(h.local_addr(), &h.fingerprint, &c.code, "X")
                .await
                .is_err(),
            "code survived"
        );
    }

    #[tokio::test]
    async fn revoking_closes_the_open_connection_and_refuses_the_key() {
        let (h, store, _t) = host().await;
        let (id, key) = paired(&h, false).await;
        let (mut ws, m) = send_first(&h, &auth(&key)).await;
        assert!(matches!(m, Some(Message::Text(_))));
        h.revoke(&id).await.unwrap();
        let closed = tokio::time::timeout(Duration::from_secs(2), ws.next())
            .await
            .unwrap();
        assert!(!matches!(closed, Some(Ok(Message::Text(_)))));
        assert!(is_policy_close(&send_first(&h, &auth(&key)).await.1));
        assert!(store.list_devices().await.unwrap().is_empty());
        assert_eq!(h.revoke(&id).await.unwrap_err().code(), "NOT_FOUND");
    }

    #[tokio::test]
    async fn every_host_event_is_audited_without_secrets() {
        let (h, store, _t) = host().await;
        send_first(&h, &auth("not-a-key")).await;
        let c = h.pairing_code(false).unwrap();
        assert!(
            pair(h.local_addr(), &h.fingerprint, "WRONG", "X")
                .await
                .is_err()
        );
        let (id, key) = pair(h.local_addr(), &h.fingerprint, &c.code, "Laptop")
            .await
            .unwrap();
        let (ws, _) = send_first(&h, &auth(&key)).await;
        drop(ws);
        tokio::time::sleep(Duration::from_millis(100)).await;
        h.revoke(&id).await.unwrap();
        let log = store.list_audit(100).await.unwrap();
        let mut events: Vec<&str> = log.iter().rev().map(|e| e.event.as_str()).collect();
        // `code_created` is written from a spawned task, so its position may vary.
        events.retain(|e| *e != "code_created");
        assert_eq!(
            events,
            [
                "auth_failed",
                "pair_failed",
                "paired",
                "connected",
                "disconnected",
                "revoked"
            ]
        );
        assert!(log.iter().any(|e| e.event == "code_created"));
        let paired = log.iter().find(|e| e.event == "paired").unwrap();
        assert_eq!(paired.device_name.as_deref(), Some("Laptop"));
        assert_eq!(paired.address.as_deref(), Some("127.0.0.1"));
        let dump = format!("{log:?}");
        assert!(
            !dump.contains(&key) && !dump.contains(&c.code),
            "secret in the audit log"
        );
    }

    /// Starts a session from a script in a workspace at `tmp`, as the supervisor tests do.
    #[cfg(unix)]
    async fn session(
        store: &Store,
        sup: &Arc<Supervisor>,
        tmp: &tempfile::TempDir,
        script: &str,
    ) -> String {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp.path();
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        let ws = store
            .create_workspace(crate::storage::NewWorkspace {
                name: "Thesis".into(),
                root_path: Some(dir.to_string_lossy().into()),
                category: None,
            })
            .await
            .unwrap();
        let exe = dir.join("claude");
        std::fs::write(&exe, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        let t = crate::provider::verify_executable(&exe).unwrap();
        let p = store
            .upsert_profile(
                crate::provider::ProviderKind::ClaudeCode,
                "Claude Code",
                &t.path.to_string_lossy(),
                &t.fingerprint,
            )
            .await
            .unwrap();
        sup.start(&ws.id, &p.id, 24, 80, Arc::new(|_| {}))
            .await
            .unwrap()
            .id
    }

    #[cfg(unix)] // used only by the tests that start a real session
    async fn next_event(ws: &mut ClientWs) -> RemoteEvent {
        loop {
            let m = tokio::time::timeout(Duration::from_secs(5), ws.next())
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            if let Some(e) = parse_frame(m) {
                return e;
            }
        }
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_paired_device_lists_and_watches_only_shared_sessions() {
        let (h, store, sup, tmp) = host_with_sup().await;
        let id = session(
            &store,
            &sup,
            &tmp,
            "echo hello; read x; echo \"got:$x\"; read y",
        )
        .await;
        let (_, key) = paired(&h, false).await;
        let mut ws = open(h.local_addr(), &h.fingerprint, &key).await.unwrap();

        ws.send(request_list()).await.unwrap();
        assert_eq!(next_event(&mut ws).await, RemoteEvent::Sessions(vec![]));
        ws.send(request_watch(&id)).await.unwrap();
        assert_eq!(
            next_event(&mut ws).await,
            RemoteEvent::Ended { exit_code: None },
            "unshared"
        );

        sup.set_shared(&id, true).unwrap();
        ws.send(request_list()).await.unwrap();
        let RemoteEvent::Sessions(list) = next_event(&mut ws).await else {
            panic!()
        };
        assert_eq!(
            (
                list.len(),
                list[0].workspace.as_str(),
                list[0].provider.as_str()
            ),
            (1, "Thesis", "Claude Code")
        );

        ws.send(request_watch(&id)).await.unwrap();
        let mut seen = String::new();
        while !seen.contains("hello") {
            if let RemoteEvent::Output(b) = next_event(&mut ws).await {
                seen.push_str(&String::from_utf8_lossy(&b));
            }
        }
        sup.write(&id, b"one\n").unwrap();
        while !seen.contains("got:one") {
            if let RemoteEvent::Output(b) = next_event(&mut ws).await {
                seen.push_str(&String::from_utf8_lossy(&b));
            }
        }
        // Unsharing ends the stream at once.
        sup.set_shared(&id, false).unwrap();
        loop {
            match next_event(&mut ws).await {
                RemoteEvent::Ended { exit_code: None } => break,
                RemoteEvent::Output(_) => {}
                e => panic!("{e:?}"),
            }
        }
        // Remote input is not part of the protocol: it closes the connection.
        ws.send(Message::text(r#"{"type":"input","data":"rm -rf ~"}"#))
            .await
            .unwrap();
        let end = tokio::time::timeout(Duration::from_secs(2), ws.next())
            .await
            .unwrap();
        assert!(!matches!(end, Some(Ok(Message::Text(_)))));
        let log = store.list_audit(50).await.unwrap();
        assert!(log.iter().any(|e| e.event == "watched"));
        sup.write(&id, b"\n").unwrap();
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_viewer_that_never_reads_does_not_stall_the_session() {
        // 64 MiB of output, far beyond socket buffers and the viewer queue. The local ack window
        // is opened wide so only the remote viewer could stall the session.
        let (h, store, sup, tmp) = host_with_limits(crate::session::Limits {
            ack_window: u64::MAX / 2,
            ..Default::default()
        })
        .await;
        let id = session(
            &store,
            &sup,
            &tmp,
            "read x; head -c 67108864 /dev/zero; exit 0",
        )
        .await;
        sup.set_shared(&id, true).unwrap();
        let (_, key) = paired(&h, false).await;
        let mut ws = open(h.local_addr(), &h.fingerprint, &key).await.unwrap();
        ws.send(request_watch(&id)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        sup.write(&id, b"\n").unwrap();
        // The viewer reads nothing; the session must still finish.
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let rec = store.list_sessions(1).await.unwrap().remove(0);
            if rec.state == "EXITED" {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "session stalled by a slow viewer"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        drop(ws);
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn remote_stop_needs_the_scope_a_shared_session_and_is_audited() {
        let (h, store, sup, tmp) = host_with_sup().await;
        let id = session(&store, &sup, &tmp, "while :; do sleep 1; done").await;
        let addr = h.local_addr();

        // A view-only device is refused, even for a shared session.
        sup.set_shared(&id, true).unwrap();
        let (_, viewer) = paired(&h, false).await;
        let (mut s, c) = remote_watch(addr, &h.fingerprint, &viewer, &id)
            .await
            .unwrap();
        c.stop(&id).unwrap();
        let refused = loop {
            if let Some(RemoteEvent::StopResult { ok, message }) = s.next().await {
                break (ok, message);
            }
        };
        assert!(!refused.0);
        assert!(refused.1.unwrap().contains("only watch"));
        s.close().await;

        // A device with the scope cannot stop an unshared session...
        let (_, stopper) = paired(&h, true).await;
        sup.set_shared(&id, false).unwrap();
        let mut ws = open(addr, &h.fingerprint, &stopper).await.unwrap();
        ws.send(Message::text(
            serde_json::json!({"type": "stop", "session": id}).to_string(),
        ))
        .await
        .unwrap();
        assert!(matches!(
            next_event(&mut ws).await,
            RemoteEvent::StopResult { ok: false, .. }
        ));
        drop(ws);

        // ...but stops a shared one, once per second.
        sup.set_shared(&id, true).unwrap();
        let (mut s, c) = remote_watch(addr, &h.fingerprint, &stopper, &id)
            .await
            .unwrap();
        c.stop(&id).unwrap();
        let mut results = vec![];
        let mut ended = false;
        while !(ended && results.len() == 2) {
            match s.next().await.expect("connection open") {
                RemoteEvent::StopResult { ok, message } => {
                    results.push((ok, message));
                    if results.len() == 1 {
                        c.stop(&id).unwrap(); // immediately again: rate-limited
                    }
                }
                RemoteEvent::Ended { exit_code } => {
                    ended = true;
                    assert!(exit_code.is_some(), "the session itself exited");
                }
                _ => {}
            }
        }
        assert_eq!(results[0], (true, None));
        assert!(
            results[1].1.as_deref().unwrap().contains("too many"),
            "{results:?}"
        );
        let log = store.list_audit(100).await.unwrap();
        let stop = log.iter().find(|e| e.event == "remote_stop").unwrap();
        assert_eq!(stop.session_id.as_deref(), Some(id.as_str()));
        assert_eq!(stop.address.as_deref(), Some("127.0.0.1"));
        assert_eq!(
            log.iter()
                .filter(|e| e.event == "remote_stop_refused")
                .count(),
            3
        );
    }

    #[tokio::test]
    async fn requests_before_authentication_are_refused() {
        let (h, _s, _t) = host().await;
        assert!(is_policy_close(
            &send_first(&h, r#"{"type":"list"}"#).await.1
        ));
        assert!(is_policy_close(
            &send_first(&h, r#"{"type":"watch","session":"x"}"#).await.1
        ));
    }

    #[tokio::test]
    async fn too_many_connections_from_one_address_are_dropped() {
        let (h, _s, _t) = host().await;
        let mut refused = 0;
        for _ in 0..ATTEMPTS_PER_MINUTE + 2 {
            if connect(h.local_addr(), &h.fingerprint).await.is_err() {
                refused += 1;
            }
        }
        assert_eq!(refused, 2);
    }

    #[tokio::test]
    async fn oversized_first_message_is_refused() {
        let (h, _s, _t) = host().await;
        let mut ws = connect(h.local_addr(), &h.fingerprint).await.unwrap();
        let _ = ws.send(Message::text(auth(&"k".repeat(MAX_MESSAGE)))).await;
        assert!(!matches!(ws.next().await, Some(Ok(Message::Text(_)))));
    }

    #[tokio::test]
    async fn browser_origin_and_wrong_certificate_are_refused() {
        let (h, _s, _t) = host().await;
        assert!(
            connect(h.local_addr(), &"0".repeat(64)).await.is_err(),
            "unpinned cert accepted"
        );
        let tcp = TcpStream::connect(h.local_addr()).await.unwrap();
        let tls = pinned_client(&h.fingerprint)
            .unwrap()
            .connect(pki_types::ServerName::try_from("orkivo-host").unwrap(), tcp)
            .await
            .unwrap();
        let mut req = format!("wss://{}/", h.local_addr())
            .into_client_request()
            .unwrap();
        req.headers_mut()
            .insert("origin", "https://example.com".parse().unwrap());
        assert!(
            tokio_tungstenite::client_async(req, tls).await.is_err(),
            "Origin accepted"
        );
    }

    #[tokio::test]
    async fn stop_closes_the_listener_and_open_connections() {
        let (h, _s, _t) = host().await;
        let (_, key) = paired(&h, false).await;
        let addr = h.local_addr();
        let (mut ws, _) = send_first(&h, &auth(&key)).await;
        h.stop();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(TcpStream::connect(addr).await.is_err());
        assert!(!matches!(ws.next().await, Some(Ok(Message::Text(_)))));
    }
}
