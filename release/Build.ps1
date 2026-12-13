#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [ValidatePattern('^[0-9a-f]{40}$')][string]$Tree,
    [Parameter(Mandatory)][string]$Destination
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$repository = Split-Path -Parent $PSScriptRoot
$destinationPath = [IO.Path]::GetFullPath($Destination)
if (!$destinationPath.EndsWith('.zip', [StringComparison]::OrdinalIgnoreCase)) { throw 'Destination must end in .zip' }
if ((Test-Path -LiteralPath $destinationPath) -or (Test-Path -LiteralPath ($destinationPath + '.sha256'))) {
    throw 'Use a new destination for the ZIP and its checksum'
}
$parent = [IO.Path]::GetDirectoryName($destinationPath)
if (!(Test-Path -LiteralPath $parent -PathType Container)) { throw 'Destination parent must exist' }

$client = @('app', 'modules', 'extras/cl-helper', 'extras/cl-janitor-bridge.user.js',
    'extras/install-cl-helper.sh', 'extras/janitorai-browser', 'index.js', 'manifest.json', 'LICENSE', 'NOTICE.md')
$windows = @('Common.ps1','Install.ps1','Update.ps1','Rollback.ps1','Verify.ps1',
    'README.md','CHANGELOG.md','RELEASE_NOTES.md','PERSONAL_ACCEPTANCE.md','release.json')
$publicDocs = @('CATALOG_COMPATIBILITY_MATRIX.md','README.ru.md','SMART_SUMMARY.md','LIBRARY_CLEANUP.md',
    'SMART_SEARCH.md','SMART_RECOMMENDATIONS.md','LIBRARY_INTELLIGENCE.md')
$tooling = @($windows | ForEach-Object { 'release/windows/' + $_ })
$paths = $client + $publicDocs + $tooling

$objectType = & git -C $repository cat-file -t $Commit
if ($LASTEXITCODE -ne 0 -or $objectType -cne 'commit') {
    throw 'Build input must identify a Git commit'
}
$sourceObject = $Commit
if ($Tree) {
    $treeType = & git -C $repository cat-file -t $Tree
    if ($LASTEXITCODE -ne 0 -or $treeType -cne 'tree') { throw 'Tree must identify an exact candidate Git tree' }
    $sourceObject = $Tree
}
& node (Join-Path $repository 'tools/check-public.cjs') $sourceObject
if ($LASTEXITCODE -ne 0) { throw 'Public content check failed' }

$treeEntries = @(& git -C $repository ls-tree -r $sourceObject -- @paths)
if ($LASTEXITCODE -ne 0 -or !$treeEntries.Count) { throw 'Cannot read the requested commit tree' }
foreach ($entry in $treeEntries) {
    if ($entry -cnotmatch '^(100644|100755) blob [0-9a-f]{40}\t([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)$') {
        throw 'The Git tree contains an unexpected entry in the package allowlist'
    }
}

$stage = Join-Path $parent ('.cl-package-build-' + [guid]::NewGuid().ToString('N'))
$zipTemp = Join-Path $stage 'candidate.zip'
try {
    $snapshot = Join-Path $stage 'snapshot'
    $bundle = Join-Path $stage 'bundle'
    $extension = Join-Path $bundle 'payload/extension'
    $helper = Join-Path $bundle 'payload/helper'
    foreach ($directory in @($snapshot, $extension, $helper)) { [void][IO.Directory]::CreateDirectory($directory) }

    $gitArchive = Join-Path $stage 'source.tar'
    & git -C $repository -c core.autocrlf=false -c core.eol=lf archive --format=tar "--output=$gitArchive" $sourceObject -- @paths
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
    & tar.exe -xf $gitArchive -C $snapshot
    if ($LASTEXITCODE -ne 0) { throw 'tar extraction failed' }
    foreach ($entry in $treeEntries) {
        $info, $relative = $entry -split '\t', 2
        $expected = ($info -split ' ')[2]
        $actual = & git -C $repository hash-object --no-filters -- (Join-Path $snapshot $relative)
        if ($LASTEXITCODE -ne 0 -or $actual -cne $expected) {
            throw "Archived file differs from the committed Git blob: $relative"
        }
    }

    foreach ($component in $client) {
        $from = Join-Path $snapshot $component
        $to = Join-Path $extension $component
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
        Copy-Item -LiteralPath $from -Destination $to -Recurse
    }
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $snapshot 'extras/cl-helper') -File) {
        Copy-Item -LiteralPath $file.FullName -Destination $helper
    }
    $toolSource = Join-Path $snapshot 'release/windows'
    foreach ($name in $windows) { Copy-Item -LiteralPath (Join-Path $toolSource $name) -Destination $bundle }
    foreach ($name in $publicDocs) { Copy-Item -LiteralPath (Join-Path $snapshot $name) -Destination $bundle }
    $metadataPath = Join-Path $bundle 'release.json'
    $metadata = Get-Content -LiteralPath $metadataPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $metadata | Add-Member -NotePropertyName sourceCommit -NotePropertyValue $Commit
    if ($Tree) { $metadata | Add-Member -NotePropertyName sourceTree -NotePropertyValue $Tree }
    [IO.File]::WriteAllText($metadataPath, ($metadata | ConvertTo-Json) + [char]10)
    [IO.File]::WriteAllText((Join-Path $bundle 'BUILD-COMMIT'), $Commit + [char]10, [Text.Encoding]::ASCII)
    $files = [string[]]@(Get-ChildItem -LiteralPath $bundle -Force -File -Recurse | ForEach-Object {
        $_.FullName.Substring($bundle.Length + 1).Replace('\', '/')
    })
    [Array]::Sort($files, [StringComparer]::Ordinal)
    $sumLines = foreach ($name in $files) {
        (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $bundle $name)).Hash.ToLowerInvariant() + '  ' + $name
    }
    [IO.File]::WriteAllText((Join-Path $bundle 'SHA256SUMS'), ($sumLines -join [char]10) + [char]10, [Text.Encoding]::ASCII)
    & (Join-Path $bundle 'Verify.ps1') | Out-Host

    $stream = [IO.File]::Open($zipTemp, 'CreateNew', 'ReadWrite', 'None')
    try {
        $zip = [IO.Compression.ZipArchive]::new($stream, 'Create', $true)
        try {
            foreach ($name in $files + 'SHA256SUMS') {
                $entry = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::NoCompression)
                $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
                $content = $entry.Open()
                try {
                    $inputFile = [IO.File]::OpenRead((Join-Path $bundle $name))
                    try { $inputFile.CopyTo($content) } finally { $inputFile.Dispose() }
                } finally { $content.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
    [IO.File]::Move($zipTemp, $destinationPath)
    $hash = (Get-FileHash -LiteralPath $destinationPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksum = [IO.File]::Open(($destinationPath + '.sha256'), 'CreateNew', 'Write', 'None')
    try {
        $line = [Text.Encoding]::UTF8.GetBytes($hash + '  ' + [IO.Path]::GetFileName($destinationPath) + [char]10)
        $checksum.Write($line, 0, $line.Length)
    } finally { $checksum.Dispose() }
    [pscustomobject]@{ Zip = $destinationPath; SHA256 = $hash; Commit = $Commit; SourceCommit = $Commit; SourceTree = $Tree }
} finally {
    $stageParent = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($stage))
    if ($stageParent -eq $parent -and [IO.Path]::GetFileName($stage) -match '^\.cl-package-build-[0-9a-f]{32}$' -and
        (Test-Path -LiteralPath $stage -PathType Container) -and
        !((Get-Item -LiteralPath $stage -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
