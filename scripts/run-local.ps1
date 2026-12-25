param(
  [ValidateSet('sync', 'install', 'typecheck', 'test', 'build', 'start', 'dist:win', 'smoke')]
  [string]$Task = 'build'
)

$ErrorActionPreference = 'Stop'
$SourceDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RuntimeDir = 'C:\Users\skpra\.cache\andy-runtime'

New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

# Mirror source files from DriveFS workspace to fast local NTFS runtime (preserving node_modules and outputs)
robocopy $SourceDir $RuntimeDir /MIR /XD .git node_modules dist dist-electron release Projects andy-voice-engine /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) {
  throw "robocopy failed with exit code $LASTEXITCODE"
}
$global:LASTEXITCODE = 0

Push-Location $RuntimeDir
try {
  switch ($Task) {
    'sync'      { Write-Host "Synced $SourceDir -> $RuntimeDir" }
    'install'   { npm.cmd install }
    'typecheck' { npm.cmd run typecheck }
    'test'      { npm.cmd test }
    'build'     { npm.cmd run build }
    'start'     { npm.cmd start }
    'dist:win'  {
      npm.cmd run dist:win
      $dest = Join-Path $SourceDir 'release'
      New-Item -ItemType Directory -Force -Path $dest | Out-Null
      robocopy (Join-Path $RuntimeDir 'release') $dest /MIR /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "Failed copying release artifacts back" }
      $global:LASTEXITCODE = 0
    }
    'smoke'     {
      npm.cmd run build
      $env:ANDY_SMOKE_TEST = '1'
      npx.cmd electron .
    }
  }
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
} finally {
  Pop-Location
}
