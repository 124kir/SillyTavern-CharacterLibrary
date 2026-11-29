# Local Windows build / Локальная сборка Windows

Build.ps1 reads the reviewed commit with git archive, compares the archived files with their Git blobs and creates SHA256SUMS and a detached ZIP checksum. The archived product files match the pinned source revision. BUILD-COMMIT records the packaging revision.

Run these commands in the isolated fork at the package commit for 7.11.0. Use a fresh output filename and a fresh evidence directory.

~~~powershell
$commit = git rev-parse HEAD
$zip = Join-Path $PWD 'release/out/CharacterLibrary-7.11.0.zip'
$evidence = Join-Path $PWD 'rc2-evidence/deployment-7.11.0'
.\release\Build.ps1 -Commit $commit -Destination $zip
.\release\Test-Deployment.ps1 -Zip $zip -EvidenceRoot $evidence
node release/Test-PackedBrowser.cjs (Join-Path $evidence 'bundle')
node release/Test-PackedBrowser.cjs (Join-Path $evidence 'update-7.10.0') --rollback
~~~

Проверка использует принятые ZIP 7.10.0 и 7.9.1 RC2 с закреплёнными контрольными суммами, а также исторические коммиты. Синтетические сценарии сверяют установленные файлы, повторное обновление, откат, защиту путей и восстановление после прерванной транзакции. Браузерная проверка запускает компонентную пару после сборки и после отката на синтетическом SillyTavern.

[Windows package instructions](windows/README.md) · [Отчёт аудита](../UI_UX_AUDIT.ru.md) · [Visual test matrix](../VISUAL_TEST_MATRIX.md)
