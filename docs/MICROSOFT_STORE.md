# Microsoft Store Code Signing & Publishing

This guide documents how to build, code-sign, verify, and publish **Aether Player** (`com.aether.glassplayer`) to the Microsoft Store using Tauri v2 best practices.

## EXE/MSI vs. MSIX — Important Signing Rule

- **Win32 EXE / MSI (configured here):** You **must** Authenticode-sign the offline installer and host it on a stable **HTTPS** URL (e.g., GitHub Release asset).
- **MSIX (optional alternative):** Microsoft automatically **re-signs** MSIX packages upon ingestion in Partner Center—you do not need a commercial EV/OV certificate for Store-only MSIX submissions (only a self-signed dev cert for local sideload testing).

The project overlay [tauri.microsoftstore.conf.json](../src-tauri/tauri.microsoftstore.conf.json) follows the official Tauri v2 Microsoft Store configuration:
- `bundle.targets`: `["nsis", "msi"]`
- `webviewInstallMode`: `{ "type": "offlineInstaller", "silent": true }` (required for offline compliance)
- `digestAlgorithm`: `"sha256"` with RFC 3161 timestamping (`tsp: true`)
- `allowDowngrades`: `false`

---

## 1. One-Time Prerequisites

1. **Microsoft Developer Account** — Enroll in Partner Center (individual or company).
2. **Reserve App Name & Create First Submission** — In Partner Center → *Apps and games* → *New product* → **EXE or MSI app**. Complete the **first** submission manually (age ratings, privacy policy URL, screenshots, description). Store icons are already generated in `src-tauri/icons/`.
3. **Microsoft Entra ID (Azure AD) Service Principal** — Link an Entra ID app registration in Partner Center (*Account settings → User management → Azure AD applications*) with *Manager* permissions, then record:
   - `MS_STORE_TENANT_ID`
   - `MS_STORE_SELLER_ID`
   - `MS_STORE_CLIENT_ID`
   - `MS_STORE_CLIENT_SECRET`
   - `MS_STORE_PRODUCT_ID` (from *Product identity* in Partner Center, e.g., `9NBLGGH4XXXX`)
4. **Install `msstore` CLI** (for local publishing):
   ```powershell
   winget install Microsoft.StoreDeveloperCLI
   ```

---

## 2. Choose a Code Signing Method

Configure **one** of the following (never commit certificates or secrets—`.gitignore` blocks `*.pfx`, `*.p12`, `*.cer`, `*.key`, and `artifact-signing-metadata.json`):

### Option A (Recommended): Azure Artifact Signing (formerly Trusted Signing)
Lowest cost for ongoing signing, FIPS 140-2 Level 3 HSM, immediate SmartScreen reputation.
- Local env vars:
  ```powershell
  $env:AZURE_ARTIFACT_SIGNING_DLIB = "C:\path\to\Azure.CodeSigning.Dlib.dll"
  $env:AZURE_ARTIFACT_SIGNING_METADATA = "C:\path\to\artifact-signing-metadata.json"
  ```
- GitHub Actions secrets:
  - `AZURE_TENANT_ID`
  - `AZURE_CLIENT_ID`
  - `AZURE_CLIENT_SECRET`
  - `AZURE_ARTIFACT_SIGNING_ENDPOINT`
  - `AZURE_ARTIFACT_SIGNING_ACCOUNT`
  - `AZURE_ARTIFACT_SIGNING_PROFILE`

### Option B: Installed EV/OV Certificate (Windows Certificate Store / HSM Token)
```powershell
$env:WINDOWS_CERT_THUMBPRINT = "<40-char-sha1-thumbprint>"
# Optional: $env:WINDOWS_CERT_STORE = "My"
```

### Option C: PFX Certificate File
- Local env vars:
  ```powershell
  $env:WINDOWS_CERT_PFX_PATH = "C:\path\to\codesign.pfx"
  $env:WINDOWS_CERT_PASSWORD = "<password>"
  ```
- GitHub Actions secrets:
  - `WINDOWS_CERT_PFX_BASE64` (base64-encoded `.pfx`)
  - `WINDOWS_CERT_PASSWORD`

---

## 3. Local Recipes (`justfile`)

```bash
# 1. Build offline Windows installers (NSIS + MSI)
just msstore-build

# 2. Sign built installers (auto-detects Option A, B, or C from env)
just msstore-sign

# 3. Verify Authenticode signatures chain to a trusted root CA
just msstore-verify-sig

# Or run the full local release prep (check -> test -> build -> msstore-build -> sign -> verify):
just msstore-release

# 4. Upload the signed installer to a stable HTTPS host (e.g. GitHub Release), then:
just msstore-draft "https://github.com/<owner>/<repo>/releases/download/v1.0.0/Aether.Player_1.0.0_x64-setup.exe"

# 5. When ready to submit for certification:
just msstore-publish "https://github.com/<owner>/<repo>/releases/download/v1.0.0/Aether.Player_1.0.0_x64-setup.exe"
```

### Dry-Run Validation
Preview the exact Store submission JSON without authenticating or submitting:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish-msstore.ps1 `
  -PackageUrl "https://example.com/Aether.Player_1.0.0_x64-setup.exe" `
  -DryRun
```

---

## 4. Automated CI/CD (GitHub Actions)

Workflow: [publish-msstore.yml](../.github/workflows/publish-msstore.yml)

- **On GitHub Release published:** Builds offline installers, signs & verifies them, attaches them to the Release, updates the Microsoft Store submission, and submits for certification.
- **Manual run (`workflow_dispatch`):** Allows testing builds or updating a draft submission safely (`publish` defaults to `false`).

### Required GitHub Secrets for Publishing
- `MS_STORE_TENANT_ID`
- `MS_STORE_SELLER_ID`
- `MS_STORE_CLIENT_ID`
- `MS_STORE_CLIENT_SECRET`
- `MS_STORE_PRODUCT_ID`

Plus either the Azure Artifact Signing secrets (Option A) or `WINDOWS_CERT_PFX_BASE64` + `WINDOWS_CERT_PASSWORD` (Option C).

---

## 5. Pre-Submission Checklist

- [ ] App version matches in `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`
- [ ] Installer passes `just msstore-verify-sig` (SHA-256 + RFC 3161 timestamp)
- [ ] Silent install switch works cleanly (`/S` for NSIS, `/qn` for MSI)
- [ ] Privacy policy URL is live and linked in Partner Center
- [ ] Store icons and screenshots are uploaded in Partner Center
