[CmdletBinding()]
param(
    [string]$Python = 'python',
    [string]$CPythonArchive
)

$ErrorActionPreference = 'Stop'
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'The release runtime requires Windows x64.'
}

$project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$resources = Join-Path $project 'resources'
$settings = Get-Content -LiteralPath (Join-Path $resources 'release-runtime-win-x64.json') -Raw | ConvertFrom-Json
$requirements = Join-Path $resources 'atomic-modeling/requirements-windows-x64.txt'
$runtime = Join-Path $resources 'atomic-runtime'
$engine = Join-Path $resources 'wavefunction-engine'
$archiver = Join-Path $resources 'hplc-archive/7z.exe'
$engineArchive = Join-Path $engine $settings.engineArchive.name
$runtimeInfo = [ordered]@{
    python = $settings.python.version
    architecture = 'win-x64'
    pythonArchiveSha256 = $settings.python.sha256
    requirementsSha256 = (Get-FileHash -LiteralPath $requirements).Hash.ToLowerInvariant()
    engineArchiveSha256 = $settings.engineArchive.sha256
}

function Confirm-FileHash([string]$Path, [string]$Expected) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf) -or (Get-FileHash -LiteralPath $Path).Hash -ne $Expected) {
        throw "SHA-256 verification failed for $Path"
    }
}

function Test-ScientificPython([string]$Executable) {
    & $Executable -B -c "import platform, sys, sqlite3, numpy, scipy, sympy, pandas, matplotlib, ase, rdkit, spglib; from pymatgen.symmetry.analyzer import SpacegroupAnalyzer; assert platform.machine() == 'AMD64' and platform.python_version() == sys.argv[1]; print('CPython, SQLite, NumPy, SciPy, SymPy, pandas, Matplotlib, ASE, RDKit, spglib and pymatgen loaded')" $settings.python.version
    if ($LASTEXITCODE) { throw 'The embedded scientific Python failed its import check.' }
}

$infoName = 'illuminate-runtime.json'
if (Test-Path -LiteralPath $runtime) {
    $infoPath = Join-Path $runtime $infoName
    if (!(Test-Path -LiteralPath $infoPath -PathType Leaf)) {
        throw 'An existing local Python runtime is present. Use a clean checkout for the public release.'
    }
    $existing = Get-Content -LiteralPath $infoPath -Raw | ConvertFrom-Json -AsHashtable
    foreach ($key in $runtimeInfo.Keys) {
        if ($existing[$key] -ne $runtimeInfo[$key]) { throw "The existing runtime has a different $key." }
    }
    Test-ScientificPython (Join-Path $runtime 'python.exe')
} else {
    $qa = Join-Path $project '.qa'
    New-Item -ItemType Directory -Path $qa -Force | Out-Null
    $stage = Join-Path $qa ('release-runtime-' + [Guid]::NewGuid().ToString('N'))
    $pythonStage = Join-Path $stage 'python'
    New-Item -ItemType Directory -Path $pythonStage | Out-Null
    try {
        $zip = if ($CPythonArchive) { (Resolve-Path -LiteralPath $CPythonArchive).Path }
            else { Join-Path $stage 'python-embed-amd64.zip' }
        if (!$CPythonArchive) {
            & curl.exe --fail --location --silent --show-error --retry 3 --max-time 90 --output $zip $settings.python.url
            if ($LASTEXITCODE) { throw 'Could not download the pinned CPython archive.' }
        }
        Confirm-FileHash $zip $settings.python.sha256
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $pythonStage)
        Set-Content -LiteralPath (Join-Path $pythonStage 'python313._pth') -Encoding ascii -Value @(
            'python313.zip', '.', 'Lib', 'Lib\site-packages', 'import site'
        )
        $site = Join-Path $pythonStage 'Lib/site-packages'
        $pipArgs = @(
            '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check', '--no-deps', '--no-compile',
            '--require-hashes', '--index-url', 'https://pypi.org/simple', '--only-binary=:all:',
            '--platform', 'win_amd64', '--implementation', 'cp', '--python-version', '3.13', '--abi', 'cp313',
            '--target', $site, '-r', $requirements
        )
        & $Python @pipArgs
        if ($LASTEXITCODE) { throw 'Could not install the SHA-256 locked scientific wheels.' }
        Test-ScientificPython (Join-Path $pythonStage 'python.exe')
        $runtimeInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $pythonStage $infoName) -Encoding utf8
        [IO.Directory]::Move($pythonStage, $runtime)
    } finally {
        if ((Split-Path -Parent ([IO.Path]::GetFullPath($stage))) -eq $qa -and (Test-Path -LiteralPath $stage)) {
            Remove-Item -LiteralPath $stage -Force -Recurse
        }
    }
}

Confirm-FileHash $engineArchive $settings.engineArchive.sha256
$multi = Get-Content -LiteralPath (Join-Path $engine 'manifest.json') -Raw | ConvertFrom-Json
$bader = Get-Content -LiteralPath (Join-Path $engine 'bader/manifest.json') -Raw | ConvertFrom-Json
$engineFiles = @('Multiwfn.exe','libiomp5md.dll','bader/bader.exe')
& $archiver x -aos "-o$engine" $engineArchive @engineFiles | Select-Object -Last 8
if ($LASTEXITCODE) { throw 'Could not restore the pinned native engines.' }
Confirm-FileHash (Join-Path $engine 'Multiwfn.exe') $multi.files.'Multiwfn.exe'
Confirm-FileHash (Join-Path $engine 'libiomp5md.dll') $multi.files.'libiomp5md.dll'
Confirm-FileHash (Join-Path $engine 'bader/bader.exe') $bader.files.'bader.exe'
Write-Output 'Scientific runtime ready for Windows x64 packaging.'
