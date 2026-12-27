use libloading::{Library, Symbol};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_double, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(target_os = "windows")]
const LIBMPV_FILENAMES: &[&str] = &["libmpv-2.dll", "mpv-2.dll", "mpv-1.dll"];
#[cfg(target_os = "macos")]
const LIBMPV_FILENAMES: &[&str] = &["libmpv.2.dylib", "libmpv.dylib"];
#[cfg(all(unix, not(target_os = "macos")))]
const LIBMPV_FILENAMES: &[&str] = &["libmpv.so.2", "libmpv.so"];

const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_DOUBLE: c_int = 5;

const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;

const MPV_END_FILE_REASON_EOF: c_int = 0;
const MPV_END_FILE_REASON_ERROR: c_int = 4;

const OBS_TIME_POS: u64 = 1;
const OBS_DURATION: u64 = 2;
const OBS_PAUSE: u64 = 3;
const OBS_PAUSED_FOR_CACHE: u64 = 4;

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
    playlist_entry_id: i64,
    playlist_insert_id: i64,
    playlist_insert_num_entries: c_int,
}

type MpvCreateFn = unsafe extern "C" fn() -> *mut c_void;
type MpvInitializeFn = unsafe extern "C" fn(*mut c_void) -> c_int;
type MpvCommandFn = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
type MpvSetPropertyStringFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type MpvGetPropertyFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
type MpvObservePropertyFn = unsafe extern "C" fn(*mut c_void, u64, *const c_char, c_int) -> c_int;
type MpvWaitEventFn = unsafe extern "C" fn(*mut c_void, c_double) -> *const MpvEvent;
type MpvTerminateDestroyFn = unsafe extern "C" fn(*mut c_void);
type MpvErrorStringFn = unsafe extern "C" fn(c_int) -> *const c_char;

struct MpvHandle {
    ctx: *mut c_void,
    _lib: Arc<Library>,
    mpv_command: MpvCommandFn,
    mpv_set_property_string: MpvSetPropertyStringFn,
    mpv_get_property: MpvGetPropertyFn,
    mpv_observe_property: MpvObservePropertyFn,
    mpv_wait_event: MpvWaitEventFn,
    mpv_terminate_destroy: MpvTerminateDestroyFn,
    mpv_error_string: MpvErrorStringFn,
}

// libmpv explicitly documents its client handle API as thread-safe.
unsafe impl Send for MpvHandle {}
unsafe impl Sync for MpvHandle {}

