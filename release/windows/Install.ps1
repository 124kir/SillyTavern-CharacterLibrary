#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$StRoot,
    [Parameter(Mandatory)][string]$ExtensionPath,
    [ValidateRange(1,65535)][int]$Port = 8000,
    [string]$NodeExecutable = 'node.exe',
    [switch]$Stopped
)
. "$PSScriptRoot/Common.ps1"
if ($WhatIfPreference) {
    Invoke-ClDeployment -Mode Install -StRoot $StRoot -ExtensionPath $ExtensionPath -Port $Port -NodeExecutable $NodeExecutable -Preview
} elseif ($PSCmdlet.ShouldProcess($StRoot, 'Deploy Character Library and cl-helper')) {
    Invoke-ClDeployment -Mode Install -StRoot $StRoot -ExtensionPath $ExtensionPath -Port $Port -NodeExecutable $NodeExecutable -Stopped:$Stopped
}
