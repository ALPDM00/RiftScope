param([string]$Compiler = "$PSScriptRoot\..\.build\nsis\Bin\makensis.exe")
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot\.."
try {
  $version = (Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json).version
  node --test test/*.test.js
  if ($LASTEXITCODE) { throw 'Tests failed' }
  ./tools/setup-icon.ps1
  node tools/seed.cjs
  if ($LASTEXITCODE) { throw 'Seed verification failed' }
  node tools/uninstall-list.cjs
  if ($LASTEXITCODE) { throw 'Manifest generation failed' }
  & $Compiler /V2 /INPUTCHARSET UTF8 "/DVERSION=$version" tools\setup.nsi
  if ($LASTEXITCODE) { throw 'NSIS failed' }
  ./tools/build-window.ps1
  Get-FileHash "dist/RiftScope-$version-x64-setup.exe"
} finally { Pop-Location }
