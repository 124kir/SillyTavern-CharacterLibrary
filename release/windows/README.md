# Character Library 7.15.3

[English](#english) · [Русский](#русский) · [Personal acceptance](PERSONAL_ACCEPTANCE.md) · [Release notes](RELEASE_NOTES.md)

## English

Start the pilot on a separate SillyTavern copy with a separate data root, port, and browser profile. Use the existing install or update flow below and retain the transaction ID. First try Normal Search, recommendations and collections without Ollama. Then optionally index with local EmbeddingGemma and test a Cleanup Trash move and restore on a synthetic card. Keep the data and code backups until the pilot is complete.

Install and update both components using this package. The SillyTavern Git updater updates the extension checkout alone and follows its configured origin. The public preview is distributed separately.

This Windows package contains Character Library 7.15.3 and cl-helper 1.12.21. The exact source and build revisions appear in the Verify output. Use SillyTavern 1.19.1, Node.js 22.15.0 or newer and PowerShell 5.1 or 7. For a fresh host, initialize the selected profile in SillyTavern once and create its extensions directory before deploying. The selected component directories must be conventional copied directories on local NTFS or ReFS. A separate local data drive is supported. Custom junction and symbolic-link deployments require their own link-aware procedure.

1. Verify the ZIP SHA-256 against the release value before extracting into a new directory outside the SillyTavern root and the selected profile. Set the working directory to the extracted bundle. Run '.\Verify.ps1' to check all extracted files and see the exact archive commit.
2. Make and verify a separate local backup of the SillyTavern data root, including custom locations and separately stored media. Stop the target SillyTavern process, close its browser tabs and identify the exact installed extension path and configured TCP port. The helper lives under the selected server's 'plugins\cl-helper' and is shared by its profiles. The scripts check the host and component identities, the Node version used for deployment, and the specified port before writes. They rely on the operator to supply the right port and keep the host stopped.
3. Preview via '-WhatIf'. Use 'Install.ps1' only when both components are absent in the intended locations. Use 'Update.ps1' for an existing extension with an old or missing helper. A byte-identical update is a no-op. Replacing custom edits or an existing Git checkout preserves the entire previous component directory in the transaction backup. A newer installed component is refused.
4. Keep the displayed transaction ID and retain the extracted bundle. Run the installed-file verification. Start SillyTavern. Ensure server plugins are enabled through your existing configuration procedure and verify cl-helper 1.12.21 via Character Library's Settings → Info. Reload the extension and follow the personal acceptance checklist.

Replace the example paths and port below with your own. Run from the extracted bundle.

~~~powershell
$st = Read-Host 'SillyTavern root'
$ext = Read-Host 'Full active extension path'
$port = [int](Read-Host 'TCP port')
.\Verify.ps1
.\Install.ps1 -StRoot $st -ExtensionPath $ext -Port $port -WhatIf
.\Install.ps1 -StRoot $st -ExtensionPath $ext -Port $port -Stopped
.\Update.ps1 -StRoot $st -ExtensionPath $ext -Port $port -WhatIf
.\Update.ps1 -StRoot $st -ExtensionPath $ext -Port $port -Stopped
.\Verify.ps1 -StRoot $st -ExtensionPath $ext
.\Rollback.ps1 -StRoot $st -ExtensionPath $ext -Port $port -TransactionId '<32-character ID>' -WhatIf
.\Rollback.ps1 -StRoot $st -ExtensionPath $ext -Port $port -TransactionId '<32-character ID>' -Stopped
~~~

Use '-NodeExecutable' on Install or Update when the target uses a different Node executable from the one on PATH. Keep the bundle folder dedicated to the verified archive contents.

Package rollback restores only the previous component directories. For a clean install it moves both installed packages out of the active directories. A failed swap attempts to restore both packages automatically. If recovery remains pending after an error or process interruption, keep SillyTavern stopped and use Rollback with the printed ID. If the ID was lost, inspect the target host's '.character-library-release' directory for the transaction's 'plan.json'. Previous and moved-aside component files remain in the transaction directories. Preserve all profile files, including new collections, bookmarks and duplicate review state. If data recovery is ever needed, preserve newer edits before using the separate data backup.

## Русский

Начните пилот на отдельной копии SillyTavern с отдельным корнем данных, TCP-портом и профилем браузера. Используйте команды установки или обновления ниже, сохраните ID транзакции. Сначала проверьте обычный поиск, рекомендации и коллекции без Ollama. Затем можно включить локальную EmbeddingGemma и проверить перенос в корзину и восстановление на синтетической карточке. Храните резервные копии кода и профиля до окончания пилота.

Устанавливайте и обновляйте оба компонента этим комплектом. Штатный Git-обновитель SillyTavern следует за origin текущего клона и обновляет только расширение. Публичная редакция preview распространяется отдельно.

ZIP содержит Character Library 7.15.3 и cl-helper 1.12.21. Точные коммиты исходников и сборки выводит Verify. Используйте SillyTavern 1.19.1, Node.js от 22.15.0 и PowerShell 5.1 или 7. При чистой установке один раз откройте нужный профиль SillyTavern для инициализации и создайте его каталог extensions. Поддерживаются обычные каталоги компонентов на локальных NTFS и ReFS, в том числе при отдельном диске данных. Для junction и символических ссылок нужна отдельная процедура с учётом предоставленного расположения исходников.

1. Сверьте SHA-256 ZIP с указанным в релизе. Распакуйте его в новую папку вне каталога SillyTavern и выбранного профиля. Откройте PowerShell в папке пакета и запустите '.\Verify.ps1'. Скрипт проверит файлы и покажет точный коммит ZIP.
2. Создайте отдельную проверенную локальную резервную копию корня данных SillyTavern, включая нестандартные размещения и отдельно хранящиеся медиа. Закройте вкладки Character Library и остановите нужный процесс SillyTavern. Уточните активный путь расширения и TCP-порт. Helper устанавливается в 'plugins\cl-helper' и используется всеми профилями выбранного сервера. Скрипты проверяют версии и указанный порт. Укажите фактический порт и держите SillyTavern остановленным во время изменений.
3. Подставьте свои значения в команды выше и посмотрите план через '-WhatIf'. Для чистой установки используйте Install, когда обе папки компонентов отсутствуют. Для существующего расширения используйте Update. Старый либо отсутствующий helper будет заменён комплектным. При байтовом совпадении повторное обновление завершается без замены. Если стоял Git-клон или были локальные изменения, прежний каталог целиком сохраняется в резервной копии транзакции. При более новом компоненте скрипт прекращает работу.
4. Сохраните выведенный TransactionId и распакованный комплект. Проверьте установленные файлы командой Verify. Запустите SillyTavern с включёнными серверными плагинами и проверьте cl-helper 1.12.21 в настройках Character Library → Info. Обновите страницу и пройдите чек-лист личной приёмки.

При нестандартном размещении Node укажите '-NodeExecutable' в Install или Update. Храните распакованный комплект в отдельной папке с содержимым ZIP.

Откат возвращает прежние папки компонентов. После чистой установки он переносит обе новые папки за пределы активных каталогов. При частичном отказе установщик пытается восстановить оба компонента. Если восстановление прервалось, оставьте SillyTavern остановленным и запустите Rollback с идентификатором транзакции. Если идентификатор потерян, его можно найти в 'plan.json' внутри '.character-library-release' выбранного сервера. Старые и отложенные папки кода остаются в папках транзакции. Храните файлы профиля, в том числе новые коллекции, закладки и решения по дублям. Для отдельного восстановления данных сначала сохраните изменения, сделанные после резервного копирования.
