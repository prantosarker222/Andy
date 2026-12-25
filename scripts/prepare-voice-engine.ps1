param(
  [string]$TargetDir = 'C:\Users\skpra\.cache\andy-runtime\andy-voice-engine'
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

function Find-WhisperCli {
  param([string]$Dir)
  $files = Get-ChildItem -Path $Dir -Recurse -File -ErrorAction SilentlyContinue
  $preferred = $files | Where-Object { $_.Name -ieq 'whisper-cli.exe' } | Select-Object -First 1
  if ($preferred) { return $preferred.FullName }
  $fallback = $files | Where-Object { $_.Name -ieq 'main.exe' } | Select-Object -First 1
  if ($fallback) { return $fallback.FullName }
  return $null
}

$cliPath = Find-WhisperCli -Dir $TargetDir
if (-not $cliPath) {
  $zipUrls = @(
    'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip'
  )
  $zipPath = Join-Path $TargetDir 'whisper-bin-x64.zip'
  $downloaded = $false
  foreach ($url in $zipUrls) {
    Write-Host "Downloading whisper.cpp binary from $url ..."
    curl.exe -fL --retry 3 --retry-delay 2 -o $zipPath $url
    if ($LASTEXITCODE -eq 0 -and (Test-Path $zipPath) -and ((Get-Item $zipPath).Length -gt 1MB)) {
      $downloaded = $true
      break
    }
    Remove-Item -Force -ErrorAction SilentlyContinue $zipPath
  }
  if (-not $downloaded) {
    throw 'Failed to download whisper-bin-x64.zip'
  }
  Write-Host 'Extracting whisper-bin-x64.zip ...'
  tar.exe -xf $zipPath -C $TargetDir
  if ($LASTEXITCODE -ne 0) {
    throw "tar.exe exited with code $LASTEXITCODE"
  }
  Remove-Item -Force -ErrorAction SilentlyContinue $zipPath
  $cliPath = Find-WhisperCli -Dir $TargetDir
  if (-not $cliPath) {
    throw 'whisper-cli.exe not found after extracting zip'
  }
}
Write-Host "CLI_EXE=$cliPath"

$modelPath = Join-Path $TargetDir 'ggml-small-q5_1.bin'
$minBytes = 150MB
if (-not (Test-Path $modelPath) -or ((Get-Item $modelPath).Length -lt $minBytes)) {
  $modelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin'
  Write-Host "Downloading Bangla Whisper model from $modelUrl ..."
  curl.exe -fL --retry 3 --retry-delay 2 -o "$modelPath.part" $modelUrl
  if ($LASTEXITCODE -ne 0) {
    Remove-Item -Force -ErrorAction SilentlyContinue "$modelPath.part"
    throw "Failed to download ggml-small-q5_1.bin (exit $LASTEXITCODE)"
  }
  $size = (Get-Item "$modelPath.part").Length
  if ($size -lt $minBytes) {
    Remove-Item -Force -ErrorAction SilentlyContinue "$modelPath.part"
    throw "Downloaded model too small: $size bytes"
  }
  Move-Item -Force "$modelPath.part" $modelPath
}
$modelSize = (Get-Item $modelPath).Length
Write-Host "MODEL_PATH=$modelPath"
Write-Host "MODEL_SIZE=$modelSize"

# Smoke test: generate 1s 16kHz mono PCM silent WAV and verify whisper-cli loads DLLs + model cleanly
$tmpDir = Join-Path $env:TEMP 'andy-whisper-smoke'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$wavPath = Join-Path $tmpDir 'silence.wav'
$outPrefix = Join-Path $tmpDir 'out'
$sampleRate = 16000
$numSamples = 16000
$dataSize = $numSamples * 2
$bytes = New-Object byte[] (44 + $dataSize)
$enc = [System.Text.Encoding]::ASCII
[Array]::Copy($enc.GetBytes('RIFF'), 0, $bytes, 0, 4)
[Array]::Copy([BitConverter]::GetBytes([int](36 + $dataSize)), 0, $bytes, 4, 4)
[Array]::Copy($enc.GetBytes('WAVE'), 0, $bytes, 8, 4)
[Array]::Copy($enc.GetBytes('fmt '), 0, $bytes, 12, 4)
[Array]::Copy([BitConverter]::GetBytes([int]16), 0, $bytes, 16, 4)
[Array]::Copy([BitConverter]::GetBytes([int16]1), 0, $bytes, 20, 2)
[Array]::Copy([BitConverter]::GetBytes([int16]1), 0, $bytes, 22, 2)
[Array]::Copy([BitConverter]::GetBytes([int]$sampleRate), 0, $bytes, 24, 4)
[Array]::Copy([BitConverter]::GetBytes([int]($sampleRate * 2)), 0, $bytes, 28, 4)
[Array]::Copy([BitConverter]::GetBytes([int16]2), 0, $bytes, 32, 2)
[Array]::Copy([BitConverter]::GetBytes([int16]16), 0, $bytes, 34, 2)
[Array]::Copy($enc.GetBytes('data'), 0, $bytes, 36, 4)
[Array]::Copy([BitConverter]::GetBytes([int]$dataSize), 0, $bytes, 40, 4)
[System.IO.File]::WriteAllBytes($wavPath, $bytes)

Write-Host 'Running whisper-cli smoke test...'
Push-Location (Split-Path -Parent $cliPath)
try {
  & $cliPath -m $modelPath -f $wavPath -l bn -nt -otxt -of $outPrefix
  $ec = $LASTEXITCODE
} finally {
  Pop-Location
}
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $tmpDir
if ($ec -ne 0) {
  throw "whisper-cli smoke test failed with exit code $ec"
}
$dllCount = (Get-ChildItem -Path $TargetDir -Recurse -Filter '*.dll').Count
Write-Host "DLL_COUNT=$dllCount"
Write-Host 'SMOKE_TEST=PASSED'
