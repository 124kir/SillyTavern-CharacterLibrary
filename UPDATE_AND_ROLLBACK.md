# Install, update and roll back / Установка, обновление и откат

## English

Use **Character Library 7.11.1 and cl-helper 1.12.10 from the same Windows ZIP**. Supported by the tested package procedure on SillyTavern 1.19.1, Node.js 22.15.0 or later and PowerShell 5.1 or 7. The package targets ordinary directories on local NTFS or ReFS. Symbolic links and junctions require a separate link-aware deployment.

1. Obtain the ZIP and its SHA-256 from the [fork’s releases](https://github.com/124kir/SillyTavern-CharacterLibrary/releases). Check the ZIP with `Get-FileHash -Algorithm SHA256`, extract outside your SillyTavern instance and run `.\Verify.ps1`.
2. Back up the target data and record the currently installed versions. Stop that instance and use the exact extension directory and configured port. Run `Install.ps1` for a fresh pair or `Update.ps1` for an existing extension, first with `-WhatIf`, then with `-Stopped`. Use the examples in the [package instructions](release/windows/README.md).
3. Record the transaction ID. Verify the installed files, start SillyTavern and check cl-helper 1.12.10 in Character Library **Settings → Info**. Roll back both components with `Rollback.ps1` and the saved transaction ID if needed.

SillyTavern Git updates follow the installed checkout’s origin and current branch. The Git path updates only the extension. An upstream checkout will continue following upstream, and a ZIP installation is a copied directory. Use the paired package for this preview and keep a single active installation. Update Git-installed copies through the same paired procedure if you want to move them to this preview. The helper serves all profiles of the chosen host.

## Русский

Используйте **Character Library 7.11.1 и cl-helper 1.12.10 из одного Windows ZIP**. Сценарий пакета проверен для SillyTavern 1.19.1. Нужны Node.js от 22.15.0 и PowerShell 5.1 или 7. Поддерживаются обычные каталоги на локальных NTFS или ReFS. Для символических ссылок и junction нужна отдельная процедура.

1. Возьмите ZIP и SHA-256 в [релизах форка](https://github.com/124kir/SillyTavern-CharacterLibrary/releases). Сверьте хэш через `Get-FileHash -Algorithm SHA256`, распакуйте архив вне SillyTavern и выполните `.\Verify.ps1`.
2. Создайте резервную копию данных и запишите текущие версии. Остановите нужный экземпляр SillyTavern. Укажите точный путь расширения и порт. Для чистой установки запустите `Install.ps1`, для установленного расширения — `Update.ps1`. Сначала проверьте план с `-WhatIf`, затем выполните команду с `-Stopped`. Примеры есть в [инструкции комплекта](release/windows/README.md).
3. Сохраните TransactionId. Проверьте установленные файлы, запустите SillyTavern и проверьте cl-helper 1.12.10 в **Настройки → Информация**. При необходимости оба компонента возвращает `Rollback.ps1` с сохранённым TransactionId.

Штатное Git-обновление SillyTavern следует за origin и текущей веткой установленного клона и заменяет только расширение. Клон оригинала продолжит брать обновления из оригинала. Для этого предварительного выпуска используйте парный ZIP и оставляйте одну активную установку. Переход с Git-установки выполняйте через тот же парный пакет. Helper используется всеми профилями выбранного сервера.