impl MpvHandle {
    unsafe fn load_from(path: &Path) -> Result<Self, String> {
        let lib = Arc::new(
            Library::new(path)
                .map_err(|e| format!("Failed to load {}: {}", path.display(), e))?,
        );

        let mpv_create: Symbol<MpvCreateFn> = lib
            .get(b"mpv_create\0")
            .map_err(|e| format!("Missing mpv_create symbol: {}", e))?;
        let mpv_initialize: Symbol<MpvInitializeFn> = lib
            .get(b"mpv_initialize\0")
            .map_err(|e| format!("Missing mpv_initialize symbol: {}", e))?;
        let mpv_command: Symbol<MpvCommandFn> = lib
            .get(b"mpv_command\0")
            .map_err(|e| format!("Missing mpv_command symbol: {}", e))?;
        let mpv_set_property_string: Symbol<MpvSetPropertyStringFn> = lib
            .get(b"mpv_set_property_string\0")
            .map_err(|e| format!("Missing mpv_set_property_string symbol: {}", e))?;
        let mpv_get_property: Symbol<MpvGetPropertyFn> = lib
            .get(b"mpv_get_property\0")
            .map_err(|e| format!("Missing mpv_get_property symbol: {}", e))?;
        let mpv_observe_property: Symbol<MpvObservePropertyFn> = lib
            .get(b"mpv_observe_property\0")
            .map_err(|e| format!("Missing mpv_observe_property symbol: {}", e))?;
        let mpv_wait_event: Symbol<MpvWaitEventFn> = lib
            .get(b"mpv_wait_event\0")
            .map_err(|e| format!("Missing mpv_wait_event symbol: {}", e))?;
        let mpv_terminate_destroy: Symbol<MpvTerminateDestroyFn> = lib
            .get(b"mpv_terminate_destroy\0")
            .map_err(|e| format!("Missing mpv_terminate_destroy symbol: {}", e))?;
        let mpv_error_string: Symbol<MpvErrorStringFn> = lib
            .get(b"mpv_error_string\0")
            .map_err(|e| format!("Missing mpv_error_string symbol: {}", e))?;

        let ctx = mpv_create();
        if ctx.is_null() {
            return Err("mpv_create() returned null".to_string());
        }

        let handle = Self {
            ctx,
            _lib: Arc::clone(&lib),
            mpv_command: *mpv_command,
            mpv_set_property_string: *mpv_set_property_string,
            mpv_get_property: *mpv_get_property,
            mpv_observe_property: *mpv_observe_property,
            mpv_wait_event: *mpv_wait_event,
            mpv_terminate_destroy: *mpv_terminate_destroy,
            mpv_error_string: *mpv_error_string,
        };

        // Configure universal hardware-with-software-fallback defaults before mpv_initialize
        let _ = handle.set_property_str("hwdec", "auto-safe");
        let _ = handle.set_property_str("hwdec-codecs", "all");
        let _ = handle.set_property_str("vd-lavc-threads", "0");
        let _ = handle.set_property_str("correct-pts", "yes");
        let _ = handle.set_property_str("vo", "gpu-next,gpu,default");
        let _ = handle.set_property_str("osc", "no");
        let _ = handle.set_property_str("input-default-bindings", "no");
        let _ = handle.set_property_str("input-vo-keyboard", "no");
        let _ = handle.set_property_str("keep-open", "no");
        let _ = handle.set_property_str("sub-auto", "fuzzy");
        let _ = handle.set_property_str("title", "Aether Player — Native Engine");

        let rc = mpv_initialize(handle.ctx);
        if rc < 0 {
            let msg = handle.error_string(rc);
            (handle.mpv_terminate_destroy)(handle.ctx);
            return Err(format!("mpv_initialize failed: {}", msg));
        }

        handle.observe(OBS_TIME_POS, "time-pos", MPV_FORMAT_DOUBLE);
        handle.observe(OBS_DURATION, "duration", MPV_FORMAT_DOUBLE);
        handle.observe(OBS_PAUSE, "pause", MPV_FORMAT_FLAG);
        handle.observe(OBS_PAUSED_FOR_CACHE, "paused-for-cache", MPV_FORMAT_FLAG);

        Ok(handle)
    }

