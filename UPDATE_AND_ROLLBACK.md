# Install, update and roll back / Установка, обновление и откат

Character Library **7.15.3** + **cl-helper 1.12.21** · SillyTavern 1.19.1 · Node.js ≥22.15.0. Pin the reviewed local main commit for both components. Keep the transaction ID and the original commit for rollback. The preview channel has separate restrictions.

## English

The direct Windows procedure uses a full Git commit hash to install Character Library and cl-helper as a pair. It was checked on SillyTavern 1.19.1, Node.js 22.15.0 or newer, and PowerShell 5.1 or 7. Component directories must be ordinary directories on local NTFS or ReFS. [Commands for direct deployment](release/README.md)

1. Record the installed component versions, the active profile’s extension path, and the host port. Make a separate local backup of your SillyTavern data.
2. Run `Update.ps1 -WhatIf` with the reviewed repository and full commit. For a fresh installation use `Install.ps1 -WhatIf`. Review the plan before stopping that instance and using `-Stopped`.
3. Save the transaction ID. Run `Verify.ps1` to check installed files, then start SillyTavern and verify the cl-helper version in **Settings → Info**. Use `Rollback.ps1` with the same commit and transaction ID to restore the previous pair.

SillyTavern’s Git update button follows the installed checkout and updates the extension only. The helper is installed separately and serves every profile on the chosen host. [Instructions for earlier package editions](release/windows/README.md)

## Русский

Прямое обновление Windows использует полный хеш Git-коммита для установки Character Library и cl-helper из одной ревизии. Процедура проверена на SillyTavern 1.19.1 с Node.js от 22.15.0 и PowerShell 5.1 или 7. Для компонентов нужны обычные каталоги на локальных NTFS или ReFS. [Команды прямого развёртывания](release/README.md)

1. Запишите установленные версии, путь расширения активного профиля и порт сервера. Создайте отдельную локальную резервную копию данных SillyTavern.
2. Запустите `Update.ps1 -WhatIf` и передайте проверенный репозиторий с полным хешем коммита. Для чистой установки используйте `Install.ps1 -WhatIf`. Сверьте план, остановите выбранный сервер и повторите команду с `-Stopped`.
3. Сохраните идентификатор транзакции. Проверьте файлы через `Verify.ps1`, запустите SillyTavern и сверьте версию cl-helper в **Настройки → Информация**. Для возврата прежней пары используйте `Rollback.ps1` с тем же коммитом и идентификатором транзакции.

Штатная кнопка Git-обновления SillyTavern следует за установленным клоном и заменяет клиент расширения. Helper устанавливается отдельно и используется всеми профилями выбранного сервера. [Инструкция для прежних комплектов](release/windows/README.md)
