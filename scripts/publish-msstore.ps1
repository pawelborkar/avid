<#
.SYNOPSIS
    Updates a Microsoft Store draft submission (and optionally publishes it) via msstore CLI.

.DESCRIPTION
    Uses the official Microsoft Store Developer CLI (msstore) to submit a signed offline
    Win32 installer (.exe or .msi) hosted on a stable HTTPS URL.

    Required environment variables:
      MS_STORE_TENANT_ID      Microsoft Entra ID (Azure AD) tenant ID
      MS_STORE_SELLER_ID      Partner Center seller/publisher ID
      MS_STORE_CLIENT_ID      Entra ID app registration client ID
      MS_STORE_CLIENT_SECRET  Entra ID app registration client secret
      MS_STORE_PRODUCT_ID     Microsoft Store product ID (e.g. 9NBLGGH4XXXX)

    Optional environment variables:
      MS_STORE_PACKAGE_URL    HTTPS URL to the signed offline installer (can also pass -PackageUrl)

.PARAMETER PackageUrl
    HTTPS URL pointing directly to the signed offline installer (.exe or .msi).

.PARAMETER Architecture
    Target CPU architecture: X64 (default) or Arm64.

.PARAMETER Language
    BCP-47 language code for the package (default: en).

.PARAMETER SilentInstallArgs
    Silent install command-line switch. Defaults to '/S' for .exe (NSIS) and '/qn' for .msi (WiX).

.PARAMETER Publish
    Submit the updated draft for Microsoft Store certification and publishing.
    When omitted, only the draft submission is updated (recommended safe default).

.PARAMETER DryRun
    Validate inputs and print the submission payload without authenticating or calling msstore.
#>
[CmdletBinding()]
param(
    [string]$PackageUrl = $env:MS_STORE_PACKAGE_URL,

    [ValidateSet('X64', 'Arm64')]
    [string]$Architecture = 'X64',

    [string]$Language = 'en',

    [string]$SilentInstallArgs,

    [switch]$Publish,

    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($PackageUrl)) {
    throw 'PackageUrl is required. Pass -PackageUrl <https-url> or set MS_STORE_PACKAGE_URL.'
}

$parsedUri = $null
if (-not [System.Uri]::TryCreate($PackageUrl, [System.UriKind]::Absolute, [ref]$parsedUri) -or $parsedUri.Scheme -ne 'https') {
    throw "PackageUrl must be a valid HTTPS URL (got: $PackageUrl)."
}

if ([string]::IsNullOrWhiteSpace($SilentInstallArgs)) {
    if ($parsedUri.AbsolutePath -match '\.msi$') {
        $SilentInstallArgs = '/qn'
    } else {
        $SilentInstallArgs = '/S'
    }
}

$packageSpec = [ordered]@{
    packageUrl         = $PackageUrl
    languages          = @($Language)
    architectures      = @($Architecture)
    isSilentInstall    = $true
    installerParameters = $SilentInstallArgs
}

$payload = [ordered]@{
    packages = @($packageSpec)
} | ConvertTo-Json -Depth 5 -Compress

$productId = $env:MS_STORE_PRODUCT_ID

if ($DryRun) {
    Write-Host 'DRY RUN - Microsoft Store submission payload:' -ForegroundColor Yellow
    Write-Host "  Product ID: $(if ($productId) { $productId } else { '<MS_STORE_PRODUCT_ID not set>' })"
    Write-Host "  Action:     $(if ($Publish) { 'update + publish' } else { 'update draft only' })"
    Write-Host "  Payload:    $payload"
    exit 0
}

$requiredVars = @(
    'MS_STORE_TENANT_ID',
    'MS_STORE_SELLER_ID',
    'MS_STORE_CLIENT_ID',
    'MS_STORE_CLIENT_SECRET',
    'MS_STORE_PRODUCT_ID'
)
$missing = @($requiredVars | Where-Object { [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_)) })
if ($missing.Count -gt 0) {
    throw "Missing required environment variable(s): $($missing -join ', '). See docs/MICROSOFT_STORE.md."
}

$msstoreCmd = Get-Command msstore -ErrorAction SilentlyContinue
if (-not $msstoreCmd) {
    throw 'msstore CLI not found on PATH. Install it from https://github.com/microsoft/msstore-cli (or winget install Microsoft.StoreDeveloperCLI).'
}

Write-Host 'Configuring msstore CLI credentials...' -ForegroundColor Cyan
& $msstoreCmd.Source reconfigure `
    --tenantId $env:MS_STORE_TENANT_ID `
    --sellerId $env:MS_STORE_SELLER_ID `
    --clientId $env:MS_STORE_CLIENT_ID `
    --clientSecret $env:MS_STORE_CLIENT_SECRET

if ($LASTEXITCODE -ne 0) {
    throw "msstore reconfigure failed (exit code $LASTEXITCODE)."
}

Write-Host "Updating Microsoft Store draft submission for product $productId..." -ForegroundColor Cyan
& $msstoreCmd.Source submission update $productId $payload
if ($LASTEXITCODE -ne 0) {
    throw "msstore submission update failed (exit code $LASTEXITCODE)."
}

if ($Publish) {
    Write-Host "Submitting product $productId for Microsoft Store certification..." -ForegroundColor Cyan
    & $msstoreCmd.Source submission publish $productId
    if ($LASTEXITCODE -ne 0) {
        throw "msstore submission publish failed (exit code $LASTEXITCODE)."
    }
    Write-Host "Submission published for product $productId." -ForegroundColor Green
} else {
    Write-Host "Draft submission updated for product $productId. Re-run with -Publish to submit for certification." -ForegroundColor Green
}
