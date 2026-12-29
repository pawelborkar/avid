# Avid — Command Runner (https://just.systems)
set shell := ["bash", "-cu"]

# Show available recipes
default:
    @just --list

# Install frontend dependencies with Bun
install:
    bun install

# Start Vite dev server
dev:
    bun run dev

# Run Svelte/TypeScript checks (0 errors, 0 warnings)
check:
    bun run check

# Run Vitest unit & component tests once
test:
    bun run test

# Run Vitest in watch mode
test-watch:
    bun run test:watch

# Build production web bundle
build:
    bun run build

# Preview production web bundle locally
preview:
    bun run preview

# Full verification gate: check + test + build
verify: check test build

# Start Tauri desktop app in dev mode (requires Rust + MSVC Build Tools)
app:
    PATH="$HOME/.cargo/bin:$PATH" bunx tauri dev

# Build Tauri desktop installers/binary (requires Rust + MSVC Build Tools)
app-build:
    PATH="$HOME/.cargo/bin:$PATH" bunx tauri build

# Print Tauri environment diagnostics
app-info:
    PATH="$HOME/.cargo/bin:$PATH" bunx tauri info

# Generate platform-native app icons from src-tauri/icons/app-icon-source.png
icons:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icons.ps1

# Build Microsoft Store offline Windows installers (NSIS + MSI with offline WebView2)
msstore-build:
    PATH="$HOME/.cargo/bin:$PATH" bunx tauri build --config src-tauri/tauri.microsoftstore.conf.json

# Code-sign built Windows installers using Azure Artifact Signing, cert thumbprint, or PFX
msstore-sign:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 src-tauri/target/release/bundle/nsis/*.exe src-tauri/target/release/bundle/msi/*.msi

# Verify Authenticode signatures on built Windows installers
msstore-verify-sig:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sign-windows.ps1 -VerifyOnly src-tauri/target/release/bundle/nsis/*.exe src-tauri/target/release/bundle/msi/*.msi

# Update Microsoft Store draft submission (pass URL or set MS_STORE_PACKAGE_URL)
msstore-draft url="":
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-msstore.ps1 {{ if url != "" { "-PackageUrl '" + url + "'" } else { "" } }}

# Update AND publish Microsoft Store submission for certification
msstore-publish url="":
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-msstore.ps1 {{ if url != "" { "-PackageUrl '" + url + "'" } else { "" } }} -Publish

# Full local Microsoft Store release prep: verify -> build -> sign -> verify signature
msstore-release: verify msstore-build msstore-sign msstore-verify-sig

# Remove build artifacts
clean:
    rm -rf dist src-tauri/target
