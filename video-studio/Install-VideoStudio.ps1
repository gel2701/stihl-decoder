<#
.SYNOPSIS
  Installeert STIHLDecoder Video Studio op deze Windows-computer en maakt snelkoppelingen aan.

.DESCRIPTION
  - Controleert Node.js (versie 20 of hoger) en installeert de bestaande repository-afhankelijkheden met "npm ci".
  - Zorgt voor FFmpeg/FFprobe (bestaand, via winget of als lokale download in de datamap).
  - Installeert OCR-taalbestanden (eng/nld/deu) voor tesseract.js.
  - Installeert Whisper (whisper.cpp) en het ggml-small-model voor lokale transcriptie.
  - Installeert Piper met Nederlandse, Duitse en Engelse stemmen en detecteert Windows-stemmen (SAPI).
  - Schrijft de paden naar <datamap>\settings.json en maakt snelkoppelingen met het STIHLDecoder-logo.
  - Wijzigt niets aan de productiewebsite of de affiliate-registers.

.PARAMETER NoShortcut
  Sla het aanmaken van snelkoppelingen over.

.PARAMETER SkipModels
  Download het Whisper-model (circa 487 MB) niet.

.PARAMETER SkipWhisper
  Installeer Whisper (whisper.cpp) niet.

.PARAMETER SkipPiper
  Installeer Piper en de lokale stemmen niet.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File video-studio\Install-VideoStudio.ps1
#>
param(
  [switch]$NoShortcut,
  [switch]$SkipModels,
  [switch]$SkipWhisper,
  [switch]$SkipPiper
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$studioDir = $PSScriptRoot
$repoRoot = Split-Path -Parent $studioDir
$launcher = Join-Path $studioDir 'start-video-studio.bat'
$iconFile = Join-Path $repoRoot 'favicon.ico'

$dataDir = if ($env:VIDEO_STUDIO_DATA_DIR) { $env:VIDEO_STUDIO_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'STIHLDecoder\VideoStudio' }
$toolsDir = Join-Path $dataDir 'tools'
$modelsDir = Join-Path $dataDir 'models'
$voicesDir = Join-Path $dataDir 'voices'
$settingsPath = Join-Path $dataDir 'settings.json'

function Write-Step([string]$Message) { Write-Host ''; Write-Host "== $Message" -ForegroundColor Cyan }
function Ensure-Dir([string]$Path) { if (-not (Test-Path $Path)) { New-Item -ItemType Directory -Path $Path -Force | Out-Null } }
function Download-File([string]$Url, [string]$Destination) {
  if (Test-Path $Destination) { Write-Host "Al aanwezig: $Destination"; return }
  Ensure-Dir (Split-Path -Parent $Destination)
  $partial = "$Destination.part"
  if (Test-Path $partial) { Remove-Item $partial -Force -ErrorAction SilentlyContinue }
  Write-Host "Downloaden: $Url"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & curl.exe -L --fail --silent --show-error -o $partial $Url
    if ($LASTEXITCODE -ne 0) { Remove-Item $partial -Force -ErrorAction SilentlyContinue; throw "Download mislukt: $Url" }
  } else {
    Invoke-WebRequest -Uri $Url -OutFile $partial -UseBasicParsing
  }
  Move-Item -Force $partial $Destination
}
function Find-FirstFile([string]$Root, [string[]]$Names) {
  foreach ($name in $Names) {
    $found = Get-ChildItem -Path $Root -Recurse -Filter $name -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.FullName }
  }
  return $null
}
function Refresh-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
}

Write-Host ''
Write-Host '=== STIHLDecoder Video Studio - installatie ===' -ForegroundColor Cyan
Write-Host "Repository: $repoRoot"
Write-Host "Datamap:    $dataDir"
Ensure-Dir $dataDir
Ensure-Dir $toolsDir
Ensure-Dir $modelsDir
Ensure-Dir $voicesDir
Ensure-Dir (Join-Path $dataDir 'cache')

