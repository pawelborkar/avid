use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, State};

pub const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "m4v", "webm", "mov", "ogg", "ogv", "mkv", "avi", "wmv", "flv", "ts", "m2ts", "mpg",
    "mpeg",
];

/// Max bytes served in a single HTTP Range response chunk (4 MiB) so scrubbing
/// large local videos stays responsive without spiking memory.
const MAX_RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024;

/// Max bytes served in a full `200 OK` response when no `Range` header is sent.
const MAX_FULL_GET_BYTES: u64 = 64 * 1024 * 1024;

const CORS_ALLOW_METHODS: &str = "GET, HEAD, OPTIONS";
const CORS_ALLOW_HEADERS: &str = "Range, Content-Type";
const CORS_EXPOSE_HEADERS: &str = "Content-Range, Content-Length, Accept-Ranges";

static TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedMediaEntry {
    pub token: String,
    pub path: String,
    pub file_name: String,
    pub mime_type: String,
    pub size: u64,
    pub url: String,
}

#[derive(Default)]
pub struct OpenFileState {
    registry: Mutex<HashMap<String, PathBuf>>,
    pending: Mutex<Vec<OpenedMediaEntry>>,
}

impl OpenFileState {
    pub fn register_path(&self, raw: &Path) -> Option<OpenedMediaEntry> {
        if !raw.is_file() || !is_supported_video_path(raw) {
            return None;
        }
        let canonical = raw.canonicalize().unwrap_or_else(|_| raw.to_path_buf());
        let metadata = std::fs::metadata(&canonical).ok()?;
        let file_name = canonical.file_name()?.to_string_lossy().to_string();
        let mime_type = infer_mime_type(&canonical).to_string();
        let size = metadata.len();

        let id = TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed);
        let token = format!("ext-{id}");

        let url = media_protocol_url(&token);
        let entry = OpenedMediaEntry {
            token: token.clone(),
            path: canonical.to_string_lossy().to_string(),
            file_name,
            mime_type,
            size,
            url,
        };

        if let Ok(mut reg) = self.registry.lock() {
            reg.insert(token, canonical);
        }
        Some(entry)
    }

    pub fn enqueue_paths<I, P>(&self, paths: I) -> Vec<OpenedMediaEntry>
    where
        I: IntoIterator<Item = P>,
        P: AsRef<Path>,
    {
        let mut added = Vec::new();
        for p in paths {
            if let Some(entry) = self.register_path(p.as_ref()) {
                added.push(entry);
            }
        }
        if !added.is_empty() {
            if let Ok(mut pending) = self.pending.lock() {
                pending.extend(added.clone());
            }
        }
        added
    }

    pub fn take_pending(&self) -> Vec<OpenedMediaEntry> {
        if let Ok(mut pending) = self.pending.lock() {
            std::mem::take(&mut *pending)
        } else {
            Vec::new()
        }
    }

    pub fn resolve_token(&self, token: &str) -> Option<PathBuf> {
        let reg = self.registry.lock().ok()?;
        reg.get(token).cloned()
    }
}

pub fn media_protocol_url(token: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        format!("http://avid-media.localhost/{token}")
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!("avid-media://localhost/{token}")
    }
}

pub fn is_supported_video_path(path: &Path) -> bool {
    let ext = match path.extension().and_then(|e| e.to_str()) {
        Some(e) => e.to_ascii_lowercase(),
        None => return false,
    };
    VIDEO_EXTENSIONS.contains(&ext.as_str())
}

pub fn infer_mime_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "ogg" | "ogv" => "video/ogg",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "flv" => "video/x-flv",
        "ts" | "m2ts" => "video/mp2t",
        "mpg" | "mpeg" => "video/mpeg",
        _ => "application/octet-stream",
    }
}

