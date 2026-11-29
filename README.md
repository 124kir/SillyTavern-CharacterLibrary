# Character Library 7.11.1 for SillyTavern

[English](#english) · [Русский](#русский) · [Release notes](RELEASE_NOTES.md) · [Changelog](CHANGELOG.md)

## English

Universal Discovery and AI Character Finder open in this preview. It ships with zero authorized character-search adapters, so live catalog search is unavailable. The ten catalog tabs support official-site navigation and local file import. Chub character links and Botbooru PNG export links use SillyTavern and Smart Import for duplicate candidates.

This independently maintained fork extends [Sillyanonymous’s Character Library](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) with local card diagnostics, dynamic collections, bookmarks, assisted import and batch duplicate review. Version 7.11.1 improves narrow-screen layouts, focus and keyboard navigation. Choose Auto, English or Русский under **More Options → Settings → General → Interface language**.

- **My Library** organizes playlists, dynamic collections and saved filters. **Saved for Later** keeps public bookmarks in the active SillyTavern profile.
- **Library Quality & Insights** scans local PNG metadata. **Duplicate Manager** groups exact matches and offers optional similarity suggestions for manual review. Quarantine is a virtual playlist.
- **Import** preserves card metadata and checks for local duplicates when importing files.
- **Card Recommender** shows the data and destination before an optional AI request.

Use the paired Windows ZIP for **Character Library 7.11.1 + cl-helper 1.12.10**. Installation, update and rollback were checked on a synthetic SillyTavern 1.19.1 fixture. The helper requires Node.js 22.15.0 or newer. SillyTavern’s **Update** button follows the current Git branch and origin and updates the client alone. Use the paired package for this preview. [Installation and update](UPDATE_AND_ROLLBACK.md)

This preview supports local card files, explicit direct file links and Civitai’s public image API. Open saved source links in your browser. [Online compatibility](CATALOG_COMPATIBILITY_MATRIX.md)

[Library Quality & Insights on desktop](docs/screenshots/quality-desktop-en.png) · [Duplicate Manager on mobile](docs/screenshots/duplicates-mobile-ru.png). Both screenshots use synthetic cards.

## Русский

Universal Discovery и AI Character Finder открываются. В комплекте нет адаптеров с подтверждённым доступом к поиску по каталогам, поэтому сетевой поиск недоступен. Во всех десяти вкладках можно открыть официальный сайт и импортировать карточку. Для разрешённых ссылок Chub и Botbooru при совпадении доступен Smart Import.

Независимый форк [Character Library от Sillyanonymous](https://github.com/Sillyanonymous/SillyTavern-CharacterLibrary) добавляет диагностику карточек, динамические коллекции, закладки, сравнение при импорте и пакетную проверку дубликатов. В 7.11.1 улучшены узкие экраны, управление фокусом и клавиатурная навигация. Язык Auto, English или Русский выбирается в **Дополнительные действия → Настройки → Общие → Язык интерфейса**.

- **Моя библиотека** объединяет плейлисты, динамические коллекции и сохранённые фильтры. **Отложенное** хранит публичные закладки в активном профиле SillyTavern.
- **Качество и аналитика** проверяет метаданные локальных PNG. **Менеджер дубликатов** группирует точные совпадения и предлагает отдельную проверку похожих карточек. Карантин представлен виртуальным плейлистом.
- **Импорт** сохраняет метаданные карточек и проверяет локальные дубликаты.
- **Рекомендации** показывают данные и получателя перед подтверждением ИИ-запроса.

Для Windows используйте комплект **Character Library 7.11.1 + cl-helper 1.12.10**. Установка, обновление и откат проверены на синтетическом стенде SillyTavern 1.19.1. Для helper нужен Node.js от 22.15.0. Кнопка **Обновить** в SillyTavern использует ветку и origin текущего Git-клона и обновляет только клиент. Для предварительного выпуска используйте парный ZIP. [Установка и обновление](UPDATE_AND_ROLLBACK.md)

В этой редакции доступны импорт из файлов, явно указанные прямые ссылки и публичный API изображений Civitai. Сохранённые ссылки открываются в браузере. [Совместимость](CATALOG_COMPATIBILITY_MATRIX.md)

[Качество и аналитика на ПК](docs/screenshots/quality-desktop-en.png) · [Менеджер дубликатов на телефоне](docs/screenshots/duplicates-mobile-ru.png). На обоих скриншотах использованы синтетические карточки.

## License / Лицензия

Original project by Sillyanonymous. This fork preserves the original notices and distributes its source under GNU AGPL v3. Third-party components retain their own licenses. [License](LICENSE) · [Third-party notices](NOTICE.md)
