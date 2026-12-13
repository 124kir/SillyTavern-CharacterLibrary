#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$StRoot,
    [Parameter(Mandatory)][string]$ExtensionPath,
    [ValidateRange(1,65535)][int]$Port = 8000,
    [string]$NodeExecutable = 'node.exe',
    [string]$Repository,
    [ValidatePattern('^[0-9a-f]{40}$')][string]$Commit,
    [switch]$Stopped
)
. "$PSScriptRoot/Common.ps1"
if ($WhatIfPreference -or $PSCmdlet.ShouldProcess($StRoot, 'Deploy Character Library and cl-helper')) {
    $deployment = @{ Mode = 'Install'; StRoot = $StRoot; ExtensionPath = $ExtensionPath; Port = $Port
        NodeExecutable = $NodeExecutable; Preview = [bool]$WhatIfPreference; Stopped = $Stopped }
    Invoke-ClWithPackage -Repository $Repository -Commit $Commit -Operation {
        param($package)
        Invoke-ClDeployment @deployment -Package $package
    }
}
