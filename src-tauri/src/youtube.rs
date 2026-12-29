use http_body_util::Full;
use hyper::{
    body::{Bytes, Incoming},
    header::{CONTENT_SECURITY_POLICY, HOST},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use reqwest::Url;
use std::{convert::Infallible, sync::Arc, time::Duration};
use tokio::{
    net::TcpListener,
    sync::{OnceCell, Semaphore},
};

#[derive(Default)]
pub struct YouTubePlayer(OnceCell<Url>);

const PLAYER_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'self' tauri://localhost http://tauri.localhost https://tauri.localhost http://localhost:1420 http://127.0.0.1:1420; base-uri 'none'; form-action 'none'";

fn is_allowed_youtube_param(key: &str) -> bool {
    matches!(
        key,
        "start" | "end" | "list" | "listType" | "controls" | "loop" | "rel" | "modestbranding" | "playsinline" | "autoplay" | "mute"
    )
}

fn player_url(input: &str) -> Option<Url> {
    let mut url = Url::parse(input).ok()?;
    let video = url.path().strip_prefix("/embed/")?;
    let valid_video = video == "videoseries"
        || (video.len() == 11
            && video
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'));
    if !(url.scheme() == "https"
        && matches!(
            url.host_str(),
            Some("www.youtube.com" | "www.youtube-nocookie.com")
        )
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && valid_video)
    {
        return None;
    }
    let filtered_pairs: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| is_allowed_youtube_param(k))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.set_fragment(None);
    if filtered_pairs.is_empty() {
        url.set_query(None);
    } else {
        let mut qp = url.query_pairs_mut();
        qp.clear();
        for (k, v) in filtered_pairs {
            qp.append_pair(&k, &v);
        }
    }
    Some(url)
}

fn player_page(url: Url) -> String {
    let src = url
        .as_str()
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>YouTube player</title>
<style>html,body,iframe{{width:100%;height:100%;margin:0;border:0}}body{{background:#000}}iframe{{display:block}}</style>
</head><body><iframe title="YouTube video player" src="{src}"
allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>"#
    )
}

async fn serve_player(listener: TcpListener, authority: String, path: String) {
    let route = Arc::new((authority, path));
    let connections = Arc::new(Semaphore::new(16));
    loop {
        let (socket, _) = match listener.accept().await {
            Ok(pair) => pair,
            Err(_) => {
                // Survive transient accept errors (e.g. EMFILE) instead of killing the loopback server.
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        let Ok(permit) = connections.clone().try_acquire_owned() else {
            continue;
        };
        let route = route.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let service = service_fn(move |request: Request<Incoming>| {
                let accepted = request.method() == Method::GET
                    && request.headers().get(HOST).and_then(|h| h.to_str().ok())
                        == Some(route.0.as_str())
                    && request.uri().path() == route.1;
                let url = if accepted {
                    request.uri().query().and_then(url_from_query)
                } else {
                    None
                };
                let (status, body) = match url {
                    Some(url) => (StatusCode::OK, player_page(url)),
                    None => (StatusCode::NOT_FOUND, String::new()),
                };
                std::future::ready(Ok::<_, Infallible>(
                    Response::builder()
                        .status(status)
                        .header("Content-Type", "text/html; charset=utf-8")
                        .header("Cache-Control", "no-store")
                        .header("X-Content-Type-Options", "nosniff")
                        .header("Referrer-Policy", "strict-origin-when-cross-origin")
                        .header(CONTENT_SECURITY_POLICY, PLAYER_CSP)
                        .body(Full::new(Bytes::from(body)))
                        .expect("valid player response headers"),
                ))
            });
            let _ = http1::Builder::new()
                .keep_alive(false)
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(3))
                .serve_connection(TokioIo::new(socket), service)
                .await;
        });
    }
}

fn url_from_query(query: &str) -> Option<Url> {
    let request = Url::parse(&format!("http://localhost/?{query}")).ok()?;
    let (_, src) = request.query_pairs().find(|(name, _)| name == "src")?;
    player_url(&src)
}

#[tauri::command]
pub async fn youtube_player_url(
    src: String,
    player: tauri::State<'_, YouTubePlayer>,
) -> Result<String, String> {
    let src = player_url(&src).ok_or("Invalid YouTube embed URL")?;
    // A local HTTP document gives the iframe an HTTP referrer even when Notebook
    // runs on Tauri's custom scheme. The listener serves only the player page.
    let endpoint = player_endpoint(&player)
        .await
        .map_err(|_| "Could not start the YouTube player")?;

    let mut page = endpoint.clone();
    page.query_pairs_mut().append_pair("src", src.as_str());
    Ok(page.into())
}

async fn player_endpoint(player: &YouTubePlayer) -> std::io::Result<&Url> {
    player
        .0
        .get_or_try_init(|| async {
            let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await?;
            let authority = listener.local_addr()?.to_string();
            let path = format!("/notebook-youtube/{}", uuid::Uuid::new_v4());
            let endpoint = Url::parse(&format!("http://{authority}{path}"))
                .expect("loopback address and player path form a valid URL");
            tokio::spawn(serve_player(listener, authority, path));
            Ok::<_, std::io::Error>(endpoint)
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn player_serves_only_youtube_embeds_on_loopback() {
        tauri::async_runtime::block_on(async {
            let player = YouTubePlayer::default();
            let endpoint = player_endpoint(&player).await.unwrap();
            assert_eq!(endpoint.host_str(), Some("127.0.0.1"));
            let client = reqwest::Client::new();
            let mut page = endpoint.clone();
            page.query_pairs_mut().append_pair(
                "src",
                "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=30&controls=1",
            );
            let response = client.get(page.clone()).send().await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[CONTENT_SECURITY_POLICY], PLAYER_CSP);
            let html = response.text().await.unwrap();
            assert!(html.contains("M7lc1UVf-VE?start=30&amp;controls=1"));
            assert!(html.contains("referrerpolicy=\"strict-origin-when-cross-origin\""));

            for src in [
                "https://www.youtube.com.example.org/embed/M7lc1UVf-VE",
                "https://www.youtube.com/redirect",
                "https://www.youtube.com@127.0.0.1/embed/M7lc1UVf-VE",
                "https://www.youtube.com:1234/embed/M7lc1UVf-VE",
            ] {
                page.set_query(None);
                page.query_pairs_mut().append_pair("src", src);
                assert_eq!(
                    client.get(page.clone()).send().await.unwrap().status(),
                    StatusCode::NOT_FOUND
                );
            }
            page.set_path("/unknown");
            assert_eq!(
                client.get(page).send().await.unwrap().status(),
                StatusCode::NOT_FOUND
            );
        });
    }
}
