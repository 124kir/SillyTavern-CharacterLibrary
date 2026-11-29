#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$StRoot,
    [Parameter(Mandatory)][string]$ExtensionPath,
    [ValidateRange(1,65535)][int]$Port = 8000,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$TransactionId,
    [switch]$Stopped
)
. "$PSScriptRoot/Common.ps1"
if ($WhatIfPreference) {
    Invoke-ClRollback -StRoot $StRoot -ExtensionPath $ExtensionPath -Port $Port -TransactionId $TransactionId -Preview
} elseif ($PSCmdlet.ShouldProcess($StRoot, 'Restore the previous Character Library components')) {
    Invoke-ClRollback -StRoot $StRoot -ExtensionPath $ExtensionPath -Port $Port -TransactionId $TransactionId -Stopped:$Stopped
}
