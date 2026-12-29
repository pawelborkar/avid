# Generates platform-native app icons for Avid across:
# - macOS (icon.icns with Apple HIG 824/1024 continuous squircle & shadow)
# - Windows (multi-size icon.ico 16..256, taskbar/Explorer PNGs, opaque Store tiles)
# - Linux (32/64/128/256/512 PNGs)
# - iOS / iPadOS (100% opaque, full-bleed RGB PNGs — no alpha, no pre-rounding)
# - Android (adaptive foreground/background + legacy rounded & round mipmaps)
# - Web / PWA (favicon.ico, favicon.png, apple-touch-icon.png, pwa-192/512, seamless maskable-512)
#
# Source: src-tauri/icons/app-icon-source.png (1024x1024)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$RepoRoot = Split-Path -Parent $PSScriptRoot
$IconsDir = Join-Path $RepoRoot 'src-tauri\icons'
$PublicDir = Join-Path $RepoRoot 'public'
$SourcePath = Join-Path $IconsDir 'app-icon-source.png'
$TempDir = Join-Path $env:TEMP ('avid-icons-' + [Guid]::NewGuid().ToString('N'))

if (-not (Test-Path $SourcePath)) {
  throw "Source icon not found: $SourcePath"
}

New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

function New-HqGraphics([System.Drawing.Bitmap]$bmp) {
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  return $g
}

function Save-Png([System.Drawing.Bitmap]$bmp, [string]$path) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
}

function New-ResizedOpaque([System.Drawing.Bitmap]$src, [int]$size, [double]$zoom = 1.0) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::FromArgb(11, 16, 24))
  $cropSize = $src.Width / $zoom
  $offset = ($src.Width - $cropSize) / 2.0
  $srcRect = New-Object System.Drawing.RectangleF([float]$offset, [float]$offset, [float]$cropSize, [float]$cropSize)
  $dstRect = New-Object System.Drawing.RectangleF(0, 0, [float]$size, [float]$size)
  $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  return $bmp
}

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2.0
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-SuperellipsePath([float]$cx, [float]$cy, [float]$halfSize, [double]$n = 4.6, [int]$steps = 256) {
  # Continuous-curvature squircle matching Apple HIG icon mask feel
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $pts = New-Object 'System.Drawing.PointF[]' $steps
  $inv = 2.0 / $n
  for ($i = 0; $i -lt $steps; $i++) {
    $t = (2.0 * [Math]::PI * $i) / $steps
    $ct = [Math]::Cos($t)
    $st = [Math]::Sin($t)
    $x = $cx + $halfSize * [Math]::Sign($ct) * [Math]::Pow([Math]::Abs($ct), $inv)
    $y = $cy + $halfSize * [Math]::Sign($st) * [Math]::Pow([Math]::Abs($st), $inv)
    $pts[$i] = New-Object System.Drawing.PointF([float]$x, [float]$y)
  }
  $path.AddPolygon($pts)
  return $path
}

function New-RoundedIcon([System.Drawing.Bitmap]$src, [int]$size, [double]$radiusRatio, [double]$marginRatio, [double]$zoom = 1.0, [bool]$addRim = $true) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::Transparent)

  $m = [float]($size * $marginRatio)
  $w = [float]($size - 2.0 * $m)
  $r = [float]($w * $radiusRatio)
  $path = New-RoundedRectPath $m $m $w $w $r

  $g.SetClip($path)
  $cropSize = $src.Width / $zoom
  $offset = ($src.Width - $cropSize) / 2.0
  $srcRect = New-Object System.Drawing.RectangleF([float]$offset, [float]$offset, [float]$cropSize, [float]$cropSize)
  $dstRect = New-Object System.Drawing.RectangleF($m, $m, $w, $w)
  $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()

  if ($addRim) {
    $rimWidth = [Math]::Max(1.0, $size / 256.0)
    $inset = $rimWidth * 0.5
    $rimPath = New-RoundedRectPath ($m + $inset) ($m + $inset) ($w - $rimWidth) ($w - $rimWidth) ($r - $inset)
    $rimPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(46, 200, 225, 255), [float]$rimWidth)
    $g.DrawPath($rimPen, $rimPath)
    $rimPen.Dispose()
    $rimPath.Dispose()
  }

  $path.Dispose()
  $g.Dispose()
  return $bmp
}