    fn error_string(&self, code: c_int) -> String {
        unsafe {
            let ptr = (self.mpv_error_string)(code);
            if ptr.is_null() {
                format!("error code {}", code)
            } else {
                CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }

    fn set_property_str(&self, name: &str, value: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|_| "Invalid property name".to_string())?;
        let c_val = CString::new(value).map_err(|_| "Invalid property value".to_string())?;
        let rc = unsafe { (self.mpv_set_property_string)(self.ctx, c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv set '{}' failed: {}", name, self.error_string(rc)))
        } else {
            Ok(())
        }
    }

    fn command(&self, args: &[&str]) -> Result<(), String> {
        let mut c_args: Vec<CString> = Vec::with_capacity(args.len());
        for arg in args {
            c_args.push(CString::new(*arg).map_err(|_| "Invalid command argument".to_string())?);
        }
        let mut ptrs: Vec<*const c_char> = c_args.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());

        let rc = unsafe { (self.mpv_command)(self.ctx, ptrs.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv command failed: {}", self.error_string(rc)))
        } else {
            Ok(())
        }
    }

    fn observe(&self, id: u64, name: &str, format: c_int) {
        if let Ok(c_name) = CString::new(name) {
            unsafe {
                let _ = (self.mpv_observe_property)(self.ctx, id, c_name.as_ptr(), format);
            }
        }
    }

    fn get_double(&self, name: &str) -> Option<f64> {
        let c_name = CString::new(name).ok()?;
        let mut out: c_double = 0.0;
        let rc = unsafe {
            (self.mpv_get_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_DOUBLE,
                &mut out as *mut c_double as *mut c_void,
            )
        };
        if rc >= 0 && out.is_finite() {
            Some(out)
        } else {
            None
        }
    }

    fn get_flag(&self, name: &str) -> Option<bool> {
        let c_name = CString::new(name).ok()?;
        let mut out: c_int = 0;
        let rc = unsafe {
            (self.mpv_get_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_FLAG,
                &mut out as *mut c_int as *mut c_void,
            )
        };
        if rc >= 0 {
            Some(out != 0)
        } else {
            None
        }
    }
}

struct MpvInstance {
    handle: Arc<MpvHandle>,
    stop_flag: Arc<AtomicBool>,
    event_thread: Option<JoinHandle<()>>,
    dll_path: String,
}

impl MpvInstance {
    fn shutdown(mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        let _ = self.handle.command(&["quit"]);
        if let Some(join) = self.event_thread.take() {
            let _ = join.join();
        }
        unsafe {
            (self.handle.mpv_terminate_destroy)(self.handle.ctx);
        }
    }
}

pub struct MpvState {
    instance: Mutex<Option<MpvInstance>>,
}

impl Default for MpvState {
    fn default() -> Self {
        Self {
            instance: Mutex::new(None),
        }
    }
}

impl Drop for MpvState {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.instance.lock() {
            if let Some(inst) = guard.take() {
                inst.shutdown();
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvStatus {
    pub available: bool,
    pub initialized: bool,
    pub dll_path: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvSnapshotEvent {
    pub is_playing: Option<bool>,
    pub is_buffering: Option<bool>,
    pub current_time: Option<f64>,
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvErrorEvent {
    pub message: String,
}

pub fn candidate_lib_paths(resource_dir: Option<&Path>, exe_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for dir in [resource_dir, exe_dir].into_iter().flatten() {
        for name in LIBMPV_FILENAMES {
            out.push(dir.join("lib").join(name));
            out.push(dir.join(name));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for name in LIBMPV_FILENAMES {
            out.push(cwd.join("src-tauri").join("lib").join(name));
            out.push(cwd.join("lib").join(name));
        }
    }
    for name in LIBMPV_FILENAMES {
        out.push(PathBuf::from(name));
    }
    out
}

pub fn find_existing_libmpv(resource_dir: Option<&Path>, exe_dir: Option<&Path>) -> Option<PathBuf> {
    for path in candidate_lib_paths(resource_dir, exe_dir) {
        if path.is_absolute() && path.is_file() {
            return Some(path);
        }
    }
    None
}

pub fn format_start_property(start_seconds: Option<f64>) -> String {
    match start_seconds {
        Some(start) if start.is_finite() && start > 0.0 => format!("{:.3}", start),
        _ => "0".to_string(),
    }
}

pub fn validate_media_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Media path cannot be empty.".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Media path contains invalid null byte.".to_string());
    }
    let path = Path::new(trimmed);
    if !path.exists() {
        return Err("Media file does not exist on disk.".to_string());
    }
    if !path.is_file() {
        return Err("Media path must point to a regular file.".to_string());
    }
    Ok(trimmed.to_string())
}

fn spawn_event_loop(
    app: AppHandle,
    handle: Arc<MpvHandle>,
    stop_flag: Arc<AtomicBool>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        while !stop_flag.load(Ordering::SeqCst) {
            let ev_ptr = unsafe { (handle.mpv_wait_event)(handle.ctx, 0.25) };
            if ev_ptr.is_null() {
                continue;
            }
            let ev = unsafe { &*ev_ptr };
            match ev.event_id {
                MPV_EVENT_SHUTDOWN => break,
                MPV_EVENT_FILE_LOADED => {
                    let duration = handle.get_double("duration");
                    let current_time = handle.get_double("time-pos").or(Some(0.0));
                    let is_playing = Some(!handle.get_flag("pause").unwrap_or(false));
                    let _ = app.emit(
                        "mpv:snapshot",
                        MpvSnapshotEvent {
                            is_playing,
                            is_buffering: Some(false),
                            current_time,
                            duration,
                        },
                    );
                }
                MPV_EVENT_PROPERTY_CHANGE => {
                    if ev.data.is_null() {
                        continue;
                    }
                    let prop = unsafe { &*(ev.data as *const MpvEventProperty) };
                    if prop.data.is_null() {
                        continue;
                    }
                    match ev.reply_userdata {
                        OBS_TIME_POS if prop.format == MPV_FORMAT_DOUBLE => {
                            let val = unsafe { *(prop.data as *const c_double) };
                            if val.is_finite() && val >= 0.0 {
                                let _ = app.emit(
                                    "mpv:snapshot",
                                    MpvSnapshotEvent {
                                        is_playing: None,
                                        is_buffering: None,
                                        current_time: Some(val),
                                        duration: handle.get_double("duration"),
                                    },
                                );
                            }
                        }
                        OBS_DURATION if prop.format == MPV_FORMAT_DOUBLE => {
                            let val = unsafe { *(prop.data as *const c_double) };
                            if val.is_finite() && val >= 0.0 {
                                let _ = app.emit(
                                    "mpv:snapshot",
                                    MpvSnapshotEvent {
                                        is_playing: None,
                                        is_buffering: None,
                                        current_time: None,
                                        duration: Some(val),
                                    },
                                );
                            }
                        }
                        OBS_PAUSE if prop.format == MPV_FORMAT_FLAG => {
                            let paused = unsafe { *(prop.data as *const c_int) } != 0;
                            let _ = app.emit(
                                "mpv:snapshot",
                                MpvSnapshotEvent {
                                    is_playing: Some(!paused),
                                    is_buffering: None,
                                    current_time: None,
                                    duration: None,
                                },
                            );
                        }
                        OBS_PAUSED_FOR_CACHE if prop.format == MPV_FORMAT_FLAG => {
                            let buffering = unsafe { *(prop.data as *const c_int) } != 0;
                            let _ = app.emit(
                                "mpv:snapshot",
                                MpvSnapshotEvent {
                                    is_playing: None,
                                    is_buffering: Some(buffering),
                                    current_time: None,
                                    duration: None,
                                },
                            );
                        }
                        _ => {}
                    }
                }
                MPV_EVENT_END_FILE => {
                    if !ev.data.is_null() {
                        let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                        if end.reason == MPV_END_FILE_REASON_EOF {
                            let _ = app.emit(
                                "mpv:snapshot",
                                MpvSnapshotEvent {
                                    is_playing: Some(false),
                                    is_buffering: Some(false),
                                    current_time: None,
                                    duration: None,
                                },
                            );
                            let _ = app.emit("mpv:ended", ());
                        } else if end.reason == MPV_END_FILE_REASON_ERROR {
                            let message = handle.error_string(end.error);
                            let _ = app.emit(
                                "mpv:snapshot",
                                MpvSnapshotEvent {
                                    is_playing: Some(false),
                                    is_buffering: Some(false),
                                    current_time: None,
                                    duration: None,
                                },
                            );
                            let _ = app.emit("mpv:error", MpvErrorEvent { message });
                        }
                    }
                }
                _ => {}
            }
        }
    })
}

fn with_handle<T>(state: &State<'_, MpvState>, f: impl FnOnce(&MpvHandle) -> Result<T, String>) -> Result<T, String> {
    let guard = state
        .instance
        .lock()
        .map_err(|_| "libmpv state lock poisoned".to_string())?;
    let inst = guard
        .as_ref()
        .ok_or_else(|| "libmpv is not initialized".to_string())?;
    f(&inst.handle)
}

#[tauri::command]
pub fn mpv_status(app: AppHandle, state: State<'_, MpvState>) -> MpvStatus {
    let initialized = state.instance.lock().map(|g| g.is_some()).unwrap_or(false);
    if initialized {
        let dll_path = state
            .instance
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|i| i.dll_path.clone()));
        return MpvStatus {
            available: true,
            initialized: true,
            dll_path,
            reason: None,
        };
    }

    let resource_dir = app.path().resource_dir().ok();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));

    match find_existing_libmpv(resource_dir.as_deref(), exe_dir.as_deref()) {
        Some(path) => MpvStatus {
            available: true,
            initialized: false,
            dll_path: Some(path.display().to_string()),
            reason: None,
        },
        None => MpvStatus {
            available: false,
            initialized: false,
            dll_path: None,
            reason: Some(
                "libmpv shared library not found. Place libmpv-2.dll in src-tauri/lib/ to enable native hardware-accelerated playback."
                    .to_string(),
            ),
        },
    }
}

