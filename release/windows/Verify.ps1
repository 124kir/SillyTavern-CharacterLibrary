#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$StRoot,
    [string]$ExtensionPath
)
. "$PSScriptRoot/Common.ps1"
if ([bool]$StRoot -ne [bool]$ExtensionPath) { throw "Pass StRoot and ExtensionPath together" }
$package = Read-ClPackage
if ($StRoot) {
    $target = Get-ClTarget $StRoot $ExtensionPath $package
    Assert-ClNoPending $target
    Assert-ClInstalled $target $package
}
[pscustomobject]@{
    BuildCommit = $package.BuildCommit
    SourceCommit = $package.Metadata.sourceCommit
    Extension = $package.ExtensionVersion
    Helper = $package.HelperVersion
    InstalledFilesVerified = [bool]$StRoot
}
