# Local release process / Локальный выпуск

RC2 starts at 26c954ca04ccc69e2e365666ce01ef7b9c2fad9f. Build.ps1 reads ZIP inputs via git archive, verifies their digests and generates SHA256SUMS and a detached ZIP checksum. The build pins the component files to reviewed source commit 81eeb23300bd0fe3be0bee975cf55a9f7becd655 and records the input commit in BUILD-COMMIT. Review any subsequent product fix as a new candidate.

## Branches / Ветки

- main holds accepted stable source and version tags.
- dev integrates reviewed changes for the next release.
- preview identifies one exact prerelease revision after acceptance.
- codex/* holds isolated implementation, audit and release candidates.

For a follow-up, reproduce a sanitized bug report at the affected revision, fix it in a new codex branch, repeat the targeted regression and candidate checks, then build fresh artifacts and notes. Move shared branches, tag, publish or deploy only after approval. При выпуске исправления сначала воспроизведите баг, внесите минимальную правку в отдельной ветке, повторите проверки и подготовьте новые артефакты. Продвижение общих веток и публикация требуют отдельного согласования.

## Build and verify / Сборка и проверка

From the isolated fork, use the exact original archive commit to reproduce this artifact.

~~~powershell
New-Item -ItemType Directory -Force release/out,rc2-evidence | Out-Null
.\release\Build.ps1 -Commit f112a4c71752a0c189fef07a3392cde00bdf67bb -Destination (Join-Path $PWD 'release/out/CharacterLibrary-7.9.1-RC2.zip')
.\release\Test-Deployment.ps1 -Zip (Join-Path $PWD 'release/out/CharacterLibrary-7.9.1-RC2.zip') -EvidenceRoot (Join-Path $PWD 'rc2-evidence/deployment-final')
~~~

Build once more under a different filename and compare the ZIP hashes. Test-Deployment uses disposable synthetic host fixtures. It intentionally modifies its private extraction to exercise checksum refusal.

For a GitHub draft use the reviewed release commit and bilingual release notes. Attach the ZIP and detached SHA-256. Review inherited provider client constants flagged by the scanner before sharing the history. Keep test fixtures, local logs and transaction backups outside the release. See the bilingual checklist for bug reports and personal acceptance.
