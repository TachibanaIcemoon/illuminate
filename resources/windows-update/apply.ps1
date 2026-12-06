param(
    [Parameter(Mandatory)][string]$Plan,
    [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
$marker = '.illuminate-portable.json'
$planPath = (Resolve-Path -LiteralPath $Plan).ProviderPath
$scratch = Split-Path -Parent $planPath
$planData = Get-Content -LiteralPath $planPath -Raw -Encoding UTF8 | ConvertFrom-Json
$installation = (Resolve-Path -LiteralPath $planData.directory).ProviderPath.TrimEnd('\')
$application = Join-Path $installation 'illuminate.exe'
$download = Join-Path $scratch $planData.package
$comparer = [StringComparer]::OrdinalIgnoreCase

function Assert-RegularPath($item) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot update through a Windows junction or symbolic link: $($item.FullName)"
    }
}

function Get-Sha256([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Get-ExtendedPath([string]$path) {
    if ($path.StartsWith('\\?\')) { return $path }
    if ($path.StartsWith('\\')) { return '\\?\UNC\' + $path.Substring(2) }
    return '\\?\' + $path
}

function Get-Manifest([string]$directory) {
    $file = Get-Item -LiteralPath (Join-Path $directory $marker) -Force
    Assert-RegularPath $file
    if ($file.PSIsContainer -or $file.Length -gt 8MB) { throw 'Invalid portable manifest.' }
    $data = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($data.schema -ne 1 -or !$data.version) { throw 'Invalid portable manifest.' }
    $files = New-Object 'System.Collections.Generic.HashSet[string]' ($comparer)
    $items = New-Object 'System.Collections.Generic.HashSet[string]' ($comparer)
    foreach ($name in @($data.files)) {
        if ($name -isnot [string] -or !$name -or $name -match '[\x00-\x1f\\:*?"<>|]' -or
            @($name -split '/' | Where-Object { !$_ -or $_ -in @('.','..') -or $_ -match '[ .]$' }).Count -gt 0 -or
            !$files.Add($name)) { throw 'Invalid path in portable manifest.' }
        $null = $items.Add(($name -split '/',2)[0])
    }
    if (!$files.Contains('illuminate.exe') -or !$files.Contains('resources/app.asar') -or
        !$files.Add($marker) -or !$items.Add($marker)) { throw 'Incomplete portable manifest.' }
    return @{ Version=$data.version; Files=$files; Items=$items }
}

function Assert-OwnedTree([string]$directory, $manifest, [bool]$exact) {
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ($comparer)
    $nativeDirectory = Get-ExtendedPath ($directory.TrimEnd('\'))
    $prefix = $nativeDirectory + '\'
    $queue = New-Object 'System.Collections.Generic.Stack[string]'
    $queue.Push($nativeDirectory)
    while ($queue.Count) {
        $parent = $queue.Pop()
        foreach ($item in [IO.DirectoryInfo]::new($parent).EnumerateFileSystemInfos()) {
            if ($parent -eq $nativeDirectory -and !$manifest.Items.Contains($item.Name)) {
                if ($exact) { throw 'Unexpected contents in the portable update archive.' }
                continue
            }
            Assert-RegularPath $item
            $path = Get-ExtendedPath $item.FullName
            if (!$path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Path escaped the application directory.' }
            if ($item -is [IO.DirectoryInfo]) {
                $queue.Push($path)
            } else {
                $name = $path.Substring($prefix.Length).Replace('\','/')
                if (!$manifest.Files.Contains($name)) { throw "Extra files in the application resources must be moved before updating: $name" }
                $null = $seen.Add($name)
            }
        }
    }
    if ($exact -and $seen.Count -ne $manifest.Files.Count) { throw 'Some packaged files are missing.' }
}

function Move-Entry([string]$from, [string]$to, [string]$name) {
    $item = Get-Item -LiteralPath (Join-Path $from $name) -Force
    Assert-RegularPath $item
    $destination = Join-Path $to $name
    if ($item.PSIsContainer) { [IO.Directory]::Move($item.FullName,$destination) }
    else { [IO.File]::Move($item.FullName,$destination) }
}

function Apply-PortableUpdate {
    $transaction = Join-Path $installation ('.illuminate-update-' + [guid]::NewGuid().ToString('N'))
    $incoming = Join-Path $transaction 'incoming'
    $previous = Join-Path $transaction 'previous'
    $old = Get-Manifest $installation
    Assert-OwnedTree $installation $old $false
    $null = New-Item -Path $incoming,$previous -ItemType Directory
    $removed = New-Object 'System.Collections.Generic.List[string]'
    $added = New-Object 'System.Collections.Generic.List[string]'
    $keepPrevious = $false
    try {
        $archiver = Join-Path $installation 'resources\hplc-archive\7z.exe'
        & $archiver x -y -bd ("-o" + $incoming) $download | Out-Null
        if ($LASTEXITCODE) { throw 'The portable update archive could not be extracted.' }
        $next = Get-Manifest $incoming
        if ($next.Version -cne $planData.version) { throw 'The portable archive version does not match the selected GitHub release.' }
        Assert-OwnedTree $incoming $next $true
        foreach ($name in $next.Items) {
            if (!$old.Items.Contains($name) -and (Test-Path -LiteralPath (Join-Path $installation $name))) {
                throw "The update would overwrite a local file: $name"
            }
        }
        $oldOrder = @('illuminate.exe') + @($old.Items | Where-Object { $_ -ne 'illuminate.exe' })
        foreach ($name in $oldOrder) {
            if (Test-Path -LiteralPath (Join-Path $installation $name)) {
                Move-Entry $installation $previous $name
                $removed.Add($name)
            }
        }
        $newOrder = @($next.Items | Where-Object { $_ -ne 'illuminate.exe' }) + @('illuminate.exe')
        foreach ($name in $newOrder) {
            Move-Entry $incoming $installation $name
            $added.Add($name)
        }
        if (!$NoRestart) { Start-Illuminate }
    } catch {
        $failure = $_
        try {
            for ($i = $added.Count - 1; $i -ge 0; $i--) { Move-Entry $installation $incoming $added[$i] }
            for ($i = $removed.Count - 1; $i -ge 0; $i--) { Move-Entry $previous $installation $removed[$i] }
        } catch {
            $keepPrevious = $true
            throw "Automatic rollback could not finish. The previous files are in $previous"
        }
        throw $failure
    } finally {
        if (!$keepPrevious -and (Split-Path -Parent $transaction) -eq $installation) {
            try { [IO.Directory]::Delete((Get-ExtendedPath $transaction),$true) } catch { Write-Warning $_.Exception.Message }
        }
    }
}

function Start-Illuminate {
    $flags = if ($planData.preview) { '--data-preview' } else { '' }
    $start = @{ FilePath=$application; WorkingDirectory=$installation }
    if ($flags) { $start.ArgumentList = $flags }
    Start-Process @start
}

try {
    Assert-RegularPath (Get-Item -LiteralPath $installation -Force)
    Assert-RegularPath (Get-Item -LiteralPath $download -Force)
    if (![IO.File]::Exists($application) -or $planData.package -notmatch '^illuminate-(Setup-[0-9.]+\.exe|Portable-[0-9.]+\.zip)$' -or
        (Split-Path -Parent $download) -ne $scratch -or (Get-Item -LiteralPath $download).Length -ne $planData.bytes -or
        (Get-Sha256 $download) -ne $planData.sha256) {
        throw 'The verified update package or the current executable is missing or has changed.'
    }
    $profileName = if ($planData.preview) { 'illuminate-preview' } else { 'illuminate' }
    $dataDirectory = Join-Path ([Environment]::GetFolderPath('ApplicationData')) $profileName
    if ($installation -eq $dataDirectory -or $installation.StartsWith($dataDirectory + '\',[StringComparison]::OrdinalIgnoreCase)) {
        throw 'The application is inside the user profile and cannot be updated in place.'
    }
    if ($planData.pid -gt 0) {
        $owner = Get-Process -Id $planData.pid -ErrorAction SilentlyContinue
        if ($owner -and $owner.Path -eq $application) { $owner.WaitForExit(90000) | Out-Null }
        if ($owner -and !$owner.HasExited) { throw 'Close illuminate before applying its update.' }
    }
    if ($planData.kind -eq 'portable' -and $planData.package.EndsWith('.zip')) {
        Apply-PortableUpdate
    } elseif ($planData.kind -eq 'installer' -and $planData.package.EndsWith('.exe')) {
        $installer = Start-Process -FilePath $download -ArgumentList @('/S','--updated',('/D=' + $installation)) -WindowStyle Hidden -Wait -PassThru
        if ($installer.ExitCode -ne 0) { throw "NSIS failed (exit code $($installer.ExitCode))." }
        if (!$NoRestart) { Start-Illuminate }
    } else {
        throw 'The release does not match the installed distribution type.'
    }
    Write-Output "Applied illuminate $($planData.version) ($($planData.kind))."
} catch {
    if (!$NoRestart) {
        if (Test-Path -LiteralPath $application -PathType Leaf) { Start-Illuminate }
        $null = (New-Object -ComObject WScript.Shell).Popup("illuminate update failed. $($_.Exception.Message)", 18, 'illuminate', 16)
    }
    throw
} finally {
    if ((Split-Path -Leaf $scratch) -match '^illuminate-download-[A-Za-z0-9]+$') {
        foreach ($name in @($planData.package,'update-plan.json','apply.ps1')) {
            if ($name -eq [IO.Path]::GetFileName($name)) {
                Remove-Item -LiteralPath (Join-Path $scratch $name) -Force -ErrorAction SilentlyContinue
            }
        }
        Remove-Item -LiteralPath $scratch -ErrorAction SilentlyContinue
    }
}
