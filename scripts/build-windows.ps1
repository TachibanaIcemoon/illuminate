[CmdletBinding()]
param(
    [ValidateSet('All','Installer','Portable')]
    [string]$Target = 'All',
    [string]$PortableZip
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $root
try {
    if ($PortableZip) {
        & (Join-Path $PSScriptRoot 'restore-runtime.ps1') -PortableZip $PortableZip
    }
    $missing = @(
        'resources/atomic-runtime/python.exe',
        'resources/wavefunction-engine/Multiwfn.exe',
        'resources/wavefunction-engine/libiomp5md.dll',
        'resources/wavefunction-engine/bader/bader.exe'
    ) | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) }
    if ($missing) {
        Write-Warning ('Building the desktop package with unavailable native features: ' + ($missing -join ', '))
    }
    $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
    if (-not (Test-Path -LiteralPath 'node_modules/electron/dist/electron.exe')) {
        & $npm ci
        if ($LASTEXITCODE) { throw "npm ci failed ($LASTEXITCODE)." }
    }
    if ($Target -eq 'All') {
        & $npm run dist:win
        if ($LASTEXITCODE) { throw "Windows x64 release failed ($LASTEXITCODE)." }
        return
    }

    & $npm run build
    if ($LASTEXITCODE) { throw "Application build failed ($LASTEXITCODE)." }

    $builder = (Join-Path $root 'node_modules/.bin/electron-builder.cmd')
    $builderTarget = if ($Target -eq 'Installer') { 'nsis' } else { 'dir' }
    $previewDirectory = '.qa/windows-preview/' + $Target.ToLowerInvariant()
    & $builder --win $builderTarget --x64 --publish never --config.electronDist=node_modules/electron/dist "--config.directories.output=$previewDirectory"
    if ($LASTEXITCODE) { throw "Windows x64 preview packaging failed ($LASTEXITCODE)." }
} finally {
    Pop-Location
}