# ---- Instellingen inlezen ---------------------------------------------------
$settings = @{}
if (Test-Path $settingsPath) {
  try {
    $raw = Get-Content -Raw -Encoding UTF8 $settingsPath | ConvertFrom-Json
    foreach ($prop in $raw.PSObject.Properties) { $settings[$prop.Name] = $prop.Value }
  } catch { Write-Warning "Bestaande settings.json kon niet worden gelezen; er wordt een nieuwe gemaakt." }
}
function Save-Settings {
  # Write UTF-8 without BOM (Windows PowerShell 5 Set-Content -Encoding UTF8 adds a BOM).
  $json = $settings | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($settingsPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

# ---- 1. Node.js -------------------------------------------------------------
Write-Step '1/8 Node.js en afhankelijkheden controleren'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is niet gevonden. Installeer Node.js 20 of hoger vanaf https://nodejs.org en start dit script opnieuw.' }
$nodeVersion = (& node --version).Trim().TrimStart('v')
if ([int]($nodeVersion.Split('.')[0]) -lt 20) { throw "Node.js 20 of hoger is vereist (gevonden: v$nodeVersion)." }
Write-Host "Node.js: v$nodeVersion"
Push-Location $repoRoot
try {
  Write-Host 'Afhankelijkheden installeren met npm ci...'
  & npm ci
  if ($LASTEXITCODE -ne 0) {
    # Native modules van de hoofdrepo (zoals better-sqlite3) kunnen bouwen
    # Visual Studio Build Tools vereisen. Video Studio gebruikt die modules
    # niet; installeer daarom de overige pakketten zonder install-scripts.
    Write-Warning "npm ci met native builds is mislukt (exitcode $LASTEXITCODE). Opnieuw proberen zonder install-scripts..."
    & npm ci --ignore-scripts
    if ($LASTEXITCODE -ne 0) { throw "npm ci --ignore-scripts is mislukt (exitcode $LASTEXITCODE)." }
    Write-Warning 'Video Studio-afhankelijkheden zijn geinstalleerd. Hoofdrepo-tests die native modules (better-sqlite3) nodig hebben, vereisen Visual Studio Build Tools of Node.js 22/24.'
  }
} finally { Pop-Location }

# ---- 2. FFmpeg / FFprobe ----------------------------------------------------
Write-Step '2/8 FFmpeg en FFprobe controleren'
$ffmpegOk = $false
$ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
$ffprobeCmd = Get-Command ffprobe -ErrorAction SilentlyContinue
if ($ffmpegCmd -and $ffprobeCmd) {
  $ffmpegOk = $true
  Write-Host "FFmpeg gevonden in PATH: $($ffmpegCmd.Source)"
  $settings['ffmpegPath'] = ''
  $settings['ffprobePath'] = ''
} elseif ($settings['ffmpegPath'] -and (Test-Path $settings['ffmpegPath'])) {
  $ffmpegOk = $true
  Write-Host "FFmpeg gevonden via instellingen: $($settings['ffmpegPath'])"
}
if (-not $ffmpegOk) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host 'FFmpeg installeren met winget (Gyan.FFmpeg)...'
    try {
      & winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements --silent
      Refresh-Path
    } catch { Write-Warning "winget-installatie mislukt: $($_.Exception.Message)" }
    $ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
    $ffprobeCmd = Get-Command ffprobe -ErrorAction SilentlyContinue
    if ($ffmpegCmd -and $ffprobeCmd) {
      $ffmpegOk = $true
      $settings['ffmpegPath'] = ''
      $settings['ffprobePath'] = ''
      Write-Host "FFmpeg gevonden na winget: $($ffmpegCmd.Source)"
    }
  }
}
if (-not $ffmpegOk) {
  try {
    $localFfmpeg = Find-FirstFile (Join-Path $toolsDir 'ffmpeg') @('ffmpeg.exe')
    $localFfprobe = Find-FirstFile (Join-Path $toolsDir 'ffmpeg') @('ffprobe.exe')
    if (-not ($localFfmpeg -and $localFfprobe)) {
      $zip = Join-Path $toolsDir 'ffmpeg-release-essentials.zip'
      Download-File 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $zip
      Ensure-Dir (Join-Path $toolsDir 'ffmpeg')
      Expand-Archive -Path $zip -DestinationPath (Join-Path $toolsDir 'ffmpeg') -Force
      $localFfmpeg = Find-FirstFile (Join-Path $toolsDir 'ffmpeg') @('ffmpeg.exe')
      $localFfprobe = Find-FirstFile (Join-Path $toolsDir 'ffmpeg') @('ffprobe.exe')
    }
    if ($localFfmpeg -and $localFfprobe) {
      $settings['ffmpegPath'] = $localFfmpeg
      $settings['ffprobePath'] = $localFfprobe
      $ffmpegOk = $true
      Write-Host "FFmpeg lokaal geinstalleerd: $localFfmpeg"
    }
  } catch { Write-Warning "FFmpeg downloaden mislukt: $($_.Exception.Message)" }
}
if (-not $ffmpegOk) { Write-Warning 'FFmpeg/FFprobe niet gevonden. Installeer FFmpeg (bijvoorbeeld: winget install Gyan.FFmpeg) en start de installatie opnieuw.' }

