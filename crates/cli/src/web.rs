//! `wavethunder web`: the same screens in a browser, served from this computer to this computer.
//!
//! Safety: listens on 127.0.0.1 only, answers only its own host name (stops DNS rebinding), needs a
//! random key made at each start, and allows no other site to read or change anything.

use std::{fs, io::Read, path::{Component, Path, PathBuf}};
use tiny_http::{Header, Method, Request, Response, Server};
use wavethunder_core::api::Api;

fn random_key() -> std::io::Result<String> {
    let mut b = [0u8; 24];
    getrandom::fill(&mut b).map_err(std::io::Error::other)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

fn header(req: &Request, name: &'static str) -> Option<String> {
    req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str().to_string())
}

/// Allowed only from our own page, with the key.
pub fn allowed(host: Option<&str>, origin: Option<&str>, key: Option<&str>, port: u16, expected: &str) -> bool {
    let hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    let host_ok = host.is_some_and(|h| hosts.iter().any(|x| x == h));
    let origin_ok = origin.is_none_or(|o| hosts.iter().any(|x| format!("http://{x}") == o));
    let same = key.is_some_and(|k| k.len() == expected.len() && k.bytes().zip(expected.bytes()).fold(0, |a, (x, y)| a | (x ^ y)) == 0);
    host_ok && origin_ok && same
}

/// Maps a URL path to a file inside `root`, refusing anything that climbs out.
pub fn asset(root: &Path, url: &str) -> Option<PathBuf> {
    let rel = url.split('?').next()?.trim_start_matches('/');
    let rel = Path::new(if rel.is_empty() { "index.html" } else { rel });
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let p = root.join(rel);
    p.is_file().then_some(p)
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    }
}

fn reply(req: Request, status: u16, kind: &str, body: Vec<u8>) {
    let mut r = Response::from_data(body).with_status_code(status);
    for (k, v) in [
        ("Content-Type", kind),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        ("X-Frame-Options", "DENY"),
        ("Referrer-Policy", "no-referrer"),
        ("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"),
    ] {
        if let Ok(h) = Header::from_bytes(k, v) {
            r.add_header(h);
        }
    }
    let _ = req.respond(r);
}

/// An edited text is sent with the text it started from.
const BODY_LIMIT: u64 = 5 << 20;

pub fn run(home: &Path, ui: &Path, port: u16) -> std::io::Result<()> {
    let server = Server::http(("127.0.0.1", port)).map_err(std::io::Error::other)?;
    let port = server.server_addr().to_ip().map_or(port, |a| a.port());
    let key = random_key()?;
    let mut api = Api::new(home.into()).map_err(std::io::Error::other)?;
    // The key sits after '#', so browsers never send it in a request line or a referrer.
    println!("Wavethunder is open at http://127.0.0.1:{port}/#{key}");
    println!("It changes a setting only when you press Apply. Press Ctrl+C to stop.");
    for mut req in server.incoming_requests() {
        let mut body = Vec::new();
        let read = req.as_reader().take(BODY_LIMIT + 1).read_to_end(&mut body);
        let url = req.url().to_string();
        let post = *req.method() == Method::Post;
        if !post && *req.method() != Method::Get {
            reply(req, 405, "text/plain", b"Not allowed".to_vec());
            continue;
        }
        if url.starts_with("/api/") {
            let (h, o, k) = (header(&req, "Host"), header(&req, "Origin"), header(&req, "X-Wavethunder-Key"));
            // A browser always names the page that posts, so a change without it is refused.
            if !allowed(h.as_deref(), o.as_deref(), k.as_deref(), port, &key) || post && o.is_none() {
                reply(req, 403, "text/plain", b"Open the address shown in the terminal.".to_vec());
                continue;
            }
            if read.is_err() || body.len() as u64 > BODY_LIMIT {
                reply(req, 413, "text/plain", b"Too much at once.".to_vec());
                continue;
            }
            let answer = if post { api.post(&url, &serde_json::from_slice(&body).unwrap_or_default()) } else { api.get(&url) };
            match answer {
                Some(Ok(v)) => reply(req, 200, "application/json", v.to_string().into_bytes()),
                Some(Err(e)) => reply(req, 422, "text/plain; charset=utf-8", e.into_bytes()),
                None => reply(req, 404, "text/plain", b"Not found".to_vec()),
            }
            continue;
        }
        match asset(ui, &url).filter(|_| !post).and_then(|p| fs::read(&p).ok().map(|b| (mime(&p), b))) {
            Some((m, b)) => reply(req, 200, m, b),
            None => reply(req, 404, "text/plain", b"Not found".to_vec()),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_own_page_with_the_key_gets_data() {
        let ok = |h, o, k| allowed(h, o, k, 4000, "abc");
        assert!(ok(Some("127.0.0.1:4000"), None, Some("abc")));
        assert!(ok(Some("localhost:4000"), Some("http://localhost:4000"), Some("abc")));
        assert!(!ok(Some("evil.example:4000"), None, Some("abc")));
        assert!(!ok(Some("127.0.0.1:4000"), Some("https://evil.example"), Some("abc")));
        assert!(!ok(Some("127.0.0.1:4000"), None, Some("abd")));
        assert!(!ok(Some("127.0.0.1:4000"), None, None));
        assert!(!ok(None, None, Some("abc")));
    }

    #[test]
    fn assets_never_leave_the_folder() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        assert!(asset(root, "/Cargo.toml").is_some());
        assert!(asset(root, "/../core/Cargo.toml").is_none());
        assert!(asset(root, "//etc/passwd").is_none());
        assert!(asset(root, "/missing.js").is_none());
    }
}
