#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$windows = Join-Path $PSScriptRoot 'windows'
$root = Join-Path ([IO.Path]::GetTempPath()) ('cl-direct-deploy-test-' + [guid]::NewGuid().ToString('N'))
$extension = Join-Path $root 'synthetic-data/test-user/extensions/CharacterLibrary'
$helper = Join-Path $root 'plugins/cl-helper'
$state = Join-Path $root '.character-library-release'
foreach ($directory in @($extension,$helper)) { [void][IO.Directory]::CreateDirectory($directory) }

$manifest = '{"display_name":"Character Library","version":"7.11.4","js":"index.js"}'
$plugin = '{"name":"cl-helper","version":"1.12.12","main":"index.js"}'
[IO.File]::WriteAllText((Join-Path $root 'package.json'), '{"name":"sillytavern","version":"1.19.1"}')
[IO.File]::WriteAllText((Join-Path $extension 'manifest.json'), $manifest)
[IO.File]::WriteAllText((Join-Path $extension 'obsolete.js'), '// obsolete fixture source')
[IO.File]::WriteAllText((Join-Path $helper 'package.json'), $plugin)
[IO.File]::WriteAllText((Join-Path $helper 'index.js'), '// previous fixture helper')
$sentinels = [ordered]@{}
foreach ($relative in @('server.js','config.yaml','synthetic-data/test-user/settings.json',
    'synthetic-data/test-user/characters/fixture.png','synthetic-data/test-user/user/files/_cl_playlists.json',
    'synthetic-data/other-user/settings.json','synthetic-data/other-user/characters/fixture.png')) {
    $file = Join-Path $root $relative
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
    [IO.File]::WriteAllText($file, 'Synthetic fixture ' + [guid]::NewGuid().ToString('N'))
    $sentinels.Add($file, (Get-FileHash -LiteralPath $file).Hash)
}

function Assert-Test([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}

function Assert-Throws([scriptblock]$Operation, [string]$Pattern) {
    try { & $Operation | Out-Null }
    catch {
        if ($_.Exception.Message -match $Pattern) { return }
        throw
    }
    throw "Expected error: $Pattern"
}

function Assert-PreviousPair {
    Assert-Test ((Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw) -ceq $manifest) 'Previous extension manifest changed'
    Assert-Test ((Get-Content -LiteralPath (Join-Path $extension 'obsolete.js') -Raw) -ceq '// obsolete fixture source') 'Previous extension file changed'
    Assert-Test ((Get-Content -LiteralPath (Join-Path $helper 'package.json') -Raw) -ceq $plugin) 'Previous helper manifest changed'
    Assert-Test ((Get-Content -LiteralPath (Join-Path $helper 'index.js') -Raw) -ceq '// previous fixture helper') 'Previous helper file changed'
    Assert-Test (@(Get-ChildItem -LiteralPath $extension -Force).Count -eq 2) 'Extra installed files remained after rollback'
}

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
$listener.Stop()
$deployment = @{ StRoot = $root; ExtensionPath = $extension; Port = $port; Repository = $repository; Commit = $Commit }
$verify = @{ StRoot = $root; ExtensionPath = $extension; Repository = $repository; Commit = $Commit }
$update = Join-Path $windows 'Update.ps1'
$rollback = Join-Path $windows 'Rollback.ps1'
$verifyScript = Join-Path $windows 'Verify.ps1'

$preview = & $update @deployment -WhatIf | Out-String
Assert-Test ($preview -match 'Extension files: [1-9]\d* added, 1 removed') 'Preview did not report added and removed files'
Assert-Test (!(Test-Path -LiteralPath $state)) 'Preview wrote target transaction state'
Assert-PreviousPair

$receipt = @(& $update @deployment -Stopped | Where-Object { $_ -is [pscustomobject] -and $_.PSObject.Properties['TransactionId'] })
Assert-Test ($receipt.Count -eq 1) 'Expected one transaction receipt'
$id = $receipt[0].TransactionId
Assert-Test (!(Test-Path -LiteralPath (Join-Path $extension 'obsolete.js'))) 'Deleted source file was retained'
$verified = & $verifyScript @verify
Assert-Test ($verified.SourceCommit -ceq $Commit -and $verified.InstalledFilesVerified) 'Installed sources were not verified'
$client = Join-Path $extension 'index.js'
$verifiedBytes = [IO.File]::ReadAllBytes($client)
[IO.File]::AppendAllText($client, "`n// overwritten fixture")
Assert-Throws { & $verifyScript @verify } 'SHA256SUMS|file missing'
[IO.File]::WriteAllBytes($client, $verifiedBytes)
& $rollback @deployment -TransactionId $id -WhatIf | Out-Null
Assert-Test (Test-Path -LiteralPath $client) 'Rollback preview changed the installation'
& $rollback @deployment -TransactionId $id -Stopped | Out-Null
Assert-PreviousPair

. (Join-Path $windows 'Common.ps1')
$moveBeforeFault = (Get-Command Move-ClDirectory).ScriptBlock
function Move-ClDirectory([string]$Source, [string]$Destination) {
    if ([IO.Path]::GetFileName($Source) -eq 'stage' -and [IO.Path]::GetFileName($Destination) -eq 'cl-helper') {
        throw 'Injected helper swap failure'
    }
    & $moveBeforeFault $Source $Destination
}
Assert-Throws {
    Invoke-ClWithPackage -Repository $repository -Commit $Commit -Operation {
        param($package)
        Invoke-ClDeployment -Mode Update -StRoot $root -ExtensionPath $extension -Port $port -NodeExecutable node.exe -Stopped -Package $package
    }
} 'Previous component state restored'
Assert-PreviousPair
foreach ($file in $sentinels.Keys) {
    Assert-Test ((Get-FileHash -LiteralPath $file).Hash -ceq $sentinels[$file]) 'A synthetic host or profile file changed'
}

Write-Output "PASS direct Git deployment, WhatIf, additions/removals, SHA-256, rollback after helper swap failure and synthetic profile preservation. Evidence: $root"