# ---- 3. OCR-taalbestanden ---------------------------------------------------
Write-Step '3/8 OCR-taalbestanden voorbereiden (eng, nld, deu)'
$env:VIDEO_STUDIO_DATA_DIR = $dataDir
try {
  & node (Join-Path $studioDir 'scripts\prepare-assets.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Warning 'OCR-voorbereiding gaf een waarschuwing. De studio kan OCR later alsnog downloaden bij het eerste gebruik.' }
} catch { Write-Warning "OCR-voorbereiding mislukt: $($_.Exception.Message)" }

# ---- 4. Whisper (whisper.cpp) ----------------------------------------------
Write-Step '4/8 Whisper (lokale transcriptie) installeren'
if (-not $SkipWhisper) {
  try {
    $whisperRoot = Join-Path $toolsDir 'whisper'
    $whisperExe = Find-FirstFile $whisperRoot @('whisper-cli.exe', 'main.exe')
    if (-not $whisperExe) {
      $zip = Join-Path $toolsDir 'whisper-bin-x64.zip'
      Download-File 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' $zip
      Ensure-Dir $whisperRoot
      Expand-Archive -Path $zip -DestinationPath $whisperRoot -Force
      $whisperExe = Find-FirstFile $whisperRoot @('whisper-cli.exe', 'main.exe')
    }
    if ($whisperExe) {
      $settings['whisperBinary'] = $whisperExe
      Write-Host "Whisper CLI: $whisperExe"
      if (-not $SkipModels) {
        $model = Join-Path $modelsDir 'ggml-small.bin'
        Download-File 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin' $model
        if (Test-Path $model) {
          $settings['whisperModel'] = $model
          Write-Host "Whisper-model: $model"
        }
      }
      if (-not $settings['transcriptionProvider'] -or $settings['transcriptionProvider'] -eq 'none') { $settings['transcriptionProvider'] = 'local' }
    } else { Write-Warning 'Whisper CLI niet gevonden na uitpakken.' }
  } catch { Write-Warning "Whisper installeren mislukt: $($_.Exception.Message)" }
} else { Write-Host 'Overgeslagen (-SkipWhisper).' }

# ---- 4b. Lokale AI-vertaalmodellen (OPUS-MT, Apache-2.0 OR CC-BY-4.0) -------
Write-Step '4b/8 Lokale vertaalmodellen (OPUS-MT EN/NL/DE) installeren'
if (-not $SkipModels) {
  try {
    $env:VIDEO_STUDIO_DATA_DIR = $dataDir
    & node (Join-Path $studioDir 'scripts\prepare-translation-models.mjs') --pairs 'en-nl,en-de,nl-en,de-en'
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Vertaalmodellen niet volledig geinstalleerd. Installeer later met: node video-studio/scripts/prepare-translation-models.mjs' }
  } catch { Write-Warning "Vertaalmodellen installeren mislukt: $($_.Exception.Message)" }
} else { Write-Host 'Overgeslagen (-SkipModels).' }

# ---- 5. Piper-stemmen -------------------------------------------------------
Write-Step '5/8 Piper met Nederlandse, Duitse en Engelse stemmen installeren'
if (-not $SkipPiper) {
  try {
    $piperRoot = Join-Path $toolsDir 'piper'
    $piperExe = Find-FirstFile (Join-Path $toolsDir 'piper-venv') @('piper.exe')
    if (-not $piperExe) {
      # De C++-build 1.2.0 faalt op stemmen met diftong-fonemen (NL/DE).
      # Gebruik daarom piper-tts 1.9.3 via een lokale Python-venv als Python beschikbaar is.
      $python = Get-Command python -ErrorAction SilentlyContinue
      if ($python) {
        $venvDir = Join-Path $toolsDir 'piper-venv'
        Write-Host 'Piper (piper-tts) installeren in een lokale venv...'
        try {
          Ensure-Dir $venvDir
          & python -m venv $venvDir
          $venvPython = Join-Path $venvDir 'Scripts\python.exe'
          if (Test-Path $venvPython) {
            & $venvPython -m pip install --quiet --disable-pip-version-check 'piper-tts==1.9.3'
            if ($LASTEXITCODE -eq 0) {
              $candidate = Join-Path $venvDir 'Scripts\piper.exe'
              if (Test-Path $candidate) { $piperExe = $candidate }
            }
          }
        } catch { Write-Warning "Piper via Python installeren mislukt: $($_.Exception.Message)" }
      }
    }
    if (-not $piperExe) { $piperExe = Find-FirstFile $piperRoot @('piper.exe') }
    if (-not $piperExe) {
      $zip = Join-Path $toolsDir 'piper_windows_amd64.zip'
      Download-File 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip' $zip
      Ensure-Dir $piperRoot
      Expand-Archive -Path $zip -DestinationPath $piperRoot -Force
      $piperExe = Find-FirstFile $piperRoot @('piper.exe')
    }
    if ($piperExe) {
      $settings['piperBinary'] = $piperExe
      Write-Host "Piper: $piperExe"
      $voiceMap = @{
        nl = @{ base = 'nl_NL-pim-medium'; url = 'nl/nl_NL/pim/medium/nl_NL-pim-medium' }
        de = @{ base = 'de_DE-thorsten-medium'; url = 'de/de_DE/thorsten/medium/de_DE-thorsten-medium' }
        en = @{ base = 'en_US-lessac-medium'; url = 'en/en_US/lessac/medium/en_US-lessac-medium' }
      }
      $piperVoices = @{ nl = ''; de = ''; en = '' }
      foreach ($lang in @('nl', 'de', 'en')) {
        $spec = $voiceMap[$lang]
        $onnx = Join-Path $voicesDir ($spec.base + '.onnx')
        $json = Join-Path $voicesDir ($spec.base + '.onnx.json')
        $baseUrl = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/' + $spec.url
        Download-File ($baseUrl + '.onnx') $onnx
        Download-File ($baseUrl + '.onnx.json') $json
        if (Test-Path $onnx) { $piperVoices[$lang] = $onnx }
      }
      $settings['piperVoices'] = $piperVoices
      if ($settings['piperVoices']['nl'] -and $settings['piperVoices']['de'] -and $settings['piperVoices']['en']) {
        if (-not $settings['ttsProvider'] -or $settings['ttsProvider'] -eq 'none') { $settings['ttsProvider'] = 'piper' }
        if (-not $settings['defaultVoiceMode'] -or $settings['defaultVoiceMode'] -eq 'none') { $settings['defaultVoiceMode'] = 'tts' }
        Write-Host 'Lokale stemmen klaar: NL (pim), DE (thorsten), EN (lessac).'
      }
    } else { Write-Warning 'piper.exe niet gevonden na uitpakken.' }
  } catch { Write-Warning "Piper installeren mislukt: $($_.Exception.Message). Windows-stemmen (SAPI) blijven beschikbaar." }
} else { Write-Host 'Overgeslagen (-SkipPiper).' }

# ---- 6. Windows-stemmen (SAPI) ---------------------------------------------
Write-Step '6/8 Beschikbare Windows-stemmen detecteren'
try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $installed = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { @{ Name = $_.VoiceInfo.Name; Culture = $_.VoiceInfo.Culture.Name } })
  $sapi = @{ nl = ''; de = ''; en = '' }
  foreach ($lang in @('nl', 'de', 'en')) {
    $match = $installed | Where-Object { $_.Culture -like "$lang-*" } | Select-Object -First 1
    if ($match) { $sapi[$lang] = $match.Name }
  }
  $settings['sapiVoices'] = $sapi
  if ($installed.Count -gt 0) {
    Write-Host 'Windows-stemmen:'
    foreach ($v in $installed) { Write-Host "  - $($v.Name) ($($v.Culture))" }
  } else { Write-Host 'Geen Windows-stemmen gevonden.' }
  foreach ($lang in @('nl', 'de', 'en')) {
    if (-not $sapi[$lang]) { Write-Warning "Geen Windows-stem voor taal $lang. Met Piper zijn de lokale stemmen wel beschikbaar; extra Windows-stemmen voeg je toe via Instellingen > Tijd en taal > Taal en regio (spraak)." }
  }
} catch { Write-Warning "Windows-stemmen konden niet worden gelezen: $($_.Exception.Message)" }

