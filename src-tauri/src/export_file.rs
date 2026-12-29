use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_fs::FsExt;

static TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);
const MAX_PATH_BYTES: usize = 32 * 1024;

#[tauri::command(async)]
pub fn write_export(window: tauri::WebviewWindow, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Expected a binary export".into());
    };
    let (path, bytes) = decode_export(body)?;
    if window.label() != "main" || !window.fs_scope().is_allowed(path) {
        return Err("Choose an export destination in the save dialog".into());
    }
    replace_file(path, bytes).map_err(|error| format!("Could not save export: {error}"))
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name);
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn decode_export(body: &[u8]) -> Result<(&Path, &[u8]), &'static str> {
    let (length, rest) = body.split_at_checked(4).ok_or("Invalid export request")?;
    let length = u32::from_le_bytes(length.try_into().map_err(|_| "Invalid length")?) as usize;
    if length == 0 || length > MAX_PATH_BYTES {
        return Err("Invalid destination path length");
    }
    let (path, bytes) = rest.split_at_checked(length).ok_or("Invalid destination")?;
    let path = std::str::from_utf8(path).map_err(|_| "Invalid destination encoding")?;
    let path = Path::new(path);
    let file_name = path.file_name().and_then(|name| name.to_str());
    let has_parent_dir = path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir));
    let invalid_component = path.components().any(|c| {
        if let std::path::Component::Normal(part) = c {
            part.to_str().is_none_or(|s| {
                s.contains('\0')
                    || (cfg!(windows)
                        && (s.contains([':', '*', '?', '"', '<', '>', '|'])
                            || s.ends_with(['.', ' '])
                            || is_windows_reserved_name(s)))
            })
        } else {
            false
        }
    });
    if !path.is_absolute()
        || has_parent_dir
        || invalid_component
        || file_name.is_none_or(|name| name.is_empty() || name.ends_with(['.', ' ']) || is_windows_reserved_name(name))
        || bytes.is_empty()
    {
        return Err("Invalid export destination or contents");
    }
    Ok((path, bytes))
}

fn replace_file(destination: &Path, bytes: &[u8]) -> io::Result<()> {
    match fs::symlink_metadata(destination) {
        Ok(metadata) if !metadata.is_file() => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Destination is not a regular file",
            ))
        }
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let parent = destination.parent().ok_or(io::ErrorKind::InvalidInput)?;
    for _ in 0..32 {
        let sequence = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = parent.join(format!(
            ".notebook-export-{}-{sequence}.tmp",
            std::process::id()
        ));
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = match options.open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        };
        let write_result = file.write_all(bytes).and_then(|()| file.sync_all());
        drop(file);
        let result = write_result.and_then(|()| fs::rename(&path, destination));
        if result.is_err() {
            let _ = fs::remove_file(&path);
        }
        return result;
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "Could not create a temporary export",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_incomplete_and_relative_requests() {
        assert!(decode_export(&[1, 0, 0]).is_err());
        assert!(decode_export(&[8, 0, 0, 0, b'x', b'y']).is_err());
        assert!(decode_export(&[1, 0, 0, 0, b'x', 1]).is_err());
    }

    #[test]
    fn rejects_parent_traversal_and_reserved_names() {
        let make = |p: &str| {
            let mut body = (p.len() as u32).to_le_bytes().to_vec();
            body.extend_from_slice(p.as_bytes());
            body.extend_from_slice(b"%PDF");
            body
        };
        assert!(decode_export(&make("/tmp/../etc/passwd")).is_err());
        assert!(decode_export(&make("/tmp/CON.pdf")).is_err());
        assert!(decode_export(&make("/tmp/notes.")).is_err());
        assert!(decode_export(&make("/tmp/notes.pdf")).is_ok());
    }

    #[test]
    fn replaces_existing_file_and_rejects_directory() -> io::Result<()> {
        let name = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let directory =
            std::env::temp_dir().join(format!("notebook-test-{}-{name}", std::process::id()));
        fs::create_dir(&directory)?;
        let result = (|| {
            let destination = directory.join("notes.pdf");
            fs::write(&destination, b"old")?;
            replace_file(&destination, b"new")?;
            assert_eq!(fs::read(&destination)?, b"new");
            assert!(replace_file(&directory, b"new").is_err());
            assert_eq!(fs::read_dir(&directory)?.count(), 1);
            Ok(())
        })();
        fs::remove_dir_all(directory)?;
        result
    }
}
