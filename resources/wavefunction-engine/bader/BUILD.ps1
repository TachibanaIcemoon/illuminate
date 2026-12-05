param(
    [Parameter(Mandatory = $true)]
    [string]$CompilerDirectory,
    [string]$OutputDirectory = $PSScriptRoot
)

# CompilerDirectory is a complete native MinGW-w64 UCRT64 prefix, with bin/gfortran.exe.
# The distributed executable used MSYS2 GCC 14.2.0-2, binutils 2.43.1-1 and MinGW CRT 12.
# No compiler is installed and no user/system environment setting is changed by this script.
$ErrorActionPreference = 'Stop'
$compilerRoot = (Resolve-Path -LiteralPath $CompilerDirectory).Path
$archive = Join-Path $PSScriptRoot 'Bader-source.zip'
$buildRoot = Join-Path ([IO.Path]::GetTempPath()) ('illuminate-bader-build-' + [guid]::NewGuid().ToString('N'))
$compilerAlias = Join-Path $buildRoot 'compiler'
$savedPath = $env:Path
$locationPushed = $false

try {
    New-Item -ItemType Directory -Path $buildRoot | Out-Null
    # Native GCC canonicalizes a Chinese installation path incorrectly. An English
    # temporary alias plus explicit -B paths avoids that without relocating the files.
    New-Item -ItemType Junction -Path $compilerAlias -Target $compilerRoot | Out-Null
    $env:Path = (Join-Path $compilerAlias 'bin') + ';' + $env:SystemRoot + '\System32'
    $compiler = Join-Path $compilerAlias 'bin\gfortran.exe'
    $version = (& $compiler -dumpfullversion).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Cannot execute native gfortran.' }
    $target = (& $compiler -dumpmachine).Trim()
    if ($target -ne 'x86_64-w64-mingw32') { throw 'A native Windows AMD64 compiler is required.' }
    Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $buildRoot 'source')
    Push-Location (Join-Path $buildRoot 'source\bader')
    $locationPushed = $true
    $sources = @(
        'kind_mod.f90', 'matrix_mod.f90', 'ions_mod.f90', 'options_mod.f90',
        'charge_mod.f90', 'chgcar_mod.f90', 'cube_mod.f90', 'io_mod.f90',
        'bader_mod.f90', 'voronoi_mod.f90', 'multipole_mod.f90', 'weight_mod.f90',
        'dsyevj3_mod.f', 'jacobi_mod.f90', 'critpoint_mod.f90',
        'automatedcp_mod.f90', 'main.f90'
    )
    $flags = @(
        '-no-canonical-prefixes',
        ('-B' + $compilerAlias + '/lib/gcc/' + $target + '/' + $version + '/'),
        ('-B' + $compilerAlias + '/lib/'),
        ('-B' + $compilerAlias + '/bin/'),
        ('-L' + $compilerAlias + '/lib/'),
        '-O2', '-std=legacy', '-static', '-static-libgfortran', '-static-libgcc',
        '-Wl,--no-insert-timestamp'
    )
    & $compiler @flags @sources '-o' 'bader.exe'
    if ($LASTEXITCODE -ne 0) { throw 'Bader compilation failed.' }
    & (Join-Path $compilerAlias 'bin\strip.exe') '--strip-unneeded' '--preserve-dates' 'bader.exe'
    if ($LASTEXITCODE -ne 0) { throw 'Bader symbol stripping failed.' }
    $imports = & (Join-Path $compilerAlias 'bin\objdump.exe') '-p' 'bader.exe'
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect Bader executable.' }
    foreach ($line in $imports) {
        if ($line -match 'DLL Name:\s+(.+)$') {
            if ($Matches[1] -notmatch '^(KERNEL32\.dll|api-ms-win-crt-[a-z0-9-]+\.dll)$') {
                throw ('Unexpected non-system runtime dependency: ' + $Matches[1])
            }
            Write-Output $line.Trim()
        }
    }
    New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
    Copy-Item -LiteralPath 'bader.exe' -Destination (Join-Path $OutputDirectory 'bader.exe') -Force
    Get-FileHash -LiteralPath (Join-Path $OutputDirectory 'bader.exe') -Algorithm SHA256
}
finally {
    if ($locationPushed) { Pop-Location }
    $env:Path = $savedPath
    if (Test-Path -LiteralPath $compilerAlias) {
        if ((Get-Item -LiteralPath $compilerAlias).LinkType -ne 'Junction') {
            throw 'Unexpected compiler alias type; retain temporary folder for inspection.'
        }
        Remove-Item -LiteralPath $compilerAlias -Force
    }
    if (Test-Path -LiteralPath $buildRoot) {
        $resolved = (Resolve-Path -LiteralPath $buildRoot).Path
        $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
        if (-not $resolved.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or
            (Split-Path -Leaf $resolved) -notmatch '^illuminate-bader-build-[a-f0-9]{32}$') {
            throw 'Unexpected build path; retain temporary folder for inspection.'
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