function New-CircleIcon([System.Drawing.Bitmap]$src, [int]$size, [double]$zoom = 1.08) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::Transparent)

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddEllipse(0, 0, $size, $size)
  $g.SetClip($path)

  $cropSize = $src.Width / $zoom
  $offset = ($src.Width - $cropSize) / 2.0
  $srcRect = New-Object System.Drawing.RectangleF([float]$offset, [float]$offset, [float]$cropSize, [float]$cropSize)
  $dstRect = New-Object System.Drawing.RectangleF(0, 0, [float]$size, [float]$size)
  $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()

  $path.Dispose()
  $g.Dispose()
  return $bmp
}

function New-MacOsSquircleMaster([System.Drawing.Bitmap]$src) {
  # Apple HIG: 1024x1024 canvas, 824x824 continuous squircle (9.8% margin per side), soft drop shadow
  $size = 1024
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::Transparent)

  $cx = 512.0
  $cy = 512.0
  $half = 412.0 # 824 / 2

  # Subtle layered macOS Dock drop shadow
  $shadowLayers = @(
    @{ OffsetY = 20.0; Grow = 6.0; Alpha = 28 },
    @{ OffsetY = 14.0; Grow = 2.0; Alpha = 36 },
    @{ OffsetY = 8.0;  Grow = 0.0; Alpha = 42 }
  )
  foreach ($layer in $shadowLayers) {
    $sp = New-SuperellipsePath $cx ($cy + $layer.OffsetY) ($half + $layer.Grow) 4.6
    $sb = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($layer.Alpha, 0, 0, 0))
    $g.FillPath($sb, $sp)
    $sb.Dispose()
    $sp.Dispose()
  }

  # Main squircle clip with gentle zoom so the reel fills the squircle harmoniously
  $clipPath = New-SuperellipsePath $cx $cy $half 4.6
  $g.SetClip($clipPath)
  $zoom = 1.09
  $cropSize = $src.Width / $zoom
  $offset = ($src.Width - $cropSize) / 2.0
  $srcRect = New-Object System.Drawing.RectangleF([float]$offset, [float]$offset, [float]$cropSize, [float]$cropSize)
  $dstRect = New-Object System.Drawing.RectangleF(($cx - $half), ($cy - $half), ($half * 2.0), ($half * 2.0))
  $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.ResetClip()

  # Subtle glass inner edge highlight (top-lit, matching macOS materials)
  $rimPath = New-SuperellipsePath $cx $cy ($half - 1.5) 4.6
  $rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.PointF(0, [float]($cy - $half))),
    (New-Object System.Drawing.PointF(0, [float]($cy + $half))),
    [System.Drawing.Color]::FromArgb(72, 220, 238, 255),
    [System.Drawing.Color]::FromArgb(24, 140, 175, 210)
  )
  $rimPen = New-Object System.Drawing.Pen($rimBrush, 3.0)
  $g.DrawPath($rimPen, $rimPath)
  $rimPen.Dispose()
  $rimBrush.Dispose()
  $rimPath.Dispose()

  $clipPath.Dispose()
  $g.Dispose()
  return $bmp
}

function New-AndroidBackground([int]$size = 1024) {
  # Seamless dark brushed-slate radial gradient matching app-icon-source.png tones
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::FromArgb(14, 20, 30))

  $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $gp.AddEllipse([float](-$size * 0.25), [float](-$size * 0.25), [float]($size * 1.5), [float]($size * 1.5))
  $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($gp)
  $pgb.CenterColor = [System.Drawing.Color]::FromArgb(255, 34, 46, 62)
  $pgb.SurroundColors = @([System.Drawing.Color]::FromArgb(255, 10, 14, 22))
  $g.FillRectangle($pgb, 0, 0, $size, $size)

  $pgb.Dispose()
  $gp.Dispose()
  $g.Dispose()
  return $bmp
}

