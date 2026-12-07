# Installs or removes Orkivo for the current user on Windows (x64).
#
#   irm https://raw.githubusercontent.com/egin10/orkivo/main/install.ps1 | iex
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/egin10/orkivo/main/install.ps1))) -Uninstall
#
# Downloads the latest GitHub release, checks it against the release's SHA256SUMS and runs the
# per-user installer (no administrator rights). Removing Orkivo keeps your data.
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$Repo = 'egin10/orkivo'

function Fail($Message) { Write-Error "orkivo install: $Message"; exit 1 }

if ($Uninstall) {
    $entry = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -eq 'Orkivo' } | Select-Object -First 1
    if (-not $entry) { Fail 'Orkivo is not installed for this user.' }
    $uninstaller = ($entry.UninstallString -replace '"', '')
    Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
    Write-Host 'Orkivo removed. Your data was kept.'
    exit 0
}

if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
    Fail 'only Windows x64 has a release build; build from source instead.'
}

Write-Host 'Looking up the latest Orkivo release...'
try {
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ Accept = 'application/vnd.github+json' }
} catch { Fail 'could not read the latest release (is there a published release?)' }

$asset = $release.assets | Where-Object { $_.name -match '_x64-setup\.exe$' } | Select-Object -First 1
$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS' } | Select-Object -First 1
if (-not $asset) { Fail 'the latest release has no Windows installer.' }
if (-not $sums) { Fail 'the latest release has no SHA256SUMS; refusing to install unverified files.' }
if ($asset.name -match '[\\/]') { Fail "unexpected asset name: $($asset.name)" }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("orkivo-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    $installer = Join-Path $tmp $asset.name
    Write-Host "Downloading $($asset.name)..."
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $installer -UseBasicParsing
    $sumsText = (Invoke-WebRequest -Uri $sums.browser_download_url -UseBasicParsing).Content
    if ($sumsText -is [byte[]]) { $sumsText = [Text.Encoding]::UTF8.GetString($sumsText) }

    $expected = $null
    foreach ($line in ($sumsText -split "`n")) {
        $parts = $line.Trim() -split '\s+', 2
        if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $asset.name) { $expected = $parts[0].ToLower() }
    }
    if (-not $expected) { Fail "$($asset.name) is not listed in SHA256SUMS." }
    $actual = (Get-FileHash -Algorithm SHA256 -Path $installer).Hash.ToLower()
    if ($actual -ne $expected) { Fail "checksum mismatch for $($asset.name); not installing." }
    Write-Host 'Checksum verified.'

    Write-Host 'Installing (per user)...'
    $process = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne 0) { Fail "the installer exited with code $($process.ExitCode)." }
    Write-Host 'Orkivo installed. Start it from the Start menu.'
    Write-Host 'This build is not code-signed yet, so Windows SmartScreen may warn on first launch: choose More info, then Run anyway.'
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
