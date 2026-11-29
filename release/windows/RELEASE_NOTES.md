# Character Library 7.9.1 RC2

## English

Release candidate for personal testing on Windows. Includes Character Library 7.9.1 and cl-helper 1.12.8, a verified local package format and PowerShell tools for install, update, verification and package rollback. The product source includes the accepted catalog audit and the RC2 JannyAI safety fix 81eeb23300bd0fe3be0bee975cf55a9f7becd655.

The catalog audit demonstrated anonymous Botbooru search, sort, preview, one public SFW import and selected library actions. Native paging and live tag vocabulary remain unverified. Civitai verified one anonymous SFW listing result. Discovery and Finder use the three documented adapters. Fixture coverage and prior public Botbooru observations cover different scopes.

Chub and JannyAI returned access failures during the audit. RC2 removes the JannyAI bundled fallback and stops search when the runtime configuration is unavailable. Use this integration only with provider permission. DataCat requires a session. SpicyChat live search needs a Typesense key. Saucepan account operations need a session. Other provider results, login, real models and physical mobile devices are pending personal validation. Follow the catalog matrix and provider terms. [Catalog compatibility matrix](CATALOG_COMPATIBILITY_MATRIX.md)

## Русский

Кандидат для личной проверки в Windows. В комплекте Character Library 7.9.1, cl-helper 1.12.8 и PowerShell-скрипты локальной установки, обновления, проверки и отката кода. Коммит исходников с принятым аудитом и исправлением JannyAI 81eeb23300bd0fe3be0bee975cf55a9f7becd655.

На живом Botbooru аудит подтвердил анонимный поиск, сортировку, предпросмотр, один публичный SFW-импорт и отдельные действия в библиотеке. Пагинация штатной вкладки и живые теги остаются непроверенными. У Civitai подтверждён один публичный результат SFW. Discovery и Finder сохраняют три документированных адаптера.

В аудите Chub и JannyAI ответили отказом доступа. В RC2 удалён встроенный ключ JannyAI. При недоступной конфигурации поиск останавливается с сообщением. Используйте интеграцию только с разрешения провайдера. DataCat требует сессию. Для живого поиска SpicyChat нужен ключ Typesense. Для действий с аккаунтом Saucepan нужна сессия. Остальные операции с провайдерами, вход, реальные модели и физические мобильные устройства остаются для личной проверки. Следуйте матрице и условиям провайдеров. [Матрица каталогов](CATALOG_COMPATIBILITY_MATRIX.md)
