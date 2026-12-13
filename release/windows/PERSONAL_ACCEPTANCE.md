# Personal acceptance / Личная приёмка

## Русский

1. Сверьте SHA-256 ZIP, сохраните независимую копию данных, запишите версии компонентов и остановите сервер. Проверьте план, выполните нужный скрипт, сохраните TransactionId, затем проверьте файлы и перезапустите сервер.
2. В каждом используемом профиле проверьте выборку существующих карточек и аватаров, чатов, галерей, плейлистов, пресетов и версий. Проверьте My Library, коллекции, закладки и Duplicate Manager. Используйте новую тестовую карточку для записи, отмены, привязки или импорта. Повторите чтение после перезагрузки. При втором профиле проверьте отдельно его данные и независимость сессий.
3. Проверьте переключение Auto, English и Русский. Затем проверьте основные диалоги, клавиатуру, отмену, сообщения об отказах и узкое окно. В консоли отмечайте необработанные ошибки. В Network проверьте, что до согласия Finder и Recommender не отправляют данные, запросы содержат только утверждённые поля, а отмена прекращает активный сценарий.
4. В копии профиля откройте «Моя библиотека» → «Обзор и рекомендации». Проверьте работу без Ollama, сохраните динамическую коллекцию, затем попробуйте локальную индексацию по желанию. Переместите в корзину синтетический PNG, восстановите его, проверьте фильтр и индекс после обновления. Платные режимы подтверждайте отдельно.
5. Сначала проверьте публичный SFW-сценарий Botbooru. Для каталога с авторизацией войдите только через поддерживаемый маршрут и с разрешённым аккаунтом. Проверьте последовательно вход, поиск, фильтр, страницу, предпросмотр публичной карточки и явный импорт разрешённого материала. После выхода проверьте, что защищённое действие снова требует авторизации. При отказе доступа остановите проверку данного источника и сохраните только код статуса. Особенности SpicyChat, DataCat, Saucepan, JanitorAI, Wyvern, Pygmalion, CharacterTavern, Chub и JannyAI указаны в матрице. Для медиа проверьте только доступные вам материалы Civitai, Pixiv, Dropbox и Imgchest.
6. Если в вашем стенде установлен Perchance Bridge, после запуска проверьте загрузку обоих инструментов, отдельные настройки и пробное действие с искусственными данными в каждом. Проверьте оба инструмента после отката.
7. Проверку реальной LLM начните с одного сценария на обезличенных данных. Перед отправкой просмотрите весь payload, модель, endpoint и параметры. При ошибке 401, 403, 429 или тайм-ауте запишите, показал ли интерфейс подходящее сообщение.
8. На отдельной копии остановите сервер и выполните Rollback. Запустите прежнюю пару компонентов и проверьте доступность записанных ранее данных. Новые файлы профиля сохраните для возврата к кандидату. При подозрении на проблему данных сначала сделайте отдельную копию текущего состояния.

Для баг-репорта укажите коммит, версию расширения, helper, SillyTavern, Node.js и браузера. Запишите шаги, ожидаемый и фактический результат, статус сети и возникает ли ошибка после перезапуска. Для воспроизведения приложите короткую синтетическую фикстуру или очищенный скриншот. Удалите токены, cookies, заголовки Authorization, приватные карточки, чаты и личные пути.

## English

1. Verify the ZIP SHA-256, make a separate local data backup, stop the host, preview the operation, run the appropriate script and record the transaction ID. Verify installed hashes and restart.
2. Sample existing cards, avatars, chats, galleries, playlists, presets and snapshots. Exercise collections, bookmarks and Duplicate Manager with synthetic data. Reload and confirm persistence. Check a second profile separately where available.
3. Switch between Auto, English and Russian. Check keyboard and narrow-screen interactions, cancellations, UI errors, the console and Network. Review the Finder and Recommender payload before approving a request.
4. Open My Library → Overview & recommendations on the profile copy. Exercise the no-Ollama path, save a dynamic collection and optionally enable local indexing. Move a synthetic PNG into Trash, restore it, and verify that the filter and index reflect the restored card. Review paid operations separately.
5. Start with the audited public SFW Botbooru operation. For each permitted account-enabled provider, check login, search, filters, paging, public preview, an explicit permitted import and logout. Stop that provider's check on access refusal. Use the catalog matrix for the evidence and terms boundaries.
6. If installed, smoke-test Perchance Bridge and Character Library with separate synthetic fixtures on the same host. Exercise both after package rollback.
7. Use one small, authorized real-model request with anonymized input. Record useful error states without exposing credentials, card contents or private paths.
8. On a disposable copy, stop the server, roll back the package and restart. Confirm access to prior data and retain newer profile files.

Bug reports should include the tested versions, commit, reproducible steps, expected and observed behavior, sanitized status codes and a synthetic example. Omit private paths, credentials and library contents.
