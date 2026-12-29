use super::model::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, Url};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

include!(concat!(env!("OUT_DIR"), "/drive_oauth.rs"));
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";

pub fn configured() -> bool {
    CLIENT_ID.ends_with(".apps.googleusercontent.com") && !CLIENT_SECRET.is_empty()
}

pub fn client() -> Result<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| Error::Configuration)
}

fn credential(account: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(
        "com.notebook.desktop.google-drive",
        &digest(format!("{CLIENT_ID}/{account}").as_bytes()),
    )
    .map_err(|_| Error::Credentials)
}

pub fn refresh_token(account: &str) -> Result<String> {
    credential(account)?
        .get_password()
        .map_err(|error| match error {
            keyring::Error::NoEntry => Error::Authentication,
            _ => Error::Credentials,
        })
}

pub fn forget(account: &str) -> Result<()> {
    match credential(account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(Error::Credentials),
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
    scope: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct User {
    permission_id: String,
    email_address: Option<String>,
    display_name: Option<String>,
}

pub struct Access {
    pub value: String,
    expires: Instant,
}

async fn exchange(client: &Client, fields: &[(&str, &str)]) -> Result<Tokens> {
    if !configured() {
        return Err(Error::Configuration);
    }
    let mut form = vec![("client_id", CLIENT_ID), ("client_secret", CLIENT_SECRET)];
    form.extend_from_slice(fields);
    let response = client.post(TOKEN).form(&form).send().await?;
    match response.status().as_u16() {
        200 => {
            let tokens: Tokens = response.json().await?;
            if tokens.scope.as_deref().is_some_and(|scope| scope != SCOPE) {
                return Err(Error::Authentication);
            }
            Ok(tokens)
        }
        400 | 401 | 403 => Err(Error::Authentication),
        429 => Err(Error::RateLimited),
        _ => Err(Error::Transfer),
    }
}
fn access(tokens: Tokens) -> Access {
    Access {
        value: tokens.access_token,
        expires: Instant::now()
            + Duration::from_secs(tokens.expires_in.min(86_400).saturating_sub(60)),
    }
}
impl Access {
    pub fn valid(&self) -> bool {
        self.expires > Instant::now()
    }
}

pub async fn refresh(client: &Client, account: &str) -> Result<Access> {
    let token = refresh_token(account)?;
    let tokens = exchange(
        client,
        &[("grant_type", "refresh_token"), ("refresh_token", &token)],
    )
    .await?;
    if let Some(refresh) = &tokens.refresh_token {
        credential(account)?
            .set_password(refresh)
            .map_err(|_| Error::Credentials)?;
    }
    Ok(access(tokens))
}

fn parse_callback(line: &str, expected_state: &str) -> Result<Option<String>> {
    let mut words = line.split_whitespace();
    if words.next() != Some("GET") {
        return Ok(None);
    }
    let Some(path) = words.next().filter(|path| path.starts_with("/callback?")) else {
        return Ok(None);
    };
    let url = Url::parse(&format!("http://127.0.0.1{path}")).map_err(|_| Error::Authentication)?;
    let mut state = None;
    let mut code = None;
    let mut denied = false;
    for (key, val) in url.query_pairs() {
        match key.as_ref() {
            "state" if state.is_none() => state = Some(val),
            "code" if code.is_none() => code = Some(val),
            "state" | "code" => return Ok(None),
            "error" => denied = true,
            _ => {}
        }
    }
    if state.as_deref() != Some(expected_state) {
        return Ok(None);
    }
    if denied {
        return Err(Error::Cancelled);
    }
    match code {
        Some(code) => Ok(Some(code.into_owned())),
        None => Err(Error::Authentication),
    }
}

fn check_cancelled(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        Err(Error::Cancelled)
    } else {
        Ok(())
    }
}

async fn callback(listener: TcpListener, state: &str, cancel: &AtomicBool) -> Result<String> {
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        check_cancelled(cancel)?;
        let Ok(accepted) =
            tokio::time::timeout(Duration::from_millis(200), listener.accept()).await
        else {
            continue;
        };
        let (mut stream, _) = accepted.map_err(|_| Error::Authentication)?;
        let mut data = [0u8; 8192];
        let mut used = 0;
        let request = tokio::time::timeout(Duration::from_secs(2), async {
            while used < data.len() {
                let n = stream.read(&mut data[used..]).await?;
                if n == 0 {
                    break;
                }
                used += n;
                if data[..used].windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            Ok::<_, std::io::Error>(())
        })
        .await;
        if !matches!(request, Ok(Ok(()))) {
            continue;
        }
        let expected_host = listener
            .local_addr()
            .ok()
            .map(|a| format!("127.0.0.1:{}", a.port()));
        let result = std::str::from_utf8(&data[..used])
            .ok()
            .and_then(|req| {
                let mut lines = req.split("\r\n");
                let request_line = lines.next()?;
                let host_ok = expected_host.as_deref().is_some_and(|expected| {
                    lines.any(|line| {
                        line.split_once(':').is_some_and(|(k, v)| {
                            k.eq_ignore_ascii_case("host") && v.trim() == expected
                        })
                    })
                });
                if !host_ok {
                    return None;
                }
                Some(parse_callback(request_line, state))
            })
            .unwrap_or(Ok(None));
        let (status, body) = match &result {
            Ok(Some(_)) => (
                "200 OK",
                "Authorization received. Return to Notebook to finish connecting.",
            ),
            Err(Error::Cancelled) => (
                "200 OK",
                "Connection cancelled. You can return to Notebook.",
            ),
            _ => (
                "400 Bad Request",
                "Notebook rejected this authorization request.",
            ),
        };
        let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        let _ = tokio::time::timeout(Duration::from_secs(1), async {
            stream.write_all(response.as_bytes()).await?;
            stream.shutdown().await
        })
        .await;
        match result {
            Ok(None) => continue,
            other => return other?.ok_or(Error::Authentication),
        }
    }
    Err(Error::Cancelled)
}

pub async fn connect(
    app: &tauri::AppHandle,
    client: &Client,
    cancel: &AtomicBool,
    consent: bool,
    expected: Option<&str>,
) -> Result<(Account, Access)> {
    if !configured() {
        return Err(Error::Configuration);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| Error::Authentication)?;
    let redirect = format!(
        "http://127.0.0.1:{}/callback",
        listener.local_addr()?.port()
    );
    let verifier = format!("{}{}", id(), id());
    let state = format!("{}{}", id(), id());
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|_| Error::Configuration)?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", CLIENT_ID),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("access_type", "offline"),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        (
            "prompt",
            if consent {
                "consent select_account"
            } else {
                "select_account"
            },
        ),
    ]);
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| Error::Authentication)?;
    let code = callback(listener, &state, cancel).await?;
    check_cancelled(cancel)?;
    let tokens = exchange(
        client,
        &[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &redirect),
            ("code_verifier", &verifier),
        ],
    )
    .await?;
    #[derive(Deserialize)]
    struct About {
        user: User,
    }
    let about = client
        .get("https://www.googleapis.com/drive/v3/about")
        .query(&[("fields", "user(permissionId,emailAddress,displayName)")])
        .bearer_auth(&tokens.access_token)
        .send()
        .await?;
    match about.status().as_u16() {
        200..=299 => {}
        401 => return Err(Error::Authentication),
        403 => return Err(Error::DrivePermission),
        429 => return Err(Error::RateLimited),
        _ => return Err(Error::Transfer),
    }
    let user: User = about.json::<About>().await?.user;
    if user.permission_id.is_empty() || user.permission_id.len() > 256 {
        return Err(Error::Authentication);
    }
    let account = Account {
        id: user.permission_id,
        label: user
            .email_address
            .or(user.display_name)
            .unwrap_or("Google Drive".into()),
    };
    check_cancelled(cancel)?;
    if expected.is_some_and(|id| id != account.id) {
        return Err(Error::Authentication);
    }
    if let Some(token) = &tokens.refresh_token {
        credential(&account.id)?
            .set_password(token)
            .map_err(|_| Error::Credentials)?;
    } else {
        refresh_token(&account.id)?;
    }
    Ok((account, access(tokens)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_requires_state_and_exact_path() {
        assert!(
            parse_callback("GET /callback?state=wrong&code=abc HTTP/1.1", "expected")
                .unwrap()
                .is_none()
        );
        assert!(parse_callback(
            "GET /callback?state=expected&state=extra&code=abc HTTP/1.1",
            "expected"
        )
        .unwrap()
        .is_none());
        assert_eq!(
            parse_callback("GET /callback?state=expected&code=abc HTTP/1.1", "expected")
                .unwrap()
                .as_deref(),
            Some("abc")
        );
        assert!(matches!(
            parse_callback(
                "GET /callback?state=expected&error=access_denied HTTP/1.1",
                "expected"
            ),
            Err(Error::Cancelled)
        ));
    }
    #[test]
    fn callback_honors_cancellation() {
        assert!(matches!(
            check_cancelled(&AtomicBool::new(true)),
            Err(Error::Cancelled)
        ));
        assert!(check_cancelled(&AtomicBool::new(false)).is_ok());
    }
}
