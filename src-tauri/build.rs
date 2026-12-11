fn main() {
    println!("cargo:rerun-if-changed=Info.plist");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["write_export"])),
    )
    .expect("could not build Tauri application");
}
