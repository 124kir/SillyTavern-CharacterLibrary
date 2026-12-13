#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$StRoot,
    [string]$ExtensionPath,
    [string]$Repository,
    [ValidatePattern('^[0-9a-f]{40}$')][string]$Commit
)
. "$PSScriptRoot/Common.ps1"
if ([bool]$StRoot -ne [bool]$ExtensionPath) { throw "Pass StRoot and ExtensionPath together" }
Invoke-ClWithPackage -Repository $Repository -Commit $Commit -Operation {
    param($package)
    if ($StRoot) {
        $target = Get-ClTarget $StRoot $ExtensionPath $package
        Assert-ClNoPending $target
        Assert-ClInstalled $target $package
    }
    [pscustomobject]@{
        ReleaseCandidate = $(if ($package.Metadata.PSObject.Properties['releaseCandidate']) { $package.Metadata.releaseCandidate })
        BuildCommit = $package.BuildCommit
        SourceCommit = $package.Metadata.sourceCommit
        SourceTree = $(if ($package.Metadata.PSObject.Properties['sourceTree']) { $package.Metadata.sourceTree })
        Extension = $package.ExtensionVersion
        Helper = $package.HelperVersion
        InstalledFilesVerified = [bool]$StRoot
    }
}
