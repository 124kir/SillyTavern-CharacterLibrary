# Character Library 7.5.0 RC1 on Windows

Duplicate Manager in 7.9 uses bundled cl-helper 1.12.8 for batch decisions, rule settings and quarantine membership. Its profile file is `user/files/_cl_duplicate_review.json`. Keep that file when rolling back the extension or helper to preserve review, undo and quarantine state for a later return to 7.9.

Smart Import in 7.7 uses bundled cl-helper 1.12.7. Update the helper package and restart ST to enable verified linking and the local GPT-2 count. Existing embedded links remain readable by 7.6. The protected provider routes retain the 1.12.6 floor.

**Scope.** The tested host is SillyTavern 1.19.1. The package uses the bundled cl-helper 1.12.6 with Node.js 22.15.0 or newer as declared by the plugin. RC1 is currently for isolated validation. Use a reviewed local source tree or a release archive after approval. The extension and helper are separate packages.

## Install or update

1. Start a fresh synthetic ST once to initialize its profile folders if this is a clean validation install. Close Character Library in all tabs and stop the intended SillyTavern instance. Record the current ST, extension and helper versions.
2. Make a verified backup of the target profile/data root, including any custom locations or separately stored galleries. Keep a protected copy outside the ST directory. Preserve the existing extension directory, its .git directory or local edits, and the helper directory. For a linked installation, resolve and back up the real sources and preserve the original link.
3. In PowerShell set the real paths below. The extension path must be the active extension directory in the selected ST profile. The source path must contain the reviewed 7.5.0 manifest and cl-helper 1.12.6. Keep this session for the rollback variables.

```powershell
$ErrorActionPreference = 'Stop'
$StRoot = (Resolve-Path -LiteralPath (Read-Host 'SillyTavern directory')).Path
$ReleaseSource = (Resolve-Path -LiteralPath (Read-Host 'Reviewed release source directory')).Path
$ExtensionDirectory = [IO.Path]::GetFullPath((Read-Host 'Full active extension directory path'))
$ExtensionsParent = (Resolve-Path -LiteralPath (Split-Path -Parent $ExtensionDirectory)).Path
if (-not (Test-Path -LiteralPath (Join-Path $StRoot 'server.js') -PathType Leaf)) { throw 'Select a SillyTavern root' }
if ($ReleaseSource -eq $ExtensionDirectory) { throw 'Use a separate reviewed source tree' }
$PluginsDirectory = Join-Path $StRoot 'plugins'
if (-not (Test-Path -LiteralPath $PluginsDirectory)) { New-Item -ItemType Directory -Path $PluginsDirectory | Out-Null }
$HelperDirectory = Join-Path (Resolve-Path -LiteralPath $PluginsDirectory).Path 'cl-helper'
$SourceHelper = Join-Path $ReleaseSource 'extras/cl-helper'
if ((Get-Content -LiteralPath (Join-Path $ReleaseSource 'manifest.json') -Raw | ConvertFrom-Json).version -ne '7.5.0') { throw 'Unexpected extension version' }
if ((Get-Content -LiteralPath (Join-Path $SourceHelper 'package.json') -Raw | ConvertFrom-Json).version -ne '1.12.6') { throw 'Unexpected helper version' }
if ([IO.Path]::GetFileName($ExtensionsParent) -ne 'extensions') { throw 'Select a profile extension directory under extensions' }
if ((Test-Path -LiteralPath $ExtensionDirectory) -and -not (Test-Path -LiteralPath (Join-Path $ExtensionDirectory 'manifest.json') -PathType Leaf)) { throw 'Existing extension directory has no manifest' }
$Stamp = [Guid]::NewGuid().ToString('N')
$ExtensionBackup = Join-Path (Split-Path -Parent $ExtensionsParent) "cl-package-$Stamp"
$HelperBackup = Join-Path $StRoot "cl-helper-package-$Stamp"
New-Item -ItemType Directory -Path $ExtensionBackup, $HelperBackup | Out-Null
$NewExtension = (New-Item -ItemType Directory -Path (Join-Path $ExtensionBackup 'staged')).FullName
$NewHelper = (New-Item -ItemType Directory -Path (Join-Path $HelperBackup 'staged')).FullName
$ExtensionFiles = @('app','modules','extras','index.js','manifest.json','LICENSE')
foreach ($Name in $ExtensionFiles) { Copy-Item -LiteralPath (Join-Path $ReleaseSource $Name) -Destination $NewExtension -Recurse }
Get-ChildItem -LiteralPath $ReleaseSource -Filter '*.md' -File | Copy-Item -Destination $NewExtension
foreach ($Name in @('index.js','package.json')) { Copy-Item -LiteralPath (Join-Path $SourceHelper $Name) -Destination $NewHelper }
$PreviousExtension = Join-Path $ExtensionBackup 'previous'
$PreviousHelper = Join-Path $HelperBackup 'previous'
```

