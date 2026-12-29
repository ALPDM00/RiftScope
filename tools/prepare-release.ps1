param(
 [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$')][string]$Repo,
 [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version
)
$ErrorActionPreference='Stop'
Push-Location "$PSScriptRoot\.."
try {
 $pkg=Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json
 $pkg.version=$Version
 $pkg.releaseRepo=$Repo
 [IO.File]::WriteAllText((Resolve-Path package.json),($pkg | ConvertTo-Json -Depth 16),[Text.UTF8Encoding]::new($false))
 ./tools/build-setup.ps1
 $file=Get-Item "dist/RiftScope-$Version-x64-setup.exe"
 $hash=(Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
 "$hash  $($file.Name)" | Set-Content -Encoding ascii "$($file.FullName).sha256"
 Write-Host "https://github.com/$Repo/releases/new?tag=v$Version"
 Write-Host "Attach $($file.Name) and $($file.Name).sha256. No files have been uploaded."
} finally {Pop-Location}
