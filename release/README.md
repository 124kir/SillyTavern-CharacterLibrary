# Windows package build / Сборка комплекта Windows

Build.ps1 reads an explicit Git commit using git archive and compares every staged file with the committed blob. BUILD-COMMIT and release.json identify that same revision. The package contains the client, the corresponding cl-helper and the Windows deployment scripts. The build writes a file manifest and a separate SHA-256 for the ZIP.

From the checkout of the reviewed branch, build into an existing output directory with a fresh ZIP name.

~~~powershell
$commit = git rev-parse HEAD
$zip = Join-Path (Resolve-Path 'release/out').Path 'CharacterLibrary-7.11.0.zip'
.\release\Build.ps1 -Commit $commit -Destination $zip
~~~

Build.ps1 собирает комплект из явно указанного коммита и сверяет каждый файл со своим Git-объектом. В BUILD-COMMIT и release.json записывается одна и та же ревизия. Для сборки используйте проверенную ветку, существующую выходную папку и новое имя ZIP.

[Windows package instructions / Инструкция комплекта](windows/README.md)
