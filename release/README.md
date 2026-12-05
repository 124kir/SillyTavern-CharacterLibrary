# Direct Windows deployment / Прямое развёртывание Windows

Character Library 7.12 uses a full Git commit hash as the source for the extension and cl-helper. Use the reviewed checkout, SillyTavern 1.19.1, and Node.js 22.15.0 or newer. The selected extension and server plugin directories must be ordinary directories on local NTFS or ReFS.

```powershell
$target = @{ StRoot = 'C:\Synthetic-ST'; ExtensionPath = 'C:\Synthetic-ST\data\default-user\extensions\CharacterLibrary'; Port = 8000; Commit = (git rev-parse HEAD) }
.\release\windows\Update.ps1 @target -WhatIf
.\release\windows\Update.ps1 @target -Stopped
.\release\windows\Verify.ps1 -StRoot $target.StRoot -ExtensionPath $target.ExtensionPath -Commit $target.Commit
.\release\windows\Rollback.ps1 @target -TransactionId '<saved transaction ID>' -WhatIf
```

Check the preview, then stop the selected ST before running the update. Keep the transaction ID. For an actual rollback, use `-Stopped` with that ID and the same commit. For a fresh installation, use `Install.ps1`. The update verifies the committed Git blobs, stages the pair, checks installed SHA-256 hashes, and restores the previous pair if the swap fails.

Для 7.12 укажите полный хеш проверенного коммита. Проверьте перечень изменений через `-WhatIf`, остановите выбранный ST, выполните обновление и сохраните TransactionId. `Verify.ps1` сверяет установленные файлы с коммитом. Для отката используйте тот же коммит и TransactionId. Предыдущие каталоги компонентов сохраняются до отката или отдельной уборки.

## Legacy Windows package build / Сборка прежнего комплекта Windows

Build.ps1 reads an explicit Git commit using git archive and compares every staged file with the committed blob. BUILD-COMMIT and release.json identify that same revision. The package contains the client, the corresponding cl-helper and the Windows deployment scripts. The build writes a file manifest and a separate SHA-256 for the ZIP.

From the checkout of the reviewed branch, build into an existing output directory with a fresh ZIP name.

~~~powershell
$commit = git rev-parse HEAD
$zip = Join-Path (Resolve-Path 'release/out').Path 'CharacterLibrary-7.11.1.zip'
.\release\Build.ps1 -Commit $commit -Destination $zip
~~~

Build.ps1 собирает комплект из явно указанного коммита и сверяет каждый файл со своим Git-объектом. В BUILD-COMMIT и release.json записывается одна и та же ревизия. Для сборки используйте проверенную ветку, существующую выходную папку и новое имя ZIP.

[Windows package instructions / Инструкция комплекта](windows/README.md)
