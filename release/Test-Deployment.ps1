#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$EvidenceRoot,
    [string]$PreviousZip,
    [string]$LocalizationZip
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$PreviousZip) { $PreviousZip = Join-Path $PSScriptRoot 'out/CharacterLibrary-7.9.1-RC2.zip' }
if (!$LocalizationZip) { $LocalizationZip = Join-Path $PSScriptRoot 'out/CharacterLibrary-7.10.0.zip' }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$evidence = [IO.Path]::GetFullPath($EvidenceRoot)
if ([IO.Path]::GetDirectoryName($evidence) -ne (Join-Path $repo 'rc2-evidence') -or (Test-Path -LiteralPath $evidence)) {
    throw 'Select a fresh synthetic directory under rc2-evidence'
}
[void][IO.Directory]::CreateDirectory($evidence)
$bundle = Join-Path $evidence 'bundle'
Expand-Archive -LiteralPath $Zip -DestinationPath $bundle

function Assert-Test([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}
function Assert-Throws([scriptblock]$Operation, [string]$Pattern) {
    try { & $Operation | Out-Null } catch {
        if ($_.Exception.Message -match $Pattern) { return }
        throw
    }
    throw "Expected error: $Pattern"
}
$previousHash = (Get-FileHash -LiteralPath $PreviousZip -Algorithm SHA256).Hash
Assert-Test ($previousHash -ieq 'f211c633b9b9e52e1703b59307b98dc72abb066c0dda75c31c11769db11de5d6') 'Unexpected 7.9.1 RC2 ZIP'
$previousBundle = Join-Path $evidence 'rc2-package'
Expand-Archive -LiteralPath $PreviousZip -DestinationPath $previousBundle
$previousPair = & (Join-Path $previousBundle 'Verify.ps1')
Assert-Test ($previousPair.Extension -eq [version]'7.9.1' -and $previousPair.Helper -eq [version]'1.12.8') 'Wrong 7.9.1 RC2 pair'

$localizationHash = (Get-FileHash -LiteralPath $LocalizationZip -Algorithm SHA256).Hash
Assert-Test ($localizationHash -ieq 'a10ab9d5431b9984b196ae1822e95b00e067c8168bf21c813c66e668d0396beb') 'Unexpected 7.10.0 ZIP'
$localizationBundle = Join-Path $evidence 'localization-package'
Expand-Archive -LiteralPath $LocalizationZip -DestinationPath $localizationBundle
$localizationPair = & (Join-Path $localizationBundle 'Verify.ps1')
Assert-Test ($localizationPair.Extension -eq [version]'7.10.0' -and $localizationPair.Helper -eq [version]'1.12.8') 'Wrong 7.10.0 pair'

$performanceZip = Join-Path $PSScriptRoot 'out/CharacterLibrary-7.11.1.zip'
Assert-Test ((Get-FileHash -LiteralPath $performanceZip -Algorithm SHA256).Hash -ieq '43558afddede0f47642b041a8e24ff7bc039dc9a37ebb576801e177eed86c553') 'Unexpected 7.11.1 ZIP'
$performanceBundle = Join-Path $evidence 'performance-package'
Expand-Archive -LiteralPath $performanceZip -DestinationPath $performanceBundle
$performancePair = & (Join-Path $performanceBundle 'Verify.ps1')
Assert-Test ($performancePair.Extension -eq [version]'7.11.1' -and $performancePair.Helper -eq [version]'1.12.9') 'Wrong 7.11.1 pair'

function New-Fixture([string]$Name, [string]$Baseline) {
    $root = Join-Path $evidence $Name
    $extension = Join-Path $root 'synthetic-data/test-user/extensions/CharacterLibrary'
    $helper = Join-Path $root 'plugins/cl-helper'
    $sentinels = [ordered]@{}
    foreach ($file in @(
        'server.js','config.yaml','synthetic-data/test-user/settings.json',
        'synthetic-data/test-user/characters/Synthetic.png','synthetic-data/test-user/chats/Synthetic/session.jsonl',
        'synthetic-data/test-user/user/images/Synthetic/avatar.png','synthetic-data/test-user/user/files/_cl_playlists.json',
        'synthetic-data/test-user/user/files/_cl_filterpresets.json','synthetic-data/test-user/user/files/_clv_synthetic.json',
        'synthetic-data/test-user/user/files/_cl_smart_collections.json','synthetic-data/test-user/user/files/_cl_saved_for_later.json',
        'synthetic-data/test-user/user/files/_cl_duplicate_review.json','synthetic-data/other-user/characters/Synthetic.png',
        'synthetic-data/other-user/user/files/_cl_playlists.json','synthetic-data/test-user/extensions/PerchanceBridge/index.js',
        'plugins/perchance-bridge/index.js'
    )) {
        $path = Join-Path $root $file
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
        [IO.File]::WriteAllText($path, '// Artificial file ' + [guid]::NewGuid().ToString('N'))
        $sentinels[$path] = (Get-FileHash -LiteralPath $path).Hash
    }
    [IO.File]::WriteAllText((Join-Path $root 'package.json'), '{"name":"sillytavern","version":"1.19.1"}')
    if ($Baseline) {
        if ($Baseline -eq '7.9.1-RC2') {
            Copy-Item -LiteralPath (Join-Path $previousBundle 'payload/extension') -Destination $extension -Recurse
            Copy-Item -LiteralPath (Join-Path $previousBundle 'payload/helper') -Destination $helper -Recurse
        } elseif ($Baseline -eq '7.11.1') {
            Copy-Item -LiteralPath (Join-Path $performanceBundle 'payload/extension') -Destination $extension -Recurse
            Copy-Item -LiteralPath (Join-Path $performanceBundle 'payload/helper') -Destination $helper -Recurse
        } elseif ($Baseline -eq '7.10.0') {
            Copy-Item -LiteralPath (Join-Path $localizationBundle 'payload/extension') -Destination $extension -Recurse
            Copy-Item -LiteralPath (Join-Path $localizationBundle 'payload/helper') -Destination $helper -Recurse
        } else {
            $archive = Join-Path $root 'previous.tar'
            git -C $repo archive --format=tar "--output=$archive" $Baseline -- app modules extras/cl-helper index.js manifest.json
            if ($LASTEXITCODE -ne 0) { throw 'Historical Git archive failed' }
            [void][IO.Directory]::CreateDirectory($extension)
            tar.exe -xf $archive -C $extension
            if ($LASTEXITCODE -ne 0) { throw 'Historical archive extraction failed' }
            Copy-Item -LiteralPath (Join-Path $extension 'extras/cl-helper') -Destination $helper -Recurse
        }
        [void][IO.Directory]::CreateDirectory((Join-Path $extension '.git'))
        [IO.File]::WriteAllText((Join-Path $extension '.git/local-sentinel'), 'Artificial Git metadata')
        [IO.File]::WriteAllText((Join-Path $helper 'local-edit.js'), '// Artificial local plugin file')
    }
    return [pscustomobject]@{ Root = $root; Extension = $extension; Helper = $helper; Sentinels = $sentinels }
}
function Get-TestTree([string]$Directory) {
    return (@(Get-ChildItem -LiteralPath $Directory -Recurse -Force -File | Sort-Object FullName | ForEach-Object {
        $_.FullName.Substring($Directory.Length) + ' ' + (Get-FileHash -LiteralPath $_.FullName).Hash
    }) -join [char]10)
}
function Assert-Sentinels($Fixture) {
    foreach ($path in $Fixture.Sentinels.Keys) {
        Assert-Test ((Get-FileHash -LiteralPath $path).Hash -eq $Fixture.Sentinels[$path]) ('Changed sentinel ' + [IO.Path]::GetFileName($path))
    }
}
function Get-Tx([object[]]$Result) {
    $receipt = @($Result | Where-Object { $_ -is [pscustomobject] -and $_.PSObject.Properties['TransactionId'] })
    Assert-Test ($receipt.Count -eq 1) 'Expected exactly one transaction receipt'
    return $receipt[0].TransactionId
}

$install = Join-Path $bundle 'Install.ps1'
$update = Join-Path $bundle 'Update.ps1'
$rollback = Join-Path $bundle 'Rollback.ps1'
$verify = Join-Path $bundle 'Verify.ps1'
$pair = & $verify
Assert-Test ($pair.Extension -eq [version]'7.11.2' -and $pair.Helper -eq [version]'1.12.10') 'Wrong pair'
$clean = New-Fixture 'clean'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
$cleanArgs = @{ StRoot = $clean.Root; ExtensionPath = $clean.Extension; Port = $port }
try { Assert-Throws { & $install @cleanArgs -Stopped } 'still has a listener' } finally { $listener.Stop() }
Assert-Throws { & $install @cleanArgs } 'Stop the target'
& $install @cleanArgs -WhatIf | Out-Null
$state = Join-Path $clean.Root '.character-library-release'
Assert-Test (!(Test-Path -LiteralPath $state)) 'Preview wrote transaction state'
$cleanId = Get-Tx @(& $install @cleanArgs -Stopped)
& $verify -StRoot $clean.Root -ExtensionPath $clean.Extension | Out-Null
$lock = [IO.File]::Open((Join-Path $state 'lock'), 'Open', 'ReadWrite', 'None')
try { Assert-Throws { & $rollback @cleanArgs -TransactionId $cleanId -Stopped } 'deployment lock' } finally { $lock.Dispose() }
& $rollback @cleanArgs -TransactionId $cleanId -WhatIf | Out-Null
& $verify -StRoot $clean.Root -ExtensionPath $clean.Extension | Out-Null
& $rollback @cleanArgs -TransactionId $cleanId -Stopped | Out-Null
Assert-Test (!(Test-Path -LiteralPath $clean.Extension) -and !(Test-Path -LiteralPath $clean.Helper)) 'Clean rollback left active code'
Assert-Sentinels $clean
Write-Output 'PASS clean install, stop check, port guard, lock, preview, installed SHA-256 and clean rollback'

foreach ($baseline in @('0be748d','51d3a95','7.9.1-RC2','7.10.0','7.11.1')) {
    $fixture = New-Fixture "update-$baseline" $baseline
    $oldExtension = Get-TestTree $fixture.Extension
    $oldHelper = Get-TestTree $fixture.Helper
    $target = @{ StRoot = $fixture.Root; ExtensionPath = $fixture.Extension; Port = $port }
    & $update @target -WhatIf | Out-Null
    Assert-Test ((Get-TestTree $fixture.Extension) -eq $oldExtension) 'Update preview changed code'
    $id = Get-Tx @(& $update @target -Stopped)
    & $verify -StRoot $fixture.Root -ExtensionPath $fixture.Extension | Out-Null
    Assert-Sentinels $fixture
    $second = @(& $update @target -Stopped)
    Assert-Test ($second.Count -eq 1 -and $second[0] -match 'Already installed') 'Repeat update changed active packages'
    & $rollback @target -TransactionId $id -Stopped | Out-Null
    & $rollback @target -TransactionId $id -Stopped | Out-Null
    Assert-Test ((Get-TestTree $fixture.Extension) -eq $oldExtension -and (Get-TestTree $fixture.Helper) -eq $oldHelper) 'Historical code differs'
    Assert-Sentinels $fixture
    Write-Output "PASS $baseline update, repeated no-op, byte-exact rollback, two profiles and neighboring package sentinels"
}

$failure = New-Fixture 'failure' '51d3a95'
$oldExtension = Get-TestTree $failure.Extension
$oldHelper = Get-TestTree $failure.Helper
$target = @{ StRoot = $failure.Root; ExtensionPath = $failure.Extension; Port = $port }
$inject = Join-Path $evidence 'Inject-SwapFailure.ps1'
$source = @'
param([string]$Bundle,[string]$StRoot,[string]$ExtensionPath,[int]$Port,[string]$Fault)
. (Join-Path $Bundle 'Common.ps1')
$originalMove = (Get-Command Move-ClDirectory).ScriptBlock
function Move-ClDirectory([string]$Source,[string]$Destination) {
    if ([IO.Path]::GetFileName($Source) -eq 'stage' -and [IO.Path]::GetFileName($Destination) -eq 'cl-helper') {
        if ($Fault -eq 'interrupt') { exit 89 }
        throw 'Injected error during helper stage swap'
    }
    & $originalMove $Source $Destination
}
Invoke-ClDeployment -Mode Update -StRoot $StRoot -ExtensionPath $ExtensionPath -Port $Port -NodeExecutable node.exe -Stopped
'@
[IO.File]::WriteAllText($inject, $source, [Text.UTF8Encoding]::new($false))
Assert-Throws { & $inject -Bundle $bundle @target -Fault 'throw' } 'Previous component state restored'
Assert-Test ((Get-TestTree $failure.Extension) -eq $oldExtension -and (Get-TestTree $failure.Helper) -eq $oldHelper) 'Automatic recovery changed prior bytes'
Assert-Sentinels $failure
Write-Output 'PASS second swap failure and automatic recovery'

$engine = (Get-Process -Id $PID).Path
& $engine -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $inject -Bundle $bundle -StRoot $failure.Root -ExtensionPath $failure.Extension -Port $port -Fault interrupt
Assert-Test ($LASTEXITCODE -eq 89) 'Expected injected process exit'
Assert-Test (!(Test-Path -LiteralPath $failure.Helper)) 'Expected interrupted helper gap'
Assert-Throws { & $update @target -WhatIf } 'Recover unfinished transaction'
$pending = @(Get-ChildItem -LiteralPath (Join-Path $failure.Root '.character-library-release') -Directory |
    Where-Object { !(Test-Path -LiteralPath (Join-Path $_.FullName 'reverted')) })
Assert-Test ($pending.Count -eq 1) 'Expected one pending transaction'
& $rollback @target -TransactionId $pending[0].Name -WhatIf | Out-Null
Assert-Test (!(Test-Path -LiteralPath $failure.Helper)) 'Rollback preview changed code'
& $rollback @target -TransactionId $pending[0].Name -Stopped | Out-Null
Assert-Test ((Get-TestTree $failure.Extension) -eq $oldExtension -and (Get-TestTree $failure.Helper) -eq $oldHelper) 'Interruption recovery changed prior bytes'
Assert-Sentinels $failure
Write-Output 'PASS process interruption, new Update blocked, preview and explicit recovery'

$junction = New-Fixture 'junction'
$outside = Join-Path $evidence 'junction-destination'
[void][IO.Directory]::CreateDirectory($outside)
New-Item -ItemType Junction -Path $junction.Extension -Target $outside | Out-Null
Assert-Throws { & $install -StRoot $junction.Root -ExtensionPath $junction.Extension -Port $port -WhatIf } 'junction'
Assert-Test (@(Get-ChildItem -LiteralPath $outside -Force).Count -eq 0) 'Junction destination changed'
Write-Output 'PASS junction refused'

$tamperedFile = Join-Path $bundle 'payload/helper/index.js'
$originalBytes = [IO.File]::ReadAllBytes($tamperedFile)
try {
    [IO.File]::AppendAllText($tamperedFile, '// artificial tampering')
    Assert-Throws { & $install @cleanArgs -WhatIf } 'missing from SHA256SUMS or changed'
    Assert-Test (!(Test-Path -LiteralPath $clean.Extension)) 'Modified payload was deployed'
} finally {
    [IO.File]::WriteAllBytes($tamperedFile, $originalBytes)
}
& $verify | Out-Null
Write-Output 'PASS modified payload refused and original extraction verified'