/// Parses a single HTTP `Range: bytes=start-end` header against `total_len`.
pub fn parse_byte_range(header_val: &str, total_len: u64) -> Option<(u64, u64)> {
    let range_spec = header_val.trim().strip_prefix("bytes=")?;
    if range_spec.contains(',') || total_len == 0 {
        return None;
    }
    let (start_str, end_str) = range_spec.split_once('-')?;
    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }

    let start: u64 = start_str.parse().ok()?;
    if start >= total_len {
        return None;
    }

    let requested_end = if end_str.is_empty() {
        total_len - 1
    } else {
        end_str.parse::<u64>().ok()?.min(total_len - 1)
    };

    if requested_end < start {
        return None;
    }

    let capped_end = requested_end.min(start.saturating_add(MAX_RANGE_CHUNK_BYTES - 1));
    Some((start, capped_end))
}

fn with_cors_headers(builder: tauri::http::response::Builder) -> tauri::http::response::Builder {
    builder
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, CORS_ALLOW_METHODS)
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, CORS_ALLOW_HEADERS)
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, CORS_EXPOSE_HEADERS)
}

fn read_exact_up_to(file: &mut File, len: usize) -> std::io::Result<Vec<u8>> {
    let mut buf = vec![0u8; len];
    let mut filled = 0;
    while filled < len {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    buf.truncate(filled);
    Ok(buf)
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    with_cors_headers(
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8"),
    )
    .body(msg.as_bytes().to_vec())
    .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn build_media_response(
    method: &str,
    range_header: Option<&str>,
    file_path: &Path,
) -> Response<Vec<u8>> {
    if method.eq_ignore_ascii_case("OPTIONS") {
        return with_cors_headers(Response::builder().status(StatusCode::NO_CONTENT))
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let mut file = match File::open(file_path) {
        Ok(f) => f,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "Unable to open media file"),
    };

    let total_len = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Unable to stat file"),
    };

    let mime = infer_mime_type(file_path);

    if method.eq_ignore_ascii_case("HEAD") {
        return with_cors_headers(
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, total_len.to_string()),
        )
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    if let Some(range_str) = range_header {
        let Some((start, end)) = parse_byte_range(range_str, total_len) else {
            return with_cors_headers(
                Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{total_len}")),
            )
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
        };

        let chunk_len = (end - start + 1) as usize;
        if file.seek(SeekFrom::Start(start)).is_err() {
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Seek failed");
        }

        let buf = match read_exact_up_to(&mut file, chunk_len) {
            Ok(b) => b,
            Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed"),
        };
        let bytes_read = buf.len();
        let actual_end = if bytes_read > 0 {
            start + (bytes_read as u64) - 1
        } else {
            start
        };

        return with_cors_headers(
            Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, bytes_read.to_string())
                .header(
                    header::CONTENT_RANGE,
                    format!("bytes {start}-{actual_end}/{total_len}"),
                ),
        )
        .body(buf)
        .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    // No Range header: return a compliant 200 OK with the full payload up to MAX_FULL_GET_BYTES.
    // For very large files (> 64 MiB), avoid loading the entire file into RAM and advertise
    // Accept-Ranges so streaming clients switch to byte-range requests.
    if total_len <= MAX_FULL_GET_BYTES {
        let buf = match read_exact_up_to(&mut file, total_len as usize) {
            Ok(b) => b,
            Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed"),
        };
        let bytes_read = buf.len();
        return with_cors_headers(
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, bytes_read.to_string()),
        )
        .body(buf)
        .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let read_len = MAX_RANGE_CHUNK_BYTES as usize;
    let buf = match read_exact_up_to(&mut file, read_len) {
        Ok(b) => b,
        Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed"),
    };
    let bytes_read = buf.len();
    let actual_end = if bytes_read > 0 {
        (bytes_read as u64) - 1
    } else {
        0
    };

    with_cors_headers(
        Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, bytes_read.to_string())
            .header(
                header::CONTENT_RANGE,
                format!("bytes 0-{actual_end}/{total_len}"),
            ),
    )
    .body(buf)
    .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_media_protocol<R: tauri::Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if request.method().as_str().eq_ignore_ascii_case("OPTIONS") {
        return with_cors_headers(Response::builder().status(StatusCode::NO_CONTENT))
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let raw_path = request.uri().path().trim_start_matches('/');
    if raw_path.is_empty() || raw_path.contains('/') || raw_path.contains("..") {
        return error_response(StatusCode::BAD_REQUEST, "Invalid media token");
    }

    let state = ctx.app_handle().state::<OpenFileState>();
    let Some(file_path) = state.resolve_token(raw_path) else {
        return error_response(StatusCode::NOT_FOUND, "Media token not found");
    };

    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    build_media_response(request.method().as_str(), range_header, &file_path)
}

#[tauri::command]
pub fn take_pending_open_files(state: State<'_, OpenFileState>) -> Vec<OpenedMediaEntry> {
    state.take_pending()
}

pub fn extract_video_args<I, S>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .map(|s| s.as_ref().to_string())
        .filter(|s| !s.is_empty() && !s.starts_with('-'))
        .map(PathBuf::from)
        .filter(|p| p.is_file() && is_supported_video_path(p))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_supported_video_extensions_case_insensitively() {
        assert!(is_supported_video_path(Path::new("movie.mp4")));
        assert!(is_supported_video_path(Path::new("CLIP.MKV")));
        assert!(is_supported_video_path(Path::new("/tmp/video.m2ts")));
        assert!(!is_supported_video_path(Path::new("notes.txt")));
        assert!(!is_supported_video_path(Path::new("noext")));
    }

    #[test]
    fn infers_expected_mime_types() {
        assert_eq!(infer_mime_type(Path::new("a.mp4")), "video/mp4");
        assert_eq!(infer_mime_type(Path::new("a.mov")), "video/mp4");
        assert_eq!(infer_mime_type(Path::new("a.mkv")), "video/x-matroska");
        assert_eq!(infer_mime_type(Path::new("a.webm")), "video/webm");
        assert_eq!(infer_mime_type(Path::new("a.ts")), "video/mp2t");
        assert_eq!(
            infer_mime_type(Path::new("a.unknown")),
            "application/octet-stream"
        );
    }

    #[test]
    fn handles_options_head_full_get_and_range_requests() {
        use std::io::Write;
        let tmp_path = std::env::temp_dir().join(format!(
            "avid_open_with_test_{}.mp4",
            std::process::id()
        ));
        let payload = vec![42u8; 256];
        {
            let mut f = File::create(&tmp_path).expect("create temp media file");
            f.write_all(&payload).expect("write temp media file");
        }

        let opt_resp = build_media_response("OPTIONS", None, &tmp_path);
        assert_eq!(opt_resp.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            opt_resp
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        assert!(opt_resp
            .headers()
            .get(header::ACCESS_CONTROL_EXPOSE_HEADERS)
            .is_some());

        let head_resp = build_media_response("HEAD", None, &tmp_path);
        assert_eq!(head_resp.status(), StatusCode::OK);
        assert_eq!(
            head_resp
                .headers()
                .get(header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok()),
            Some("256")
        );
        assert!(head_resp.body().is_empty());

        let get_resp = build_media_response("GET", None, &tmp_path);
        assert_eq!(get_resp.status(), StatusCode::OK);
        assert!(get_resp.headers().get(header::CONTENT_RANGE).is_none());
        assert_eq!(get_resp.body().len(), 256);

        let range_resp = build_media_response("GET", Some("bytes=10-19"), &tmp_path);
        assert_eq!(range_resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            range_resp
                .headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok()),
            Some("bytes 10-19/256")
        );
        assert_eq!(range_resp.body().len(), 10);

        let _ = std::fs::remove_file(&tmp_path);
    }

    #[test]
    fn parses_byte_ranges_safely() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=950-", 1000), Some((950, 999)));
        assert_eq!(parse_byte_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=1000-", 1000), None);
        assert_eq!(parse_byte_range("bytes=10-5", 1000), None);
        assert_eq!(parse_byte_range("bytes=0-1, 2-3", 1000), None);
    }
}
