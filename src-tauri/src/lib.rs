mod mpv;
mod open_with;

#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup_files = open_with::extract_video_args(std::env::args().skip(1));

    let app = tauri::Builder::default()
        .manage(mpv::MpvState::default())
        .manage(open_with::OpenFileState::default())
        .register_uri_scheme_protocol("avid-media", open_with::handle_media_protocol)
        .setup(move |app| {
            if !startup_files.is_empty() {
                let state = app.state::<open_with::OpenFileState>();
                state.enqueue_paths(startup_files);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_with::take_pending_open_files,
            mpv::mpv_status,
            mpv::mpv_init,
            mpv::mpv_load,
            mpv::mpv_play,
            mpv::mpv_pause,
            mpv::mpv_seek,
            mpv::mpv_set_volume,
            mpv::mpv_set_muted,
            mpv::mpv_set_playback_rate,
            mpv::mpv_set_video_fit,
            mpv::mpv_set_subtitle_file,
            mpv::mpv_stop,
            mpv::mpv_destroy,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths: Vec<std::path::PathBuf> =
                urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
            if !paths.is_empty() {
                let state = app_handle.state::<open_with::OpenFileState>();
                let entries = state.enqueue_paths(paths);
                if !entries.is_empty() {
                    let _ = app_handle.emit("open-files", entries);
                }
            }
        }
        let _ = (app_handle, event);
    });
}
