# Renders the CockpitCast logo (cockpitcast.svg, cockpitcast-small.svg for 32 px and below) into every
# icon file the project uses: Windows .ico files, PNGs for the website, the host's pages, the README and
# the display app on every platform. Run it after changing the SVGs, then commit the results:
#   powershell -ExecutionPolicy Bypass -File branding\make-icons.ps1
# Needs Microsoft Edge (it draws the SVGs, headless) and Windows (System.Drawing cuts them out).
# The wordmark uses the Inter font (SIL Open Font Licence), loaded from Google Fonts while rendering:
# it needs internet access, and stops with an error if the font did not load.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
$b = $PSScriptRoot
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge not found' }
$tmp = Join-Path $env:TEMP "cockpitcast-icons-$PID"
New-Item -ItemType Directory -Force $tmp | Out-Null
# The temp folder (with an Edge profile) goes away even when the script stops with an error.
try {

  $large = [IO.File]::ReadAllText("$b\cockpitcast.svg")
  $small = [IO.File]::ReadAllText("$b\cockpitcast-small.svg")
  function DataUri($svg) { 'data:image/svg+xml;base64,' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($svg)) }
  $uriLarge = DataUri $large
  $uriSmall = DataUri $small
  # Full-bleed square (iOS: the system rounds the corners itself).
  $uriSquare = DataUri ($large -replace '<rect x="6" y="6" width="244" height="244" rx="56"', '<rect x="0" y="0" width="256" height="256" rx="0"')

  # Everything to draw: name, width, height, and the HTML inside its box.
  $items = [Collections.Generic.List[object]]::new()
  function Add-Mark($name, $size, [switch]$Opaque) {
    $src = if ($Opaque) { $uriSquare } elseif ($size -le 32) { $uriSmall } else { $uriLarge }
    $html = "<img src='$src' width='$size' height='$size'>"
    $items.Add([pscustomobject]@{ Name = $name; W = $size; H = $size; Html = $html })
  }
  function Add-Wordmark($name, $text, $cast) {
    $h = 160; $w = 760
    $html = "<div style='width:${w}px;height:${h}px;display:flex;align-items:center;gap:30px;font:700 92px Inter,sans-serif;letter-spacing:-1.5px;color:$text'><img src='$uriLarge' width='$h' height='$h'><span>Cockpit<span style='color:$cast'>Cast</span></span></div>"
    $items.Add([pscustomobject]@{ Name = $name; W = $w; H = $h; Html = $html })
  }

  $icoSizes = 16, 20, 24, 32, 40, 48, 64, 256
  foreach ($s in $icoSizes) { Add-Mark "ico-$s" $s }
  foreach ($s in 32, 64, 128, 256, 512, 1024) { Add-Mark "png-$s" $s }
  # Apple touch icon (website on an iPhone home screen): opaque, iOS rounds the corners and fills
  # transparency with black.
  Add-Mark 'touch-180' 180 -Opaque
  # Android launcher icons.
  $android = @{ mdpi = 48; hdpi = 72; xhdpi = 96; xxhdpi = 144; xxxhdpi = 192 }
  foreach ($k in $android.Keys) { Add-Mark "android-$k" $android[$k] }
  # iOS and macOS: sizes from the file names already in the asset catalogues.
  $ios = Get-ChildItem "$root\client\ios\Runner\Assets.xcassets\AppIcon.appiconset\*.png"
  foreach ($f in $ios) {
    if ($f.Name -match 'Icon-App-([\d.]+)x[\d.]+@(\d)x') { Add-Mark "ios-$($f.BaseName)" ([int]([double]$Matches[1] * [int]$Matches[2])) -Opaque }
  }
  $mac = Get-ChildItem "$root\client\macos\Runner\Assets.xcassets\AppIcon.appiconset\*.png"
  foreach ($f in $mac) { if ($f.Name -match 'app_icon_(\d+)') { Add-Mark "mac-$($f.BaseName)" ([int]$Matches[1]) } }
  Add-Wordmark 'wordmark-dark' '#f1f1f1' '#33c27a'
  Add-Wordmark 'wordmark-light' '#1b1c1f' '#1f9d5c'
  # Font check: a box that turns red only once the Inter font has loaded (checked after the screenshot).
  $fontCheck = "<div id='fc' style='width:8px;height:8px'></div><script>document.fonts.ready.then(()=>{if([...document.fonts].some(f=>f.family.replace(/[`"']/g,'')=='Inter'&&f.status=='loaded'))document.getElementById('fc').style.background='#ff0000'})</script>"
  $items.Add([pscustomobject]@{ Name = 'font-check'; W = 8; H = 8; Html = $fontCheck })

  # One sheet, boxes placed left to right in rows, then one screenshot.
  $x = 0; $y = 0; $rowH = 0; $sheetW = 2400; $parts = @()
  foreach ($it in $items) {
    if ($x + $it.W -gt $sheetW) { $x = 0; $y += $rowH + 4; $rowH = 0 }
    $it | Add-Member X $x; $it | Add-Member Y $y
    $parts += "<div style='position:absolute;left:${x}px;top:${y}px;width:$($it.W)px;height:$($it.H)px'>$($it.Html)</div>"
    $x += $it.W + 4; if ($it.H -gt $rowH) { $rowH = $it.H }
  }
  $sheetH = $y + $rowH
  $page = "<!doctype html><html><head><meta charset='utf-8'><link href='https://fonts.googleapis.com/css2?family=Inter:wght@700&display=block' rel='stylesheet'><style>html,body{margin:0;background:transparent}img{display:block}</style></head><body>$($parts -join '')</body></html>"
  [IO.File]::WriteAllText("$tmp\sheet.html", $page)
  $shot = "$tmp\sheet.png"
  # Its own profile folder, so a running Edge is not disturbed.
  Start-Process -FilePath $edge -Wait -WindowStyle Hidden -ArgumentList @(
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--default-background-color=00000000',
    '--virtual-time-budget=8000', "--user-data-dir=`"$tmp\edge`"", "--window-size=$sheetW,$sheetH", "--screenshot=`"$shot`"",
    "file:///$($tmp -replace '\\','/')/sheet.html")
  if (-not (Test-Path $shot)) { throw 'Edge did not save the screenshot' }
  $sheet = [Drawing.Bitmap]::new($shot)
  $fc = $items | Where-Object Name -eq 'font-check'
  if ($sheet.GetPixel($fc.X + 4, $fc.Y + 4).R -lt 200) {
    throw 'The Inter font did not load (no internet access, or Google Fonts blocked): the wordmark would be drawn in another font. Nothing was written.'
  }

  function Save-Png($it, $path) {
    New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
    $bmp = $sheet.Clone([Drawing.Rectangle]::new($it.X, $it.Y, $it.W, $it.H), [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $bmp.Save($path, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  }
  function Item($name) { $items | Where-Object Name -eq $name }

  # Windows icon: 256 px as PNG, smaller sizes as classic 32-bit bitmaps (every Windows part reads those).
  function Ico-Bitmap($it) {
    $s = $it.W
    $bmp = $sheet.Clone([Drawing.Rectangle]::new($it.X, $it.Y, $s, $s), [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $data = $bmp.LockBits([Drawing.Rectangle]::new(0, 0, $s, $s), [Drawing.Imaging.ImageLockMode]::ReadOnly, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $px = [byte[]]::new($s * $s * 4)
    [Runtime.InteropServices.Marshal]::Copy($data.Scan0, $px, 0, $px.Length)
    $bmp.UnlockBits($data); $bmp.Dispose()
    $ms = [IO.MemoryStream]::new(); $w = [IO.BinaryWriter]::new($ms)
    $maskRow = [int]([Math]::Ceiling($s / 32) * 4)
    $w.Write([uint32]40); $w.Write([int32]$s); $w.Write([int32]($s * 2)); $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]0); $w.Write([uint32]($s * $s * 4 + $maskRow * $s)); $w.Write([int32]0); $w.Write([int32]0); $w.Write([uint32]0); $w.Write([uint32]0)
    for ($row = $s - 1; $row -ge 0; $row--) { $w.Write($px, $row * $s * 4, $s * 4) } # bottom-up, BGRA
    $w.Write([byte[]]::new($maskRow * $s)) # AND mask: all clear (the alpha channel decides)
    $w.Flush(); ,$ms.ToArray()
  }
  $icoParts = foreach ($s in $icoSizes) {
    if ($s -ge 256) { $p = "$tmp\ico-$s.png"; Save-Png (Item "ico-$s") $p; ,[IO.File]::ReadAllBytes($p) } else { Ico-Bitmap (Item "ico-$s") }
  }
  $ms = [IO.MemoryStream]::new(); $w = [IO.BinaryWriter]::new($ms)
  $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$icoSizes.Count)
  $offset = 6 + 16 * $icoSizes.Count
  for ($i = 0; $i -lt $icoSizes.Count; $i++) {
    $s = $icoSizes[$i]; $len = $icoParts[$i].Length
    $w.Write([byte]($s % 256)); $w.Write([byte]($s % 256)); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$len); $w.Write([uint32]$offset); $offset += $len
  }
  foreach ($p in $icoParts) { $w.Write($p) }
  $w.Flush()
  [IO.File]::WriteAllBytes("$b\cockpitcast.ico", $ms.ToArray())
  Copy-Item "$b\cockpitcast.ico" "$root\client\windows\runner\resources\app_icon.ico"

  foreach ($s in 32, 64, 128, 256, 512, 1024) { Save-Png (Item "png-$s") "$b\png\cockpitcast-$s.png" }
  Save-Png (Item 'wordmark-dark') "$b\cockpitcast-wordmark-dark.png"
  Save-Png (Item 'wordmark-light') "$b\cockpitcast-wordmark-light.png"
  # Website (site/) and the host's pages (host/public/).
  Copy-Item "$b\cockpitcast-small.svg" "$root\site\favicon.svg"
  Copy-Item "$b\cockpitcast.svg" "$root\site\logo.svg"
  Save-Png (Item 'touch-180') "$root\site\apple-touch-icon.png"
  Copy-Item "$b\cockpitcast-small.svg" "$root\host\public\favicon.svg"
  Copy-Item "$b\cockpitcast.svg" "$root\host\public\logo.svg"
  # Display app: Android, iOS, macOS, Linux (window icon).
  foreach ($k in $android.Keys) { Save-Png (Item "android-$k") "$root\client\android\app\src\main\res\mipmap-$k\ic_launcher.png" }
  foreach ($f in $ios) {
    $it = Item "ios-$($f.BaseName)"; if (-not $it) { continue }
    # The App Store refuses icons with transparency: save without alpha.
    $bmp = $sheet.Clone([Drawing.Rectangle]::new($it.X, $it.Y, $it.W, $it.H), [Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $bmp.Save($f.FullName, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  }
  foreach ($f in $mac) { $it = Item "mac-$($f.BaseName)"; if ($it) { Save-Png $it $f.FullName } }
  Save-Png (Item 'png-256') "$root\client\linux\runner\cockpitcast.png"
  Save-Png (Item 'png-128') "$root\client\assets\logo.png"

} finally {
  if ($sheet) { $sheet.Dispose() }
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $tmp
}
"Icons written ($($items.Count) images)."
