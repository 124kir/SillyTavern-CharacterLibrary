# Local Windows build / Локальная сборка Windows

Build.ps1 reads the reviewed commit with git archive, compares the archived files with their Git blobs and creates SHA256SUMS and a detached ZIP checksum. It pins the product bytes to the accepted source commit and writes the archive commit into BUILD-COMMIT.

Run these commands from the isolated fork at the package commit for 7.10.0. Use a fresh output filename and a fresh evidence directory.

~~~powershell
$commit = git rev-parse HEAD
$zip = Join-Path $PWD 'release/out/CharacterLibrary-7.10.0.zip'
$previous = Join-Path $PWD 'release/out/CharacterLibrary-7.9.1-RC2.zip'
$evidence = Join-Path $PWD 'rc2-evidence/deployment-7.10.0'
.\release\Build.ps1 -Commit $commit -Destination $zip
.\release\Test-Deployment.ps1 -Zip $zip -PreviousZip $previous -EvidenceRoot $evidence
node release/Test-PackedBrowser.cjs (Join-Path $evidence 'bundle')
node release/Test-PackedBrowser.cjs (Join-Path $evidence 'update-7.9.1-RC2') --rollback
~~~

Проверка использует неизменённый ZIP 7.9.1 RC2 с известной контрольной суммой и синтетические установки. Она сверяет установленные файлы, проверяет повторное обновление, откат, защиту от небезопасных путей и восстановление после прерванной транзакции. После проверки можно загрузить новую и восстановленную пары компонентов в существующем синтетическом Chromium-стенде.

[Windows package instructions](windows/README.md) · [Localization report](../LOCALIZATION_REPORT.ru.md)
