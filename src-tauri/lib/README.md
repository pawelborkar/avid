# Native `libmpv` Binaries (Optional Desktop Engine)

Place the platform-appropriate `libmpv` shared library in this directory to enable
hardware-accelerated universal playback (MKV, HEVC, AV1, AC-3, DTS, TrueHD, AVI, WMV, ASS/SSA):

- **Windows:** `libmpv-2.dll` (e.g., LGPL build from `zhongfly/mpv-winbuild` or `shinchiro/mpv-winbuild-cmake`)
- **macOS:** `libmpv.2.dylib`
- **Linux:** `libmpv.so.2`

When `libmpv` is absent, Aether Player automatically falls back to **`WebCodecsAdapter`** (`mediabunny` + `jassub`) and **`VideoJsAdapter`** with zero errors.

To package the DLL inside release installers, add `"resources": ["lib/libmpv-2.dll"]` under `"bundle"` in `src-tauri/tauri.conf.json`.
