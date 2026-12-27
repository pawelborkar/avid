mod mpv;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(mpv::MpvState::default())
        .invoke_handler(tauri::generate_handler![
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
