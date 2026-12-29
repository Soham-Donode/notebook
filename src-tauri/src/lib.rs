mod export_file;
mod sync;
mod youtube;

use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.setup(|app| {
        use tauri::menu::{Menu, MenuItem, MenuItemKind, WINDOW_SUBMENU_ID};

        let menu = Menu::default(app.handle())?;
        // Replace the macOS Close and Quit roles so both go through the
        // window close request and the webview's final save.
        let submenus = menu.items()?;
        for (index, kind) in submenus.into_iter().enumerate() {
            let MenuItemKind::Submenu(submenu) = kind else {
                continue;
            };
            let (id, accelerator, title) = if submenu.id() == WINDOW_SUBMENU_ID {
                ("close-window", "CmdOrCtrl+Shift+W", "Close Window".into())
            } else if index == 0 {
                (
                    "quit-notebook",
                    "CmdOrCtrl+Q",
                    format!("Quit {}", app.package_info().name),
                )
            } else {
                continue;
            };
            let items = submenu.items()?;
            if let Some(last) = items.len().checked_sub(1) {
                submenu.remove_at(last)?;
                submenu.insert(
                    &MenuItem::with_id(app, id, title, true, Some(accelerator))?,
                    last,
                )?;
            }
        }
        app.set_menu(menu)?;
        app.on_menu_event(|handle, event| {
            if event.id() == "close-window" || event.id() == "quit-notebook" {
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.close();
                }
            }
        });
        Ok(())
    });

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(sync::SyncState::default())
        .manage(youtube::YouTubePlayer::default())
        .invoke_handler(tauri::generate_handler![
            export_file::write_export,
            sync::drive_sync_status,
            sync::drive_sync_action,
            sync::drive_sync_dirty,
            sync::drive_sync_cancel,
            youtube::youtube_player_url
        ])
        .build(tauri::generate_context!())
        .expect("error while building Notebook")
        .run(|app, event| {
            if let RunEvent::ExitRequested {
                code: Some(code),
                api,
                ..
            } = event
            {
                if code != tauri::RESTART_EXIT_CODE {
                    if let Some(window) = app.get_webview_window("main") {
                        api.prevent_exit();
                        let _ = window.close();
                    }
                }
            }
        });
}
