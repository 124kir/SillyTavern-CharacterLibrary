Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-ClAbsolutePath([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path.Substring(2) -match '[:*?"<>|]' -or
        @($Path -split '[\\/]' | Where-Object { $_ -match '^[.]+$|[. ]$' }).Count) {
        throw "Use a full local drive path with ordinary path segments: $Path"
    }
    return [IO.Path]::GetFullPath($Path).TrimEnd('\')
}

function Get-ClItem([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($null -ne $item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "A junction, symbolic link or mount point is unsupported: $Path"
    }
    return $item
}

function Assert-ClParents([string]$Path) {
    $ancestors = New-Object 'System.Collections.Generic.Stack[string]'
    $current = $Path
    while ($current) {
        $ancestors.Push($current)
        $current = [IO.Path]::GetDirectoryName($current)
    }
    while ($ancestors.Count) {
        $current = $ancestors.Pop()
        $item = Get-ClItem $current
        if ($null -eq $item -or !$item.PSIsContainer) { throw "Expected a directory: $current" }
    }
}

function Test-ClDirectory([string]$Path) {
    $item = Get-ClItem $Path
    if ($null -eq $item) { return $false }
    if (!$item.PSIsContainer) { throw "Expected a directory: $Path" }
    return $true
}

function Read-ClJson([string]$Path) {
    $item = Get-ClItem $Path
    if ($null -eq $item -or $item.PSIsContainer) { throw "Expected a JSON file: $Path" }
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Get-ClVersion([string]$Path, [string]$Kind) {
    if ($Kind -eq 'Extension') {
        $manifest = Read-ClJson (Join-Path $Path 'manifest.json')
        if ($manifest.display_name -cne 'Character Library' -or $manifest.js -cne 'index.js') {
            throw "Unexpected extension identity at $Path"
        }
    } else {
        $manifest = Read-ClJson (Join-Path $Path 'package.json')
        if ($manifest.name -cne 'cl-helper' -or $manifest.main -cne 'index.js') {
            throw "Unexpected helper identity at $Path"
        }
    }
    if ($manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw "Invalid $Kind version at $Path" }
    return [version]$manifest.version
}

function Get-ClTree([string]$Root) {
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($Root)
    while ($pending.Count) {
        foreach ($child in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
            if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Unexpected link in a release component: $($child.FullName)"
            }
            if ($child.PSIsContainer) { $pending.Push($child.FullName); continue }
            $child
        }
    }
}

function Assert-ClFileSet([string]$Root, [System.Collections.IDictionary]$Hashes) {
    $actual = @(Get-ClTree $Root)
    if ($actual.Count -ne $Hashes.Count) { throw "Unexpected number of files in $Root" }
    foreach ($file in $actual) {
        $name = $file.FullName.Substring($Root.Length + 1).Replace('\', '/')
        if (!$Hashes.Contains($name) -or
            (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ine $Hashes[$name]) {
            throw "File missing from SHA256SUMS or changed: $name"
        }
    }
}

function Read-ClPackage {
    $root = Get-ClAbsolutePath $PSScriptRoot
    Assert-ClParents $root
    $sums = Join-Path $root 'SHA256SUMS'
    $item = Get-ClItem $sums
    if ($null -eq $item -or $item.PSIsContainer) { throw 'SHA256SUMS is missing' }
    $extension = [ordered]@{}
    $helper = [ordered]@{}
    $all = [ordered]@{}
    foreach ($line in Get-Content -LiteralPath $sums -Encoding ASCII) {
        if ($line -cnotmatch '^([A-Fa-f0-9]{64})  ([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)$') {
            throw 'Invalid SHA256SUMS record'
        }
        $hash = $Matches[1]
        $name = $Matches[2]
        if ($name -match '(?:^|/)(?:\.{1,2}|[^/]*\.)($|/)' -or $name -ieq 'SHA256SUMS' -or $all.Contains($name)) {
            throw 'Unsafe or duplicate SHA256SUMS path'
        }
        $all.Add($name, $hash)
        if ($name.StartsWith('payload/extension/', [StringComparison]::Ordinal)) {
            $extension.Add($name.Substring(18), $hash)
        } elseif ($name.StartsWith('payload/helper/', [StringComparison]::Ordinal)) {
            $helper.Add($name.Substring(15), $hash)
        }
    }
    # SHA256SUMS cannot contain its own digest. Its line structure was validated above.
    $all.Add('SHA256SUMS', (Get-FileHash -LiteralPath $sums -Algorithm SHA256).Hash)
    Assert-ClFileSet $root $all

    $extensionSource = Join-Path $root 'payload/extension'
    $helperSource = Join-Path $root 'payload/helper'
    $extensionVersion = Get-ClVersion $extensionSource 'Extension'
    $helperVersion = Get-ClVersion $helperSource 'Helper'
    $metadata = Read-ClJson (Join-Path $root 'release.json')
    $buildCommit = (Get-Content -LiteralPath (Join-Path $root 'BUILD-COMMIT') -Raw -Encoding ASCII).Trim()
    if ($buildCommit -cnotmatch '^[0-9a-f]{40}$' -or $metadata.sourceCommit -cne $buildCommit) {
        throw 'Invalid or inconsistent package Git base commit'
    }
    if ($metadata.PSObject.Properties['sourceTree'] -and $metadata.sourceTree -cnotmatch '^[0-9a-f]{40}$') {
        throw 'Invalid candidate source tree'
    }
    if ($metadata.sourceCommit -cnotmatch '^[0-9a-f]{40}$' -or $metadata.hostVersion -cne '1.19.1' -or
        $extensionVersion -ne [version]$metadata.extensionVersion -or $helperVersion -ne [version]$metadata.helperVersion -or
        (Read-ClJson (Join-Path $helperSource 'package.json')).engines.node -cne ('>=' + $metadata.minimumNode)) {
        throw 'Unsupported or inconsistent component versions'
    }
    $bundledHelper = @($extension.Keys | Where-Object { $_.StartsWith('extras/cl-helper/') })
    if (!$helper.Contains('index.js') -or !$helper.Contains('package.json') -or $helper.Count -ne $bundledHelper.Count) {
        throw 'Bundled and standalone helper file sets differ'
    }
    foreach ($file in $helper.Keys) {
        if ($helper[$file] -ne $extension['extras/cl-helper/' + $file]) {
            throw "Bundled and standalone helper differ: $file"
        }
    }
    return [pscustomobject]@{
        Root = $root; Metadata = $metadata; BuildCommit = $buildCommit
        ExtensionSource = $extensionSource; HelperSource = $helperSource
        ExtensionHashes = $extension; HelperHashes = $helper
        ExtensionVersion = $extensionVersion; HelperVersion = $helperVersion
    }
}

function Read-ClCommitSource([string]$Repository, [string]$Commit, [string]$Scratch) {
    $repositoryRoot = Get-ClAbsolutePath $Repository
    Assert-ClParents $repositoryRoot
    if ($Commit -cnotmatch '^[0-9a-f]{40}$') { throw 'Pass the full 40-character Git commit hash' }
    $objectType = & git -C $repositoryRoot cat-file -t $Commit
    if ($LASTEXITCODE -ne 0 -or $objectType -cne 'commit') { throw 'Source must identify a Git commit' }

    $metadataPath = 'release/windows/release.json'
    $paths = @('app','modules','extras/cl-helper','extras/cl-janitor-bridge.user.js',
        'extras/install-cl-helper.sh','extras/janitorai-browser','index.js','manifest.json','LICENSE','NOTICE.md',$metadataPath)
    $entries = @(& git -C $repositoryRoot ls-tree -r $Commit -- @paths)
    if ($LASTEXITCODE -ne 0 -or !$entries.Count) { throw 'Cannot read committed component files' }
    $extensionHashes = [ordered]@{}
    $helperHashes = [ordered]@{}
    foreach ($entry in $entries) {
        if ($entry -cnotmatch '^(100644|100755) blob ([0-9a-f]{40})\t([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)$') {
            throw 'Unexpected Git tree entry in component source'
        }
        $objectId = $Matches[2]
        $relative = $Matches[3]
        if ($relative -match '(^|/)(\.{1,2}|[^/]*\.|(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.[^/]*)?)($|/)' -or
            $extensionHashes.Contains($relative)) { throw 'Unsafe or duplicate Git path in component source' }
        $extensionHashes.Add($relative, $objectId)
    }
    foreach ($required in @('manifest.json','index.js','extras/cl-helper/index.js','extras/cl-helper/package.json',$metadataPath)) {
        if (!$extensionHashes.Contains($required)) { throw "Git commit lacks $required" }
    }

    $source = Join-Path $Scratch 'source'
    [void][IO.Directory]::CreateDirectory($source)
    # This temporary tar transports Git blobs into staging. It is never a deployment deliverable.
    $transfer = Join-Path $Scratch 'source.tar'
    & git -C $repositoryRoot -c core.autocrlf=false -c core.eol=lf archive --format=tar "--output=$transfer" $Commit -- @paths
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract committed files from Git' }
    & tar.exe -xf $transfer -C $source
    if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the Git source stream' }

    $actual = @(Get-ClTree $source)
    if ($actual.Count -ne $extensionHashes.Count) { throw 'Git source file count differs from the commit' }
    foreach ($file in $actual) {
        $relative = $file.FullName.Substring($source.Length + 1).Replace('\', '/')
        $blob = & git -C $repositoryRoot hash-object --no-filters -- $file.FullName
        if ($LASTEXITCODE -ne 0 -or !$extensionHashes.Contains($relative) -or $blob -cne $extensionHashes[$relative]) {
            throw "Source file differs from its committed Git blob: $relative"
        }
        $extensionHashes[$relative] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }

    $helperSource = Join-Path $source 'extras/cl-helper'
    $helperManifest = Read-ClJson (Join-Path $helperSource 'package.json')
    $metadata = Read-ClJson (Join-Path $source $metadataPath)
    $extensionVersion = Get-ClVersion $source 'Extension'
    $helperVersion = Get-ClVersion $helperSource 'Helper'
    if ($metadata.hostVersion -cne '1.19.1' -or $metadata.minimumNode -notmatch '^\d+\.\d+\.\d+$' -or
        $extensionVersion -ne [version]$metadata.extensionVersion -or $helperVersion -ne [version]$metadata.helperVersion -or
        $helperManifest.characterLibraryVersion -cne $metadata.extensionVersion -or
        $helperManifest.engines.node -cne ('>=' + $metadata.minimumNode)) { throw 'Committed component versions are inconsistent' }

    [IO.File]::Delete((Join-Path $source $metadataPath))
    $extensionHashes.Remove($metadataPath)
    foreach ($relative in $extensionHashes.Keys) {
        if ($relative.StartsWith('extras/cl-helper/')) {
            $helperHashes.Add($relative.Substring('extras/cl-helper/'.Length), $extensionHashes[$relative])
        }
    }
    $metadata | Add-Member -NotePropertyName sourceCommit -NotePropertyValue $Commit -Force
    return [pscustomobject]@{
        Root = $Scratch; Metadata = $metadata; BuildCommit = $Commit
        ExtensionSource = $source; HelperSource = $helperSource
        ExtensionHashes = $extensionHashes; HelperHashes = $helperHashes
        ExtensionVersion = $extensionVersion; HelperVersion = $helperVersion
    }
}

function Invoke-ClWithPackage([string]$Repository, [string]$Commit, [scriptblock]$Operation) {
    if (!$Commit) {
        if ($Repository) { throw 'Repository requires an explicit Commit' }
        & $Operation (Read-ClPackage)
        return
    }
    if (!$Repository) { $Repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..')) }
    $tempRoot = Get-ClAbsolutePath ([IO.Path]::GetTempPath())
    Assert-ClParents $tempRoot
    $scratchName = 'cl-commit-' + [guid]::NewGuid().ToString('N')
    $scratch = Get-ClAbsolutePath (Join-Path $tempRoot $scratchName)
    if ([IO.Path]::GetDirectoryName($scratch) -ine $tempRoot -or (Test-ClDirectory $scratch)) { throw 'Unsafe staging path' }
    try {
        [void][IO.Directory]::CreateDirectory($scratch)
        & $Operation (Read-ClCommitSource $Repository $Commit $scratch)
    } finally {
        if ((Get-ClAbsolutePath $scratch) -ieq (Join-Path $tempRoot $scratchName) -and (Test-ClDirectory $scratch)) {
            Remove-Item -LiteralPath $scratch -Recurse -Force -WhatIf:$false
        }
    }
}

function Test-ClInside([string]$Child, [string]$Parent) {
    return $Child -ieq $Parent -or $Child.StartsWith($Parent + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Assert-ClDisjoint([string]$First, [string]$Second) {
    if ((Test-ClInside $First $Second) -or (Test-ClInside $Second $First)) {
        throw "Overlapping release paths: $First and $Second"
    }
}

function Get-ClTarget([string]$StRoot, [string]$ExtensionPath, $Package) {
    $root = Get-ClAbsolutePath $StRoot
    $extension = Get-ClAbsolutePath $ExtensionPath
    $extensionParent = [IO.Path]::GetDirectoryName($extension)
    if ([IO.Path]::GetFileName($extensionParent) -ine 'extensions') {
        throw 'ExtensionPath must be one directory inside the selected profile extensions directory'
    }
    $profile = [IO.Path]::GetDirectoryName($extensionParent)
    $plugins = Join-Path $root 'plugins'
    $state = Join-Path $root '.character-library-release'
    Assert-ClParents $root
    Assert-ClParents $extensionParent
    Assert-ClParents $plugins
    Assert-ClDisjoint $extensionParent $plugins
    Assert-ClDisjoint $extensionParent $state
    Assert-ClDisjoint $profile $Package.Root
    Assert-ClDisjoint $root $Package.Root
    $hostPackage = Read-ClJson (Join-Path $root 'package.json')
    $server = Get-ClItem (Join-Path $root 'server.js')
    if ($hostPackage.name -cne 'sillytavern' -or $hostPackage.version -cne $Package.Metadata.hostVersion -or
        $null -eq $server -or $server.PSIsContainer) {
        throw "Expected SillyTavern $($Package.Metadata.hostVersion) at $root"
    }
    return [pscustomobject]@{ Extension = $extension; Profile = $profile; State = $state; Helper = (Join-Path $plugins 'cl-helper') }
}

function Assert-ClNode([string]$NodeExecutable, $Package) {
    $node = Get-Command -Name $NodeExecutable -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $reported = @(& $node.Source --version)
    if ($LASTEXITCODE -ne 0 -or $reported.Count -ne 1 -or $reported[0] -notmatch '^v(\d+\.\d+\.\d+)$' -or
        [version]$Matches[1] -lt [version]$Package.Metadata.minimumNode) {
        throw "Use the target SillyTavern Node.js executable (minimum $($Package.Metadata.minimumNode))"
    }
}

function Assert-ClStopped([bool]$Stopped, [int]$Port) {
    if (!$Stopped) { throw 'Stop the target SillyTavern and pass -Stopped before changing components' }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if (@($listeners | Where-Object Port -eq $Port).Count) {
        throw "Port $Port still has a listener. Stop the target and supply its actual configured port."
    }
}

function Assert-ClSpace($Target, $Package) {
    $need = @{}
    foreach ($kind in @('Extension','Helper')) {
        $drive = [IO.Path]::GetPathRoot($Target.$kind)
        $source = $Package.($kind + 'Source')
        $size = (Get-ClTree $source | Measure-Object -Property Length -Sum).Sum
        $need[$drive] = [long]$need[$drive] + [long]$size
    }
    foreach ($drive in $need.Keys) {
        $info = New-Object IO.DriveInfo($drive)
        if ($info.DriveType -ne [IO.DriveType]::Fixed -or $info.DriveFormat -notin @('NTFS','ReFS')) {
            throw "Component transactions require a local NTFS or ReFS fixed drive: $drive"
        }
        if ($info.AvailableFreeSpace -lt ($need[$drive] + 16MB)) { throw "Insufficient staging space on $drive" }
    }
}

function Get-ClInstalled($Target) {
    $versions = @{}
    foreach ($kind in @('Extension','Helper')) {
        $versions[$kind] = $null
        if (Test-ClDirectory $Target.$kind) { $versions[$kind] = Get-ClVersion $Target.$kind $kind }
    }
    return $versions
}

function Assert-ClInstalled($Target, $Package) {
    $versions = Get-ClInstalled $Target
    if ($versions.Extension -ne $Package.ExtensionVersion -or $versions.Helper -ne $Package.HelperVersion) {
        throw "Installed versions differ from the package (extension: $($versions.Extension); helper: $($versions.Helper))"
    }
    Assert-ClFileSet $Target.Extension $Package.ExtensionHashes
    Assert-ClFileSet $Target.Helper $Package.HelperHashes
}

function Move-ClDirectory([string]$Source, [string]$Destination) {
    if (!(Test-ClDirectory $Source) -or (Test-ClDirectory $Destination)) {
        throw "Invalid directory move: $Source -> $Destination"
    }
    [IO.Directory]::Move($Source, $Destination)
}

function Write-ClMarker([string]$Path, [string]$Value) {
    $temp = $Path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
    $stream = [IO.File]::Open($temp, 'CreateNew', 'Write', 'None')
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    [IO.File]::Move($temp, $Path)
}

function Get-ClTransaction($Target, [string]$Id) {
    if ($Id -cnotmatch '^[0-9a-f]{32}$') { throw 'Invalid transaction ID' }
    $directory = Join-Path $Target.State $Id
    return [pscustomobject]@{
        Id = $Id; Directory = $directory
        Extension = (Join-Path $Target.Profile ('.character-library-release-' + $Id))
        Helper = (Join-Path $directory 'helper')
        Plan = (Join-Path $directory 'plan.json')
        Committed = (Join-Path $directory 'committed')
        Reversing = (Join-Path $directory 'reversing')
        Reverted = (Join-Path $directory 'reverted')
    }
}

function Enter-ClLock($Target) {
    if (!(Test-ClDirectory $Target.State)) { [void][IO.Directory]::CreateDirectory($Target.State) }
    Assert-ClParents $Target.State
    $path = Join-Path $Target.State 'lock'
    $null = Get-ClItem $path
    try { return [IO.File]::Open($path, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw "Cannot acquire the target's deployment lock: $path" }
}

function Assert-ClNoPending($Target) {
    if (!(Test-ClDirectory $Target.State)) { return }
    foreach ($item in Get-ChildItem -LiteralPath $Target.State -Directory -Force) {
        if ($item.Name -cnotmatch '^[0-9a-f]{32}$') { continue }
        $tx = Get-ClTransaction $Target $item.Name
        Assert-ClParents $tx.Directory
        if ((Get-ClItem $tx.Plan) -and !(Get-ClItem $tx.Reverted) -and
            ((Get-ClItem $tx.Reversing) -or !(Get-ClItem $tx.Committed))) {
            throw "Recover unfinished transaction $($tx.Id) with Rollback.ps1 before continuing"
        }
    }
}

function Copy-ClStage([string]$Source, [string]$Destination, [System.Collections.IDictionary]$Hashes) {
    [void][IO.Directory]::CreateDirectory($Destination)
    foreach ($name in $Hashes.Keys) {
        $out = Join-Path $Destination $name
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($out))
        [IO.File]::Copy((Join-Path $Source $name), $out)
    }
    Assert-ClFileSet $Destination $Hashes
}

function Read-ClPlan($Target, $Tx, $Package) {
    Assert-ClParents $Tx.Directory
    Assert-ClParents $Tx.Extension
    Assert-ClParents $Tx.Helper
    $plan = Read-ClJson $Tx.Plan
    $metadata = $Package.Metadata
    if ($plan.id -cne $Tx.Id -or $plan.extension -ine $Target.Extension -or $plan.helper -ine $Target.Helper -or
        $plan.sourceCommit -cne $metadata.sourceCommit -or $plan.buildCommit -cne $Package.BuildCommit -or
        $plan.extensionVersion -cne $metadata.extensionVersion -or $plan.helperVersion -cne $metadata.helperVersion) {
        throw 'The transaction does not belong to this target and release'
    }
    return $plan
}

function Undo-ClPair($Target, $Tx, $Plan) {
    foreach ($kind in @('Helper','Extension')) {
        $active = $Target.$kind
        $work = $Tx.$kind
        $previous = Join-Path $work 'previous'
        $candidate = Join-Path $work 'candidate'
        $stage = Join-Path $work 'stage'
        $oldVersion = $Plan.('old' + $kind)
        $oldExists = Test-ClDirectory $previous
        $activeExists = Test-ClDirectory $active
        if ($oldExists) {
            if (!$oldVersion -or (Get-ClVersion $previous $kind) -ne [version]$oldVersion) { throw "Unexpected $kind backup" }
        } elseif ($oldVersion) {
            if (!$activeExists -or (Get-ClVersion $active $kind) -ne [version]$oldVersion) { throw "Missing $kind backup" }
            continue
        }
        if ($activeExists) {
            if ((Test-ClDirectory $stage) -or (Test-ClDirectory $candidate)) { throw "Unexpected $kind transaction layout" }
            Move-ClDirectory $active $candidate
        }
        if ($oldExists) { Move-ClDirectory $previous $active }
    }
    Write-ClMarker $Tx.Reverted 'reverted'
}

function Invoke-ClDeployment {
    param([string]$Mode, [string]$StRoot, [string]$ExtensionPath, [int]$Port, [string]$NodeExecutable,
        [switch]$Stopped, [switch]$Preview, $Package)
    if (!$package) { $package = Read-ClPackage }
    $target = Get-ClTarget $StRoot $ExtensionPath $package
    Assert-ClNode $NodeExecutable $package
    $lock = $null
    try {
        if (!$Preview) {
            Assert-ClStopped $Stopped $Port
            $lock = Enter-ClLock $target
        }
        Assert-ClNoPending $target
        $versions = Get-ClInstalled $target
        if ($Mode -eq 'Install' -and ($versions.Extension -or $versions.Helper)) {
            throw 'Install expects both component directories to be absent. Use Update for an existing extension.'
        }
        if ($Mode -eq 'Update' -and !$versions.Extension) { throw 'Update expects an existing Character Library extension' }
        if ($versions.Extension -gt $package.ExtensionVersion -or $versions.Helper -gt $package.HelperVersion) {
            throw 'A newer component is installed. Use the matching release procedure.'
        }
        if ($versions.Extension -eq $package.ExtensionVersion -and $versions.Helper -eq $package.HelperVersion) {
            try { Assert-ClInstalled $target $package; Write-Output 'Already installed and SHA-256 verified'; return }
            catch { Write-Verbose 'Installed files differ from the package and will be backed up before replacement.' }
        }
        Assert-ClSpace $target $package
        Write-Output "$Mode extension '$($target.Extension)' ($($versions.Extension) -> $($package.ExtensionVersion))"
        Write-Output "$Mode helper '$($target.Helper)' ($($versions.Helper) -> $($package.HelperVersion))"
        if ($Preview) {
            foreach ($kind in @('Extension','Helper')) {
                $active = $target.$kind
                $hashes = $package.($kind + 'Hashes')
                $installed = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
                if ($versions[$kind]) {
                    foreach ($file in Get-ClTree $active) {
                        [void]$installed.Add($file.FullName.Substring($active.Length + 1).Replace('\', '/'))
                    }
                }
                $additions = @($hashes.Keys | Where-Object { !$installed.Contains($_) }).Count
                $removals = @($installed | Where-Object { !$hashes.Contains($_) }).Count
                Write-Output "$kind files: $additions added, $removals removed, $($hashes.Count - $additions) retained paths"
            }
            return
        }

        $tx = Get-ClTransaction $target ([guid]::NewGuid().ToString('N'))
        foreach ($directory in @($tx.Directory, $tx.Extension, $tx.Helper)) {
            if (Test-ClDirectory $directory) { throw "Transaction directory already exists: $directory" }
            [void][IO.Directory]::CreateDirectory($directory)
        }
        $plan = [pscustomobject]@{
            id = $tx.Id; extension = $target.Extension; helper = $target.Helper
            sourceCommit = $package.Metadata.sourceCommit; buildCommit = $package.BuildCommit
            extensionVersion = $package.Metadata.extensionVersion; helperVersion = $package.Metadata.helperVersion
            oldExtension = [string]$versions.Extension; oldHelper = [string]$versions.Helper
        }
        Write-ClMarker $tx.Plan ($plan | ConvertTo-Json -Compress)
        Write-Host "TransactionId: $($tx.Id)"
        try {
            Copy-ClStage $package.ExtensionSource (Join-Path $tx.Extension 'stage') $package.ExtensionHashes
            Copy-ClStage $package.HelperSource (Join-Path $tx.Helper 'stage') $package.HelperHashes
            Assert-ClStopped $Stopped $Port
            foreach ($kind in @('Extension','Helper')) {
                $active = $target.$kind
                $work = $tx.$kind
                if ($versions[$kind]) { Move-ClDirectory $active (Join-Path $work 'previous') }
                Move-ClDirectory (Join-Path $work 'stage') $active
            }
            Assert-ClInstalled $target $package
            Write-ClMarker $tx.Committed 'committed'
        } catch {
            $cause = $_.Exception.Message
            try {
                Assert-ClStopped $Stopped $Port
                Write-ClMarker $tx.Reversing 'automatic'
                Undo-ClPair $target $tx $plan
            } catch { throw "Deployment failed: $cause. Recovery incomplete for $($tx.Id). Keep ST stopped. $($_.Exception.Message)" }
            throw "Deployment failed: $cause. Previous component state restored for $($tx.Id)."
        }
        [pscustomobject]@{ TransactionId = $tx.Id; Receipt = $tx.Plan; Extension = $package.ExtensionVersion; Helper = $package.HelperVersion }
    } finally { if ($lock) { $lock.Dispose() } }
}

function Invoke-ClRollback {
    param([string]$StRoot, [string]$ExtensionPath, [string]$TransactionId, [int]$Port,
        [switch]$Stopped, [switch]$Preview, $Package)
    if (!$package) { $package = Read-ClPackage }
    $target = Get-ClTarget $StRoot $ExtensionPath $package
    $tx = Get-ClTransaction $target $TransactionId
    $lock = $null
    try {
        if (!$Preview) {
            Assert-ClStopped $Stopped $Port
            $lock = Enter-ClLock $target
        }
        $plan = Read-ClPlan $target $tx $package
        if (Get-ClItem $tx.Reverted) { Write-Output 'Transaction already reverted'; return }
        if ((Get-ClItem $tx.Committed) -and !(Get-ClItem $tx.Reversing)) {
            Assert-ClInstalled $target $package
            foreach ($kind in @('Extension','Helper')) {
                $oldVersion = $plan.('old' + $kind)
                $previous = Join-Path $tx.$kind 'previous'
                if ($oldVersion -and (!(Test-ClDirectory $previous) -or (Get-ClVersion $previous $kind) -ne [version]$oldVersion)) {
                    throw "The $kind backup is missing or changed"
                }
            }
        }
        Write-Output "Restore transaction $TransactionId (extension: '$($plan.oldExtension)'; helper: '$($plan.oldHelper)')"
        if ($Preview) { return }
        if (!(Get-ClItem $tx.Reversing)) { Write-ClMarker $tx.Reversing 'requested' }
        Undo-ClPair $target $tx $plan
        Write-Output 'Previous component state restored'
    } finally { if ($lock) { $lock.Dispose() } }
}
