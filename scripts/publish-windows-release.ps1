[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$Tag,
    [Parameter(Mandatory)][string]$Repository
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$directoryPath = (Resolve-Path -LiteralPath $Directory).Path
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
if ($Tag -cne ('v' + $version) -or $version -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(alpha|beta)(\.(0|[1-9][0-9]*))?)?$') {
    throw 'The release tag and manifest version must match.'
}
$baseVersion = ($version -split '-', 2)[0]
$fileNames = @("illuminate-Setup-$baseVersion.exe", "illuminate-Portable-$baseVersion.zip", 'SHA256SUMS.txt')
$files = $fileNames | ForEach-Object { (Resolve-Path -LiteralPath (Join-Path $directoryPath $_)).Path }
$hashes = @{}
foreach ($file in $files) { $hashes[(Split-Path -Leaf $file)] = (Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant() }
$expected = $fileNames[0..1] | ForEach-Object { $hashes[$_] + '  ' + $_ }
if ($null -ne (Compare-Object $expected (Get-Content -LiteralPath $files[2]) -CaseSensitive)) {
    throw 'The downloaded Windows artifacts differ from SHA256SUMS.txt.'
}

$preRelease = $version.Contains('-')
$title = if ($version -eq '0.1.0-alpha') { 'illuminate v0.1.0-alpha — First Windows Preview' } else { "illuminate $Tag" }
$notesSource = Join-Path $root "docs/releases/$version.md"
$temporaryNotes = $null
if (!(Test-Path -LiteralPath $notesSource -PathType Leaf)) {
    $changeLog = Get-Content -Raw -LiteralPath (Join-Path $root 'CHANGELOG.md')
    $section = [regex]::Match($changeLog, '(?ms)^## ' + [regex]::Escape($version) + '(?:[ \t][^\r\n]*)?\r?\n(.*?)(?=^## |\z)')
    if (!$section.Success) { throw "CHANGELOG.md is missing the $version entry." }
    $temporaryNotes = (New-TemporaryFile).FullName
    $notesSource = $temporaryNotes
    @(
        $section.Groups[1].Value.Trim(), '',
        'Windows 11 x64。安装版运行 EXE，免安装版完整解压后打开 illuminate.exe。',
        '', '使用帮助和问题反馈见仓库的 README 和 Issues。'
    ) | Set-Content -LiteralPath $notesSource -Encoding utf8
}

try {
    $state = & gh release view $Tag --repo $Repository --json isDraft,isPrerelease,assets,url 2>$null
    if ($LASTEXITCODE -eq 0) {
        $release = $state | ConvertFrom-Json
        $existing = @($release.assets | ForEach-Object name)
        foreach ($asset in $release.assets) {
            if ($asset.name -notin $fileNames -or ($asset.digest -and $asset.digest -ne ('sha256:' + $hashes[$asset.name]))) {
                throw "Existing asset differs from the verified build: $($asset.name)"
            }
        }
        if (!$release.isDraft) {
            if ($release.isPrerelease -ne $preRelease -or (Compare-Object $fileNames $existing)) {
                throw 'An existing published release has different assets or release status.'
            }
            Write-Output "The release is already published: $($release.url)"
            return
        }
        $missing = @($files | Where-Object { (Split-Path -Leaf $_) -notin $existing })
        if ($missing.Count) {
            & gh release upload $Tag --repo $Repository @missing
            if ($LASTEXITCODE) { throw 'The draft asset upload failed.' }
        }
        & gh release edit $Tag --repo $Repository --draft=false "--prerelease=$($preRelease.ToString().ToLowerInvariant())"
        if ($LASTEXITCODE) { throw 'The verified draft could not be published.' }
        return
    }
    $argsForRelease = @('release','create',$Tag,'--repo',$Repository,'--verify-tag','--title',$title,'--notes-file',$notesSource)
    if ($preRelease) { $argsForRelease += @('--prerelease','--latest=false') }
    & gh @argsForRelease @files
    if ($LASTEXITCODE) { throw 'GitHub could not publish the verified release.' }
} finally {
    if ($temporaryNotes) { Remove-Item -LiteralPath $temporaryNotes -Force }
}
