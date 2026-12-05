[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$PortableZip,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$resourceRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'resources'))
$resourcePrefix = $resourceRoot.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
$package = Get-Content -LiteralPath (Join-Path $resourceRoot 'runtime-package.json') -Raw | ConvertFrom-Json
$archivePath = (Resolve-Path -LiteralPath $PortableZip).Path
if ((Get-Item -LiteralPath $archivePath).Length -ne $package.bytes -or
    (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $package.sha256) {
    throw 'The portable ZIP does not match resources/runtime-package.json.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    $binaryNames = @(
        'resources/wavefunction-engine/Multiwfn.exe',
        'resources/wavefunction-engine/libiomp5md.dll',
        'resources/wavefunction-engine/bader/bader.exe'
    )
    $targets = [Collections.Generic.List[object]]::new()
    $checkedPaths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in $archive.Entries) {
        $entryName = $entry.FullName.Replace('\', '/')
        if ($entryName.EndsWith('/')) { continue }
        if (-not $entryName.StartsWith('resources/atomic-runtime/', [StringComparison]::Ordinal) -and
            $entryName -notin $binaryNames) { continue }
        if ($entryName -match '(^|/)\.\.(/|$)|:|^/') { throw 'Unsafe archive entry.' }
        $target = [IO.Path]::GetFullPath((Join-Path $projectRoot $entryName))
        if (-not $target.StartsWith($resourcePrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Archive entry resolves outside the project resources.'
        }
        # Existing junctions must never redirect extraction outside this checkout.
        $ancestor = $target
        while ($ancestor -and $ancestor.StartsWith($resourceRoot, [StringComparison]::OrdinalIgnoreCase)) {
            if (-not $checkedPaths.Add($ancestor)) { break }
            if (Test-Path -LiteralPath $ancestor) {
                if ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                    throw 'Refusing to restore through a symbolic link or junction.'
                }
            }
            if ($ancestor -eq $resourceRoot) { break }
            $ancestor = [IO.Path]::GetDirectoryName($ancestor)
        }
        $targets.Add([PSCustomObject]@{ Entry = $entry; Path = $target })
    }
    foreach ($required in (@('resources/atomic-runtime/python.exe') + $binaryNames)) {
        if (-not ($targets.Entry.FullName -contains $required)) { throw "Missing runtime file: $required" }
    }
    if ($CheckOnly) {
        Write-Output "Verified ZIP for version $($package.version): $($targets.Count) runtime files; no files changed."
        return
    }
    $restored = 0
    $retained = 0
    foreach ($item in $targets) {
        if (Test-Path -LiteralPath $item.Path) {
            $source = $item.Entry.Open()
            $hasher = [Security.Cryptography.SHA256]::Create()
            try { $expected = [BitConverter]::ToString($hasher.ComputeHash($source)).Replace('-', '') }
            finally { $hasher.Dispose(); $source.Dispose() }
            if ((Get-FileHash -LiteralPath $item.Path -Algorithm SHA256).Hash -ne $expected) {
                throw "An existing runtime file differs; it has not been overwritten: $($item.Path)"
            }
            $retained++
            continue
        }
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Path)) | Out-Null
        $source = $item.Entry.Open()
        $destination = [IO.File]::Open($item.Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try { $source.CopyTo($destination) }
        finally { $destination.Dispose(); $source.Dispose() }
        $restored++
    }
    Write-Output "Restored $restored runtime files; retained $retained identical files. Worker source and license files were not overwritten."
} finally {
    $archive.Dispose()
}