4. Check that the backup and staged paths are outside the active package directories and on the same volumes. The following moves apply to conventional copied directories. With a junction or symlink, use its real paths and your existing link-management procedure. If either move fails, leave ST stopped and restore any already-moved directory from its recorded backup path.

```powershell
if (Test-Path -LiteralPath $ExtensionDirectory) { Move-Item -LiteralPath $ExtensionDirectory -Destination $PreviousExtension }
Move-Item -LiteralPath $NewExtension -Destination $ExtensionDirectory
if (Test-Path -LiteralPath $HelperDirectory) { Move-Item -LiteralPath $HelperDirectory -Destination $PreviousHelper }
Move-Item -LiteralPath $NewHelper -Destination $HelperDirectory
$ExpectedHelperHash = (Get-FileHash -LiteralPath (Join-Path $SourceHelper 'index.js') -Algorithm SHA256).Hash
if ((Get-FileHash -LiteralPath (Join-Path $HelperDirectory 'index.js') -Algorithm SHA256).Hash -ne $ExpectedHelperHash) { throw 'Helper package differs from reviewed source' }
```

5. For a clean helper installation, enable server plugins in the intended ST instance using its documented `enableServerPlugins: true` setting. Restart ST and verify **Settings → Info** shows cl-helper 1.12.6. Verify the running package's `index.js` against the reviewed bundle using the checksum above. Reload Character Library and check the existing card, playlist, preset, collection, bookmark and version views.
6. With an extension-only update, a helper below 1.12.4 cannot write collections or bookmarks. The hardened account and auxiliary proxy routes require 1.12.6. The anonymous Discovery transport retains its 1.12.5 floor. Direct anonymous browsing can depend on CORS. Replace the helper from the reviewed package and restart for the full tested scope.

## Package-only rollback

Stop the same ST instance and reopen the PowerShell session with the recorded variables if necessary. Confirm the backup package paths from the update. Move the candidate directories aside and restore the prior packages. A fresh installation with no prior package simply has its new package moved out of the active directory.

```powershell
if (Test-Path -LiteralPath $ExtensionDirectory) { Move-Item -LiteralPath $ExtensionDirectory -Destination (Join-Path $ExtensionBackup 'candidate') }
if (Test-Path -LiteralPath $HelperDirectory) { Move-Item -LiteralPath $HelperDirectory -Destination (Join-Path $HelperBackup 'candidate') }
if (Test-Path -LiteralPath $PreviousExtension) { Move-Item -LiteralPath $PreviousExtension -Destination $ExtensionDirectory }
if (Test-Path -LiteralPath $PreviousHelper) { Move-Item -LiteralPath $PreviousHelper -Destination $HelperDirectory }
```

Restart ST, refresh the browser and confirm the prior versions and profile contents. Older releases may ignore the newer collection, bookmark and Quality exception files. Those files remain in the profile for a future upgrade. Restore a profile backup only if data recovery is actually needed and after separately preserving changes made since the backup.

## Кратко по-русски

1. Остановите нужный SillyTavern, сохраните проверенную копию его данных и запишите версии. Укажите реальные пути в PowerShell.
2. Отдельно подготовьте пакеты расширения и helper. Старые папки переместите за пределы активных директорий расширений и плагинов. При нестандартных ссылках сохраните реальные исходники и саму схему ссылок.
3. Перезапустите ST и проверьте комплектный helper 1.12.6 в **Settings → Info**. Проверьте старые данные и новые разделы.
4. Для отката остановите ST и верните прежние пакеты командами выше. Сохраните текущие данные профиля, включая созданные в новой версии файлы.