# ---- 7. Overige standaardwaarden -------------------------------------------
if (-not $settings['defaultLanguages']) { $settings['defaultLanguages'] = @('nl', 'de') }
if (-not $settings['defaultFormats']) { $settings['defaultFormats'] = @('youtube-16x9', 'shorts-9x16') }
if (-not $settings['ocrLanguages']) { $settings['ocrLanguages'] = @('eng', 'nld', 'deu') }
Save-Settings
Write-Host "Instellingen opgeslagen: $settingsPath"

# ---- 8. Snelkoppelingen -----------------------------------------------------
Write-Step '7/8 Snelkoppeling op het bureaublad en in het startmenu'
if (-not $NoShortcut) {
  if (-not (Test-Path $launcher)) { throw "Startbestand niet gevonden: $launcher" }
  $shell = New-Object -ComObject WScript.Shell
  $desktop = [Environment]::GetFolderPath('Desktop')
  $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'STIHLDecoder Video Studio.lnk'
  $desktopShortcut = Join-Path $desktop 'STIHLDecoder Video Studio.lnk'
  foreach ($path in @($desktopShortcut, $startMenu)) {
    try {
      $shortcut = $shell.CreateShortcut($path)
      $shortcut.TargetPath = $launcher
      $shortcut.WorkingDirectory = $studioDir
      $shortcut.Description = 'STIHLDecoder Video Studio - lokale instructie-videoproductie'
      $shortcut.WindowStyle = 1
      if (Test-Path $iconFile) { $shortcut.IconLocation = "$iconFile,0" }
      $shortcut.Save()
      Write-Host "Snelkoppeling gemaakt: $path"
    } catch { Write-Warning "Snelkoppeling kon niet worden gemaakt op ${path}: $($_.Exception.Message)" }
  }
} else { Write-Host 'Overgeslagen (-NoShortcut).' }

Write-Step '8/8 Controle'
& node (Join-Path $studioDir 'scripts\prepare-assets.mjs') --skip-ocr

Write-Host ''
Write-Host 'Installatie klaar.' -ForegroundColor Green
Write-Host 'Start STIHLDecoder Video Studio met de snelkoppeling op het bureaublad of met video-studio\start-video-studio.bat.'
Write-Host 'De applicatie opent automatisch in de browser op http://127.0.0.1:4317.'
Write-Host 'Zie video-studio\HANDLEIDING.md voor gebruik, instellingen en probleemoplossing.'
