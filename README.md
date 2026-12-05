# Character Library 7.11.0 for SillyTavern

[English](#english) · [Русский](#русский) · [Release notes](RELEASE_NOTES.md) · [Changelog](CHANGELOG.md)

## English

This independently maintained fork extends [Sillyanonymous’s Character Library](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) with local card diagnostics, dynamic collections, bookmarks, assisted import and batch duplicate review. Version 7.11.0 improves narrow-screen layouts, focus and keyboard navigation. Choose Auto, English or Русский under **More Options → Settings → General → Interface language**.

- **My Library** organizes playlists, dynamic collections and saved filters. **Saved for Later** keeps public bookmarks in the active SillyTavern profile.
- **Library Quality & Insights** scans local PNG metadata. **Duplicate Manager** groups exact matches and offers optional similarity suggestions for manual review. Quarantine is a virtual playlist.
- **Smart Import** compares public fields with a local card. You choose whether to link, update selected fields or import a separate copy.
- **Universal Discovery** searches selected catalogs on request. **AI Character Finder** and Card Recommender show the data and destination before asking you to approve an AI request.

Use the paired Windows ZIP for **Character Library 7.11.0 + cl-helper 1.12.8**. Installation, update and rollback were checked on a synthetic SillyTavern 1.19.1 fixture. The helper requires Node.js 22.15.0 or newer. SillyTavern’s **Update** button follows the current Git branch and origin and updates the client alone. Use the paired package for this preview. [Installation and update](UPDATE_AND_ROLLBACK.md)

Catalog availability depends on provider terms, account access and API changes. Botbooru’s anonymous search is SFW. SpicyChat is experimental and off by default. Live JanitorAI, JannyAI, DataCat, Wyvern, CharacterTavern and other restricted integrations have limited or unverified coverage. Catalog access requires provider authorization where applicable. [Catalog compatibility](CATALOG_COMPATIBILITY_MATRIX.md) Performance and reliability results use synthetic fixtures; real accounts, other SillyTavern versions and sustained mixed workloads were not covered by that acceptance.

[Library Quality & Insights on desktop](docs/screenshots/quality-desktop-en.png) · [Duplicate Manager on mobile](docs/screenshots/duplicates-mobile-ru.png). Both screenshots use synthetic cards.

## Русский

Независимый форк [Character Library от Sillyanonymous](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) добавляет диагностику карточек, динамические коллекции, закладки, сравнение при импорте и пакетную проверку дубликатов. В 7.11.0 улучшены узкие экраны, управление фокусом и клавиатурная навигация. Язык Auto, English или Русский выбирается в **Дополнительные действия → Настройки → Общие → Язык интерфейса**.

- **Моя библиотека** объединяет плейлисты, динамические коллекции и сохранённые фильтры. **Отложенное** хранит публичные закладки в активном профиле SillyTavern.
- **Качество и аналитика** проверяет метаданные локальных PNG. **Менеджер дубликатов** группирует точные совпадения и предлагает отдельную проверку похожих карточек. Карантин представлен виртуальным плейлистом.
- **Умный импорт** сравнивает публичные поля с локальной карточкой. Можно привязать карточку, обновить выбранные поля или импортировать копию.
- **Универсальный поиск** обращается к выбранным каталогам по запросу. ИИ-поиск и рекомендации показывают данные и получателя перед подтверждением отправки.

Для Windows используйте комплект **Character Library 7.11.0 + cl-helper 1.12.8**. Установка, обновление и откат проверены на синтетическом стенде SillyTavern 1.19.1. Для helper нужен Node.js от 22.15.0. Кнопка **Обновить** в SillyTavern использует ветку и origin текущего Git-клона и обновляет только клиент. Для предварительного выпуска используйте парный ZIP. [Установка и обновление](UPDATE_AND_ROLLBACK.md)

Доступность каталогов зависит от правил провайдера, аккаунта и изменений API. Анонимный поиск Botbooru ограничен SFW. Экспериментальный SpicyChat выключен по умолчанию. Покрытие живых сценариев JanitorAI, JannyAI, DataCat, Wyvern, CharacterTavern и других источников с ограничениями частичное или не подтверждено. Соблюдайте требования провайдера к доступу. [Совместимость каталогов](CATALOG_COMPATIBILITY_MATRIX.md) Проверки производительности и надёжности выполнены на синтетических данных; реальные аккаунты, другие версии SillyTavern и длительная смешанная нагрузка в них не проверялись.

[Качество и аналитика на ПК](docs/screenshots/quality-desktop-en.png) · [Менеджер дубликатов на телефоне](docs/screenshots/duplicates-mobile-ru.png). На обоих скриншотах использованы синтетические карточки.

## License / Лицензия

Original project by Sillyanonymous. This fork preserves the original notices and distributes its source under GNU AGPL v3. Third-party components retain their own licenses. [License](LICENSE) · [Third-party notices](NOTICE.md)