function New-AndroidForeground([System.Drawing.Bitmap]$src, [int]$size = 1024) {
  # Transparent canvas with only the glass film reel centered inside Android's 66/108dp safe zone (61.1%)
  # Source reel outer rim is ~772/1024 (75.4%). Scaling source to 0.78 puts reel at ~58.8% of canvas.
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = New-HqGraphics $bmp
  $g.Clear([System.Drawing.Color]::Transparent)

  # First extract the circular reel with soft anti-aliased edge feathering
  $reelCanvas = New-Object System.Drawing.Bitmap($src.Width, $src.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $cx = $src.Width / 2.0
  $cy = $src.Height / 2.0
  $rInner = 382.0
  $rOuter = 398.0

  $rect = New-Object System.Drawing.Rectangle(0, 0, $src.Width, $src.Height)
  $srcData = $src.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $dstData = $reelCanvas.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $byteCount = [Math]::Abs($srcData.Stride) * $src.Height
  $srcBytes = New-Object byte[] $byteCount
  $dstBytes = New-Object byte[] $byteCount
  [System.Runtime.InteropServices.Marshal]::Copy($srcData.Scan0, $srcBytes, 0, $byteCount)

  $stride = $srcData.Stride
  for ($y = 0; $y -lt $src.Height; $y++) {
    $dy = $y - $cy
    $rowOffset = $y * $stride
    for ($x = 0; $x -lt $src.Width; $x++) {
      $dx = $x - $cx
      $dist = [Math]::Sqrt($dx * $dx + $dy * $dy)
      $idx = $rowOffset + ($x * 4)
      if ($dist -le $rInner) {
        $dstBytes[$idx]     = $srcBytes[$idx]
        $dstBytes[$idx + 1] = $srcBytes[$idx + 1]
        $dstBytes[$idx + 2] = $srcBytes[$idx + 2]
        $dstBytes[$idx + 3] = 255
      } elseif ($dist -lt $rOuter) {
        $t = 1.0 - (($dist - $rInner) / ($rOuter - $rInner))
        # Smoothstep feather
        $alpha = [int]([Math]::Round(($t * $t * (3.0 - 2.0 * $t)) * 255.0))
        $dstBytes[$idx]     = $srcBytes[$idx]
        $dstBytes[$idx + 1] = $srcBytes[$idx + 1]
        $dstBytes[$idx + 2] = $srcBytes[$idx + 2]
        $dstBytes[$idx + 3] = [byte]$alpha
      } else {
        $dstBytes[$idx]     = 0
        $dstBytes[$idx + 1] = 0
        $dstBytes[$idx + 2] = 0
        $dstBytes[$idx + 3] = 0
      }
    }
  }

  [System.Runtime.InteropServices.Marshal]::Copy($dstBytes, 0, $dstData.Scan0, $byteCount)
  $src.UnlockBits($srcData)
  $reelCanvas.UnlockBits($dstData)

  # Subtle ambient drop shadow under the floating reel for depth during launcher parallax
  $drawScale = 0.80
  $drawSize = [float]($size * $drawScale)
  $drawPos = [float](($size - $drawSize) / 2.0)

  $shadowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $shadowDiameter = [float]($drawSize * (788.0 / 1024.0))
  $shadowPos = [float](($size - $shadowDiameter) / 2.0)
  $shadowPath.AddEllipse($shadowPos, [float]($shadowPos + 14), $shadowDiameter, $shadowDiameter)
  $shadowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($shadowPath)
  $shadowBrush.CenterColor = [System.Drawing.Color]::FromArgb(140, 0, 0, 0)
  $shadowBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
  $g.FillPath($shadowBrush, $shadowPath)
  $shadowBrush.Dispose()
  $shadowPath.Dispose()

  $dstRect = New-Object System.Drawing.RectangleF($drawPos, $drawPos, $drawSize, $drawSize)
  $g.DrawImage($reelCanvas, $dstRect)
  $reelCanvas.Dispose()
  $g.Dispose()
  return $bmp
}

function Write-IcoFile([array]$pngEntries, [string]$outPath) {
  # Writes a standard Vista+ PNG-encoded multi-resolution ICO file
  $fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::Create)
  $bw = New-Object System.IO.BinaryWriter($fs)

  # ICONDIR header
  $bw.Write([uint16]0) # reserved
  $bw.Write([uint16]1) # type: icon
  $bw.Write([uint16]$pngEntries.Count)

  $offset = 6 + (16 * $pngEntries.Count)
  foreach ($entry in $pngEntries) {
    $sz = [int]$entry.Size
    $bytes = [byte[]]$entry.Bytes
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)            # width
    $bw.Write($dimByte)            # height
    $bw.Write([byte]0)             # color palette
    $bw.Write([byte]0)             # reserved
    $bw.Write([uint16]1)           # color planes
    $bw.Write([uint16]32)          # bits per pixel
    $bw.Write([uint32]$bytes.Length)
    $bw.Write([uint32]$offset)
    $offset += $bytes.Length
  }

  foreach ($entry in $pngEntries) {
    $bw.Write([byte[]]$entry.Bytes)
  }

  $bw.Flush()
  $bw.Close()
  $fs.Close()
}

