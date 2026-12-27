<#
.SYNOPSIS
    Signs and verifies Windows binaries/installers for Aether Player.

.DESCRIPTION
    Supports three signing methods (checked in order of Microsoft Store best practice):
      1. Azure Artifact Signing (formerly Trusted Signing):
           AZURE_ARTIFACT_SIGNING_DLIB     Path to Azure.CodeSigning.Dlib.dll
           AZURE_ARTIFACT_SIGNING_METADATA Path to metadata JSON file
      2. Certificate Store / Hardware Token (EV/OV):
           WINDOWS_CERT_THUMBPRINT         SHA-1 thumbprint of installed code signing cert
      3. PFX Certificate File (CI ephemeral cert or local dev cert):
           WINDOWS_CERT_PFX_PATH           Path to .pfx file
           WINDOWS_CERT_PASSWORD           Password for the .pfx file

    Optional environment variables:
      WINDOWS_TIMESTAMP_URL   RFC 3161 timestamp server (default: http://timestamp.digicert.com)
      WINDOWS_CERT_STORE      Certificate store name for thumbprint mode (default: My)

.PARAMETER Files
    One or more file paths to sign (or verify when -VerifyOnly is set).

.PARAMETER VerifyOnly
    Skip signing and only run Authenticode signature verification.

.PARAMETER AllowSelfSigned
    Allow verification without chaining to a publicly trusted root CA (for local dev certs only).

.EXAMPLE
    pwsh -File scripts/sign-windows.ps1 src-tauri/target/release/bundle/nsis/*.exe
.EXAMPLE
    pwsh -File scripts/sign-windows.ps1 -VerifyOnly src-tauri/target/release/bundle/nsis/*.exe
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0, ValueFromRemainingArguments = $true)]
    [string[]]$Files,

    [switch]$VerifyOnly,

    [switch]$AllowSelfSigned
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Find-SignTool {
    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }

    $kitsRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    if (Test-Path $kitsRoot) {
        $found = Get-ChildItem -Path $kitsRoot -Filter 'signtool.exe' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
            Sort-Object { $_.Directory.Parent.Name } -Descending |
            Select-Object -First 1
        if ($found) {
            return $found.FullName
        }
    }

    throw 'signtool.exe was not found on PATH or under Windows Kits\10\bin. Install the Windows 10/11 SDK.'
}

function Resolve-TargetFiles {
    param([string[]]$Patterns)

    $resolved = New-Object System.Collections.Generic.List[string]
    foreach ($pattern in $Patterns) {
        $items = @(Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue)
        if ($items.Count -eq 0) {
            if (Test-Path -LiteralPath $pattern -PathType Leaf) {
                $resolved.Add((Resolve-Path -LiteralPath $pattern).Path)
            } else {
                Write-Warning "No file matched pattern: $pattern"
            }
        } else {
            foreach ($item in $items) {
                $resolved.Add($item.FullName)
            }
        }
    }

    $unique = @($resolved | Select-Object -Unique)
    if ($unique.Count -eq 0) {
        throw 'No target files found to process.'
    }
    return $unique
}

function Test-Signature {
    param(
        [string]$SignTool,
        [string]$FilePath,
        [bool]$AllowSelfSigned
    )

    Write-Host "Verifying signature: $FilePath" -ForegroundColor Cyan
    if ($AllowSelfSigned) {
        & $SignTool verify /v $FilePath
    } else {
        & $SignTool verify /pa /v $FilePath
    }

    if ($LASTEXITCODE -ne 0) {
        throw "Signature verification failed for '$FilePath' (exit code $LASTEXITCODE)."
    }
}

$signTool = Find-SignTool
$targets = Resolve-TargetFiles -Patterns $Files
$timestampUrl = if ($env:WINDOWS_TIMESTAMP_URL) { $env:WINDOWS_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }

if ($VerifyOnly) {
    foreach ($file in $targets) {
        Test-Signature -SignTool $signTool -FilePath $file -AllowSelfSigned:$AllowSelfSigned
    }
    Write-Host "Verified $($targets.Count) file(s) successfully." -ForegroundColor Green
    exit 0
}

$dlib = $env:AZURE_ARTIFACT_SIGNING_DLIB
$metadata = $env:AZURE_ARTIFACT_SIGNING_METADATA
$thumbprint = $env:WINDOWS_CERT_THUMBPRINT
$pfxPath = $env:WINDOWS_CERT_PFX_PATH
$pfxPassword = $env:WINDOWS_CERT_PASSWORD
$certStore = if ($env:WINDOWS_CERT_STORE) { $env:WINDOWS_CERT_STORE } else { 'My' }

foreach ($file in $targets) {
    if ($dlib -and $metadata) {
        if (-not (Test-Path -LiteralPath $dlib -PathType Leaf)) {
            throw "AZURE_ARTIFACT_SIGNING_DLIB not found: $dlib"
        }
        if (-not (Test-Path -LiteralPath $metadata -PathType Leaf)) {
            throw "AZURE_ARTIFACT_SIGNING_METADATA not found: $metadata"
        }

        Write-Host "Signing with Azure Artifact Signing: $file" -ForegroundColor Cyan
        & $signTool sign /v /debug /fd SHA256 /tr 'http://timestamp.acs.microsoft.com' /td SHA256 `
            /dlib $dlib /dmdf $metadata $file
    } elseif ($thumbprint) {
        $cleanThumb = $thumbprint -replace '\s+', ''
        Write-Host "Signing with certificate store thumbprint: $file" -ForegroundColor Cyan
        & $signTool sign /v /s $certStore /sha1 $cleanThumb /fd SHA256 /tr $timestampUrl /td SHA256 $file
    } elseif ($pfxPath) {
        if (-not (Test-Path -LiteralPath $pfxPath -PathType Leaf)) {
            throw "WINDOWS_CERT_PFX_PATH not found: $pfxPath"
        }

        Write-Host "Signing with PFX certificate: $file" -ForegroundColor Cyan
        $argsList = @('sign', '/v', '/f', $pfxPath, '/fd', 'SHA256', '/tr', $timestampUrl, '/td', 'SHA256')
        if ($pfxPassword) {
            $argsList += @('/p', $pfxPassword)
        }
        $argsList += $file
        & $signTool @argsList
    } else {
        throw @'
No Windows code signing credentials configured. Set one of:
  1. Azure Artifact Signing: AZURE_ARTIFACT_SIGNING_DLIB and AZURE_ARTIFACT_SIGNING_METADATA
  2. Certificate Store:      WINDOWS_CERT_THUMBPRINT (optional: WINDOWS_CERT_STORE)
  3. PFX Certificate:        WINDOWS_CERT_PFX_PATH (and WINDOWS_CERT_PASSWORD if protected)
See docs/MICROSOFT_STORE.md for setup instructions.
'@
    }

    if ($LASTEXITCODE -ne 0) {
        throw "signtool failed for '$file' (exit code $LASTEXITCODE)."
    }

    Test-Signature -SignTool $signTool -FilePath $file -AllowSelfSigned:$AllowSelfSigned
}

Write-Host "Signed and verified $($targets.Count) file(s) successfully." -ForegroundColor Green
