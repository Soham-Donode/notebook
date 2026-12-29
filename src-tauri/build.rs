use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=../.env");
    println!("cargo:rerun-if-changed=Info.plist");
    println!("cargo:rerun-if-env-changed=GOOGLE_DRIVE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=GOOGLE_DRIVE_CLIENT_SECRET");
    let local = fs::read_to_string(
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../.env"),
    )
    .unwrap_or_default();
    let config = |name: &str| {
        env::var(name)
            .ok()
            .or_else(|| {
                local.lines().find_map(|line| {
                    let (key, value) = line.split_once('=')?;
                    (key.trim() == name).then(|| value.trim().trim_matches(['"', '\'']).to_owned())
                })
            })
            .unwrap_or_default()
    };
    let generated = format!(
        "pub const CLIENT_ID: &str = {:?};\nconst CLIENT_SECRET: &str = {:?};\n",
        config("GOOGLE_DRIVE_CLIENT_ID"),
        config("GOOGLE_DRIVE_CLIENT_SECRET")
    );
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("drive_oauth.rs"),
        generated,
    )
    .expect("could not write desktop OAuth configuration");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "write_export",
            "drive_sync_status",
            "drive_sync_action",
            "drive_sync_dirty",
            "drive_sync_cancel",
            "youtube_player_url",
        ]),
    ))
    .expect("could not build Tauri application");
}