#[tauri::command]
pub fn mpv_init(app: AppHandle, state: State<'_, MpvState>) -> Result<MpvStatus, String> {
    {
        let guard = state
            .instance
            .lock()
            .map_err(|_| "libmpv state lock poisoned".to_string())?;
        if let Some(inst) = guard.as_ref() {
            return Ok(MpvStatus {
                available: true,
                initialized: true,
                dll_path: Some(inst.dll_path.clone()),
                reason: None,
            });
        }
    }

    let resource_dir = app.path().resource_dir().ok();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    let candidates = candidate_lib_paths(resource_dir.as_deref(), exe_dir.as_deref());

    let mut last_err = String::from("libmpv library not found");
    for candidate in candidates {
        if candidate.is_absolute() && !candidate.is_file() {
            continue;
        }
        match unsafe { MpvHandle::load_from(&candidate) } {
            Ok(handle) => {
                let handle_arc = Arc::new(handle);
                let stop_flag = Arc::new(AtomicBool::new(false));
                let event_thread =
                    spawn_event_loop(app.clone(), Arc::clone(&handle_arc), Arc::clone(&stop_flag));
                let dll_path = candidate.display().to_string();

                let new_instance = MpvInstance {
                    handle: handle_arc,
                    stop_flag,
                    event_thread: Some(event_thread),
                    dll_path: dll_path.clone(),
                };

                let (existing_dll, duplicate) = {
                    let mut guard = match state.instance.lock() {
                        Ok(g) => g,
                        Err(_) => {
                            new_instance.shutdown();
                            return Err("libmpv state lock poisoned".to_string());
                        }
                    };
                    if let Some(existing) = guard.as_ref() {
                        (Some(existing.dll_path.clone()), Some(new_instance))
                    } else {
                        *guard = Some(new_instance);
                        (None, None)
                    }
                };

                if let Some(dup) = duplicate {
                    dup.shutdown();
                    return Ok(MpvStatus {
                        available: true,
                        initialized: true,
                        dll_path: existing_dll,
                        reason: None,
                    });
                }

                return Ok(MpvStatus {
                    available: true,
                    initialized: true,
                    dll_path: Some(dll_path),
                    reason: None,
                });
            }
            Err(err) => {
                last_err = err;
            }
        }
    }

    Err(last_err)
}