function Get-PngBytes([System.Drawing.Bitmap]$bmp) {
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()
  $ms.Dispose()
  return $bytes
}

try {
  Write-Host "Loading master artwork: $SourcePath"
  $src = New-Object System.Drawing.Bitmap($SourcePath)
  if ($src.Width -ne $src.Height -or $src.Width -lt 1024) {
    throw "Expected square >= 1024x1024 source image, got $($src.Width)x$($src.Height)"
  }

  # 1. Create temp master assets for tauri icon
  $fullBleedPath = Join-Path $TempDir 'full-bleed.png'
  $androidBgPath = Join-Path $TempDir 'android-bg.png'
  $androidFgPath = Join-Path $TempDir 'android-fg.png'
  $macMasterPath = Join-Path $TempDir 'macos-master.png'
  $manifestPath  = Join-Path $TempDir 'icon-manifest.json'
  $macOutDir     = Join-Path $TempDir 'macos-out'

  Write-Host "Building full-bleed opaque, Android adaptive, and macOS squircle masters..."
  $fullBleed = New-ResizedOpaque $src 1024 1.0
  Save-Png $fullBleed $fullBleedPath
  $fullBleed.Dispose()

  $androidBg = New-AndroidBackground 1024
  Save-Png $androidBg $androidBgPath
  $androidBg.Dispose()

  $androidFg = New-AndroidForeground $src 1024
  Save-Png $androidFg $androidFgPath
  $androidFg.Dispose()

  $macMaster = New-MacOsSquircleMaster $src
  Save-Png $macMaster $macMasterPath
  $macMaster.Dispose()

  $manifestJson = @{
    default          = 'full-bleed.png'
    bg_color         = '#0b1018'
    android_bg       = 'android-bg.png'
    android_fg       = 'android-fg.png'
    android_fg_scale = 100
  } | ConvertTo-Json
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8NoBom)

  # 2. Run `tauri icon` to generate iOS (opaque full-bleed), Windows Store tiles (opaque full-bleed),
  #    and Android adaptive icons (with dark #0b1018 fallback & layered foreground/background).
  Write-Host "Running tauri icon for base platform matrix..."
  Push-Location $RepoRoot
  & bunx tauri icon $manifestPath -o $IconsDir
  if ($LASTEXITCODE -ne 0) { throw "tauri icon failed with exit code $LASTEXITCODE" }

  # 3. Generate macOS icon.icns from the dedicated Apple HIG squircle master
  Write-Host "Generating macOS icon.icns from HIG squircle master..."
  New-Item -ItemType Directory -Path $macOutDir -Force | Out-Null
  & bunx tauri icon $macMasterPath -o $macOutDir
  if ($LASTEXITCODE -ne 0) { throw "tauri icon (macOS) failed with exit code $LASTEXITCODE" }
  Copy-Item (Join-Path $macOutDir 'icon.icns') (Join-Path $IconsDir 'icon.icns') -Force
  Pop-Location

  # 4. Ensure all iOS icons are strictly 24bpp RGB (zero alpha channel for App Store Connect compliance)
  Write-Host "Stripping alpha channel from iOS icons..."
  $iosDir = Join-Path $IconsDir 'ios'
  Get-ChildItem -Path $iosDir -Filter '*.png' | ForEach-Object {
    $img = New-Object System.Drawing.Bitmap($_.FullName)
    $rgb = New-Object System.Drawing.Bitmap($img.Width, $img.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = New-HqGraphics $rgb
    $g.Clear([System.Drawing.Color]::FromArgb(11, 16, 24))
    $g.DrawImage($img, 0, 0, $img.Width, $img.Height)
    $g.Dispose()
    $img.Dispose()
    $tmp = $_.FullName + '.tmp'
    $rgb.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
    $rgb.Dispose()
    Move-Item -Path $tmp -Destination $_.FullName -Force
  }

  # 5. Generate crisp rounded-square desktop PNGs (Windows/Linux) & multi-size Windows icon.ico
  Write-Host "Generating desktop rounded-square PNGs and multi-resolution icon.ico..."
  $desktopSpecs = @(
    @{ Name = '32x32.png';      Size = 32;  Zoom = 1.12; Radius = 0.22; Margin = 0.00; Rim = $false },
    @{ Name = '64x64.png';      Size = 64;  Zoom = 1.08; Radius = 0.20; Margin = 0.01; Rim = $true  },
    @{ Name = '128x128.png';    Size = 128; Zoom = 1.04; Radius = 0.20; Margin = 0.02; Rim = $true  },
    @{ Name = '128x128@2x.png'; Size = 256; Zoom = 1.02; Radius = 0.20; Margin = 0.02; Rim = $true  },
    @{ Name = 'icon.png';       Size = 512; Zoom = 1.02; Radius = 0.20; Margin = 0.02; Rim = $true  }
  )
  foreach ($s in $desktopSpecs) {
    $bmp = New-RoundedIcon $src $s.Size $s.Radius $s.Margin $s.Zoom $s.Rim
    Save-Png $bmp (Join-Path $IconsDir $s.Name)
    $bmp.Dispose()
  }

  # Windows icon.ico: 16, 24, 32, 48, 64, 128, 256 (slight zoom at small sizes for play-button legibility)
  $icoSpecs = @(
    @{ Size = 16;  Zoom = 1.16; Radius = 0.22; Margin = 0.00; Rim = $false },
    @{ Size = 24;  Zoom = 1.14; Radius = 0.22; Margin = 0.00; Rim = $false },
    @{ Size = 32;  Zoom = 1.12; Radius = 0.22; Margin = 0.00; Rim = $false },
    @{ Size = 48;  Zoom = 1.08; Radius = 0.20; Margin = 0.01; Rim = $true  },
    @{ Size = 64;  Zoom = 1.06; Radius = 0.20; Margin = 0.01; Rim = $true  },
    @{ Size = 128; Zoom = 1.04; Radius = 0.20; Margin = 0.02; Rim = $true  },
    @{ Size = 256; Zoom = 1.02; Radius = 0.20; Margin = 0.02; Rim = $true  }
  )
  $winIcoEntries = @()
  foreach ($s in $icoSpecs) {
    $bmp = New-RoundedIcon $src $s.Size $s.Radius $s.Margin $s.Zoom $s.Rim
    $winIcoEntries += @{ Size = $s.Size; Bytes = (Get-PngBytes $bmp) }
    $bmp.Dispose()
  }
  Write-IcoFile $winIcoEntries (Join-Path $IconsDir 'icon.ico')

  # 6. Polish Android legacy mipmaps (rounded-square ic_launcher.png & circular ic_launcher_round.png)
  Write-Host "Generating Android legacy launcher icons..."
  $androidDensities = @{
    'mipmap-mdpi'    = 48
    'mipmap-hdpi'    = 72
    'mipmap-xhdpi'   = 96
    'mipmap-xxhdpi'  = 144
    'mipmap-xxxhdpi' = 192
  }
  foreach ($kv in $androidDensities.GetEnumerator()) {
    $dir = Join-Path $IconsDir ("android\" + $kv.Key)
    $sz = $kv.Value
    $sq = New-RoundedIcon $src $sz 0.20 0.03 1.04 $false
    Save-Png $sq (Join-Path $dir 'ic_launcher.png')
    $sq.Dispose()

    $rd = New-CircleIcon $src $sz 1.08
    Save-Png $rd (Join-Path $dir 'ic_launcher_round.png')
    $rd.Dispose()
  }

  # 6b. Ensure Android fallback background color matches the dark brand surface
  $androidBgXmlPath = Join-Path $IconsDir 'android\values\ic_launcher_background.xml'
  if (Test-Path $androidBgXmlPath) {
    $xml = @"
<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ic_launcher_background">#0B1018</color>
</resources>
"@
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($androidBgXmlPath, $xml + "`n", $utf8NoBom)
  }

  # 7. Ensure Windows Store tile PNGs are strictly 24bpp RGB opaque full-bleed
  Write-Host "Ensuring Windows Store tile logos are strictly opaque..."
  Get-ChildItem -Path $IconsDir -File -Filter '*.png' | Where-Object {
    $_.Name -like 'Square*Logo.png' -or $_.Name -eq 'StoreLogo.png'
  } | ForEach-Object {
    $img = New-Object System.Drawing.Bitmap($_.FullName)
    $rgb = New-ResizedOpaque $src $img.Width 1.0
    $img.Dispose()
    $tmp = $_.FullName + '.tmp'
    $rgb.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
    $rgb.Dispose()
    Move-Item -Path $tmp -Destination $_.FullName -Force
  }

  # 8. Generate Web / PWA icons in public/
  Write-Host "Generating Web / PWA icons..."
  # favicon.png (64x64 rounded square)
  $fav64 = New-RoundedIcon $src 64 0.20 0.01 1.08 $true
  Save-Png $fav64 (Join-Path $PublicDir 'favicon.png')
  $fav64.Dispose()

  # favicon.ico (16, 32, 48 for browser tabs & legacy bookmarks)
  $favIcoEntries = @()
  foreach ($s in @($icoSpecs | Where-Object { $_.Size -in @(16, 32, 48) })) {
    $bmp = New-RoundedIcon $src $s.Size $s.Radius $s.Margin $s.Zoom $s.Rim
    $favIcoEntries += @{ Size = $s.Size; Bytes = (Get-PngBytes $bmp) }
    $bmp.Dispose()
  }
  Write-IcoFile $favIcoEntries (Join-Path $PublicDir 'favicon.ico')

  # apple-touch-icon.png (180x180, strictly opaque full-bleed)
  $ati = New-ResizedOpaque $src 180 1.0
  Save-Png $ati (Join-Path $PublicDir 'apple-touch-icon.png')
  $ati.Dispose()

  # pwa-192x192.png & pwa-512x512.png (opaque full-bleed, purpose: "any")
  $pwa192 = New-ResizedOpaque $src 192 1.0
  Save-Png $pwa192 (Join-Path $PublicDir 'pwa-192x192.png')
  $pwa192.Dispose()

  $pwa512 = New-ResizedOpaque $src 512 1.0
  Save-Png $pwa512 (Join-Path $PublicDir 'pwa-512x512.png')
  $pwa512.Dispose()

  # pwa-maskable-512x512.png (opaque full-bleed, ZERO seams; reel is 75.4% which sits inside W3C 80% safe zone!)
  $maskable512 = New-ResizedOpaque $src 512 1.0
  Save-Png $maskable512 (Join-Path $PublicDir 'pwa-maskable-512x512.png')
  $maskable512.Dispose()

  $src.Dispose()
  Write-Host "All platform icons generated successfully!" -ForegroundColor Green
}
finally {
  if (Test-Path $TempDir) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
