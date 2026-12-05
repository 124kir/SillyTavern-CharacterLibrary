#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$StRoot,
    [Parameter(Mandatory)][string]$ExtensionPath,
    [ValidateRange(1,65535)][int]$Port = 8000,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$TransactionId,
    [string]$Repository,
    [ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [switch]$Stopped
)
. "$PSScriptRoot/Common.ps1"
if ($WhatIfPreference -or $PSCmdlet.ShouldProcess($StRoot, 'Restore the previous Character Library components')) {
    $rollback = @{ StRoot = $StRoot; ExtensionPath = $ExtensionPath; Port = $Port; TransactionId = $TransactionId
        Preview = [bool]$WhatIfPreference; Stopped = $Stopped }
    Invoke-ClWithPackage -Repository $Repository -Commit $Commit -Operation {
        param($package)
        Invoke-ClRollback @rollback -Package $package
    }
}