#[tauri::command]
pub fn mpv_load(
    state: State<'_, MpvState>,
    path: String,
    start_seconds: Option<f64>,
    autoplay: Option<bool>,
) -> Result<(), String> {
    let valid_path = validate_media_path(&path)?;
    with_handle(&state, |handle| {
        // Always reset `start` so a previous resumed track doesn't leak into the next load.
        let start_prop = format_start_property(start_seconds);
        let _ = handle.set_property_str("start", &start_prop);
        // Set `pause` before `loadfile` so paused loads never briefly play audio/video.
        let should_play = autoplay.unwrap_or(true);
        handle.set_property_str("pause", if should_play { "no" } else { "yes" })?;
        handle.command(&["loadfile", &valid_path, "replace"])?;
        Ok(())
    })
}

#[tauri::command]
pub fn mpv_play(state: State<'_, MpvState>) -> Result<(), String> {
    with_handle(&state, |handle| handle.set_property_str("pause", "no"))
}

#[tauri::command]
pub fn mpv_pause(state: State<'_, MpvState>) -> Result<(), String> {
    with_handle(&state, |handle| handle.set_property_str("pause", "yes"))
}

#[tauri::command]
pub fn mpv_seek(state: State<'_, MpvState>, seconds: f64) -> Result<(), String> {
    let clamped = if seconds.is_finite() && seconds >= 0.0 {
        seconds
    } else {
        0.0
    };
    with_handle(&state, |handle| {
        let pos = format!("{:.3}", clamped);
        handle.command(&["seek", &pos, "absolute+exact"])
    })
}

