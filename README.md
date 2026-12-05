# Character Library for SillyTavern

**Organize, explore and maintain your character collection.**

[English](#english) · [Русский](#русский) · [Releases](https://github.com/124kir/SillyTavern-CharacterLibrary/releases) · [Original project](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary)

> **Development source:** Character Library **7.11.5** + cl-helper **1.12.13**. This branch is actively maintained and is not a declaration of a new public release. See the [main project page](https://github.com/124kir/SillyTavern-CharacterLibrary) for release channels.

## English

An independently maintained fork of [Sillyanonymous's Character Library](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) for managing character cards without leaving SillyTavern.

### What makes this fork different

- **Fast library browsing:** a compact, profile-scoped catalog, recoverable file cache, incremental PNG indexing and character details loaded on demand. Large PNG metadata reads are bounded; chat activity is checked separately.
- **Library Quality & Insights:** inspect local PNG metadata, identify card issues and review findings without changing the source cards.
- **Duplicate Manager:** exact PNG, parsed-card and definition matches; optional similarity candidates for manual review; batch decisions, undo and virtual quarantine.
- **My Library:** playlists, dynamic collections, saved filters and bookmarks in the active profile.
- **Smart Import & Linking:** compare available public fields and local cards, link an existing card, selectively update fields or import a separate copy.
- **Discovery and recommendations:** Universal Discovery, AI Character Finder and Card Recommender. AI requests are subject to user review and depend on available provider access.
- **Media and interface:** shared thumbnail generation, bounded cancellable cache population, improved narrow-screen layouts and keyboard navigation. English and Russian interfaces with Auto language selection.

[Desktop: Library Quality & Insights](docs/screenshots/quality-desktop-en.png) · [Mobile: Duplicate Manager](docs/screenshots/duplicates-mobile-ru.png)

Both screenshots use synthetic cards.

### Installation and updates

- For published packages, visit [GitHub Releases](https://github.com/124kir/SillyTavern-CharacterLibrary/releases). Check the version and checksum of the package you actually download.
- This development branch contains the matching extension and helper sources, plus Windows build and deployment tools. See the [7.11.5 Windows package instructions](release/windows/README.md) and [release notes](release/windows/RELEASE_NOTES.md).
- The documented Windows environment is SillyTavern 1.19.1, Node.js 22.15.0 or later and PowerShell 5.1 or 7.
- Back up your data and stop SillyTavern before replacing components. The built-in Git updater updates the extension only, not the separate server plugin at `SillyTavern/plugins/cl-helper`. Keep the client and helper compatible.
- Do not overwrite an existing installation or mix files from different release channels without a backup.

### Compatibility and limitations

Online catalogs depend on provider authorization, account access, API changes and the selected release channel. SpicyChat is experimental and disabled by default in this development edition. Some providers have limited or unverified live coverage; access restrictions must be respected. The separate public preview has more restrictive online-catalog behavior. See the [catalog compatibility matrix](CATALOG_COMPATIBILITY_MATRIX.md).

Performance and reliability improvements were tested on synthetic collections, including large libraries. This does not guarantee identical performance on every system. Real accounts, all SillyTavern versions and prolonged mixed workloads are not fully validated.

### Related project: Perchance Bridge

[**Perchance Bridge — Free AI Image Generation for SillyTavern**](https://github.com/124kir/perchance-bridge) is a separate, optional extension from the same maintainer. Generate illustrations from your conversation or a custom prompt, optionally using the character card's avatar as a visual reference. The current browser-based Perchance workflow has no per-image charge and does not require a local image model or dedicated GPU. Availability and costs depend on the provider; avatar reference mode is experimental and does not guarantee character consistency.

Character Library and Perchance Bridge can be installed independently.

## Русский

Независимый форк [Character Library от Sillyanonymous](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) для удобной работы с коллекцией персонажей прямо в SillyTavern.

### Что отличает этот форк

- **Быстрая библиотека:** компактный каталог профиля, восстанавливаемый файловый кеш, индексирование измененных PNG и загрузка деталей по запросу. Чтение метаданных крупных PNG ограничено, активность чатов проверяется отдельно.
- **Качество и аналитика:** диагностика локальных PNG, обнаружение проблем и просмотр замечаний без изменения исходных карточек.
- **Менеджер дубликатов:** точные совпадения PNG, данных и определений; возможные совпадения для ручной проверки, пакетные решения, отмена и виртуальный карантин.
- **Моя библиотека:** плейлисты, динамические коллекции, сохраненные фильтры и закладки активного профиля.
- **Умный импорт и связывание:** сравнение доступных публичных полей с локальной карточкой, привязка, выборочное обновление или импорт отдельной копии.
- **Поиск и рекомендации:** Universal Discovery, AI Character Finder и Card Recommender. Отправка данных в ИИ требует проверки пользователем; доступность поиска зависит от провайдеров.
- **Медиа и интерфейс:** совместная обработка запросов миниатюр, ограниченная фоновая генерация кеша с отменой, улучшенная работа на узких экранах и с клавиатуры. Английский и русский языки, автоматический выбор языка.

[Диагностика на ПК](docs/screenshots/quality-desktop-en.png) · [Менеджер дубликатов на телефоне](docs/screenshots/duplicates-mobile-ru.png)

На скриншотах используются синтетические карточки.

### Установка и обновление

- Готовые опубликованные пакеты находятся в [GitHub Releases](https://github.com/124kir/SillyTavern-CharacterLibrary/releases). Проверяйте версию и контрольную сумму скачанного пакета.
- В текущей ветке находятся исходники Character Library 7.11.5 и cl-helper 1.12.13, инструменты сборки и установки. См. [инструкцию Windows](release/windows/README.md) и [описание изменений](release/windows/RELEASE_NOTES.md).
- Описанная среда Windows: SillyTavern 1.19.1, Node.js от 22.15.0, PowerShell 5.1 или 7.
- Перед заменой компонентов создайте резервную копию данных и остановите SillyTavern. Штатное Git-обновление заменяет только расширение, а не серверный плагин `SillyTavern/plugins/cl-helper`. Версии компонентов должны быть совместимы.
- Не смешивайте файлы разных выпусков и не заменяйте существующую установку без резервной копии.

### Совместимость и ограничения

Работа онлайн-каталогов зависит от разрешений провайдера, доступа аккаунта, изменений API и выбранного выпуска. SpicyChat экспериментален и в этой редакции выключен по умолчанию. Не все живые сценарии проверены. Отдельная публичная preview-версия имеет более строгие ограничения онлайн-поиска. См. [матрицу совместимости](CATALOG_COMPATIBILITY_MATRIX.md).

Производительность и надежность проверялись на синтетических коллекциях, включая большие библиотеки. Результаты не гарантируют такую же скорость на любом компьютере. Реальные аккаунты, все версии SillyTavern и длительная смешанная нагрузка полностью не проверены.

### Другой проект: Perchance Bridge

[**Perchance Bridge — бесплатная ИИ-генерация изображений для SillyTavern**](https://github.com/124kir/perchance-bridge) — отдельное необязательное расширение того же разработчика. Создавайте иллюстрации по контексту диалога или собственному промпту, при желании используя аватар карточки персонажа как визуальный референс. В текущем браузерном сценарии Perchance нет платы за отдельную генерацию и не нужна локальная модель или мощная видеокарта. Доступность и стоимость зависят от провайдера; референсы экспериментальны и не гарантируют постоянство внешности.

Оба расширения можно устанавливать независимо друг от друга.

## Credits and license / Авторство и лицензия

Original Character Library by [Sillyanonymous](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary). Independently maintained, unofficial fork. Original attribution is preserved; third-party components retain their own licenses.

[GNU AGPL v3](LICENSE) · [Third-party notices](NOTICE.md) · [Original documentation](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary#readme)

When reporting issues, include component versions, reproducible steps and sanitized examples. Never publish credentials, private chats or personal character data.
