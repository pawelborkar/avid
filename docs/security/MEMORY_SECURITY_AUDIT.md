# Aether Player — Memory, Performance & Client-Side Security Audit

**Audit Date:** 2026-12-26  
**Scope:** Entire `src/` codebase (Svelte 5 + TypeScript + Video.js v8 + YouTube IFrame + IndexedDB) and configuration files (`package.json`, `tsconfig.json`, `svelte.config.js`, `vite.config.ts`, `.env.example`, `.gitignore`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`).

---

## 1. Executive Summary

**Overall Risk Rating (Pre-Fix):** **High** → **Post-Fix:** **Low** (with one deployment action required for `VITE_YOUTUBE_API_KEY`)

| Severity | Count | Fixed | Remaining Operational Action |
| --- | :---: | :---: | --- |
| **Critical** | 0 | 0 | — |
| **High** | 4 | 3 | Move `VITE_YOUTUBE_API_KEY` behind `VITE_YOUTUBE_SEARCH_PROXY` for public builds |
| **Medium** | 7 | 7 | — |
| **Low** | 3 | 3 | — |
| **Total** | **14** | **13** | **1 deployment hardening item** |

### Top Architectural Improvements Implemented
1. **Centralized Object URL Lifecycle (`src/lib/utils/object-url.ts`)** — 1:1 `createObjectURL`/`revokeObjectURL` tracking with owner scoping (`playback`, `thumbnail-extract`, `wallpaper-decode`), atomic `replace()`, idempotent revocation, and `pagehide` teardown.
2. **Defense-in-Depth Input & Storage Security (`src/lib/utils/security.ts`, `src/lib/utils/wallpaper.ts`)** — Prototype-pollution-safe JSON parsing, strict runtime validation for drag payloads, settings, playlists, and search results, strict raster-only wallpaper re-encoding via `<canvas>` (rejecting SVG and preventing CSS `url("...")` breakout), and secret redaction.
3. **OOM & Quota Resilience (`src/lib/utils/concurrency.ts`, `src/lib/storage/db.ts`, `src/lib/state/cinema.svelte.ts`)** — Bounded metadata decoding concurrency (`max 2`), `AbortSignal` cancellation, pre-import quota estimation, transactional rollback via `dbDeleteMediaBatch()`, and `onversionchange`/`onclose`/`tx.onabort` handling in IndexedDB.
4. **Adapter Lifecycle Hardening (`src/lib/player/youtube-adapter.ts`, `src/lib/player/videojs-adapter.ts`)** — `loadToken` race guards against zombie YouTube players/timers, `onYouTubeIframeAPIReady` restoration, explicit `player.off()` listener detachment, and inner `<video>` buffer release.
5. **Tauri Desktop CSP (`src-tauri/tauri.conf.json`)** — Replaced `"csp": null` with a least-privilege CSP permitting only required local/YouTube/font origins and blocking `object-src 'none'`.

---

## 2. Findings Matrix

| ID | Severity | Category | Location (`file:line`) | Status |
| --- | --- | --- | --- | --- |
| **SEC-01** | High | Security | `src/App.svelte:34-36`, `src/lib/components/GlassSettingsModal.svelte:20-30`, `src/lib/storage/db.ts:138-140` | Fixed |
| **SEC-02** | High | Security | `.env` (gitignored), `src/lib/utils/youtube.ts:138-161` | Hardened (Proxy recommended for prod) |
| **MEM-01** | High | Usage | `src/lib/state/cinema.svelte.ts:579-620`, `src/lib/utils/file-system.ts:68-85,147-170` | Fixed |
| **MEM-02** | High | Usage | `src/lib/components/GlassSettingsModal.svelte:19-31` | Fixed |
| **LEAK-01** | Medium | Leak | `src/lib/storage/thumbnail.ts:20-90` | Fixed |
| **LEAK-02** | Medium | Leak | `src/lib/state/cinema.svelte.ts:149-176,781-787` | Fixed |
| **LEAK-03** | Medium | Leak | `src/lib/player/youtube-adapter.ts:55-94,138-205,360-427` | Fixed |
| **LEAK-04** | Medium | Leak | `src/lib/player/videojs-adapter.ts:56-143,240-268` | Fixed |
| **LEAK-05** | Medium | Leak | `src/lib/storage/db.ts:16-67,112-128` | Fixed |
| **SEC-03** | Medium | Security | `src/lib/components/PlaylistSidebar.svelte:79-95`, `src/lib/storage/db.ts:79,82-85,132-142` | Fixed |
| **SEC-04** | Medium | Security | `src-tauri/tauri.conf.json:25-27`, `src/lib/components/VideoStage.svelte:315`, `src/lib/utils/youtube.ts:103-122` | Fixed |
| **MEM-03** | Low | Usage | `src/lib/state/cinema.svelte.ts:170-176`, `src/lib/utils/youtube.ts:103-122`, `src/App.svelte:144-149` | Fixed |
| **SEC-05** | Low | Security | `src/lib/components/GlassSettingsModal.svelte:55`, `src/lib/components/PlaylistSidebar.svelte` | Fixed |
| **SEC-06** | Low | Security | `src-tauri/tauri.conf.json:14` | Fixed |

---

## 3. Detailed Findings & Solutions

### SEC-01 — Unvalidated Custom Wallpaper URL (CSS Injection & SVG Upload)
- **Location:** `src/App.svelte:34-36`, `src/lib/components/GlassSettingsModal.svelte:20-30`, `src/lib/storage/db.ts:138-140`
- **Root Cause:** `GlassSettingsModal` accepted any `image/*` file (including `image/svg+xml`) via raw `FileReader.readAsDataURL(file)`. `App.svelte` interpolated `customBackgroundUrl` unescaped into ``url("${store.settings.customBackgroundUrl}")``, and `dbLoadSettings()` spread raw persisted fields onto `DEFAULT_SETTINGS`.
- **Impact / Exploit Scenario:** A crafted SVG file or tampered IndexedDB record could break out of `url("...")` to inject arbitrary CSS declarations, trigger external tracking requests (defeating the zero-telemetry model), or store malicious markup.
- **Implemented Solution:** Added `processWallpaperUpload()` (`src/lib/utils/wallpaper.ts`) to reject SVG/non-raster MIME types and re-encode uploads through `<canvas>` to pure raster JPEG, `toSafeCssBackgroundUrl()` (`src/lib/utils/security.ts`) restricting CSS URLs to validated raster base64 strings, and field-by-field `sanitizeSettings()` in `dbLoadSettings()` and `CinemaStore.updateSettings()`.
- **Verification:** `src/lib/utils/security.test.ts` (`blocks SVG, quote breakout, and non-raster custom wallpaper CSS URLs`, `sanitizes persisted settings and rejects unknown/out-of-range values`).

### SEC-02 — Client-Side `VITE_YOUTUBE_API_KEY` Exposure & Unvalidated Proxy Responses
- **Location:** `.env` (gitignored, 39-char key detected; value never logged or inspected), `src/lib/utils/youtube.ts:138-161`
- **Root Cause:** Vite statically inlines all `VITE_*` variables into production client bundles (`dist/assets/*.js`). Additionally, `proxyUrl` lacked scheme validation and proxy/API response items were cast without runtime validation.
- **Impact / Exploit Scenario:** Any user inspecting the built JS bundle or Tauri binary can extract `VITE_YOUTUBE_API_KEY` and exhaust quota. A malicious or compromised proxy response could inject `javascript:` thumbnail URLs or oversized result lists.
- **Implemented Solution:** Added `isSafeProxyUrl()` (`https:` or loopback `http:` only), `sanitizeYouTubeSearchResult()` (strict `videoId`/`playlistId`/`https:` thumbnail validation), `MAX_SEARCH_RESULTS = 25` cap, and `redactSecrets()` on thrown errors. Kept `.env` gitignored and documented moving the key behind `VITE_YOUTUBE_SEARCH_PROXY` before any public release.
- **Verification:** `src/lib/utils/security.test.ts` (`validates URLs, proxy origins, search results, and redacts API keys from errors`).

### MEM-01 — Unbounded Batch Import, Missing Quota Check & Non-Atomic Rollback
- **Location:** `src/lib/state/cinema.svelte.ts:579-620`, `src/lib/utils/file-system.ts:68-85,147-170`
- **Root Cause:** `importLocalFiles()` wrote `MediaRecord` blobs to IndexedDB before checking storage quota and had no rollback or `AbortController` cancellation if a later file threw `QuotaExceededError`. Recursive folder traversal had no max-depth or max-file limit.
- **Impact / Exploit Scenario:** Importing a large folder on a browser without File System Access API could hit `QuotaExceededError` mid-batch, leaving gigabytes of orphaned video blobs in IndexedDB while showing no playlist entries. A deeply nested folder tree could exhaust memory.
- **Implemented Solution:** Added `mapWithConcurrency()` (`src/lib/utils/concurrency.ts`) capping metadata/thumbnail extraction to `2` concurrent decodes with `AbortSignal`, pre-flight `estimateStorageQuota()` checks, transactional `dbDeleteMediaBatch()` rollback on failure or cancellation, explicit `persistedEntries.length = 0` cleanup before committing `$state`, and `MAX_TRAVERSAL_DEPTH = 16` / `MAX_IMPORT_FILES = 500` in `file-system.ts`.
- **Verification:** `src/lib/utils/concurrency.test.ts` and `src/lib/state/cinema.test.ts` (`caps toast queue, bounds import metadata concurrency to 2, and rolls back on quota failure`).

### MEM-02 — Uncompressed Custom Wallpaper Base64 Bloat
- **Location:** `src/lib/components/GlassSettingsModal.svelte:19-31`
- **Root Cause:** Raw `FileReader.readAsDataURL()` persisted full-resolution images (potentially 10–20 MB base64 strings) directly in Svelte `$state` and IndexedDB.
- **Impact / Exploit Scenario:** Uploading a 4K/8K PNG inflates RAM, slows reactive updates, and stalls IndexedDB serialization on every settings change.
- **Implemented Solution:** `processWallpaperUpload()` enforces a `15 MB` input ceiling, decodes via a managed `blob:` URL (revoked immediately in `finally`), downscales to max `1920px` on the longest edge, compresses to JPEG (`0.82` / `0.65` fallback), enforces `MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS`, and zeroes `canvas.width = 0; canvas.height = 0`.
- **Verification:** Enforced structurally by `src/lib/utils/wallpaper.ts` and `MAX_CUSTOM_WALLPAPER_DATA_URL_CHARS` tests in `src/lib/utils/security.test.ts`.

### LEAK-01 — Offscreen `<video>` / `<canvas>` Retention in Thumbnail Extraction
- **Location:** `src/lib/storage/thumbnail.ts:20-90`
- **Root Cause:** Did not call `video.pause()`, did not clear `onloadedmetadata`/`onseeked`/`onerror`, did not zero `canvas.width`/`canvas.height`, lacked a max height clamp, and bypassed centralized `ObjectUrlManager`.
- **Impact / Exploit Scenario:** Repeated imports or failed seeks retained hardware video decoder buffers, canvas GPU backing stores, and closure graphs until GC.
- **Implemented Solution:** Routed through `ObjectUrlManager`, added `AbortSignal` support, clamped both width and height (`<= 240`), cleared all timers and handlers in `finally`, called `video.pause()` + `video.removeAttribute('src')` + `video.load()`, and explicitly set `canvas.width = 0; canvas.height = 0`.
- **Verification:** `src/lib/storage/thumbnail.test.ts`.

### LEAK-02 — Decentralized Object URL Tracking, Untracked Toast Timers & `destroy()` Reset
- **Location:** `src/lib/state/cinema.svelte.ts:149-176,781-787`
- **Root Cause:** `CinemaStore` maintained a standalone `Set<string>` separate from `thumbnail.ts`; `destroy()` did not clear `currentObjectUrl` or pending toast `setTimeout` timers; `App.svelte` lacked a `pagehide` revocation hook.
- **Impact / Exploit Scenario:** Orphaned URLs or lingering timers could fire after component teardown or rapid unmount/remount cycles.
- **Implemented Solution:** Migrated to `ObjectUrlManager` (`src/lib/utils/object-url.ts`), tracked/cleared all toast timers in `toastTimers` on `destroy()`, reset `currentObjectUrl = null` / `activeEngine = null`, and registered a `pagehide` cleanup listener in `App.svelte`.
- **Verification:** `src/lib/utils/object-url.test.ts` and `src/lib/state/cinema.test.ts`.

### LEAK-03 — `YouTubeAdapter` Async Load Race & `onYouTubeIframeAPIReady` Retention
- **Location:** `src/lib/player/youtube-adapter.ts:55-94,138-205,360-427`
- **Root Cause:** `await this.loadApi()` had no cancellation guard; calling `stop()` or `destroy()` mid-load still instantiated a zombie `YT.Player` and `setInterval(220)` poll loop. `ensureYouTubeAPI()` never restored the prior `window.onYouTubeIframeAPIReady` callback. `resolveYouTubePlaylistIds()` lacked `AbortSignal`, ID validation, and an import cap.
- **Impact / Exploit Scenario:** Rapidly switching Local ↔ YouTube during API load left two overlapping players and background polling intervals running indefinitely.
- **Implemented Solution:** Added `loadToken` checks before/after `await this.loadApi()`, instance-identity guards (`this.player !== createdPlayer`) on all YT callbacks, callback restoration on settle/timeout/error, `AbortSignal` + `isValidYouTubeVideoId` + `MAX_PLAYLIST_IMPORT_IDS = 50` inside `resolveYouTubePlaylistIds()`, and `referrerPolicy = 'strict-origin-when-cross-origin'` on the API script tag.
- **Verification:** `src/lib/player/youtube-adapter.test.ts` (`aborts stale load() if destroy() runs while YouTube API is still loading`).

### LEAK-04 — `VideoJsAdapter` Explicit Listener Detachment & Buffer Release
- **Location:** `src/lib/player/videojs-adapter.ts:56-143,240-268`
- **Root Cause:** Event listeners bound via `player.on(...)` were never explicitly detached via `player.off(...)` before `dispose()`, and `stop()`/`destroy()` did not explicitly pause/strip `src`/call `load()` on the inner `<video>` element.
- **Impact / Exploit Scenario:** Retained closure references or buffered media decoder memory if disposal is partial or delayed.
- **Implemented Solution:** Recorded every event handler in `boundEvents` and detached all via `player.off()` before `dispose()`. Added `releaseInnerVideoBuffer()` (`pause()` + `removeAttribute('src')` + `load()`) in both `stop()` and `destroy()`.
- **Verification:** `src/lib/player/videojs-adapter.test.ts`.

### LEAK-05 — IndexedDB Missing `onversionchange`/`onclose`, `tx.onabort` & Non-Atomic Orphan Sweep
- **Location:** `src/lib/storage/db.ts:16-67,112-128`
- **Root Cause:** Cached `dbPromise` had no `onversionchange`/`onclose` invalidation handlers; `runOp()` omitted `tx.onabort`/`tx.onerror` (which can hang promises on `QuotaExceededError`); `cleanupOrphanedMedia()` executed one transaction per orphan ID.
- **Impact / Exploit Scenario:** Cross-tab schema upgrades deadlock or throw `InvalidStateError`; storage quota aborts hang callers forever.
- **Implemented Solution:** Added `onversionchange`, `onclose`, and `onblocked` handlers resetting `dbPromise = null`, wired `tx.onabort`/`tx.onerror` in `runOp()`, sanitized loaded records via `sanitizePlaylist()`/`sanitizeSettings()`, and consolidated orphan deletion into a single atomic `dbDeleteMediaBatch()` transaction.
- **Verification:** `src/lib/storage/db.test.ts`.

### SEC-03 — Unvalidated `JSON.parse()` in Drag Payload & Storage Deserialization
- **Location:** `src/lib/components/PlaylistSidebar.svelte:79-95`, `src/lib/storage/db.ts:79,82-85,132-142`
- **Root Cause:** Raw `JSON.parse()` without schema validation or prototype-pollution filtering on drag-and-drop data (`application/x-aether-track`); unvalidated spreads when loading IndexedDB settings/playlists.
- **Impact / Exploit Scenario:** Malformed or hostile drag payloads or tampered IndexedDB entries could inject unexpected properties or malformed URLs into reactive state.
- **Implemented Solution:** Added `safeJsonParse()` (strips `__proto__`, `constructor`, `prototype` recursively), `parseTrackDragPayload()`, `sanitizePlaylist()`, and `sanitizeSettings()`.
- **Verification:** `src/lib/utils/security.test.ts`.

### SEC-04 — Disabled Tauri CSP & External Link / oEmbed Thumbnail Validation
- **Location:** `src-tauri/tauri.conf.json:25-27`, `src/lib/components/VideoStage.svelte:315`, `src/lib/utils/youtube.ts:103-122`
- **Root Cause:** Tauri had `"csp": null`; `fetchYouTubeOEmbed()` accepted arbitrary `thumbnail_url` schemes; external link used `rel="noreferrer"` without `noopener` and didn't re-validate `playbackErrorYoutubeId`.
- **Impact / Exploit Scenario:** No defense-in-depth script/frame/connect restriction inside the desktop WebView; potential non-HTTPS/malformed thumbnail or link targets.
- **Implemented Solution:** Configured a strict Tauri CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, allowlisted YouTube/font origins only), restricted oEmbed thumbnails to `https:`, validated `playbackErrorYoutubeId` via `isValidYouTubeVideoId()`, and set `rel="noopener noreferrer"`.
- **Verification:** `src-tauri/tauri.conf.json` updated; `src/lib/utils/security.test.ts` covers URL validation.

### MEM-03, SEC-05 & SEC-06 — Low-Severity Hygiene & Bounding
- **Toast Queue Cap:** `CinemaStore.pushToast()` now caps active toasts at `MAX_TOASTS = 5` and clears dropped timers (`src/lib/state/cinema.svelte.ts`).
- **Bounded oEmbed Cache:** Added LRU cache (`MAX_OEMBED_CACHE = 100`) with `clearOEmbedCache()` in `src/lib/utils/youtube.ts`.
- **Cancellable Playlist Import:** `App.svelte` now tracks `ytImportAbort: AbortController` and aborts cleanly on unmount/`pagehide`.
- **Input Length Bounds:** Added `maxlength` on `#appTitleInput` (`80`), new playlist (`100`), and rename playlist (`100`) inputs.
- **Window Title Consistency:** Aligned `src-tauri/tauri.conf.json` window title from `"Videl"` to `"Aether Player"`.

---

## 4. Verified-Safe Controls

- **Zero unsafe HTML/JS sinks:** Verified via codebase-wide scan — zero uses of `{@html}`, `innerHTML`, `outerHTML`, `document.write`, `eval()`, or `new Function()` in `src/`.
- **Zero `localStorage` / `sessionStorage` media bloat:** Confirmed zero usage anywhere in `src/`.
- **Zero telemetry / analytics / secret logging:** Zero `console.*` secret logs or analytics beacons anywhere in `src/`.
- **Git secret hygiene:** `.env` and `.env.*` (except `.env.example`) are properly excluded in `.gitignore:12-14`.
- **Strict TypeScript & Svelte 5 Runes:** `strict: true` and `noUncheckedIndexedAccess: true` in `tsconfig.json`; `runes: true` in `svelte.config.js`.
- **Reactive proxy cloning:** `$state.snapshot()` used before IndexedDB writes in `CinemaStore`.
- **Existing race guard:** `playRequestToken` in `CinemaStore.playTrack()` already discarded stale async `blob:` URLs cleanly.
- **Imperative Video.js mounting:** `VideoJsAdapter.mount()` creates `<video-js>` inside an empty container and calls `this.destroy()` first.

---

## 5. Production Hardening Checklist

- [ ] **Remove `VITE_YOUTUBE_API_KEY` from public client builds:** Deploy a lightweight server-side search proxy (e.g., Cloudflare Worker) and set `VITE_YOUTUBE_SEARCH_PROXY` instead. If a client key must remain in dev, restrict it in Google Cloud Console by HTTP referrer and YouTube Data API v3 only.
- [ ] **Rotate API key if ever shared:** Rotate the key stored in local `.env` if it was previously committed or shared outside your machine.
- [ ] **Bundle secret scan before release:** Run a regex scan for `AIza[0-9A-Za-z_-]{35}` across `dist/` before publishing any web or desktop build.
- [ ] **HTTP Security Headers (web hosting):** Mirror the Tauri CSP as an HTTP `Content-Security-Policy` header and add `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- [ ] **Tauri Runtime Check:** Test YouTube playback and local file import inside the compiled Tauri desktop WebView to confirm the CSP allows every required YouTube script/frame/thumbnail origin without console violations.