#[tauri::command]
pub fn mpv_set_volume(state: State<'_, MpvState>, volume: f64) -> Result<(), String> {
    let clamped = if volume.is_finite() {
        (volume.clamp(0.0, 1.0) * 100.0).round()
    } else {
        100.0
    };
    with_handle(&state, |handle| {
        handle.set_property_str("volume", &format!("{:.0}", clamped))
    })
}

#[tauri::command]
pub fn mpv_set_muted(state: State<'_, MpvState>, muted: bool) -> Result<(), String> {
    with_handle(&state, |handle| {
        handle.set_property_str("mute", if muted { "yes" } else { "no" })
    })
}

#[tauri::command]
pub fn mpv_set_playback_rate(state: State<'_, MpvState>, rate: f64) -> Result<(), String> {
    let clamped = if rate.is_finite() {
        rate.clamp(0.25, 4.0)
    } else {
        1.0
    };
    with_handle(&state, |handle| {
        handle.set_property_str("speed", &format!("{:.2}", clamped))
    })
}

#[tauri::command]
pub fn mpv_set_video_fit(state: State<'_, MpvState>, fit: String) -> Result<(), String> {
    let panscan = if fit == "cover" { "1.0" } else { "0.0" };
    with_handle(&state, |handle| handle.set_property_str("panscan", panscan))
}

#[tauri::command]
pub fn mpv_set_subtitle_file(state: State<'_, MpvState>, path: String) -> Result<(), String> {
    let valid_path = validate_media_path(&path)?;
    with_handle(&state, |handle| handle.command(&["sub-add", &valid_path, "select"]))
}

#[tauri::command]
pub fn mpv_stop(state: State<'_, MpvState>) -> Result<(), String> {
    with_handle(&state, |handle| handle.command(&["stop"]))
}

#[tauri::command]
pub fn mpv_destroy(state: State<'_, MpvState>) -> Result<(), String> {
    let mut guard = state
        .instance
        .lock()
        .map_err(|_| "libmpv state lock poisoned".to_string())?;
    if let Some(inst) = guard.take() {
        inst.shutdown();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_null_and_missing_paths() {
        assert!(validate_media_path("").is_err());
        assert!(validate_media_path("   ").is_err());
        assert!(validate_media_path("movie\0.mkv").is_err());
        assert!(validate_media_path("S:/nonexistent/file_12345.mkv").is_err());
    }

    #[test]
    fn builds_candidate_paths_including_lib_subdir() {
        let res = Path::new("S:/app/resources");
        let exe = Path::new("S:/app");
        let list = candidate_lib_paths(Some(res), Some(exe));
        assert!(list.iter().any(|p| p.ends_with(Path::new("lib").join(LIBMPV_FILENAMES[0]))));
    }

    #[test]
    fn formats_start_property_and_resets_stale_positions() {
        assert_eq!(format_start_property(None), "0");
        assert_eq!(format_start_property(Some(0.0)), "0");
        assert_eq!(format_start_property(Some(-5.0)), "0");
        assert_eq!(format_start_property(Some(f64::NAN)), "0");
        assert_eq!(format_start_property(Some(f64::INFINITY)), "0");
        assert_eq!(format_start_property(Some(42.5)), "42.500");
    }
}
