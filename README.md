# Character Library for SillyTavern

[English](#why-this-fork) · [Русский](#зачем-выбирать-этот-форк) · [Installation](UPDATE_AND_ROLLBACK.md) · [Perchance Bridge](https://github.com/124kir/perchance-bridge)

Character Library makes large collections of SillyTavern character cards easier to browse, organize, and maintain. This independently maintained fork builds on Sillyanonymous’s virtualized gallery, editor, playlists, and provider integrations. [Original Character Library](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary)

## Why This Fork?

- **Open a large library without loading every definition.** A compact per-profile catalog sends the gallery what it needs. Incremental reconciliation reads changed PNGs, HTTP deltas update open views, and card details load on demand.
- **Clean up a collection with review and undo.** Smart Deduplication reuses persistent fingerprints and puts similar cards into manual review. Library Quality & Insights explain issues in local metadata. Bulk tag actions preview the target PNGs, check revisions, and support compensating undo for confirmed writes.
- **Find cards and keep their sources.** My Library searches names, authors, PNG tags, and Smart Collections together. Universal Discovery searches selected public catalogs on request. AI Finder shows the payload and destination for approval. Smart Import compares permitted public fields and gives you control over linking, updating selected fields, or importing a separate copy.
- **Recover interrupted operations.** Source Tracking verifies links against the local card. Discovery and the covered provider imports check the existing PNG after a lost response. Gallery downloads publish complete files after writing them. Credentials and operational state belong to the authenticated profile. Local previews ask for permission before loading external media.

### Compared with upstream

Source review compared upstream **7.2.4** from November 20, 2026 (`51fbd08`, cl-helper 1.12.2) with the fork’s development revision `e96079e` from December 5, 2026. This development branch starts from **7.13.1 with cl-helper 1.12.16**. Keep the two components at the same reviewed revision. [Upstream source and feature documentation](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary/tree/51fbd085fd78367e62ee2196f2c3c5439d5577d5)

| Workflow | Upstream 7.2.4 | Fork development revision |
|---|---|---|
| Browse and edit | Virtualized gallery, editor, search and filters | Inherited interface with a compact helper catalog, lazy details, and HTTP deltas |
| Organize and review | Playlists, tag tools, duplicate checks, and related-card suggestions | Rule-based Smart Collections, unified local search, persistent fingerprints, Quality & Insights |
| Find and import | Dedicated provider catalogs, card import, and media tools | Universal Discovery, reviewed AI Finder, Smart Import, verified source links, and recovery for covered imports |

### Performance Benchmarks

Windows, SillyTavern 1.19.1, Node 25.6.1 and Edge 158 over loopback. Both editions used the same 4,000 synthetic PNGs. The cold result is one observation. The repeat result is the median of six opens with a warm server. Catalog bytes are decoded response sizes. [Benchmark harness](tests/library-http-performance.cjs)

Run the harness with 4000 as the card count. Set CL_PERF_EXTENSION to the checked-out baseline and CL_PERF_FIRST_ONLY=1 for the upstream first-grid comparison.

| Direct comparison, 4,000 cards | Upstream 7.2.4 | Fork `e96079e` |
|---|---:|---:|
| First visible grid, cold | 10.22 s | 3.23 s |
| First visible grid, repeat | 3.50 s | 0.90 s |
| Decoded catalog payload | 79.94 MB | 3.79 MB |

Within the fork, median repeat time to a ready gallery was **0.88 s in 7.11.5**, **0.88 s in 7.13.1**, and **0.90 s in the development revision**. The mixed workload with two profiles exceeded the 20% initial latency budget. Version 7.14.0 with cl-helper 1.12.17 is a Release Candidate for personal testing.

### Setup and provider availability

The checked Windows configuration uses **SillyTavern 1.19.1, Node.js 22.15.0 or newer and PowerShell 5.1 or 7**. Use the paired client and cl-helper from a reviewed commit. The SillyTavern Git updater follows the installed checkout and updates the client only. The paired procedure covers backup, dry run, file verification and rollback. [Install, update and roll back](UPDATE_AND_ROLLBACK.md)

Dedicated catalogs include Botbooru, Character Tavern, Chub, DataCat, JanitorAI, JannyAI, Pygmalion, Saucepan, Wyvern and experimental SpicyChat. Universal Discovery’s adapters are Botbooru, Character Tavern, and opt-in SpicyChat. Availability depends on provider permissions, session requirements, and API changes. Botbooru anonymous browsing is SFW. Direct arbitrary PNG and local-file imports use the original upload flow. [Catalog compatibility](CATALOG_COMPATIBILITY_MATRIX.md) · [SpicyChat limits](SPICYCHAT_EXPERIMENTAL.md)

[Quality & Insights on desktop](docs/screenshots/quality-desktop-en.png) · [Duplicate review on mobile](docs/screenshots/duplicates-mobile-ru.png). Both screenshots use synthetic cards.

**Related project.** Perchance Bridge generates illustrations in SillyTavern from a chat or a custom prompt, with the option of using the character card’s avatar as a reference. [Perchance Bridge](https://github.com/124kir/perchance-bridge)

## Зачем выбирать этот форк?

- **Быстрее открыть большую библиотеку.** Галерея получает компактный каталог своего профиля. При сверке читаются изменённые PNG, HTTP-дельты обновляют открытые представления, а детали подгружаются при открытии карточки.
- **Разобрать дубли и проблемы с данными.** Smart Deduplication использует постоянные отпечатки и предлагает похожие карточки для ручной проверки. «Качество и аналитика» объясняет замечания к локальным метаданным. Массовые правки тегов показывают затронутые PNG, проверяют ревизии и предлагают отменить подтверждённые записи.
- **Найти карточку и установить её происхождение.** «Моя библиотека» ищет по имени, автору и PNG-тегам вместе с умными коллекциями. Universal Discovery по запросу обращается к выбранным каталогам. ИИ-поиск показывает данные и получателя перед отправкой. «Умный импорт» сравнивает доступные поля и предлагает привязать существующую карточку, обновить выбранные поля или загрузить копию.
- **Восстановить прерванную операцию.** Отслеживание источников проверяет привязки по локальным карточкам. Discovery и покрытые импорты провайдеров сверяют PNG после потери ответа. Загруженное медиа появляется под конечным именем после полной записи. Учётные данные и журналы привязаны к профилю. Перед загрузкой внешних ресурсов локальной карточки интерфейс запрашивает согласие.

### Сравнение с оригиналом

Проверены исходники оригинальной версии **7.2.4** от 20 ноября 2026 года (`51fbd08`, cl-helper 1.12.2) и ревизии разработки форка `e96079e` от 5 декабря 2026 года. Ветка разработки основана на **7.13.1 с cl-helper 1.12.16**. Используйте компоненты из одного проверенного коммита. [Код и документация оригинала](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary/tree/51fbd085fd78367e62ee2196f2c3c5439d5577d5)

| Сценарий | Оригинал 7.2.4 | Ревизия разработки форка |
|---|---|---|
| Просмотр и редактирование | Виртуальная галерея, редактор, поиск и фильтры | Та же основа с компактным серверным каталогом, загрузкой деталей по запросу и HTTP-дельтами |
| Организация и проверка | Плейлисты, инструменты тегов, проверка дублей и похожие карточки | Умные коллекции, общий локальный поиск, постоянные отпечатки, диагностика и аналитика |
| Поиск и импорт | Отдельные каталоги, импорт карточек и медиа | Universal Discovery, ИИ-поиск с подтверждением, «Умный импорт», проверенные источники и восстановление покрытых импортов |

### Производительность

Windows, SillyTavern 1.19.1, Node 25.6.1 и Edge 158 через loopback. Для обеих версий использованы одни и те же 4 000 синтетических PNG. Холодное открытие измерено один раз. Для повторного открытия указана медиана шести запусков с тёплым сервером. Объём каталога измерен после распаковки HTTP-ответов. [Стенд измерений](tests/library-http-performance.cjs)

| Прямое сравнение, 4 000 карточек | Оригинал 7.2.4 | Форк `e96079e` |
|---|---:|---:|
| Первый кадр галереи, холодное открытие | 10,22 с | 3,23 с |
| Первый кадр галереи, повторное открытие | 3,50 с | 0,90 с |
| Объём каталога после распаковки | 79,94 МБ | 3,79 МБ |

Внутри форка медиана повторного открытия готовой галереи составила **0,88 с в 7.11.5**, **0,88 с в 7.13.1** и **0,90 с в ревизии разработки**. Под смешанной нагрузкой двух профилей превышен ориентир роста задержки в 20%. Версия 7.14.0 с cl-helper 1.12.17 имеет статус Release Candidate для личного тестирования.

### Установка и доступность каталогов

Проверенная среда Windows использует **SillyTavern 1.19.1, Node.js от 22.15.0 и PowerShell 5.1 или 7**. Устанавливайте клиент и cl-helper из одного проверенного коммита. Штатный Git-обновитель SillyTavern обновляет клиент отдельно. Парная процедура включает резервное копирование, пробный запуск, сверку файлов и откат. [Установка, обновление и откат](UPDATE_AND_ROLLBACK.md)

Отдельные вкладки есть у Botbooru, Character Tavern, Chub, DataCat, JanitorAI, JannyAI, Pygmalion, Saucepan, Wyvern и экспериментального SpicyChat. В Universal Discovery доступны Botbooru, Character Tavern и SpicyChat после включения. Возможности зависят от разрешений провайдера, сессии и изменений API. Анонимный Botbooru работает в режиме SFW. Произвольные прямые PNG и локальные файлы используют прежний маршрут загрузки. [Совместимость каталогов](CATALOG_COMPATIBILITY_MATRIX.md) · [Ограничения SpicyChat](SPICYCHAT_EXPERIMENTAL.md)

[Качество и аналитика на ПК](docs/screenshots/quality-desktop-en.png) · [Проверка дубликатов на телефоне](docs/screenshots/duplicates-mobile-ru.png). На скриншотах синтетические карточки.

**Связанный проект.** Perchance Bridge генерирует изображения в SillyTavern по контексту диалога или отдельному промпту, в том числе с аватаром карточки персонажа как визуальным референсом. [Perchance Bridge](https://github.com/124kir/perchance-bridge)

## License / Лицензия

Original project by Sillyanonymous. The fork follows GNU AGPL v3 and preserves third-party license notices. Исходный проект разработан Sillyanonymous. Форк распространяется на условиях GNU AGPL v3. Сторонние компоненты сохраняют свои лицензии. [License](LICENSE) · [Third-party notices](NOTICE.md)
